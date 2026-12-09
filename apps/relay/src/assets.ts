/**
 * 조회 API: API-02 자산 목록, API-03 자산 하나(7-1번 8.3절). 값은 모두 @ppr/judge 2판 판정기 결과(JudgeResultV2)이며 서버는 계산을 따로 하지 않는다.
 * API-03 = toCanonicalJson(JudgeResultV2)(+ 소개 합침), API-02 = 자산마다 그 결과의 배열(D-C3-2: 화면의 둘러보기 카드가 필수 문서·문서 요약을 씀).
 * 목록은 등록 시각이 오래된 순이다. "기록 많은 순"으로 정렬하지 않는다(CLAUDE.md).
 */
import type { FastifyInstance } from 'fastify';
import { address, type Address } from '@solana/kit';
import { mapLimit } from '@ppr/chain';
import { AssetNotFoundError, assetListFilters, listedInMarket, loadAndJudge, toCanonicalJson, type JudgeResultV2, type JudgeRpcV2 } from '@ppr/judge';
import { HttpError, optionalWallet } from './auth';
import type { Db } from './db';
import { hasIntroRow, introFor, publicIntro, readAssetHolder } from './intros';
import type { Clock } from './clock';
import { redactText } from './config';
import { Limiter } from './limiter';
import type { ChainConfig } from './chain-config';
import type { RelayRpc } from './relay';

export const ASSET_CACHE_SEC = 10;
/** GET /api/assets*의 접속지별 1분 한도(P2 코드 리뷰 1: 없는 주소로 체인 읽기를 되풀이시키는 일을 줄임) */
export const ASSETS_PER_IP_PER_MIN = 120;
/** "없음" 임시 저장의 최대 개수. 넘으면 만료된 것을 지우고, 그래도 넘으면 모두 지움 */
const NOT_FOUND_MAX = 10_000;
const LIST_CONCURRENCY = 4;
const HEX64 = /^[0-9a-f]{64}$/;

const badQuery = (m: string) => new HttpError(400, 'BAD_QUERY', m);

/**
 * 판정이 뒤로 가지 않게 지킴(live-demo 브랜치, DECISIONS D-LIVE-34, 2026-12-09).
 * 라이브 데모의 개발망 RPC가 뒤처진 노드로 답할 때가 있어 같은 자산의 기록이 덜 읽히거나("Minimum context slot has not been reached"로) 실패함.
 * 공개 장부의 기록은 지워지지 않으므로(등록부에 지우는 명령이 없음) 기록 수가 앞서 읽은 것보다 적으면 잘못 읽은 것으로 봄.
 * - 실패했거나, 0건이거나, 앞서 읽은 것보다 적으면 한 번 더 읽음
 * - 그래도 적거나 실패하면 앞서 읽은 판정 글로 답하고 서버 기록에 남김(앞서 읽은 것이 없으면 읽힌 대로, 실패면 그 오류)
 * - "없는 자산"은 다시 읽지 않고 그대로 던짐
 * 서버가 떠 있는 동안만 기억함. 자산마다 판정 글 하나
 */
export class JudgeGuard {
  private best = new Map<string, { records: number; body: string }>();
  constructor(private log: (m: string) => void) {}
  async read<R extends { records: readonly unknown[] }>(
    asset: string, judge: () => Promise<R>, toBody: (r: R) => string, isNotFound: (e: unknown) => boolean,
  ): Promise<string> {
    const prev = this.best.get(asset);
    let got: R | null = null;
    let error: unknown = null;
    for (let i = 0; i < 2; i++) {
      try {
        const r = await judge();
        if (!got || r.records.length > got.records.length) got = r;
      } catch (e) {
        if (isNotFound(e)) throw e;
        error = e;
      }
      if (got && got.records.length > 0 && (!prev || got.records.length >= prev.records)) break;
    }
    if (!got) {
      if (!prev) throw error;
      this.log(`[assets] ${asset}: 읽지 못해 앞서 읽은 ${prev.records}건으로 답함(${(error as Error)?.message ?? String(error)})`);
      return prev.body;
    }
    if (prev && got.records.length < prev.records) {
      this.log(`[assets] ${asset}: 기록이 ${got.records.length}건만 읽힘. 앞서 읽은 ${prev.records}건으로 답함`);
      return prev.body;
    }
    const body = toBody(got);
    this.best.set(asset, { records: got.records.length, body });
    return body;
  }
}

/**
 * 자산 하나의 조회 임시 저장(10초, 주입한 시계). evict는 API-01 성공 때 그 자산에, clear는 자산 등록 성공 때 부름.
 * "없음"(NOT_FOUND)도 10초 저장해 없는 주소로 체인을 되풀이 읽지 않게 함(P2 코드 리뷰 1).
 */
