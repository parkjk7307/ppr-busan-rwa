// 7-1번 탭 2.1절 issuers.ts: 보유자 이름.
//   API-09 GET /api/issuers   확인 없음 → issuers 표 전부 (5번 탭 2.2절 "서명자 공개키와 이름의 목록")
//   POST /api/issuers         관리 열쇠의 표가 필요. 받는 것 pubkey, name (7-1번 탭 8.3절 아래, 13.1절 S-04)
// 관리 열쇠는 서버가 갖지 않는다(7-1번 탭 2.2절). "관리 열쇠의 표"인지는 체인의 설정 계정에 적힌 admin과 표의 지갑을 비교해 본다.
// 이름은 누구나 볼 수 있다 (5번 탭 3.6절 "보유자 이름 | 누구나"). 1번 탭과의 어긋남은 점검 보고서 A-8 (보고서에 적음).
// 브라우저는 받은 이름의 해시를 체인의 name_hash와 비교해 같을 때만 이름을 보인다(5번 탭 2.3절). 서버는 이름을 확인하지 않는다.
import type { FastifyInstance } from "fastify";
import { isAddress } from "@solana/kit";
import { ApiError } from "./errors";
import type { Auth } from "./auth";
import type { AssetReader } from "./assets";
import type { Db } from "./db";

export function registerIssuerRoutes(app: FastifyInstance, ctx: { db: Db; auth: Auth; reader: AssetReader }) {
  app.get("/api/issuers", async () => {
    const rows = ctx.db.prepare("SELECT pubkey, name FROM issuers ORDER BY pubkey").all() as { pubkey: string; name: string }[];
    return { issuers: rows };
  });

  app.post("/api/issuers", async (req) => {
    const wallet = ctx.auth.requireWallet(req);
    if (wallet !== (await ctx.reader.admin())) throw new ApiError(403, "NOT_ADMIN", "관리 열쇠로만 할 수 있습니다.");
    const body = (req.body ?? {}) as { pubkey?: unknown; name?: unknown };
    if (typeof body.pubkey !== "string" || !isAddress(body.pubkey) || typeof body.name !== "string" || body.name.trim() === "")
      throw new ApiError(400, "BAD_REQUEST", "pubkey(공개키, base58)와 name(이름)을 보내세요.");
    // 다시 넣으면 바꿈 (5번 탭 3.6절: 잃으면 "운영자가 다시 넣음")
    ctx.db.prepare("INSERT INTO issuers (pubkey, name) VALUES (?, ?) ON CONFLICT(pubkey) DO UPDATE SET name = excluded.name").run(body.pubkey, body.name);
    return { pubkey: body.pubkey, name: body.name };
  });
}
