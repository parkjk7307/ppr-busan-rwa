/**
 * 둘러보기·자산 상세·비교·내 소싱·종 알림의 자료 자리(2판 S2 → 2판 M0에서 실제 API로).
 * - 판정 결과는 중계 서버 API-02(JudgeResultV2[], 등록 순)·API-03(자산 하나)을 그대로 씀. 다만 자산 상세는 그린 뒤 브라우저가
 *   체인에서 직접 판정해(judgeOnChain) 투명성 값(trust·gaps)을 견줌(최종 검토 I-5, asset-view reconcileWithChain).
 * - 자산 소개 칸(이름·지역·"어떻게 돈이 되나요")은 GET /api/asset-meta(모두)·GET /api/assets/:address/meta(하나). 체인에 없는 값.
 *   소개 칸이 없는 자산도 빼지 않음(이름 자리는 줄인 주소, 지역 빈칸, D-M0-6).
 * - 회사 이름은 GET /api/issuers(로그인한 계정 표, 자격 있는 사람만, D-M0-2)의 이름·소금으로 브라우저가 직접 해시해
 *   체인 IssuerV2.name_hash와 맞을 때만 보임(@ppr/core verifyIssuerName, 설계서 5.7절). 받지 못하면 이름 없음.
 * - 서버에 닿지 않으면 목록은 체인에서 직접 2판 판정(listMarketFromChain, 걸러 읽기는 서버와 같은 @ppr/judge assetListFilters, PF-9).
 * 정렬은 화면(market-view sortCards: 최근 올림 순·등록 순)이 함. 기록 수로 정렬하지 않음(CLAUDE.md).
 */
import type { Address } from '@solana/kit';
import { mapLimit } from '@ppr/chain';
import { fromHex, verifyIssuerName } from '@ppr/core';
import { AssetNotFoundError, assetListFilters, listedInMarket, loadAndJudge, type JudgeResultV2, type JudgeRpcV2 } from '@ppr/judge';
import { ApiError, ServerUnreachableError } from './api';
import { readIssuerV2NameHashes, webRpc, type MultiReadRpc } from './chain';
import { WEB_CONFIG } from './config';
import { shortAddr } from './format';
import type { AssetMeta } from './market-view';
import { AccountClient } from './session';

/** 체인 직접 읽기의 동시 수(계획의 공통 규칙 "체인 읽기(브라우저)") */
const READ_CONCURRENCY = 4;

/** fromChain: 서버에 닿지 않아 체인에서 직접 판정한 것(I-5 다시 확인이 필요 없음) */
export type MarketEntry = { result: JudgeResultV2; meta: AssetMeta; fromChain?: true };
/** GET /api/issuers 한 줄(소금은 16진수 64자, 옛 줄은 null) */
export type IssuerNameRow = { pubkey: string; name: string; salt: string | null };
/** 중계 서버 소개 칸 한 줄(apps/relay intros.ts AssetMetaRow) */
type MetaRow = { name: string; region: string; category: number; howItEarns: string | null };

/** 자료를 읽는 곳(시험에서 바꿈) */
export type MarketSource = {
  /** 중계 서버 JSON GET. 404면 null, 닿지 않으면 ServerUnreachableError, 그 밖의 오류 답은 ApiError */
  get<T>(path: string): Promise<T | null>;
  /** GET /api/issuers(로그인한 계정 표로). 로그인하지 않았거나 자격이 없으면 null */
  issuerNames(): Promise<IssuerNameRow[] | null>;
  /** 보유자들의 체인 IssuerV2 name_hash를 한 번에(D-LIVE-36). 등록된 보유자가 아니면 그 자리는 null */
  chainNameHashes(holders: string[]): Promise<Map<string, Uint8Array | null>>;
};

/** 이름 줄의 이름·소금으로 해시한 값이 체인 지문과 같을 때만 그 이름. 줄·소금·체인 지문 중 하나라도 없으면 null */
export function verifiedHolderName(rows: IssuerNameRow[] | null, holder: string, chainHash: Uint8Array | null): string | null {
  const row = rows?.find((r) => r.pubkey === holder);
  if (!row || !row.salt || !chainHash) return null;
  let salt: Uint8Array;
  try { salt = fromHex(row.salt); } catch { return null; }
  return verifyIssuerName(row.name, salt, chainHash) ? row.name.trim() : null;
}

const toMeta = (asset: string, m: MetaRow | null | undefined, holderName: string | null): AssetMeta =>
  m ? { name: m.name, region: m.region, howItEarns: m.howItEarns, holderName } : { name: shortAddr(asset), region: '', howItEarns: null, holderName };

