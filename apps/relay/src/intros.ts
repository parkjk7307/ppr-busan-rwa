/**
 * 공개 소개 API-10(PUT /api/assets/:address/intro)과 API-02·03에 합치는 소개(7-1번 14.2절, P4 Task 5, W16-1).
 * - 소개는 보유자가 쓴 공개 글: 중계 서버 표(asset_intros)에만 두고 체인에 올리지 않음. 서버 기록(log)에는 글도 글자 수도 남기지 않음.
 * - 쓸 수 있는 사람은 그 자산의 체인 보유자(자산 계정의 holder)뿐이고 본문의 어떤 칸도 보지 않음. 해지된 보유자는 쓸 수 없음(ADR-0004, P3-06).
 * - 0~500자(코드 포인트, P4-10). 길이 초과는 INTRO_TOO_LONG(PF4-6). 빈 글이거나 비공개면 API-02·03은 null.
 * - API-03: 판정 글(intro null, 10초 임시 저장)은 그대로 두고 답할 때만 소개를 합침(P4-09). 보유자의 올바른 표가 있으면 비공개 글과
 *   introPublic(맨 뒤 열쇠)도 줌. 소개 줄이 없으면 보유자에게 introPublic: null(최종 검토 CR-4). 표가 없거나 틀리면 401 없이 누구나와 같은 답(optionalWallet, PF4-9).
 * - 쓰기 한도: 지갑별 분당 30(시험 모드에서만 PPR_TEST_INTRO_RATE_PER_MIN으로 바꿈).
 */
import type { FastifyInstance } from 'fastify';
import { address, fetchEncodedAccount, type Address } from '@solana/kit';
import { ASSET_CATEGORY, INTRO_MAX, codePointLength } from '@ppr/core';
// 2판 계정(AssetV2 ["asset2"], IssuerV2 ["issuer2"], Task C3). 아래 코드는 그대로 두려고 1판 이름으로 받음
import {
  ASSET_V2_DISCRIMINATOR as ASSET_DISCRIMINATOR, ASSET_V2_SIZE as ASSET_SIZE, ISSUER_V2_DISCRIMINATOR as ISSUER_DISCRIMINATOR, ISSUER_V2_SIZE,
  decodeAssetV2 as decodeAsset, decodeIssuerV2 as decodeIssuer, issuer2Pda as issuerPda,
} from '@ppr/registry-client';
import { HttpError } from './auth';
import { requireIntroPrincipal } from './accounts';
import { isTestMode, type Clock } from './clock';
import { redactText } from './config';
import type { Db } from './db';
import { Limiter } from './limiter';
import type { RelayRpc } from './relay';

export const INTRO_PER_WALLET_PER_MIN = 30;

/** 시험 모드(PPR_TEST=1)에서만 PPR_TEST_INTRO_RATE_PER_MIN(양의 정수)으로 쓰기 한도를 바꿈. 아니면 undefined(기본값) */
export function introRatePerMinFromEnv(env: NodeJS.ProcessEnv): number | undefined {
  if (!isTestMode(env) || env.PPR_TEST_INTRO_RATE_PER_MIN === undefined) return undefined;
  const raw = env.PPR_TEST_INTRO_RATE_PER_MIN;
  if (!/^[1-9]\d{0,8}$/.test(raw)) throw new Error('PPR_TEST_INTRO_RATE_PER_MIN은 1 이상의 정수여야 합니다.');
  return Number(raw);
}

/** 이 파일이 내는 오류 code(화면 문구 짝은 apps/web lib/errors.ts의 API_CODES·RELAY_CODES) */
export const INTRO_CODES = [
  'UNAUTHORIZED', 'BAD_ADDRESS', 'BAD_REQUEST', 'INTRO_TOO_LONG', 'NOT_HOLDER', 'NOT_REGISTERED', 'NOT_FOUND', 'CHAIN_UNAVAILABLE', 'RATE_LIMITED',
] as const;
type IntroCode = (typeof INTRO_CODES)[number];
const fail = (status: number, code: IntroCode, message: string) => new HttpError(status, code, message);

type IntroRow = { owner: string; intro: string; is_public: number };

/** 모든 사람에게 보이는 소개(공개이고 글이 있을 때). 아니면 null */
export function publicIntro(db: Db, asset: string): string | null {
  const r = db.prepare('SELECT intro, is_public FROM asset_intros WHERE asset=?').get(asset) as Pick<IntroRow, 'intro' | 'is_public'> | undefined;
  return r && r.is_public === 1 && r.intro !== '' ? r.intro : null;
}

/** 그 자산의 소개 줄이 있는가 */
export const hasIntroRow = (db: Db, asset: string): boolean =>
  db.prepare('SELECT 1 FROM asset_intros WHERE asset=?').get(asset) !== undefined;

/**
 * API-03에 합칠 소개(P4-09). 누구에게나 공개 소개, 그 자산 소개의 쓴 지갑(wallet)이 올바른 표로 부르면 비공개 글과 introPublic도.
 * 소개 줄이 아직 없어도 부른 지갑이 자산의 보유자(walletIsHolder, 부르는 쪽이 체인에서 확인)면 introPublic: null(최종 검토 CR-4: 화면이 표가
 * 살아 있는지 따로 묻지 않고 "아직 소개 없음"을 앎). wallet은 optionalWallet의 값(표가 없거나 틀리면 null)
 */