export class AssetCache {
  private m = new Map<string, { at: number; body: Promise<string> }>();
  private gen = new Map<string, number>();
  private epoch = 0;
  private missing = new Map<string, number>();
  constructor(private clock: Clock, private ttlSec = ASSET_CACHE_SEC) {}
  async get(key: string, compute: () => Promise<string>): Promise<string> {
    const now = this.clock.now();
    const hit = this.m.get(key);
    if (hit && now - hit.at < this.ttlSec) return hit.body;
    const g = this.gen.get(key) ?? 0;
    const ep = this.epoch;
    const body = compute();
    const entry = { at: now, body };
    this.m.set(key, entry);
    try {
      return await body;
    } catch (e) {
      if (this.m.get(key) === entry) this.m.delete(key);
      throw e;
    } finally {
      // 계산하는 동안 evict·clear가 있었으면 그 결과는 저장하지 않음
      if (((this.gen.get(key) ?? 0) !== g || this.epoch !== ep) && this.m.get(key) === entry) this.m.delete(key);
    }
  }
  evict(key: string): void {
    this.m.delete(key);
    this.missing.delete(key);
    this.gen.set(key, (this.gen.get(key) ?? 0) + 1);
  }
  /** 모두 지움(자산 등록 성공 뒤: 같은 식별값의 다른 자산들의 중복 수가 바뀜) */
  clear(): void {
    this.m.clear();
    this.missing.clear();
    this.epoch++;
  }
  isNotFound(key: string): boolean {
    const at = this.missing.get(key);
    if (at === undefined) return false;
    if (this.clock.now() - at < this.ttlSec) return true;
    this.missing.delete(key);
    return false;
  }
  markNotFound(key: string): void {
    const now = this.clock.now();
    if (this.missing.size >= NOT_FOUND_MAX) {
      for (const [k, at] of this.missing) if (now - at >= this.ttlSec) this.missing.delete(k);
      if (this.missing.size >= NOT_FOUND_MAX) this.missing.clear();
    }
    this.missing.set(key, now);
  }
}

/** API-02 차례: 등록 시각 오래된 순, 같으면 주소 순(기록 수와 무관) */
export function sortRows<T extends Pick<JudgeResultV2, 'asset' | 'registeredAt'>>(rows: T[]): T[] {
  return [...rows].sort((a, b) => (a.registeredAt - b.registeredAt) || (a.asset < b.asset ? -1 : a.asset > b.asset ? 1 : 0));
}

export type AssetsDeps = {
  rpc: RelayRpc; clock: Clock; chainConfig: () => Promise<ChainConfig>; cache: AssetCache;
  /** 소개 표(P4-09·10). 없으면 소개는 늘 null */
  db?: Db;
  /** 접속지별 1분 한도. 없으면 ASSETS_PER_IP_PER_MIN */
  ratePerMin?: number;
  /** 서버 기록. 기본은 console.warn */
  log?: (msg: string) => void;
};

const notFound = () => new HttpError(404, 'NOT_FOUND', '그 주소의 자산을 찾지 못했습니다.');

