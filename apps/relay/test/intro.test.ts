/**
 * 공개 소개 API-10(PUT /api/assets/:address/intro)과 API-02·03의 소개(P4 Task 5, W16-1, TC-CON-03).
 * 가짜 rpc(설정·시계·자산·서명자 정보 계정)와 주입한 시계로 돌린다. 로그인은 실제 열쇠로 서명한다.
 * P4-09: API-03 = 판정 글(intro null, 임시 저장)에 소개를 합침. P4-10: 소개 0~500자(코드 포인트), 빈 글·비공개면 null.
 * PF4-6: 길이 초과는 INTRO_TOO_LONG(400). PF4-9: 선택 로그인(optionalWallet)은 401을 던지지 않음, 쓰기는 지갑별 분당 30.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { generateKeyPair, getAddressDecoder, getAddressFromPublicKey, getBase58Encoder, signBytes, type Address } from '@solana/kit';
import {
  REGISTRY_PROGRAM_ADDRESS, config2Pda as configPda, getAssetV2Encoder, getConfigV2Encoder, getIssuerV2Encoder, issuer2Pda as issuerPda,
} from '@ppr/registry-client';
import { INTRO_MAX } from '@ppr/core';
import { toCanonicalJson, type JudgeResultV2 as JudgeResult } from '@ppr/judge';
import type { FastifyInstance } from 'fastify';
import { buildServer } from '../src/server';
import { openDb, type Db } from '../src/db';
import { INTRO_CODES, INTRO_PER_WALLET_PER_MIN, introRatePerMinFromEnv } from '../src/intros';

const PROGRAM = REGISTRY_PROGRAM_ADDRESS;
const addr = (n: number): Address => getAddressDecoder().decode(new Uint8Array(32).fill(n));
const CLOCK = 'SysvarC1ock11111111111111111111111111111111' as Address;
const T0 = 1_796_187_785;
let t = T0;

type Wallet = { address: Address; sign: (m: string) => Promise<string> };
async function newWallet(): Promise<Wallet> {
  const kp = await generateKeyPair();
  const address = await getAddressFromPublicKey(kp.publicKey);
  return { address, sign: async (m) => Buffer.from(await signBytes(kp.privateKey, new TextEncoder().encode(m))).toString('base64') };
}

type Acct = { address: Address; owner: Address; data: Uint8Array };
type F = { dataSize?: bigint; memcmp?: { offset: bigint; bytes: string } };
/** 걸러 읽기 조건(dataSize, memcmp base58)을 흉내 냄 */
const matches = (data: Uint8Array, filters: F[]) => filters.every((f) => {
  if (f.dataSize !== undefined) return BigInt(data.length) === f.dataSize;
  const want = new Uint8Array(getBase58Encoder().encode(f.memcmp!.bytes));
  return want.every((v, i) => data[Number(f.memcmp!.offset) + i] === v);
});
const ASSET = addr(21);
const assetData = (holder: Address) => new Uint8Array(getAssetV2Encoder().encode({ holder, assetType: 1, idHash: new Uint8Array(32).fill(9), registeredAt: 1000n }));
const issuerData = (revokedAt: bigint) => new Uint8Array(getIssuerV2Encoder().encode({
  signer: '11111111111111111111111111111111' as Address, kind: 6, nameHash: new Uint8Array(32), registeredAt: 1n, revokedAt, revokeReason: revokedAt ? 1 : 0, reserved: new Uint8Array(64),
}));

