// 7-1번 탭 8.3절 API-02 GET /api/assets, API-03 GET /api/assets/{주소} (5번 탭 2.2·2.3절, 3.4절).
// 응답은 판정기(@ppr/judge의 loadJudgeInput → judgeAsset)의 결과 그대로다. 서버는 계산식을 따로 갖지 않는다(CLAUDE.md 4절).
// API-03은 판정기 출력 뒤에 intro(14.2절)를 붙일 뿐이라, intro를 빼면 브라우저의 "다시 계산"과 글자 단위로 같다(TC-JDG-10).
// 조회 결과의 임시 저장은 메모리에 10초 (8.1절, 5번 탭 2.3절). 소개(intro)는 체인 자료가 아니라 임시 저장하지 않고 늘 새로 읽는다.
import type { FastifyInstance } from "fastify";
import { getBase58Decoder, isAddress, type Address, type Base58EncodedBytes, type Rpc, type SolanaRpcApi } from "@solana/kit";
import { judgeAsset, loadConfig, loadJudgeInput, type JudgeResult } from "@ppr/judge";
import { ASSET_ID_HASH_OFFSET, ASSET_SIZE, assetPda, decodeAsset, fromHex, type ConfigAccount } from "@ppr/core";
import { ApiError } from "./errors";
import { now } from "./clock";
import type { Auth } from "./auth";
import type { Db } from "./db";
import { introView } from "./intros";

/** 체인 읽기. 시험에서는 가짜로 바꿔 끼움 */
export interface AssetReader {
  /** 자산 계정의 보유자. 등록부의 자산 계정이 아니면 null */
  holderOf(asset: string): Promise<string | null>;
  /** 판정기를 돌린 결과와 보유자. 자산이 없으면 null. closed=false면 닫힌 기록 찾기(7-1번 탭 6.5절)의 주기별 조회를 하지 않음 */
  judge(asset: string, opts?: { closed?: boolean }): Promise<{ result: JudgeResult; holder: string } | null>;
  /** 조건(자산 종류, 식별값 해시)에 맞는 자산 주소들. 주소 순 */
  find(filter: { type?: number; idHash?: Uint8Array }): Promise<string[]>;
  /** 설정 계정의 관리 열쇠 (POST /api/issuers의 확인) */
  admin(): Promise<string>;
}

const COMMITMENT = "confirmed" as const;
/** 자산 계정 안에서 자산 종류(1바이트)의 자리: 식별값 해시 바로 앞 (8 + 32). 7-1번 탭 4.1절 */
const ASSET_TYPE_OFFSET = ASSET_ID_HASH_OFFSET - 1;
const b58 = getBase58Decoder();

/** 실제 체인을 읽는 AssetReader. 계정 해석은 core, 판정 입력 모으기는 judge의 함수만 쓴다 */
export function chainReader(rpc: Rpc<SolanaRpcApi>, programId: Address): AssetReader {
  let config: ConfigAccount | undefined;
  const cfg = async () => (config ??= await loadConfig(rpc, programId));

  const reader: AssetReader = {
    async holderOf(asset) {
      if (!isAddress(asset)) return null;
      const r = await rpc.getAccountInfo(asset, { encoding: "base64", commitment: COMMITMENT }).send();
      if (!r.value || r.value.owner !== programId) return null;
      let a;
      try {
        a = decodeAsset(new Uint8Array(Buffer.from(r.value.data[0], "base64")));
      } catch {
        return null; // 등록부의 다른 계정(설정, 서명자 정보)
      }
      if ((await assetPda(programId, a.holder, a.idHash)) !== asset) return null;
      return a.holder;
    },
    async judge(asset, opts = {}) {
      const holder = await reader.holderOf(asset);
      if (!holder) return null;
      const input = await loadJudgeInput(rpc, { programId, asset: asset as Address, config: await cfg(), closed: opts.closed });
      return { result: judgeAsset(input), holder };
    },
    async find(f) {
      type Filter = { dataSize: bigint } | { memcmp: { offset: bigint; bytes: Base58EncodedBytes; encoding: "base58" } };
      const filters: Filter[] = [{ dataSize: BigInt(ASSET_SIZE) }];
      if (f.type !== undefined)
        filters.push({ memcmp: { offset: BigInt(ASSET_TYPE_OFFSET), bytes: b58.decode(Uint8Array.of(f.type)) as Base58EncodedBytes, encoding: "base58" } });
      if (f.idHash)
        filters.push({ memcmp: { offset: BigInt(ASSET_ID_HASH_OFFSET), bytes: b58.decode(f.idHash) as Base58EncodedBytes, encoding: "base58" } });
      const res = await rpc.getProgramAccounts(programId, {
        commitment: COMMITMENT, encoding: "base64", dataSlice: { offset: 0, length: 0 }, filters,
      }).send();
      return res.map((r) => r.pubkey as string).sort();
    },
    async admin() {
      return (await cfg()).admin;
    },
  };
  return reader;
}

