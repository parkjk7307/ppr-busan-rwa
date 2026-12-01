// 7-1번 탭 2.1절 requests.ts: 접촉 요청과 승인 (API-06~08, 14.2절, 3번 탭 CON-02·03). 필수(W13-1).
// 모두 8.2절의 표(token)가 있어야 한다. "표의 지갑"은 표에서 꺼낸 지갑 주소다.
import { createPublicKey } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { isAddress } from "@solana/kit";
import { ApiError, charCount, decodeBase64 } from "./errors";
import { SEVEN_DAYS_SEC, now } from "./clock";
import type { Auth } from "./auth";
import type { AssetReader } from "./assets";
import type { Db } from "./db";

export const MEMO_MAX = 500;
export const CONTACT_MAX = 1000;

interface RequestRow {
  id: number; asset: string; owner: string; requester: string; memo: string | null;
  enc_pubkey: Buffer | null; enc_pubkey_sig: Buffer | null; status: string; contact: string | null;
  created_at: number; decided_at: number | null;
}
interface HandoffRow { request_id: number; state: string; uploaded_at: number }

/** encPubkey가 RSA 2048비트 공개키(spki)로 읽히는가 (14.2절 API-06 ③). 서명이 맞는지는 보유자의 브라우저가 봄 */
function isRsa2048Spki(der: Uint8Array): boolean {
  try {
    const k = createPublicKey({ key: Buffer.from(der), format: "der", type: "spki" });
    return k.asymmetricKeyType === "rsa" && k.asymmetricKeyDetails?.modulusLength === 2048;
  } catch {
    return false;
  }
}