async function fakeChain(holder: Address, issuers: Map<Address, bigint>) {
  const clockBytes = new Uint8Array(40);
  new DataView(clockBytes.buffer).setBigUint64(0, 77n, true);
  new DataView(clockBytes.buffer).setBigInt64(32, 5000n, true);
  const all: Acct[] = [
    { address: await configPda(), owner: PROGRAM, data: new Uint8Array(getConfigV2Encoder().encode({ admin: addr(7), pendingAdmin: addr(0), credential: addr(1), schema: addr(11) })) },
    { address: CLOCK, owner: addr(99), data: clockBytes },
    { address: ASSET, owner: PROGRAM, data: assetData(holder) },
  ];
  for (const [who, revokedAt] of issuers) all.push({ address: await issuerPda(who), owner: PROGRAM, data: issuerData(revokedAt) });
  const wire = (a: Acct) => ({ lamports: 1n, owner: a.owner, executable: false, space: BigInt(a.data.length), rentEpoch: 0n, data: [Buffer.from(a.data).toString('base64'), 'base64'] as const });
  const state = { failRead: false };
  const rpc = {
    getAccountInfo: (a: Address) => ({
      send: async () => {
        if (state.failRead) throw new Error('접속 끊김 secret-host');
        const x = all.find((y) => y.address === a);
        return { context: { slot: 0n }, value: x ? wire(x) : null };
      },
    }),
    getProgramAccounts: (program: Address, cfg: { filters: F[] }) => ({
      send: async () => all.filter((a) => a.owner === program && matches(a.data, cfg.filters)).map((a) => ({ pubkey: a.address, account: wire(a) })),
    }),
    getBlockTime: () => ({ send: async () => null }),
  };
  return { rpc, state };
}

let db: Db, app: FastifyInstance, logs: string[], holder: Wallet, other: Wallet;
let chain: Awaited<ReturnType<typeof fakeChain>>;

function makeServer(opts: { introRatePerMin?: number; rpc?: unknown } = {}) {
  return buildServer({
    db, rpc: (opts.rpc === undefined ? chain.rpc : opts.rpc) as never, feePayer: null, addresses: { program: PROGRAM }, clock: { now: () => t },
    siteOrigin: 'http://localhost', log: (m) => logs.push(m), introRatePerMin: opts.introRatePerMin,
  });
}
async function login(a: FastifyInstance, w: Wallet): Promise<string> {
  const { message } = (await a.inject({ method: 'POST', url: '/api/auth/challenge', payload: { wallet: w.address } })).json();
  const r = await a.inject({ method: 'POST', url: '/api/auth/verify', payload: { wallet: w.address, signature: await w.sign(message) } });
  return r.json().token;
}
const bearer = (tok: string) => ({ authorization: `Bearer ${tok}` });
const put = (tok: string | null, payload: unknown, asset: string = ASSET, a: FastifyInstance = app) =>
  a.inject({ method: 'PUT', url: `/api/assets/${asset}/intro`, payload: payload as never, headers: tok ? bearer(tok) : {} });
const detail = (tok?: string | null, a: FastifyInstance = app) => a.inject({ method: 'GET', url: `/api/assets/${ASSET}`, headers: tok ? bearer(tok) : {} });
const listRows = async (a: FastifyInstance = app) => (await a.inject({ method: 'GET', url: '/api/assets' })).json() as { asset: string; intro: string | null }[];

beforeEach(async () => {
  t = T0;
  logs = [];
  db = openDb(':memory:');
  [holder, other] = await Promise.all([newWallet(), newWallet()]);
  chain = await fakeChain(holder.address, new Map([[holder.address, 0n], [other.address, 0n]]));
  app = makeServer();
});