export function introFor(db: Db, asset: string, wallet: string | null, walletIsHolder = false): { intro: string | null; introPublic?: boolean | null } {
  const r = db.prepare('SELECT owner, intro, is_public FROM asset_intros WHERE asset=?').get(asset) as IntroRow | undefined;
  if (!r) return wallet !== null && walletIsHolder ? { intro: null, introPublic: null } : { intro: null };
  if (wallet !== null && r.owner === wallet) return { intro: r.intro === '' ? null : r.intro, introPublic: r.is_public === 1 };
  return { intro: r.is_public === 1 && r.intro !== '' ? r.intro : null };
}

/**
 * 2판 S2: 화면의 자산 소개 칸(AssetMeta). 이름이 있을 때만 있음. 고객사가 쓴 공개 글이라 소개의 공개 여부와 따로 늘 보임(목록의 이름).
 * category는 @ppr/core ASSET_CATEGORY의 번호(화면은 판정 결과의 assetType을 쓰고, 이 칸은 체인 읽기 전 목록 거르기용)
 */
export type AssetMetaRow = { name: string; region: string; category: number; howItEarns: string | null };
export const META_LIMITS = { name: 60, region: 20, howItEarns: 200 } as const;

type MetaCols = { name: string | null; region: string | null; category: number | null; how_it_earns: string | null };

export function assetMeta(db: Db, asset: string): AssetMetaRow | null {
  const r = db.prepare('SELECT name, region, category, how_it_earns FROM asset_intros WHERE asset=?').get(asset) as MetaCols | undefined;
  if (!r || r.name === null || r.region === null || r.category === null) return null;
  return { name: r.name, region: r.region, category: r.category, howItEarns: r.how_it_earns };
}

/** 본문의 칸 넷을 읽음. 하나도 없으면 null(저장된 칸 그대로), 있으면 넷 모두 맞아야 함(아니면 BAD_REQUEST) */
function parseMeta(body: Record<string, unknown>): { name: string; region: string; category: number; howItEarns: string | null } | null {
  const keys = ['name', 'region', 'category', 'howItEarns'] as const;
  if (keys.every((k) => body[k] === undefined)) return null;
  const bad = (m: string) => fail(400, 'BAD_REQUEST', m);
  const text = (v: unknown, max: number, min: number) => typeof v === 'string' && codePointLength(v.trim()) >= min && codePointLength(v) <= max;
  if (!text(body.name, META_LIMITS.name, 1)) throw bad(`자산 이름은 1자 이상 ${META_LIMITS.name}자 이하여야 합니다.`);
  if (!text(body.region, META_LIMITS.region, 1)) throw bad(`지역은 1자 이상 ${META_LIMITS.region}자 이하여야 합니다.`);
  if (typeof body.category !== 'number' || !ASSET_CATEGORY.some((c) => c.code === body.category)) throw bad('자산 종류 번호가 맞지 않습니다.');
  const how = body.howItEarns ?? '';
  if (!text(how, META_LIMITS.howItEarns, 0)) throw bad(`설명은 ${META_LIMITS.howItEarns}자 이하여야 합니다.`);
  return { name: body.name as string, region: body.region as string, category: body.category, howItEarns: (how as string) === '' ? null : (how as string) };
}

export type IntroDeps = {
  db: Db; rpc: RelayRpc | null; program: Address; clock: Clock;
  /** 서버 기록. 기본은 console.log. 소개 글과 글자 수는 남기지 않음 */
  log?: (m: string) => void;
  /** 지갑별 1분 쓰기 한도. 없으면 INTRO_PER_WALLET_PER_MIN(시험에서만 바꿈) */
  ratePerMin?: number;
};

const startsWith = (data: Uint8Array, prefix: Uint8Array) => prefix.every((b, i) => data[i] === b);
const getIssuerSize = () => ISSUER_V2_SIZE;

/** 체인의 자산 계정에서 보유자를 읽음(API-10과 같은 기준). 등록부의 자산이 아니면 null. 읽기 실패는 던짐 */
export async function readAssetHolder(rpc: RelayRpc, program: Address, asset: Address): Promise<Address | null> {
  const acc = await fetchEncodedAccount(rpc, asset, { commitment: 'confirmed' });
  if (!acc.exists || acc.programAddress !== program || acc.data.length !== ASSET_SIZE || !startsWith(acc.data, ASSET_DISCRIMINATOR)) return null;
  return decodeAsset(acc).data.holder;
}

