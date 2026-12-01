// 7-1번 탭 2.1절 handoffs.ts: 전달함 (API-04, 05, 11, 14.2절, 3번 탭 ENC-04·05). 권장(W7-2).
// 서버는 받은 것이 암호문인지 알 수 없고 확인하지 않는다(5번 탭 2.3절). 앞 4바이트가 PPR1인지만 본다.
// 저장하는 것은 암호문 파일(data/handoffs/<요청 번호>)과 감싼 열쇠뿐이다. 원본과 증빙 묶음은 서버에 오지 않는다(CLAUDE.md 5절).
//
// 본문 형식: 5번 탭 2.1절 "자료는 JSON, 바이트 값은 base64"를 따른다. 7-1번 탭 14.2절은 "본문은 바이트 그대로, 감싼 열쇠는
// X-Wrapped-Key 헤더"라고 하지만, 정의서(5번 탭)가 7-1번 탭보다 앞선다(CLAUDE.md 2절, 점검 보고서 A-14).
//   API-04 PUT  /api/handoffs/{번호}           받는 것 {"blob": base64, "wrappedKey": base64} → {"uploadedAt", "expiresAt"}
//   API-05 GET  /api/handoffs/{번호}           → {"blob": base64, "wrappedKey": base64}
//   API-11 POST /api/handoffs/{번호}/received  → {"state": "received"}
import { existsSync, mkdirSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { CIPHER_MAGIC } from "@ppr/core";
import { ApiError, decodeBase64 } from "./errors";
import { SEVEN_DAYS_SEC, now } from "./clock";
import type { Auth } from "./auth";
import type { Db } from "./db";

/** 건당 20MB (5번 탭 2.3절). 1MB = 1,048,576바이트로 셈 */
export const HANDOFF_MAX_BYTES = 20 * 1024 * 1024;
/** API-04 본문 한도: base64로 늘어난 크기(4/3)와 JSON 칸을 담을 여유 */
export const HANDOFF_BODY_LIMIT = Math.ceil((HANDOFF_MAX_BYTES * 4) / 3) + 1024 * 1024;
/** 암호문 파일의 머리 글자 (5번 탭 3.5절). 값은 core의 CIPHER_MAGIC 하나만 씀 (암호화하는 @ppr/crypto와 같은 값) */
const MAGIC = Buffer.from(CIPHER_MAGIC);

interface ReqRow { id: number; owner: string; requester: string; status: string; enc_pubkey: Buffer | null }
interface HandoffRow { request_id: number; path: string | null; wrapped_key: Buffer | null; size: number; uploaded_at: number; state: string }

/** 암호문 파일을 지우고 path와 wrapped_key를 NULL로, state를 바꿈 (API-11과 cleanup.ts가 같이 씀) */
export function clearHandoff(db: Db, dataDir: string, requestId: number, state: "received" | "expired") {
  const h = db.prepare("SELECT path FROM handoffs WHERE request_id = ?").get(requestId) as { path: string | null } | undefined;
  if (h?.path) rmSync(join(dataDir, h.path), { force: true });
  db.prepare("UPDATE handoffs SET path = NULL, wrapped_key = NULL, state = ? WHERE request_id = ?").run(state, requestId);
}

export function registerHandoffRoutes(app: FastifyInstance, ctx: { db: Db; auth: Auth; dataDir: string }) {
  const { db, dataDir } = ctx;
  const getReq = (idText: string): ReqRow | undefined => {
    const id = Number(idText);
    return Number.isSafeInteger(id) ? (db.prepare("SELECT id, owner, requester, status, enc_pubkey FROM contact_requests WHERE id = ?").get(id) as ReqRow | undefined) : undefined;
  };
  const getHandoff = (id: number) => db.prepare("SELECT * FROM handoffs WHERE request_id = ?").get(id) as HandoffRow | undefined;

  // API-04 전달함에 올리기
  app.put("/api/handoffs/:id", { bodyLimit: HANDOFF_BODY_LIMIT }, async (req) => {
    const wallet = ctx.auth.requireWallet(req);
    const r = getReq((req.params as { id: string }).id);
    // ① 표의 지갑이 그 요청의 owner인가 (없는 요청도 같은 답)
    if (!r || r.owner !== wallet) throw new ApiError(403, "NOT_HOLDER", "이 요청이 가리키는 자산의 보유자만 전달함에 올릴 수 있습니다.");
    // ② 요청이 approved인가
    if (r.status !== "approved") throw new ApiError(409, "NOT_APPROVED", "승인한 요청에만 전달함을 쓸 수 있습니다.");
    // ③ 요청에 enc_pubkey가 있는가
    if (!r.enc_pubkey) throw new ApiError(409, "NO_ENC_KEY", "이 요청에는 암호화 공개키가 없어 전달함을 쓸 수 없습니다. 원본은 직접 건네세요.");
    const body = (req.body ?? {}) as { blob?: unknown; wrappedKey?: unknown };
    const blob = decodeBase64(body.blob);
    const wrapped = decodeBase64(body.wrappedKey);
    // ④ 크기가 20MB 이하인가
    if (blob && blob.length > HANDOFF_MAX_BYTES) throw new ApiError(413, "TOO_LARGE", "전달함에는 20MB까지 올릴 수 있습니다. 원본은 직접 건네세요.");
    // ⑤ 앞 4바이트가 PPR1인가 (감싼 열쇠가 없어도 받을 수 없음)
    if (!blob || blob.length < MAGIC.length || !MAGIC.equals(Buffer.from(blob.subarray(0, MAGIC.length))) || !wrapped || wrapped.length === 0)
      throw new ApiError(400, "BAD_BLOB", "잠근 증빙 묶음(PPR1로 시작)과 감싼 열쇠를 함께 보내야 합니다.");
    // ⑥ 이미 올린 것이 있으면 그 파일을 지움 ⑦ data/handoffs/<번호>에 저장하고 state를 uploaded, uploaded_at을 지금으로
    const rel = join("handoffs", String(r.id));
    const old = getHandoff(r.id);
    if (old?.path) rmSync(join(dataDir, old.path), { force: true });
    mkdirSync(join(dataDir, "handoffs"), { recursive: true });
    writeFileSync(join(dataDir, rel), blob);
    const t = now();
    db.prepare(`INSERT INTO handoffs (request_id, path, wrapped_key, size, uploaded_at, state) VALUES (?, ?, ?, ?, ?, 'uploaded')
      ON CONFLICT(request_id) DO UPDATE SET path = excluded.path, wrapped_key = excluded.wrapped_key, size = excluded.size,
      uploaded_at = excluded.uploaded_at, state = 'uploaded'`).run(r.id, rel, Buffer.from(wrapped), blob.length, t);
    return { uploadedAt: t, expiresAt: t + SEVEN_DAYS_SEC };
  });

  // API-05 전달함에서 받기. 이 주소는 지우지 않음
  app.get("/api/handoffs/:id", async (req) => {
    const wallet = ctx.auth.requireWallet(req);
    const r = getReq((req.params as { id: string }).id);
    // ① 표의 지갑이 그 요청의 requester인가
    if (!r || r.requester !== wallet) throw new ApiError(403, "NOT_ALLOWED", "이 요청을 보낸 지갑만 받을 수 있습니다.");
    // ② state가 uploaded인가
    const h = getHandoff(r.id);
    if (!h || h.state !== "uploaded" || !h.path || !h.wrapped_key || !existsSync(join(dataDir, h.path)))
      throw new ApiError(404, "EMPTY", "전달함이 비어 있습니다.");
    // ③ 암호문 바이트와 감싼 열쇠
    return { blob: readFileSync(join(dataDir, h.path)).toString("base64"), wrappedKey: Buffer.from(h.wrapped_key).toString("base64") };
  });

  // API-11 받았음 알림
  app.post("/api/handoffs/:id/received", async (req) => {
    const wallet = ctx.auth.requireWallet(req);
    const r = getReq((req.params as { id: string }).id);
    if (!r || r.requester !== wallet) throw new ApiError(403, "NOT_ALLOWED", "이 요청을 보낸 지갑만 받았음을 알릴 수 있습니다.");
    const h = getHandoff(r.id);
    if (!h || h.state !== "uploaded") throw new ApiError(404, "EMPTY", "전달함이 비어 있습니다.");
    // ③ 파일을 지우고 path와 wrapped_key를 NULL로, state를 received로
    clearHandoff(db, dataDir, r.id, "received");
    return { state: "received" };
  });
}