describe('API-10 쓰기(PUT /api/assets/:address/intro)', () => {
  it('표 없이 → 401 UNAUTHORIZED', async () => {
    const r = await put(null, { intro: '소개', isPublic: true });
    expect(r.statusCode).toBe(401);
    expect(r.json().code).toBe('UNAUTHORIZED');
  });

  it('보유자가 아닌 표 → 403 NOT_HOLDER(보유자는 체인에서 읽음), 표에 아무것도 쓰지 않음', async () => {
    const r = await put(await login(app, other), { intro: '남의 소개', isPublic: true });
    expect(r.statusCode).toBe(403);
    expect(r.json().code).toBe('NOT_HOLDER');
    expect(db.prepare('SELECT count(*) c FROM asset_intros').get()).toEqual({ c: 0 });
  });

  it('본문의 owner·holder 같은 칸은 보지 않음(체인의 보유자만)', async () => {
    const r = await put(await login(app, other), { intro: 'x', isPublic: true, owner: holder.address, holder: other.address });
    expect(r.statusCode).toBe(403);
  });

  it('없는 자산 404 NOT_FOUND, 주소 형식 400 BAD_ADDRESS', async () => {
    const tok = await login(app, holder);
    const nf = await put(tok, { intro: 'x', isPublic: true }, addr(42));
    expect(nf.statusCode).toBe(404);
    expect(nf.json().code).toBe('NOT_FOUND');
    const bad = await put(tok, { intro: 'x', isPublic: true }, 'not-an-address');
    expect(bad.statusCode).toBe(400);
    expect(bad.json().code).toBe('BAD_ADDRESS');
  });

  it('intro가 글이 아니거나 isPublic이 참·거짓이 아니면 400 BAD_REQUEST', async () => {
    const tok = await login(app, holder);
    for (const p of [{ intro: 'x', isPublic: 'yes' }, { intro: 'x' }, { intro: 5, isPublic: true }, { isPublic: true }, {}, null]) {
      const r = await put(tok, p);
      expect(r.statusCode, JSON.stringify(p)).toBe(400);
      expect(r.json().code).toBe('BAD_REQUEST');
    }
  });

  it('501자(코드 포인트) 400 INTRO_TOO_LONG, 500자 200. 이모지는 한 글자(PF4-6)', async () => {
    const tok = await login(app, holder);
    const over = await put(tok, { intro: '가'.repeat(INTRO_MAX + 1), isPublic: true });
    expect(over.statusCode).toBe(400);
    expect(over.json().code).toBe('INTRO_TOO_LONG');
    expect((await put(tok, { intro: '가'.repeat(INTRO_MAX), isPublic: true })).statusCode).toBe(200);
    expect((await put(tok, { intro: '😀'.repeat(INTRO_MAX), isPublic: true })).statusCode).toBe(200);
    expect((await put(tok, { intro: '😀'.repeat(INTRO_MAX + 1), isPublic: true })).json().code).toBe('INTRO_TOO_LONG');
  });

  it('해지된 보유자는 쓸 수 없음(ADR-0004, P3-06): 403 NOT_REGISTERED. 서명자 정보가 없어도 같음', async () => {
    chain = await fakeChain(holder.address, new Map([[holder.address, 5n]]));
    app = makeServer();
    const r = await put(await login(app, holder), { intro: 'x', isPublic: true });
    expect(r.statusCode).toBe(403);
    expect(r.json().code).toBe('NOT_REGISTERED');
    chain = await fakeChain(holder.address, new Map());
    app = makeServer();
    expect((await put(await login(app, holder), { intro: 'x', isPublic: true })).json().code).toBe('NOT_REGISTERED');
    expect(db.prepare('SELECT count(*) c FROM asset_intros').get()).toEqual({ c: 0 });
  });

  it('체인을 읽지 못하면 503 CHAIN_UNAVAILABLE(원인은 서버 기록에만), rpc가 없어도 503', async () => {
    const tok = await login(app, holder);
    chain.state.failRead = true;
    const r = await put(tok, { intro: 'x', isPublic: true });
    expect(r.statusCode).toBe(503);
    expect(r.json().code).toBe('CHAIN_UNAVAILABLE');
    expect(JSON.stringify(r.json())).not.toContain('secret-host');
    const noRpc = makeServer({ rpc: null });
    const r2 = await put(await login(noRpc, holder), { intro: 'x', isPublic: true }, ASSET, noRpc);
    expect(r2.statusCode).toBe(503);
    expect(r2.json().code).toBe('CHAIN_UNAVAILABLE');
  });

  it('지갑별 분당 30건(시험에서 3): 넘으면 429 RATE_LIMITED, 다른 지갑은 받음, 1분 뒤 다시 받음. 표 없는 요청은 한도를 쓰지 않음', async () => {
    expect(INTRO_PER_WALLET_PER_MIN).toBe(30);
    app = makeServer({ introRatePerMin: 3 });
    const tok = await login(app, holder);
    for (let i = 0; i < 3; i++) expect((await put(tok, { intro: `글 ${i}`, isPublic: true })).statusCode).toBe(200);
    await put(null, { intro: 'x', isPublic: true });
    const over = await put(tok, { intro: '넘음', isPublic: true });
    expect(over.statusCode).toBe(429);
    expect(over.json().code).toBe('RATE_LIMITED');
    expect((await put(await login(app, other), { intro: 'x', isPublic: true })).statusCode).toBe(403);
    t += 60;
    expect((await put(await login(app, holder), { intro: '다시', isPublic: true })).statusCode).toBe(200);
  });

  it('INTRO_CODES는 이 길이 내는 code 전부', () => {
    expect([...INTRO_CODES].sort()).toEqual([
      'BAD_ADDRESS', 'BAD_REQUEST', 'CHAIN_UNAVAILABLE', 'INTRO_TOO_LONG', 'NOT_FOUND', 'NOT_HOLDER', 'NOT_REGISTERED', 'RATE_LIMITED', 'UNAUTHORIZED',
    ]);
  });

  it('시험 모드에서만 한도를 바꿈(introRatePerMinFromEnv)', () => {
    expect(introRatePerMinFromEnv({})).toBeUndefined();
    expect(introRatePerMinFromEnv({ PPR_TEST_INTRO_RATE_PER_MIN: '3' })).toBeUndefined();
    expect(introRatePerMinFromEnv({ PPR_TEST: '1', PPR_TEST_INTRO_RATE_PER_MIN: '3' })).toBe(3);
    expect(() => introRatePerMinFromEnv({ PPR_TEST: '1', PPR_TEST_INTRO_RATE_PER_MIN: '0' })).toThrow();
  });
});