/** 보유자마다 확인된 회사 이름(이름 줄이 있는 보유자만 체인 지문을 읽음, 같은 보유자는 한 번, 체인에는 한 번에 묶어 물음) */
async function holderNames(src: MarketSource, holders: string[]): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  let rows: IssuerNameRow[] | null = null;
  try { rows = await src.issuerNames(); } catch { rows = null; } // 이름은 덤: 못 받으면 이름 없이 보임
  if (!rows || rows.length === 0) return out;
  const want = [...new Set(holders)].filter((h) => rows!.some((r) => r.pubkey === h));
  if (want.length === 0) return out;
  let hashes = new Map<string, Uint8Array | null>();
  try { hashes = await src.chainNameHashes(want); } catch { /* 체인 지문을 못 읽음: 이름 없이 보임 */ }
  for (const h of want) out.set(h, verifiedHolderName(rows, h, hashes.get(h) ?? null));
  return out;
}

/**
 * 체인에서 직접 2판 판정으로 자산 목록(서버가 꺼졌을 때). 걸러 읽기는 중계 서버 API-02와 같은 assetListFilters, 차례도 같은 등록 순.
 * 자산 하나가 실패하면 그 자산만 빼고, 모두 실패하면 첫 오류를 던짐(API-02와 같은 규칙)
 */
export async function listMarketFromChain(rpc: JudgeRpcV2, program: Address, q: { type?: number; idHash?: string } = {}): Promise<JudgeResultV2[]> {
  const filters = assetListFilters({ assetType: q.type, idHash: q.idHash });
  const accts = await rpc.getProgramAccounts(program, { commitment: 'confirmed', encoding: 'base64', dataSlice: { offset: 0, length: 0 }, filters }).send();
  let firstError: unknown = null;
  const rows = await mapLimit(accts.map((x) => x.pubkey), READ_CONCURRENCY, async (asset) => {
    try {
      return await loadAndJudge(rpc, asset, { program });
    } catch (e) {
      firstError ??= e;
      return null;
    }
  });
  if (rows.length > 0 && rows.every((r) => r === null)) throw firstError;
  return rows
    // 해지된 보유자의 자산은 둘러보기 목록에서 뺌(2판 M2 판정, 중계 서버 API-02와 같은 규칙 listedInMarket). 주소로 연 자산 화면은 그대로
    .filter((r): r is JudgeResultV2 => r !== null && listedInMarket(r))
    .sort((a, b) => (a.registeredAt - b.registeredAt) || (a.asset < b.asset ? -1 : a.asset > b.asset ? 1 : 0));
}

/** 둘러보기의 모든 자산(등록 순, 화면이 sortCards로 다시 정렬). 서버에 닿지 않으면 chain으로 직접 판정(소개 칸·회사 이름 없음) */
export async function loadMarket(src: MarketSource, chain?: { rpc: JudgeRpcV2; program: Address }): Promise<MarketEntry[]> {
  let results: JudgeResultV2[];
  let metas: Record<string, MetaRow> = {};
  try {
    const [list, meta] = await Promise.all([src.get<JudgeResultV2[]>('/api/assets'), src.get<{ metas: Record<string, MetaRow> }>('/api/asset-meta')]);
    results = list ?? [];
    metas = meta?.metas ?? {};
  } catch (e) {
    if (!(e instanceof ServerUnreachableError) || !chain) throw e;
    const fromChain = await listMarketFromChain(chain.rpc, chain.program);
    return fromChain.map((r) => ({ result: r, meta: toMeta(r.asset, null, null) }));
  }
  const names = await holderNames(src, results.map((r) => r.holder));
  return results.map((r) => ({ result: r, meta: toMeta(r.asset, metas[r.asset], names.get(r.holder) ?? null) }));
}

/**
 * 자산 하나(API-03 + 소개 칸 + 확인된 회사 이름). 없으면 null.
 * 서버에 닿지 않으면 chain으로 그 자산을 직접 2판 판정(API-03과 같은 loadAndJudge, 소개 칸·회사 이름 없음. 2판 M3, 시연 장면 4)
 */
export async function loadMarketAsset(src: MarketSource, asset: string, chain?: { rpc: JudgeRpcV2; program: Address }): Promise<MarketEntry | null> {
  const path = `/api/assets/${encodeURIComponent(asset)}`;
  let result: JudgeResultV2 | null;
  let meta: { meta: MetaRow | null } | null;
  try {
    [result, meta] = await Promise.all([src.get<JudgeResultV2>(path), src.get<{ meta: MetaRow | null }>(`${path}/meta`)]);
  } catch (e) {
    if (!(e instanceof ServerUnreachableError) || !chain) throw e;
    try {
      const r = await loadAndJudge(chain.rpc, asset as Address, { program: chain.program });
      return { result: r, meta: toMeta(r.asset, null, null), fromChain: true };
    } catch (err) {
      if (err instanceof AssetNotFoundError) return null;
      throw err;
    }
  }
  if (!result) return null;
  const names = await holderNames(src, [result.holder]);
  return { result, meta: toMeta(result.asset, meta?.meta, names.get(result.holder) ?? null) };
}

