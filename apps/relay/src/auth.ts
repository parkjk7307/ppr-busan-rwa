// 7-1번 탭 8.2절 본인 확인 (5번 탭 2.1절 "지갑 서명으로 본인 확인"). 주소 두 개를 더함 (13.1절 S-04).
//   POST /api/auth/challenge  받는 것 wallet           → 서명할 글 `ppr:login:v1:<무작위 문구>` (5분 동안 보관)
//   POST /api/auth/verify     받는 것 wallet, signature → 10분 동안 쓰는 표(token)
// 표는 `Authorization: Bearer <표>`로 보내고, 서버는 표에서 지갑 주소를 꺼낸다.
//
// 7-1번 탭이 정하지 않아 임시로 정한 것 (점검 보고서 A-14, 보고서에 적음):
// - 서명(signature)은 5번 탭 2.1절 "바이트 값은 base64"대로 base64로 받는다.
// - 표는 데이터베이스에 저장하지 않는다. "지갑 주소와 만료 시각"을 HMAC-SHA256으로 서명한 글자이고,
//   서명 비밀값은 서버가 켜질 때 무작위로 만들어 메모리에만 둔다(새 표·새 환경 변수를 만들지 않음).
//   서버를 다시 켜면 이전 표는 모두 무효가 되어 다시 본인 확인을 해야 한다(표는 어차피 10분짜리).
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { getPublicKeyFromAddress, isAddress, verifySignature, type Address, type SignatureBytes } from "@solana/kit";
import { ApiError, decodeBase64 } from "./errors";
import { now } from "./clock";
import type { Db } from "./db";

export const LOGIN_PREFIX = "ppr:login:v1:";
const CHALLENGE_SEC = 5 * 60;
const TOKEN_SEC = 10 * 60;

export interface Auth {
  challenge(wallet: string): string;
  verify(wallet: string, signature: unknown): Promise<{ token: string; expiresAt: number }>;
  /** 표가 없으면 null. 표가 있는데 틀리거나 지났으면 AUTH_REQUIRED */
  walletOf(req: FastifyRequest): string | null;
  /** 표가 꼭 있어야 하는 주소에서 씀 */
  requireWallet(req: FastifyRequest): string;
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString("base64url");

/** 요청 기록(log)에 지갑을 남기기 위해 요청에 붙여 둠 (14.2절: 주소, 상태 코드, 지갑, 걸린 시간만) */
export const requestWallet = new WeakMap<FastifyRequest, string>();

export function createAuth(db: Db): Auth {
  const secret = randomBytes(32);
  const mac = (payload: string) => createHmac("sha256", secret).update(payload).digest();

  function issue(wallet: string) {
    const expiresAt = now() + TOKEN_SEC;
    const payload = b64url(JSON.stringify({ w: wallet, e: expiresAt }));
    return { token: `${payload}.${b64url(mac(payload))}`, expiresAt };
  }

  function check(token: string): string | null {
    const [payload, sig, extra] = token.split(".");
    if (!payload || !sig || extra !== undefined) return null;
    const want = mac(payload);
    const got = Buffer.from(sig, "base64url");
    if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
    try {
      const { w, e } = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
      if (typeof w !== "string" || typeof e !== "number" || e <= now()) return null;
      return w;
    } catch {
      return null;
    }
  }

  const auth: Auth = {
    challenge(wallet) {
      if (!isAddress(wallet)) throw new ApiError(400, "BAD_REQUEST", "wallet이 지갑 주소(base58)가 아닙니다.");
      const nonce = randomBytes(32).toString("hex");
      db.prepare("INSERT INTO auth_challenges (wallet, nonce, expires_at) VALUES (?, ?, ?) ON CONFLICT(wallet) DO UPDATE SET nonce = excluded.nonce, expires_at = excluded.expires_at")
        .run(wallet, nonce, now() + CHALLENGE_SEC);
      return LOGIN_PREFIX + nonce;
    },

    async verify(wallet, signature) {
      if (!isAddress(wallet)) throw new ApiError(400, "BAD_REQUEST", "wallet이 지갑 주소(base58)가 아닙니다.");
      const row = db.prepare("SELECT nonce, expires_at FROM auth_challenges WHERE wallet = ?").get(wallet) as { nonce: string; expires_at: number } | undefined;
      // 문구는 한 번 검사하면 지운다 (8.2절)
      db.prepare("DELETE FROM auth_challenges WHERE wallet = ?").run(wallet);
      const fail = new ApiError(401, "AUTH_FAILED", "본인 확인에 실패했습니다. 서명할 글을 다시 받아 지갑으로 서명하세요.");
      if (!row || row.expires_at <= now()) throw fail;
      const sig = decodeBase64(signature);
      if (!sig || sig.length !== 64) throw fail;
      const ok = await verifySignature(
        await getPublicKeyFromAddress(wallet as Address), sig as SignatureBytes, new TextEncoder().encode(LOGIN_PREFIX + row.nonce),
      );
      if (!ok) throw fail;
      return issue(wallet);
    },

    walletOf(req) {
      const h = req.headers.authorization;
      if (!h) return null;
      const m = /^Bearer\s+(\S+)$/i.exec(h);
      const w = m ? check(m[1]) : null;
      if (!w) throw new ApiError(401, "AUTH_REQUIRED", "본인 확인 표가 없거나 기한이 지났습니다. 지갑으로 다시 본인 확인을 하세요.");
      requestWallet.set(req, w);
      return w;
    },

    requireWallet(req) {
      const w = auth.walletOf(req);
      if (!w) throw new ApiError(401, "AUTH_REQUIRED", "지갑으로 본인 확인을 먼저 하세요.");
      return w;
    },
  };
  return auth;
}

export function registerAuthRoutes(app: FastifyInstance, auth: Auth) {
  app.post("/api/auth/challenge", async (req) => {
    const body = (req.body ?? {}) as { wallet?: unknown };
    return { message: auth.challenge(String(body.wallet ?? "")) };
  });
  app.post("/api/auth/verify", async (req) => {
    const body = (req.body ?? {}) as { wallet?: unknown; signature?: unknown };
    return auth.verify(String(body.wallet ?? ""), body.signature);
  });
}