describe('API-02·03의 소개(P4-09·P4-10)', () => {
  it('공개로 저장 → API-02 줄의 intro와 API-03의 intro가 글. 비공개 → 둘 다 null. 빈 글 + 공개 → null', async () => {
    const tok = await login(app, holder);
    const saved = await put(tok, { intro: '모의 소개\n둘째 줄', isPublic: true });
    expect(saved.json()).toEqual({ intro: '모의 소개\n둘째 줄', isPublic: true });
    expect((await listRows()).find((r) => r.asset === ASSET)?.intro).toBe('모의 소개\n둘째 줄');
    expect((await detail()).json().intro).toBe('모의 소개\n둘째 줄');
    await put(tok, { intro: '모의 소개\n둘째 줄', isPublic: false });
    expect((await listRows()).find((r) => r.asset === ASSET)?.intro).toBeNull();
    expect((await detail()).json().intro).toBeNull();
    await put(tok, { intro: '', isPublic: true });
    expect((await listRows()).find((r) => r.asset === ASSET)?.intro).toBeNull();
    expect((await detail()).json().intro).toBeNull();
  });

  it('소개는 받은 글자 그대로 저장(HTML 바꾸기·다듬기 없음)', async () => {
    const tok = await login(app, holder);
    const raw = ' <b>그대로</b> & 😀\n  둘째 ';
    await put(tok, { intro: raw, isPublic: true });
    expect((await detail()).json().intro).toBe(raw);
  });

  it('보유자 표로 API-03 → 비공개 글과 introPublic: false(맨 뒤 열쇠). 공개면 introPublic: true', async () => {
    const tok = await login(app, holder);
    await put(tok, { intro: '비공개 글', isPublic: false });
    const mine = await detail(tok);
    expect(mine.statusCode).toBe(200);
    expect(mine.json().intro).toBe('비공개 글');
    expect(mine.json().introPublic).toBe(false);
    expect(Object.keys(mine.json()).slice(-2)).toEqual(['intro', 'introPublic']);
    await put(tok, { intro: '공개 글', isPublic: true });
    expect((await detail(tok)).json()).toMatchObject({ intro: '공개 글', introPublic: true });
  });

  it('최종 검토 CR-4: 소개 줄이 아직 없어도 자산의 보유자 표로 API-03 → intro: null, introPublic: null(맨 뒤 열쇠). 다른 표·표 없음은 introPublic 없음', async () => {
    const tok = await login(app, holder);
    const mine = (await detail(tok)).json();
    expect(mine.intro).toBeNull();
    expect('introPublic' in mine).toBe(true);
    expect(mine.introPublic).toBeNull();
    expect(Object.keys(mine).slice(-2)).toEqual(['intro', 'introPublic']);
    for (const r of [await detail(await login(app, other)), await detail()]) expect('introPublic' in r.json()).toBe(false);
    // 빈 글 + 비공개로 저장하면 introPublic: false
    await put(tok, { intro: '', isPublic: false });
    expect((await detail(tok)).json()).toMatchObject({ intro: null, introPublic: false });
    // 판정기 글과의 바이트 같음(TC-JDG-10): introPublic을 빼고 intro를 null로 두면 표 없이 읽은 글과 같음
    const plain = (await detail()).body;
    const parsed = JSON.parse((await detail(tok)).body) as Record<string, unknown>;
    delete parsed.introPublic;
    expect(JSON.stringify(parsed)).toBe(plain);
  });

  it('다른 표·틀린 표·다른 방식 머리글·표 없음 → 200이고 intro: null, introPublic 없음(401 없음, PF4-9). 만료된 표도 같음', async () => {
    const tok = await login(app, holder);
    await put(tok, { intro: '비공개 글', isPublic: false });
    const otherTok = await login(app, other);
    for (const h of [bearer(otherTok), bearer('틀린표'), { authorization: 'Basic abc' }, {}]) {
      const r = await app.inject({ method: 'GET', url: `/api/assets/${ASSET}`, headers: h });
      expect(r.statusCode).toBe(200);
      const j = r.json();
      expect(j.intro).toBeNull();
      expect('introPublic' in j).toBe(false);
    }
    t += 11 * 60; // 표 만료(10분)
    const r = await detail(tok);
    expect(r.statusCode).toBe(200);
    expect(r.json().intro).toBeNull();
    expect('introPublic' in r.json()).toBe(false);
  });

  it('API-03 글에서 intro·introPublic을 빼면 판정기 결과의 글자와 같다. 임시 저장(10초) 중에 소개를 바꿔도 바로 반영', async () => {
    const plain = (await detail()).body; // 소개 없음
    const tok = await login(app, holder);
    await put(tok, { intro: '바뀐 소개', isPublic: true });
    t += 1; // 10초 안
    const withIntro = (await detail(tok)).body;
    const parsed = JSON.parse(withIntro) as JudgeResult & { introPublic?: boolean };
    expect(parsed.intro).toBe('바뀐 소개');
    delete parsed.introPublic;
    parsed.intro = null;
    expect(JSON.stringify(parsed)).toBe(plain);
    // 판정기가 낸 글자와도 같음(열쇠 순서까지)
    expect(plain).toBe(toCanonicalJson(JSON.parse(plain) as JudgeResult));
  });

  it('서버 기록 함수가 받은 글 어디에도 소개 글이 없다', async () => {
    const tok = await login(app, holder);
    const secret = '비밀스러운 소개 문장 XYZ-9981';
    await put(tok, { intro: secret, isPublic: true });
    await put(tok, { intro: secret.repeat(30), isPublic: true }); // 길이 초과도
    await detail(tok);
    await listRows();
    chain.state.failRead = true;
    await put(tok, { intro: secret, isPublic: true });
    expect(logs.length).toBeGreaterThan(0); // 체인 읽기 실패는 기록됨
    expect(logs.join('\n')).not.toContain('XYZ-9981');
    expect(logs.join('\n')).not.toContain('소개 문장');
  });
});

