// 7-1번 탭 2.1절 intros.ts: 소개 (API-10, 14.2절·14.5절, 3번 탭 CON-01). 권장(W16)의 서버 부분.
//   PUT /api/assets/{자산 주소}/intro  받는 것 intro, isPublic → 저장된 소개와 공개 여부
// ① 체인에서 자산 계정을 읽어 보유자가 표의 지갑인가 ② intro가 500자 이하인가 ③ asset_intros에 넣거나 고침.
// 소개는 체인에 올리지 않는다. 공개로 둔 소개만 API-02·03의 intro 칸에 들어간다.
import type { FastifyInstance } from "fastify";
import { ApiError, charCount } from "./errors";
import { now } from "./clock";
import type { Auth } from "./auth";
import type { AssetReader } from "./assets";
import type { Db } from "./db";

export const INTRO_MAX = 500;

/**
 * API-02·03 응답의 intro 칸 (14.2절). is_public이 1이면 소개 글, 아니면 null.
 * owner(그 자산의 보유자인 표의 지갑)가 주어지면 비공개 소개도 주고 introPublic을 함께 준다.
 */
export function introView(db: Db, asset: string, owner: string | null): { intro: string | null; introPublic?: boolean } {
  const row = db.prepare("SELECT intro, is_public FROM asset_intros WHERE asset = ?").get(asset) as { intro: string; is_public: number } | undefined;
  if (owner !== null) return { intro: row?.intro ?? null, introPublic: row?.is_public === 1 };
  return { intro: row && row.is_public === 1 ? row.intro : null };
}

export function registerIntroRoutes(app: FastifyInstance, ctx: { db: Db; auth: Auth; reader: AssetReader }) {
  app.put("/api/assets/:asset/intro", async (req) => {
    const wallet = ctx.auth.requireWallet(req);
    const { asset } = req.params as { asset: string };
    const body = (req.body ?? {}) as { intro?: unknown; isPublic?: unknown };
    // ①
    const holder = await ctx.reader.holderOf(asset);
    if (!holder) throw new ApiError(404, "NOT_FOUND", "그 주소의 자산이 체인에 없습니다.");
    if (holder !== wallet) throw new ApiError(403, "NOT_HOLDER", "이 자산의 보유자만 소개를 고칠 수 있습니다.");
    if (typeof body.intro !== "string" || typeof body.isPublic !== "boolean")
      throw new ApiError(400, "BAD_REQUEST", "intro(글자)와 isPublic(참 또는 거짓)을 보내세요.");
    // ②
    if (charCount(body.intro) > INTRO_MAX) throw new ApiError(400, "TOO_LONG", `소개는 ${INTRO_MAX}자까지입니다.`);
    // ③
    ctx.db.prepare(`INSERT INTO asset_intros (asset, owner, intro, is_public, updated_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(asset) DO UPDATE SET owner = excluded.owner, intro = excluded.intro, is_public = excluded.is_public, updated_at = excluded.updated_at`)
      .run(asset, wallet, body.intro, body.isPublic ? 1 : 0, now());
    return { intro: body.intro, isPublic: body.isPublic };
  });
}