const CACHE_SEC = 10;

interface Cached<T> { at: number; value: T }

/** 10초짜리 임시 저장 (8.1절). 시각은 clock.ts의 now()로 잼 */
class TtlCache<T> {
  private m = new Map<string, Cached<T>>();
  async get(key: string, load: () => Promise<T>): Promise<T> {
    const t = now();
    const c = this.m.get(key);
    if (c && t - c.at < CACHE_SEC) return c.value;
    const value = await load();
    this.m.set(key, { at: t, value });
    if (this.m.size > 1000) for (const [k, v] of this.m) if (t - v.at >= CACHE_SEC) this.m.delete(k);
    return value;
  }
}

/** API-02 한 줄: 판정기 결과에서 목록에 필요한 칸만 판정기의 값·순서 그대로 (실적 기간 = registeredAt~computedAt, 항목별 기록 수·최근 기록 시각 = items, 중복 = duplicates) */
function listRow(r: JudgeResult) {
  return { asset: r.asset, assetType: r.assetType, registeredAt: r.registeredAt, computedAt: r.computedAt, slot: r.slot, duplicates: r.duplicates, items: r.items };
}

export function registerAssetRoutes(app: FastifyInstance, ctx: { reader: AssetReader; db: Db; auth: Auth }) {
  const detailCache = new TtlCache<{ result: JudgeResult; holder: string } | null>();
  const listCache = new TtlCache<ReturnType<typeof listRow>[]>();

  // API-02 ① type과 idHash로 등록부 계정을 걸러 읽기 ② 자산마다 judgeAsset (목록에서는 닫힌 기록 찾기를 하지 않음, 7-1번 탭 6.5절)
  app.get("/api/assets", async (req) => {
    const q = req.query as { type?: string; idHash?: string };
    let type: number | undefined;
    let idHash: Uint8Array | undefined;
    if (q.type !== undefined) {
      if (!/^\d{1,3}$/.test(q.type) || Number(q.type) < 1 || Number(q.type) > 255)
        throw new ApiError(400, "BAD_QUERY", "type은 자산 종류 번호(1~255)여야 합니다.");
      type = Number(q.type);
    }
    if (q.idHash !== undefined) {
      // 주소 줄에 넣는 해시는 16진수 소문자 64자 (5번 탭 2.1절)
      if (!/^[0-9a-f]{64}$/.test(q.idHash)) throw new ApiError(400, "BAD_QUERY", "idHash는 16진수 소문자 64자여야 합니다.");
      idHash = fromHex(q.idHash);
    }
    const rows = await listCache.get(`${type ?? ""}:${q.idHash ?? ""}`, async () => {
      const assets = await ctx.reader.find({ type, idHash });
      const out: ReturnType<typeof listRow>[] = [];
      for (const a of assets) {
        const j = await ctx.reader.judge(a, { closed: false });
        if (j) out.push(listRow(j.result));
      }
      return out;
    });
    return { assets: rows.map((r) => ({ ...r, intro: introView(ctx.db, r.asset, null).intro })) };
  });

  // API-03 ① 10초 안의 임시 저장 ② load로 읽고 judgeAsset ③ 5번 탭 3.4절의 형식 + intro (보유자가 표와 함께 부르면 비공개 소개와 introPublic)
  app.get("/api/assets/:asset", async (req, reply) => {
    const { asset } = req.params as { asset: string };
    const wallet = ctx.auth.walletOf(req); // 표는 있어도 되고 없어도 됨
    const j = isAddress(asset) ? await detailCache.get(asset, () => ctx.reader.judge(asset)) : null;
    if (!j) throw new ApiError(404, "NOT_FOUND", "그 주소의 자산이 체인에 없습니다.");
    const intro = introView(ctx.db, asset, wallet !== null && wallet === j.holder ? wallet : null);
    // 판정기 출력의 글자를 그대로 두고 맨 끝에 intro를 붙인다 (열쇠 순서를 고정, TC-JDG-10)
    reply.header("content-type", "application/json; charset=utf-8");
    return JSON.stringify({ ...j.result, ...intro });
  });
}