// 2판 S2: 자산 소개 표(asset_intros)에 이름·지역·종류·"어떻게 돈이 되나요"(AssetMeta)를 더함. 체인에는 올리지 않음.
// API-02·03 글은 1판 모양 그대로 두고(TC-JDG-10, PF-9), 소개 칸은 따로 GET /api/assets/:address/meta와 GET /api/asset-meta로 줌
describe('2판 S2 자산 소개 칸(name·region·category·howItEarns)', () => {
  const meta = { name: '모의 위스키 원액 300캐스크', region: '경남', category: 4, howItEarns: '병에 담아 팔아서 생기는 매출이에요.' };
  const getMeta = (a: FastifyInstance = app) => a.inject({ method: 'GET', url: `/api/assets/${ASSET}/meta` });

  it('표에 칸 넷이 있다(옛 파일을 열어도 칸을 더함)', () => {
    const cols = (db.prepare('PRAGMA table_info(asset_intros)').all() as { name: string }[]).map((c) => c.name);
    expect(cols).toEqual(expect.arrayContaining(['name', 'region', 'category', 'how_it_earns']));
    // 두 번 열어도(칸이 이미 있어도) 실패하지 않음
    expect(() => openDb(':memory:')).not.toThrow();
  });

  it('보유자가 소개와 함께 칸 넷을 저장 → GET meta와 GET /api/asset-meta로 누구에게나(로그인 없이) 보임. API-02 줄 모양은 그대로', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/asset-meta' })).json()).toEqual({ metas: {} });
    const tok = await login(app, holder);
    const r = await put(tok, { intro: '소개', isPublic: true, ...meta });
    expect(r.statusCode).toBe(200);
    const g = await getMeta();
    expect(g.statusCode).toBe(200);
    expect(g.json()).toEqual({ meta });
    expect((await app.inject({ method: 'GET', url: '/api/asset-meta' })).json()).toEqual({ metas: { [ASSET]: meta } });
    const rows = (await app.inject({ method: 'GET', url: '/api/assets' })).json() as Record<string, unknown>[];
    expect('meta' in rows.find((x) => x.asset === ASSET)!).toBe(false);
  });

  it('칸을 보내지 않으면 저장된 칸은 그대로, 소개 줄이 없거나 이름이 없으면 meta: null', async () => {
    expect((await getMeta()).json()).toEqual({ meta: null });
    const tok = await login(app, holder);
    await put(tok, { intro: '소개', isPublic: true });
    expect((await getMeta()).json()).toEqual({ meta: null });
    await put(tok, { intro: '소개', isPublic: true, ...meta });
    await put(tok, { intro: '바뀐 소개', isPublic: false });
    expect((await getMeta()).json()).toEqual({ meta });
    // howItEarns 빈 글은 null
    await put(tok, { intro: '소개', isPublic: true, ...meta, howItEarns: '' });
    expect((await getMeta()).json()).toEqual({ meta: { ...meta, howItEarns: null } });
  });

  it('칸 형식이 틀리면 400 BAD_REQUEST, 아무것도 바꾸지 않음', async () => {
    const tok = await login(app, holder);
    for (const bad of [
      { name: '' }, { name: '가'.repeat(61) }, { name: 5 }, { region: '가'.repeat(21) }, { region: '' }, { category: 0 }, { category: 11 }, { category: 1.5 },
      { category: '4' }, { howItEarns: '가'.repeat(201) }, { howItEarns: 3 },
    ]) {
      const r = await put(tok, { intro: 'x', isPublic: true, ...meta, ...bad });
      expect(r.statusCode, JSON.stringify(bad)).toBe(400);
      expect(r.json().code).toBe('BAD_REQUEST');
    }
    expect(db.prepare('SELECT count(*) c FROM asset_intros').get()).toEqual({ c: 0 });
  });

  it('API-03 글자는 칸을 저장해도 판정기 글자 그대로(meta를 합치지 않음)', async () => {
    const plain = (await detail()).body;
    const tok = await login(app, holder);
    await put(tok, { intro: '', isPublic: true, ...meta });
    expect((await detail()).body).toBe(plain);
  });

  it('GET meta 주소 형식 400 BAD_ADDRESS, 서버 기록에 칸 글자가 없다', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/assets/not-an-address/meta' });
    expect(r.statusCode).toBe(400);
    expect(r.json().code).toBe('BAD_ADDRESS');
    const tok = await login(app, holder);
    await put(tok, { intro: 'x', isPublic: true, ...meta, name: '비밀 이름 QQ-5521' });
    await getMeta();
    expect(logs.join('\n')).not.toContain('QQ-5521');
  });
});