// ── 화면이 쓰는 기본 자료 자리 ──────────────────────────────────────────────

/** 체인 지문은 바뀌지 않으므로(IssuerV2를 고치는 명령 없음) 찾은 값만 기억 */
const nameHashCache = new Map<string, Uint8Array>();

function webSource(): MarketSource {
  const base = WEB_CONFIG.relayUrl.replace(/\/+$/, '');
  return {
    async get<T>(path: string): Promise<T | null> {
      let res: Response;
      try {
        res = await fetch(`${base}${path}`);
      } catch (e) {
        if (e instanceof TypeError) throw new ServerUnreachableError(e);
        throw e;
      }
      if (res.status === 404) return null;
      if (!res.ok) {
        let code = 'UNKNOWN';
        try { const j = (await res.json()) as { code?: unknown }; if (typeof j?.code === 'string') code = j.code; } catch { /* JSON이 아닌 답 */ }
        throw new ApiError(code, res.status);
      }
      return (await res.json()) as T;
    },
    async issuerNames() {
      // 계정 표(sessionStorage)로만 부름. 로그인하지 않았으면 부르지 않음(익명은 이름·소금을 받지 못함, D-M0-2)
      const client = new AccountClient(WEB_CONFIG.relayUrl);
      if (!client.loggedIn) return null;
      try {
        return await client.request<IssuerNameRow[]>('GET', '/api/issuers');
      } catch (e) {
        if (e instanceof ApiError && (e.status === 401 || e.status === 403)) return null;
        throw e;
      }
    },
    async chainNameHashes(holders) {
      const miss = holders.filter((h) => !nameHashCache.has(h));
      if (miss.length > 0) {
        const read = await readIssuerV2NameHashes(webRpc() as unknown as MultiReadRpc, WEB_CONFIG.addresses, miss as Address[]);
        for (const [h, hash] of read) if (hash) nameHashCache.set(h, hash);
      }
      return new Map(holders.map((h) => [h, nameHashCache.get(h) ?? null] as const));
    },
  };
}

/**
 * 같은 때에 부른 읽기는 하나만 나가게 함(열쇠마다). 끝나면(성공·실패 모두) 잊어서 다음에는 새로 읽음: 답을 오래 쥐고 있지 않음.
 * 둘러보기 화면·종 알림·저장한 자산 서랍이 한 화면에서 함께 목록을 읽기 때문(D-LIVE-36)
 */
export function sharedFlight<T>(read: () => Promise<T>): (key: string) => Promise<T> {
  const flying = new Map<string, Promise<T>>();
  return (key) => {
    const hit = flying.get(key);
    if (hit) return hit;
    const p = read().finally(() => { if (flying.get(key) === p) flying.delete(key); });
    flying.set(key, p);
    return p;
  };
}

const webChain = () => ({ rpc: webRpc() as unknown as JudgeRpcV2, program: WEB_CONFIG.addresses.program });

const marketFlight = sharedFlight(() => loadMarket(webSource(), webChain()));

/** 둘러보기의 모든 자산(차례 없음, 화면이 sortCards로 정렬). 같은 때에 여러 곳이 불러도 한 번만 읽음 */
export function fetchMarket(): Promise<MarketEntry[]> {
  // 회사 이름은 로그인한 계정만 받으므로 로그인 여부가 다르면 답을 나눠 쓰지 않음
  return marketFlight(new AccountClient(WEB_CONFIG.relayUrl).loggedIn ? 'in' : 'out');
}

/** 자산 하나. 없으면 null */
export function fetchMarketAsset(asset: string): Promise<MarketEntry | null> {
  return loadMarketAsset(webSource(), asset, webChain());
}

/**
 * 최종 검토 I-5: 서버 판정과 견줄, 브라우저가 체인에서 직접 한 2판 판정(API-03과 같은 loadAndJudge). 읽지 못하면 null(화면은 서버 값 그대로).
 * 화면을 그린 뒤 따로 부름(자산 상세를 늦추지 않음)
 */
export async function judgeOnChain(asset: string, chain: { rpc: JudgeRpcV2; program: Address } = webChain()): Promise<JudgeResultV2 | null> {
  try {
    return await loadAndJudge(chain.rpc, asset as Address, { program: chain.program });
  } catch {
    return null;
  }
}