export function registerAssets(app: FastifyInstance, deps: AssetsDeps) {
  const { rpc, chainConfig, cache } = deps;
  const judgeRpc = rpc as unknown as JudgeRpcV2;
  const log = (m: string) => (deps.log ?? ((x: string) => console.warn(x)))(redactText(m));
  const perIp = new Limiter(deps.clock, deps.ratePerMin ?? ASSETS_PER_IP_PER_MIN);
  // 목록과 상세가 같은 한도를 씀. 넘으면 체인을 읽지 않고 429
  const limit = (ip: string) => {
    if (!perIp.allow(`ip:${ip}`)) throw new HttpError(429, 'RATE_LIMITED', '요청이 너무 많습니다. 잠시 뒤에 다시 시도해 주세요.');
  };
  const judge = async (asset: Address) => loadAndJudge(judgeRpc, asset, { program: (await chainConfig()).program });
  /** 자산 하나의 API-03 글자(5번 3.4절). API-02도 같은 임시 저장(10초)을 써서 10초 안에는 다시 판정하지 않음(D-51) */
  const guard = new JudgeGuard(log);
  const detail = (asset: Address) => cache.get(asset, () => guard.read(asset, () => judge(asset), toCanonicalJson, (e) => e instanceof AssetNotFoundError));
  /** 목록에서 앞서 본 자산 주소(전체 / 자산 종류마다). 서버가 떠 있는 동안만 기억함 */
  const known = new Map<string, Set<Address>>();

  app.get('/api/assets', async (req, reply) => {
    limit(req.ip);
    const q = req.query as { type?: unknown; idHash?: unknown };
    let type: number | null = null;
    if (q.type !== undefined) {
      if (typeof q.type !== 'string' || !/^\d{1,3}$/.test(q.type) || Number(q.type) > 255) throw badQuery('type은 0~255 사이의 정수여야 합니다.');
      type = Number(q.type);
    }
    let idHash: string | null = null;
    if (q.idHash !== undefined) {
      if (typeof q.idHash !== 'string' || !HEX64.test(q.idHash)) throw badQuery('idHash는 소문자 16진수 64자여야 합니다.');
      idHash = q.idHash;
    }
    const c = await chainConfig();
    // 걸러 읽기 조건은 화면(서버가 꺼졌을 때)과 같은 @ppr/judge assetListFilters(P3 Task 5 리뷰)
    const filters = assetListFilters({ assetType: type ?? undefined, idHash: idHash ?? undefined });
    const readList = () => judgeRpc.getProgramAccounts(c.program, { commitment: 'confirmed', encoding: 'base64', dataSlice: { offset: 0, length: 0 }, filters }).send();
    // RPC 제공자가 걸러 읽기에 가끔 빈 목록을 돌려줌(라이브 데모의 개발망 RPC, DECISIONS D-LIVE-34). "자산 없음"으로 보이지 않게:
    //  1) 빈 답은 한 번 더 읽어 봄
    //  2) 앞서 본 자산 주소를 기억해 합침. 등록부에 자산 계정을 닫는 명령이 없어 한 번 본 주소는 계속 있음.
    //     정말 없어졌다면 아래 판정에서 빠지고 서버 기록에 남음. 식별값으로 찾는 물음은 기억하지 않음(물음마다 달라 끝없이 늘 수 있음)
    let read = await readList();
    if (read.length === 0) read = await readList();
    let assets = read.map((a) => a.pubkey);
    if (idHash === null) {
      const key = type === null ? 'all' : `type:${type}`;
      const seen = known.get(key) ?? new Set<Address>();
      known.set(key, seen);
      for (const a of assets) seen.add(a);
      if (assets.length < seen.size) log(`[assets] 걸러 읽기가 ${assets.length}건만 옴. 앞서 본 ${seen.size}건으로 답함`);
      assets = [...seen];
    }
    // 자산 하나의 판정이 실패해도 목록 전체를 500으로 만들지 않음: 그 자산은 빼고 서버 기록에 주소를 남김(P2 코드 리뷰 9).
    // 모두 실패하면(체인 접속 문제일 수 있음) 빈 목록으로 답하지 않고 첫 오류를 그대로 던짐
    let firstError: unknown = null;
    const bodies = await mapLimit(assets, LIST_CONCURRENCY, async (asset) => {
      try {
        return await detail(asset);
      } catch (e) {
        firstError ??= e;
        log(`[assets] 목록에서 뺀 자산 ${asset}: ${(e as Error)?.message ?? String(e)}`);
        return null;
      }
    });
    if (bodies.length > 0 && bodies.every((b) => b === null)) throw firstError;
    reply.header('content-type', 'application/json; charset=utf-8');
    // 판정 글은 소개가 null인 채로 임시 저장되고, 자산마다 공개 소개만 합침(P4-10)
    // 해지된 보유자의 자산은 목록에서 뺌(2판 M2 판정 listedInMarket). 식별값으로 찾는 물음(idHash)은 사실 확인이라 그대로 둠
    return JSON.stringify(sortRows(bodies.filter((b): b is string => b !== null).map((b) => JSON.parse(b) as JudgeResultV2)
      .filter((r) => idHash !== null || listedInMarket(r))
      .map((r) => (deps.db ? { ...r, intro: publicIntro(deps.db, r.asset) } : r))));
  });

  app.get('/api/assets/:address', async (req, reply) => {
    limit(req.ip);
    let asset: Address;
    try { asset = address((req.params as { address: string }).address); } catch { throw new HttpError(400, 'BAD_ADDRESS', '자산 주소 형식이 맞지 않습니다.'); }
    // 10초 안에 "없음"이었던 주소는 체인을 다시 읽지 않음(P2 코드 리뷰 1)
    if (cache.isNotFound(asset)) throw notFound();
    let body: string;
    try {
      body = await detail(asset);
    } catch (e) {
      // 7-1번 8.3절 API-03의 거부 code는 NOT_FOUND(D-45 고침, D-51)
      if (e instanceof AssetNotFoundError) {
        cache.markNotFound(asset);
        throw notFound();
      }
      throw e;
    }
    reply.header('content-type', 'application/json; charset=utf-8');
    if (!deps.db) return body;
    // 임시 저장한 판정 글은 그대로 두고 답할 때만 소개를 합침(P4-09). intro는 마지막 열쇠 자리 그대로, 보유자에게만 그 뒤에 introPublic
    const merged = JSON.parse(body) as Record<string, unknown>;
    const wallet = optionalWallet(req);
    // 소개 줄이 없고 표가 있으면 그 지갑이 보유자인지 체인에서 봄(보유자에게만 introPublic: null, 최종 검토 CR-4). 못 읽으면 누구나와 같은 답
    let walletIsHolder = false;
    if (wallet !== null && !hasIntroRow(deps.db, asset)) {
      try {
        walletIsHolder = (await readAssetHolder(rpc, (await chainConfig()).program, asset)) === wallet;
      } catch (e) {
        log(`[assets] 보유자 읽기 실패 ${asset}: ${(e as Error)?.message ?? String(e)}`);
      }
    }
    Object.assign(merged, introFor(deps.db, asset, wallet, walletIsHolder));
    return JSON.stringify(merged);
  });
}