export function registerIntros(app: FastifyInstance, deps: IntroDeps): void {
  const { db, clock, program } = deps;
  const log = (m: string) => (deps.log ?? ((x: string) => console.log(x)))(redactText(m));
  const perWallet = new Limiter(clock, deps.ratePerMin ?? INTRO_PER_WALLET_PER_MIN);
  const unavailable = () => fail(503, 'CHAIN_UNAVAILABLE', '지금 기록 저장소에 연결할 수 없습니다. 잠시 뒤 다시 시도하세요.');

  const read = async (rpc: RelayRpc, key: Address, what: string) => {
    try {
      return await fetchEncodedAccount(rpc, key, { commitment: 'confirmed' });
    } catch (e) {
      log(`[intro] ${what} 읽기 실패 ${key}: ${(e as Error)?.message ?? String(e)}`);
      throw unavailable();
    }
  };

  app.put('/api/assets/:address/intro', async (req) => {
    // 표가 없는 요청은 401이고 한도를 쓰지 않음. 한도는 그 지갑으로 셈
    // 지갑 표 또는 승인된 보유자 계정(열쇠 주소, 2판 M1: 이메일 계정 보유자가 자산 등록 때 소개 칸을 씀). 증권사 계정은 계정 번호라 NOT_HOLDER
    const wallet = requireIntroPrincipal(req) as Address;
    if (!perWallet.allow(`wallet:${wallet}`)) throw fail(429, 'RATE_LIMITED', '요청이 너무 많습니다. 잠시 뒤에 다시 시도해 주세요.');
    let asset: Address;
    try { asset = address((req.params as { address: string }).address); } catch { throw fail(400, 'BAD_ADDRESS', '자산 주소 형식이 맞지 않습니다.'); }
    const body = (req.body ?? {}) as { intro?: unknown; isPublic?: unknown } & Record<string, unknown>;
    if (typeof body.intro !== 'string') throw fail(400, 'BAD_REQUEST', '소개는 글이어야 합니다.');
    if (typeof body.isPublic !== 'boolean') throw fail(400, 'BAD_REQUEST', 'isPublic은 참 또는 거짓이어야 합니다.');
    if (codePointLength(body.intro) > INTRO_MAX) throw fail(400, 'INTRO_TOO_LONG', `소개는 ${INTRO_MAX}자까지 적을 수 있습니다.`);
    const meta = parseMeta(body);
    if (!deps.rpc) throw unavailable();
    // 보유자는 체인의 자산 계정에서 읽음(requests.ts readHolder와 같은 기준)
    const acc = await read(deps.rpc, asset, '자산');
    if (!acc.exists || acc.programAddress !== program || acc.data.length !== ASSET_SIZE || !startsWith(acc.data, ASSET_DISCRIMINATOR)) {
      throw fail(404, 'NOT_FOUND', '그 주소의 자산을 찾지 못했습니다.');
    }
    if (decodeAsset(acc).data.holder !== wallet) throw fail(403, 'NOT_HOLDER', '이 자산의 보유자만 소개를 쓸 수 있습니다.');
    // ADR-0004·P3-06: 서명자 정보(Issuer)가 없거나 해지된 보유자는 쓸 수 없음
    const iss = await read(deps.rpc, await issuerPda(wallet, program), '서명자 정보');
    const active = iss.exists && iss.programAddress === program && iss.data.length >= getIssuerSize() && startsWith(iss.data, ISSUER_DISCRIMINATOR)
      && decodeIssuer(iss).data.revokedAt === 0n;
    if (!active) throw fail(403, 'NOT_REGISTERED', '등록된 보유자만 이용할 수 있습니다.');
    db.prepare(
      'INSERT INTO asset_intros(asset, owner, intro, is_public, updated_at) VALUES(?,?,?,?,?) '
      + 'ON CONFLICT(asset) DO UPDATE SET owner=excluded.owner, intro=excluded.intro, is_public=excluded.is_public, updated_at=excluded.updated_at',
    ).run(asset, wallet, body.intro, body.isPublic ? 1 : 0, clock.now());
    if (meta) {
      db.prepare('UPDATE asset_intros SET name=?, region=?, category=?, how_it_earns=? WHERE asset=?')
        .run(meta.name, meta.region, meta.category, meta.howItEarns, asset);
    }
    return { intro: body.intro, isPublic: body.isPublic };
  });

  // 2판 S2: 자산 소개 칸. 누구나 읽음(로그인 없이). API-03 글자는 판정기 글 그대로 두려고 따로 둠(TC-JDG-10)
  app.get('/api/assets/:address/meta', async (req) => {
    let asset: Address;
    try { asset = address((req.params as { address: string }).address); } catch { throw fail(400, 'BAD_ADDRESS', '자산 주소 형식이 맞지 않습니다.'); }
    return { meta: assetMeta(db, asset) };
  });

  // 2판 S2: 둘러보기용 모든 자산의 소개 칸(이름이 있는 줄만). API-02 줄 모양은 1판 그대로 둠(합친 뒤 M0에서 둘러보기가 이 둘을 합침)
  app.get('/api/asset-meta', async () => {
    const rows = db.prepare('SELECT asset FROM asset_intros WHERE name IS NOT NULL ORDER BY asset').all() as { asset: string }[];
    const metas: Record<string, AssetMetaRow> = {};
    for (const { asset } of rows) {
      const m = assetMeta(db, asset);
      if (m) metas[asset] = m;
    }
    return { metas };
  });
}