export function registerRequestRoutes(app: FastifyInstance, ctx: { db: Db; auth: Auth; reader: AssetReader }) {
  const { db } = ctx;

  // API-06 POST /api/contact-requests
  app.post("/api/contact-requests", async (req) => {
    const wallet = ctx.auth.requireWallet(req);
    const body = (req.body ?? {}) as { asset?: unknown; memo?: unknown; encPubkey?: unknown; encPubkeySig?: unknown };
    // ① 체인에서 자산 계정을 읽어 보유자를 얻음. 없으면 거부
    const asset = typeof body.asset === "string" ? body.asset : "";
    const owner = isAddress(asset) ? await ctx.reader.holderOf(asset) : null;
    if (!owner) throw new ApiError(404, "NOT_FOUND", "그 주소의 자산이 체인에 없습니다.");
    // ② memo가 500자 이하인가
    if (body.memo !== undefined && body.memo !== null && typeof body.memo !== "string")
      throw new ApiError(400, "BAD_REQUEST", "memo는 글자여야 합니다.");
    const memo = (body.memo as string | null | undefined) ?? null;
    if (memo !== null && charCount(memo) > MEMO_MAX) throw new ApiError(400, "TOO_LONG", `메모는 ${MEMO_MAX}자까지입니다.`);
    // ③ encPubkey가 있으면 encPubkeySig도 있고, encPubkey가 RSA 2048비트 공개키(spki)로 읽히는가
    let encPubkey: Uint8Array | null = null;
    let encPubkeySig: Uint8Array | null = null;
    const hasKey = body.encPubkey !== undefined && body.encPubkey !== null;
    const hasSig = body.encPubkeySig !== undefined && body.encPubkeySig !== null;
    if (hasKey || hasSig) {
      encPubkey = decodeBase64(body.encPubkey);
      encPubkeySig = decodeBase64(body.encPubkeySig);
      if (!encPubkey || !encPubkeySig || encPubkeySig.length === 0 || !isRsa2048Spki(encPubkey))
        throw new ApiError(400, "BAD_KEY", "암호화 공개키는 RSA 2048비트 공개키(spki)와 그 지갑 서명을 함께 보내야 합니다.");
    }
    // ④ 같은 asset과 표의 지갑으로 pending인 요청이 있으면 거부
    const pending = db.prepare("SELECT id FROM contact_requests WHERE asset = ? AND requester = ? AND status = 'pending'").get(asset, wallet);
    if (pending) throw new ApiError(409, "DUPLICATE_PENDING", "이 자산에 보낸 요청이 아직 대기 중입니다.");
    // ⑤ owner에 보유자, requester에 표의 지갑을 적어 pending으로 저장하고 id를 돌려줌
    const r = db.prepare(`INSERT INTO contact_requests (asset, owner, requester, memo, enc_pubkey, enc_pubkey_sig, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)`)
      .run(asset, owner, wallet, memo, encPubkey ? Buffer.from(encPubkey) : null, encPubkeySig ? Buffer.from(encPubkeySig) : null, now());
    return { id: Number(r.lastInsertRowid) };
  });

  // API-07 GET /api/contact-requests?role=holder|viewer
  app.get("/api/contact-requests", async (req) => {
    const wallet = ctx.auth.requireWallet(req);
    const role = (req.query as { role?: string }).role;
    if (role !== "holder" && role !== "viewer") throw new ApiError(400, "BAD_ROLE", "role은 holder 또는 viewer여야 합니다.");
    const rows = db.prepare(`SELECT * FROM contact_requests WHERE ${role === "holder" ? "owner" : "requester"} = ? ORDER BY created_at DESC, id DESC`)
      .all(wallet) as RequestRow[];
    const handoff = db.prepare("SELECT request_id, state, uploaded_at FROM handoffs WHERE request_id = ?");
    const b64 = (b: Buffer | null) => (b ? Buffer.from(b).toString("base64") : null);
    return {
      requests: rows.map((r) => {
        const h = handoff.get(r.id) as HandoffRow | undefined;
        const out: Record<string, unknown> = {
          id: r.id, asset: r.asset, requester: r.requester, memo: r.memo, status: r.status, createdAt: r.created_at, decidedAt: r.decided_at,
          hasEncKey: r.enc_pubkey !== null,
          handoff: h ? { state: h.state, uploadedAt: h.uploaded_at, expiresAt: h.uploaded_at + SEVEN_DAYS_SEC } : null,
        };
        // holder에게만 encPubkey와 encPubkeySig, viewer에게만 contact (지워졌으면 null)
        if (role === "holder") Object.assign(out, { encPubkey: b64(r.enc_pubkey), encPubkeySig: b64(r.enc_pubkey_sig) });
        else out.contact = r.contact;
        return out;
      }),
    };
  });

  // API-08 POST /api/contact-requests/{번호}/decision
  app.post("/api/contact-requests/:id/decision", async (req) => {
    const wallet = ctx.auth.requireWallet(req);
    const id = Number((req.params as { id: string }).id);
    const body = (req.body ?? {}) as { approve?: unknown; contact?: unknown };
    const r = Number.isSafeInteger(id) ? (db.prepare("SELECT * FROM contact_requests WHERE id = ?").get(id) as RequestRow | undefined) : undefined;
    // ① 표의 지갑이 그 요청의 owner인가 (없는 요청도 같은 답: 요청의 있고 없음을 남에게 알리지 않음)
    if (!r || r.owner !== wallet) throw new ApiError(403, "NOT_HOLDER", "이 자산의 보유자만 요청을 승인하거나 거절할 수 있습니다.");
    // ② 상태가 pending인가
    if (r.status !== "pending") throw new ApiError(409, "ALREADY_DECIDED", "이미 승인하거나 거절한 요청입니다.");
    if (typeof body.approve !== "boolean") throw new ApiError(400, "BAD_REQUEST", "approve(참 또는 거짓)를 보내세요.");
    const t = now();
    // ③ 승인이면 contact(1~1,000자)를 저장하고 approved, 거절이면 rejected. decided_at에 지금 시각
    if (body.approve) {
      if (typeof body.contact !== "string" || body.contact.trim() === "")
        throw new ApiError(400, "BAD_REQUEST", "승인하려면 연락 방법을 적으세요.");
      if (charCount(body.contact) > CONTACT_MAX) throw new ApiError(400, "TOO_LONG", `연락 방법은 ${CONTACT_MAX}자까지입니다.`);
      db.prepare("UPDATE contact_requests SET status = 'approved', contact = ?, decided_at = ? WHERE id = ? AND status = 'pending'").run(body.contact, t, id);
      return { id, status: "approved", decidedAt: t };
    }
    db.prepare("UPDATE contact_requests SET status = 'rejected', decided_at = ? WHERE id = ? AND status = 'pending'").run(t, id);
    return { id, status: "rejected", decidedAt: t };
  });
}
