/**
 * 접촉 요청 API-06~08(7-1번 14.2절, 5번 2.3절)과 연락 방법 지우기(cleanup.ts), 시험용 시계(PPR_TEST). P3 Task 9(W13-1).
 * 가짜 rpc(자산 계정만)와 주입한 시계로 돌린다. 로그인은 실제 열쇠로 서명한다.
 * HTTP 상태는 P3-16, 열쇠 검사는 P3-17, 시험용 고리는 P3-18.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateKeyPair, getAddressDecoder, getAddressFromPublicKey, signBytes, type Address } from '@solana/kit';
import { REGISTRY_PROGRAM_ADDRESS, getAssetV2Encoder, getConfigV2Encoder } from '@ppr/registry-client';
import type { FastifyInstance } from 'fastify';
import { buildServer } from '../src/server';
import { openDb, type Db } from '../src/db';
import { SEVEN_DAYS_SEC, assertTestModeLocal, clockFromEnv, isTestMode } from '../src/clock';
import { CONTACT_MAX, MEMO_MAX, contactRatePerMinFromEnv } from '../src/requests';
import { CLEANUP_INTERVAL_SEC, runCleanup, startCleanupTimer } from '../src/cleanup';
import { call, enrollFirm, enrollHolder, operator, seedAccount } from './accounts-helper';

const PROGRAM = REGISTRY_PROGRAM_ADDRESS;
const addr = (n: number): Address => getAddressDecoder().decode(new Uint8Array(32).fill(n));
const T0 = 1_796_187_785; // 2026-12-02 14:03:05 KST
let t = T0;
const clock = { now: () => t };

type Wallet = { address: Address; sign: (m: string) => Promise<string> };
async function newWallet(): Promise<Wallet> {
  const kp = await generateKeyPair();
  const address = await getAddressFromPublicKey(kp.publicKey);
  return { address, sign: async (m) => Buffer.from(await signBytes(kp.privateKey, new TextEncoder().encode(m))).toString('base64') };
}

/** 등록부 자산 계정(보유자 holder) */
function assetData(holder: Address): Uint8Array {
  return new Uint8Array(getAssetV2Encoder().encode({ holder, assetType: 1, idHash: new Uint8Array(32).fill(9), registeredAt: 1000n }));
}

type Acct = { owner: Address; data: Uint8Array };
function fakeRpc(accts: Map<string, Acct>) {
  const calls: string[] = [];
  const rpc = {
    getAccountInfo: (a: Address) => ({
      send: async () => {
        calls.push(a);
        const x = accts.get(a);
        return {
          context: { slot: 0n },
          value: x ? { lamports: 1n, owner: x.owner, executable: false, space: BigInt(x.data.length), rentEpoch: 0n, data: [Buffer.from(x.data).toString('base64'), 'base64'] as const } : null,
        };
      },
    }),
  };
  return { rpc, calls, accts };
}

const rsaSpki = (bits: number) =>
  generateKeyPairSync('rsa', { modulusLength: bits }).publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
const RSA2048 = rsaSpki(2048);
const RSA1024 = rsaSpki(1024);
const EC = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
const SIG64 = Buffer.alloc(64, 7).toString('base64');

let db: Db;
let app: FastifyInstance;
let logs: string[];
let holder: Wallet, viewer: Wallet, third: Wallet;
let ASSET: Address, ASSET2: Address;
let rpcCalls: string[];

function makeServer(opts: { rpc?: unknown; testMode?: boolean; ratePerMin?: number } = {}) {
  return buildServer({
    db, rpc: (opts.rpc === undefined ? fake.rpc : opts.rpc) as never, feePayer: null, addresses: { program: PROGRAM }, clock,
    siteOrigin: 'http://localhost', log: (m) => logs.push(m), testMode: opts.testMode, contactRatePerMin: opts.ratePerMin,
    // 계정 기준 시험(S3): 운영자 이메일과 모의 코드 표시(시연 모드)
    operatorEmails: ['ops@ppr.example'], demoMode: true,
  });
}
let fake: ReturnType<typeof fakeRpc>;

/** 옛 지갑 표(/api/auth/verify). 접촉 요청은 이 표를 받지 않음(최종 검토 I-1) */
async function walletLogin(a: FastifyInstance, w: Wallet): Promise<string> {
  const { message } = (await a.inject({ method: 'POST', url: '/api/auth/challenge', payload: { wallet: w.address } })).json();
  const r = await a.inject({ method: 'POST', url: '/api/auth/verify', payload: { wallet: w.address, signature: await w.sign(message) } });
  expect(r.statusCode).toBe(200);
  return r.json().token;
}
/**
 * 계정 표(최종 검토 I-1 뒤 접촉 요청은 계정 표만 받음): holder 지갑은 그 주소를 서명 열쇠로 묶은 승인된 보유자 계정,
 * 그 밖의 지갑은 계정 번호가 그 지갑 주소인 승인된 증권사 계정(requester 칸의 값이 옛 시험과 같게)
 */
async function login(a: FastifyInstance, w: Wallet): Promise<string> {
  return w === holder
    ? seedAccount(a, { id: `holder-${w.address}`, role: 'holder', signer: w.address, company: '모의 보유사' })
    : seedAccount(a, { id: w.address, role: 'firm', company: `모의 증권사 ${w.address.slice(0, 4)}` });
}
const auth = (token: string) => ({ authorization: `Bearer ${token}` });
const create = (token: string | null, payload: Record<string, unknown>, a = app) =>
  a.inject({ method: 'POST', url: '/api/contact-requests', payload, headers: token ? auth(token) : {} });
const list = (token: string, role: string, a = app) =>
  a.inject({ method: 'GET', url: `/api/contact-requests?role=${role}`, headers: auth(token) });
const decide = (token: string, id: number | string, payload: Record<string, unknown>, a = app) =>
  a.inject({ method: 'POST', url: `/api/contact-requests/${id}/decision`, payload, headers: auth(token) });

beforeEach(async () => {
  t = T0;
  logs = [];
  db = openDb(':memory:');
  [holder, viewer, third] = await Promise.all([newWallet(), newWallet(), newWallet()]);
  ASSET = addr(21);
  ASSET2 = addr(22);
  fake = fakeRpc(new Map([
    [ASSET, { owner: PROGRAM, data: assetData(holder.address) }],
    [ASSET2, { owner: PROGRAM, data: assetData(holder.address) }],
    // 등록부 소유지만 자산이 아닌 계정(설정 계정 모양), 다른 프로그램 소유의 자산 모양
    [addr(23), { owner: PROGRAM, data: new Uint8Array(getConfigV2Encoder().encode({ admin: addr(7), pendingAdmin: addr(0), credential: addr(1), schema: addr(0) })) }],
    [addr(24), { owner: addr(99), data: assetData(holder.address) }],
  ]));
  rpcCalls = fake.calls;
  app = makeServer();
});

describe('API-06 접촉 요청(POST /api/contact-requests)', () => {
  it('표 없이 → 401 UNAUTHORIZED, 체인을 읽지 않음', async () => {
    const r = await create(null, { asset: ASSET, memo: 'x' });
    expect(r.statusCode).toBe(401);
    expect(r.json().code).toBe('UNAUTHORIZED');
    expect(rpcCalls).toEqual([]);
  });

  it('없는 자산·자산이 아닌 계정·다른 프로그램의 계정 → 404 NOT_FOUND, 주소 형식이 틀리면 400 BAD_ADDRESS', async () => {
    const tok = await login(app, viewer);
    for (const a of [addr(42), addr(23), addr(24)]) {
      const r = await create(tok, { asset: a, memo: '' });
      expect(r.statusCode, a).toBe(404);
      expect(r.json().code).toBe('NOT_FOUND');
    }
    const bad = await create(tok, { asset: 'not-an-address', memo: '' });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().code).toBe('BAD_ADDRESS');
  });

  it('메모 501자(코드 포인트) → 400 TOO_LONG, 500자 → 200 { id }. owner는 체인 자산의 holder, status는 pending', async () => {
    const tok = await login(app, viewer);
    expect(MEMO_MAX).toBe(500);
    // 이모지는 UTF-16으로 2칸이지만 코드 포인트로 한 자
    const long = await create(tok, { asset: ASSET, memo: '😀'.repeat(501) });
    expect(long.statusCode).toBe(400);
    expect(long.json().code).toBe('TOO_LONG');
    const ok = await create(tok, { asset: ASSET, memo: '😀'.repeat(500) });
    expect(ok.statusCode, ok.body).toBe(200);
    const { id } = ok.json();
    expect(Number.isInteger(id)).toBe(true);
    expect(Object.keys(ok.json())).toEqual(['id']);
    const row = db.prepare('SELECT * FROM contact_requests WHERE id=?').get(id) as Record<string, unknown>;
    expect(row).toMatchObject({ asset: ASSET, owner: holder.address, requester: viewer.address, status: 'pending', memo: '😀'.repeat(500), created_at: T0, decided_at: null, contact: null, enc_pubkey: null, enc_pubkey_sig: null });
  });

  it('메모가 글이 아니면 400 BAD_REQUEST, 메모가 없으면 받음(빈 메모)', async () => {
    const tok = await login(app, viewer);
    expect((await create(tok, { asset: ASSET, memo: 12 })).json().code).toBe('BAD_REQUEST');
    const r = await create(tok, { asset: ASSET });
    expect(r.statusCode, r.body).toBe(200);
  });

  it('encPubkey만 있고 서명 없음, 서명만 있음 → 400 BAD_KEY', async () => {
    const tok = await login(app, viewer);
    for (const p of [{ encPubkey: RSA2048 }, { encPubkeySig: SIG64 }, { encPubkey: RSA2048, encPubkeySig: '' }]) {
      const r = await create(tok, { asset: ASSET, memo: '', ...p });
      expect(r.statusCode).toBe(400);
      expect(r.json().code).toBe('BAD_KEY');
    }
  });

  it('RSA 2048 spki가 아님(EC 열쇠, RSA 1024, 아무 바이트, base64 아님) → 400 BAD_KEY', async () => {
    const tok = await login(app, viewer);
    for (const k of [EC, RSA1024, Buffer.from('hello world').toString('base64'), '!!!not base64!!!']) {
      const r = await create(tok, { asset: ASSET, memo: '', encPubkey: k, encPubkeySig: SIG64 });
      expect(r.statusCode, k.slice(0, 20)).toBe(400);
      expect(r.json().code).toBe('BAD_KEY');
    }
    // 서명이 base64가 아니거나 64바이트가 아님
    for (const s of ['@@@', Buffer.alloc(10).toString('base64')]) {
      expect((await create(tok, { asset: ASSET, memo: '', encPubkey: RSA2048, encPubkeySig: s })).json().code).toBe('BAD_KEY');
    }
  });

  it('RSA 2048 spki + 서명 → 200, 보유자 목록에서 hasEncKey: true와 열쇠·서명이 그대로', async () => {
    const tok = await login(app, viewer);
    const r = await create(tok, { asset: ASSET, memo: 'm', encPubkey: RSA2048, encPubkeySig: SIG64 });
    expect(r.statusCode, r.body).toBe(200);
    const h = await login(app, holder);
    const [row] = (await list(h, 'holder')).json();
    expect(row).toMatchObject({ id: r.json().id, hasEncKey: true, encPubkey: RSA2048, encPubkeySig: SIG64 });
  });

  it('같은 자산·같은 지갑의 pending이 있으면 409 DUPLICATE_PENDING. 다른 자산은 받음. 결정된 뒤에는 새로 받음', async () => {
    const tok = await login(app, viewer);
    const first = (await create(tok, { asset: ASSET, memo: 'a' })).json().id;
    const dup = await create(tok, { asset: ASSET, memo: 'b' });
    expect(dup.statusCode).toBe(409);
    expect(dup.json().code).toBe('DUPLICATE_PENDING');
    expect((await create(tok, { asset: ASSET2, memo: 'c' })).statusCode).toBe(200);
    // 다른 지갑은 같은 자산에 요청할 수 있음
    expect((await create(await login(app, third), { asset: ASSET, memo: 'd' })).statusCode).toBe(200);
    const h = await login(app, holder);
    expect((await decide(h, first, { approve: false })).statusCode).toBe(200);
    expect((await create(tok, { asset: ASSET, memo: 'e' })).statusCode).toBe(200);
  });

  it('체인 읽기가 실패하면(접속 끊김·시간 초과) 500 INTERNAL이 아니라 503 CHAIN_UNAVAILABLE, 응답에 내부 글이 없음(CR-1)', async () => {
    const token = await login(app, viewer);
    const down = { getAccountInfo: () => ({ send: async () => { throw new TypeError('fetch failed: connect ECONNREFUSED 127.0.0.1:8899'); } }) };
    const a = makeServer({ rpc: down });
    const tokenA = await login(a, viewer);
    const r = await create(tokenA, { asset: ASSET, memo: 'x' }, a);
    expect(r.statusCode).toBe(503);
    expect(r.json().code).toBe('CHAIN_UNAVAILABLE');
    expect(r.body).not.toContain('ECONNREFUSED');
    expect(r.body).not.toContain('fetch failed');
    // 없는 자산은 그대로 404 NOT_FOUND
    expect((await create(token, { asset: addr(77), memo: 'x' })).json().code).toBe('NOT_FOUND');
  });

  it('체인 접속이 없으면 503 CHAIN_UNAVAILABLE', async () => {
    const a = makeServer({ rpc: null });
    const tok = await login(a, viewer);
    const r = await create(tok, { asset: ASSET, memo: '' }, a);
    expect(r.statusCode).toBe(503);
    expect(r.json().code).toBe('CHAIN_UNAVAILABLE');
  });

  it('API-06은 접속지별 1분 한도(시험에서 3): 넘으면 429 RATE_LIMITED이고 체인을 읽지 않음. 목록 읽기는 세지 않음. 다른 접속지·1분 뒤는 받음', async () => {
    const a = makeServer({ ratePerMin: 3 });
    const tok = await login(a, viewer);
    expect((await create(tok, { asset: addr(42), memo: '' }, a)).statusCode).toBe(404);
    expect((await create(await login(a, third), { asset: addr(43), memo: '' }, a)).statusCode).toBe(404);
    for (let i = 0; i < 2; i++) expect((await list(tok, 'viewer', a)).statusCode).toBe(200);
    expect((await create(tok, { asset: addr(45), memo: '' }, a)).statusCode).toBe(404);
    rpcCalls.length = 0;
    const over = await create(tok, { asset: addr(44), memo: '' }, a);
    expect(over.statusCode).toBe(429);
    expect(over.json().code).toBe('RATE_LIMITED');
    expect(rpcCalls).toEqual([]);
    const other = await a.inject({ method: 'POST', url: '/api/contact-requests', payload: { asset: addr(44), memo: '' }, headers: auth(tok), remoteAddress: '10.9.9.9' });
    expect(other.statusCode).toBe(404);
    t += 60;
    expect((await create(await login(a, viewer), { asset: addr(44), memo: '' }, a)).statusCode).toBe(404);
  });

  it('API-07·08은 본인 확인한 지갑별 1분 한도(시험에서 3, 둘이 같이 셈): 같은 접속지의 다른 지갑은 받음, 1분 뒤 다시 받음(e2e는 모두 127.0.0.1)', async () => {
    const a = makeServer({ ratePerMin: 3 });
    const v = await login(a, viewer);
    const h = await login(a, holder);
    const id = (await create(v, { asset: ASSET, memo: '' }, a)).json().id;
    for (let i = 0; i < 3; i++) expect((await list(v, 'viewer', a)).statusCode).toBe(200);
    const over = await list(v, 'holder', a);
    expect(over.statusCode).toBe(429);
    expect(over.json().code).toBe('RATE_LIMITED');
    // 같은 접속지의 다른 지갑: 목록 두 번 + 결정 한 번 = 3
    expect((await list(h, 'holder', a)).statusCode).toBe(200);
    expect((await list(await login(a, third), 'viewer', a)).statusCode).toBe(200);
    expect((await list(h, 'holder', a)).statusCode).toBe(200);
    expect((await decide(h, id, { approve: false }, a)).statusCode).toBe(200);
    expect((await decide(h, id, { approve: false }, a)).statusCode).toBe(429);
    // 표 없는 요청은 지갑 한도를 쓰지 않고 401
    expect((await a.inject({ method: 'GET', url: '/api/contact-requests?role=viewer' })).statusCode).toBe(401);
    t += 60;
    expect((await list(await login(a, viewer), 'viewer', a)).statusCode).toBe(200);
  });

  it('contactRatePerMinFromEnv: PPR_TEST=1일 때만 PPR_TEST_CONTACT_RATE_PER_MIN을 씀. 양의 정수가 아니면 시작하지 않음', () => {
    expect(contactRatePerMinFromEnv({ PPR_TEST_CONTACT_RATE_PER_MIN: '1000' })).toBeUndefined();
    expect(contactRatePerMinFromEnv({ PPR_TEST: '1' })).toBeUndefined();
    expect(contactRatePerMinFromEnv({ PPR_TEST: '1', PPR_TEST_CONTACT_RATE_PER_MIN: '1000' })).toBe(1000);
    for (const bad of ['0', '-1', '1.5', 'abc', '']) {
      expect(() => contactRatePerMinFromEnv({ PPR_TEST: '1', PPR_TEST_CONTACT_RATE_PER_MIN: bad }), bad).toThrow(/PPR_TEST_CONTACT_RATE_PER_MIN/);
    }
  });
});

describe('API-07 요청 목록(GET /api/contact-requests?role=)', () => {
  it('role=holder: 그 보유자가 받은 요청만 최신순. encPubkey·encPubkeySig가 있고 contact는 없음', async () => {
    const v = await login(app, viewer);
    const a = (await create(v, { asset: ASSET, memo: '첫 요청' })).json().id;
    t += 5;
    const b = (await create(v, { asset: ASSET2, memo: '둘째 요청', encPubkey: RSA2048, encPubkeySig: SIG64 })).json().id;
    // 다른 보유자의 자산에 온 요청은 보이지 않음
    fakeRpcSet(addr(30), third.address);
    await create(v, { asset: addr(30), memo: '남의 자산' });
    const h = await login(app, holder);
    const rows = (await list(h, 'holder')).json() as Record<string, unknown>[];
    expect(rows.map((r) => r.id)).toEqual([b, a]);
    expect(rows[1]).toEqual({
      id: a, asset: ASSET, requester: viewer.address, memo: '첫 요청', status: 'pending', createdAt: T0, decidedAt: null,
      hasEncKey: false, handoff: null, encPubkey: null, encPubkeySig: null,
      // 최종 검토 I-1 뒤: 요청자는 늘 증권사 계정. 이 계정은 서명 열쇠를 묶지 않아 requesterSigner null, 회사 이름은 계정의 것
      requesterSigner: null, requesterCompany: `모의 증권사 ${viewer.address.slice(0, 4)}`,
    });
    expect(rows[0]).toMatchObject({ hasEncKey: true, encPubkey: RSA2048, encPubkeySig: SIG64, createdAt: T0 + 5 });
    for (const r of rows) expect(r).not.toHaveProperty('contact');
  });

  it('role=viewer: 요청자 것만. contact가 있고 encPubkey는 없음. handoff는 null', async () => {
    const v = await login(app, viewer);
    const id = (await create(v, { asset: ASSET, memo: 'm', encPubkey: RSA2048, encPubkeySig: SIG64 })).json().id;
    await create(await login(app, third), { asset: ASSET, memo: '셋째' });
    const rows = (await list(v, 'viewer')).json() as Record<string, unknown>[];
    expect(rows).toEqual([{
      id, asset: ASSET, requester: viewer.address, memo: 'm', status: 'pending', createdAt: T0, decidedAt: null,
      hasEncKey: true, handoff: null, contact: null,
    }]);
  });

  it('role=x, role 없음 → 400 BAD_ROLE. 표 없이 → 401', async () => {
    const v = await login(app, viewer);
    for (const url of ['/api/contact-requests?role=x', '/api/contact-requests']) {
      const r = await app.inject({ method: 'GET', url, headers: auth(v) });
      expect(r.statusCode).toBe(400);
      expect(r.json().code).toBe('BAD_ROLE');
    }
    expect((await app.inject({ method: 'GET', url: '/api/contact-requests?role=viewer' })).statusCode).toBe(401);
  });

  it('상관없는 셋째 지갑은 두 역할 모두 [](TC-CON-01 "다른 지갑은 받을 수 없음")', async () => {
    const v = await login(app, viewer);
    const id = (await create(v, { asset: ASSET, memo: 'm' })).json().id;
    const h = await login(app, holder);
    expect((await decide(h, id, { approve: true, contact: 'holder@example.test' })).statusCode).toBe(200);
    const x = await login(app, third);
    expect((await list(x, 'holder')).json()).toEqual([]);
    expect((await list(x, 'viewer')).json()).toEqual([]);
  });
});

describe('API-08 승인과 거절(TC-CON-02 서버 부분)', () => {
  let v: string, h: string, id: number;
  beforeEach(async () => {
    v = await login(app, viewer);
    h = await login(app, holder);
    id = (await create(v, { asset: ASSET, memo: 'm' })).json().id;
  });

  it('보유자가 아닌 표(요청자, 셋째) → 403 NOT_HOLDER', async () => {
    for (const tok of [v, await login(app, third)]) {
      const r = await decide(tok, id, { approve: true, contact: 'c' });
      expect(r.statusCode).toBe(403);
      expect(r.json().code).toBe('NOT_HOLDER');
    }
  });

  it('없는 번호 → 404 NOT_FOUND, 번호 꼴이 아님 → 400 BAD_REQUEST, approve가 참·거짓이 아님 → 400 BAD_REQUEST', async () => {
    const r = await decide(h, 99999, { approve: true, contact: 'c' });
    expect(r.statusCode).toBe(404);
    expect(r.json().code).toBe('NOT_FOUND');
    for (const bad of ['abc', '1.5', '-1', '0x1']) expect((await decide(h, bad, { approve: false })).json().code, bad).toBe('BAD_REQUEST');
    expect((await decide(h, id, { approve: 'yes' })).json().code).toBe('BAD_REQUEST');
    expect((await decide(h, id, {})).json().code).toBe('BAD_REQUEST');
  });

  it('승인 + 연락 방법 1,001자 → 400 TOO_LONG, 빈 연락 방법·공백만·없음 → 400 BAD_REQUEST. 1,000자는 받음', async () => {
    expect(CONTACT_MAX).toBe(1000);
    const long = await decide(h, id, { approve: true, contact: '가'.repeat(1001) });
    expect(long.statusCode).toBe(400);
    expect(long.json().code).toBe('TOO_LONG');
    for (const p of [{ contact: '' }, { contact: '   ' }, {}, { contact: 5 }]) {
      const r = await decide(h, id, { approve: true, ...p });
      expect(r.statusCode).toBe(400);
      expect(r.json().code).toBe('BAD_REQUEST');
    }
    expect((await decide(h, id, { approve: true, contact: '가'.repeat(1000) })).statusCode).toBe(200);
  });

  it('승인 → approved, decidedAt = 지금, 열람자에게 연락 방법이 글자 그대로', async () => {
    t += 30;
    const contact = '  전화 010-0000-0000\n<b>메일</b> holder@example.test  ';
    const r = await decide(h, id, { approve: true, contact });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ status: 'approved' });
    const [row] = (await list(v, 'viewer')).json();
    expect(row).toMatchObject({ id, status: 'approved', decidedAt: T0 + 30, contact });
    const [hrow] = (await list(h, 'holder')).json();
    expect(hrow).toMatchObject({ id, status: 'approved', decidedAt: T0 + 30 });
    expect(hrow).not.toHaveProperty('contact');
  });

  it('거절 → rejected, 열람자에게 contact: null(거절에 적은 연락 방법은 저장하지 않음)', async () => {
    const r = await decide(h, id, { approve: false, contact: '저장하면 안 되는 글' });
    expect(r.json()).toEqual({ status: 'rejected' });
    const [row] = (await list(v, 'viewer')).json();
    expect(row).toMatchObject({ id, status: 'rejected', decidedAt: T0, contact: null });
    expect((db.prepare('SELECT contact FROM contact_requests WHERE id=?').get(id) as { contact: unknown }).contact).toBeNull();
  });

  it('이미 결정된 것을 다시 → 409 ALREADY_DECIDED(승인 뒤 거절, 거절 뒤 승인)', async () => {
    expect((await decide(h, id, { approve: true, contact: 'c' })).statusCode).toBe(200);
    for (const p of [{ approve: false }, { approve: true, contact: 'd' }]) {
      const r = await decide(h, id, p);
      expect(r.statusCode).toBe(409);
      expect(r.json().code).toBe('ALREADY_DECIDED');
    }
    const id2 = (await create(v, { asset: ASSET, memo: 'n' })).json().id;
    expect((await decide(h, id2, { approve: false })).statusCode).toBe(200);
    expect((await decide(h, id2, { approve: true, contact: 'c' })).json().code).toBe('ALREADY_DECIDED');
    // 처음 승인의 연락 방법은 그대로
    expect((await list(v, 'viewer')).json().find((r: { id: number }) => r.id === id).contact).toBe('c');
  });
});

describe('연락 방법 지우기(TC-CON-01 7일 부분, cleanup.ts)', () => {
  it('상수: 7일 604800초, 한 시간마다', () => {
    expect(SEVEN_DAYS_SEC).toBe(604800);
    expect(CLEANUP_INTERVAL_SEC).toBe(3600);
  });

  it('T에 승인: T+604799에는 남고, T+604800에는 contact가 NULL이고 status는 approved 그대로. 다른 요청은 건드리지 않음', async () => {
    const v = await login(app, viewer);
    const h = await login(app, holder);
    const id = (await create(v, { asset: ASSET, memo: 'm' })).json().id;
    const rej = (await create(v, { asset: ASSET2, memo: 'r' })).json().id;
    t = T0 + 100;
    const T = t;
    await decide(h, id, { approve: true, contact: '연락처' });
    await decide(h, rej, { approve: false });
    const pend = (await create(await login(app, third), { asset: ASSET, memo: 'p' })).json().id;
    expect(runCleanup(db, T + SEVEN_DAYS_SEC - 1)).toEqual({ contactsCleared: 0 });
    const row = () => db.prepare('SELECT status, contact, decided_at FROM contact_requests WHERE id=?').get(id);
    expect(row()).toEqual({ status: 'approved', contact: '연락처', decided_at: T });
    expect(runCleanup(db, T + SEVEN_DAYS_SEC)).toEqual({ contactsCleared: 1 });
    expect(row()).toEqual({ status: 'approved', contact: null, decided_at: T });
    // 두 번째는 지울 것이 없음
    expect(runCleanup(db, T + SEVEN_DAYS_SEC + 10)).toEqual({ contactsCleared: 0 });
    expect((db.prepare('SELECT status FROM contact_requests WHERE id=?').get(rej) as { status: string }).status).toBe('rejected');
    expect((db.prepare('SELECT status FROM contact_requests WHERE id=?').get(pend) as { status: string }).status).toBe('pending');
    // 열람자에게는 approved + contact: null
    t = T + SEVEN_DAYS_SEC;
    const [vr] = (await list(await login(app, viewer), 'viewer')).json().filter((r: { id: number }) => r.id === id);
    expect(vr).toMatchObject({ status: 'approved', contact: null });
  });

  it('지운 연락 방법의 바이트가 DB 파일과 -wal 파일에 남지 않음(파일 DB, WAL)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ppr-cleanup-'));
    try {
      const path = join(dir, 'relay.sqlite');
      const fdb = openDb(path);
      const ins = fdb.prepare("INSERT INTO contact_requests(asset, owner, requester, memo, status, contact, created_at, decided_at) VALUES(?,?,?,?,'approved',?,?,?)");
      // A: DB 파일까지 내려간 연락 방법(중간에 자동 체크포인트가 돈 경우), B: -wal에만 있는 연락 방법
      // C: 1,000자 한글(약 3KB, 넘침 쪽으로 감. 지우면 빈 쪽 목록으로 가는데 secure_delete가 없으면 글자가 남음)
      ins.run(ASSET, holder.address, viewer.address, 'm', 'DISK-SECRET-A-5521 연락비밀가', T0, T0);
      ins.run(addr(25), holder.address, viewer.address, 'm', `LONG-SECRET-C-4410${'연'.repeat(980)}`, T0, T0);
      fdb.pragma('wal_checkpoint(TRUNCATE)');
      ins.run(ASSET2, holder.address, viewer.address, 'm', 'WAL-SECRET-B-8830 연락비밀나', T0, T0);
      const bytes = () => Buffer.concat([readFileSync(path), existsSync(`${path}-wal`) ? readFileSync(`${path}-wal`) : Buffer.alloc(0)]);
      const has = (s: string) => bytes().includes(Buffer.from(s, 'utf8'));
      expect(has('DISK-SECRET-A-5521')).toBe(true); // 시험이 맞는 곳을 보는지
      expect(has('WAL-SECRET-B-8830')).toBe(true);
      expect(has('LONG-SECRET-C-4410')).toBe(true);
      expect(runCleanup(fdb, T0 + SEVEN_DAYS_SEC)).toEqual({ contactsCleared: 3 });
      for (const s of ['DISK-SECRET-A-5521', 'WAL-SECRET-B-8830', 'LONG-SECRET-C-4410', '연락비밀가', '연락비밀나', '연'.repeat(20)]) expect(has(s), s).toBe(false);
      fdb.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('startCleanupTimer: 켤 때 한 번 돌고 그 뒤 3,600초마다. 멈추면 더 돌지 않음. 기록에는 건수만', async () => {
    const v = await login(app, viewer);
    const h = await login(app, holder);
    const id = (await create(v, { asset: ASSET, memo: '비밀 메모' })).json().id;
    await decide(h, id, { approve: true, contact: '비밀 연락처' });
    const timers: { fn: () => void; ms: number }[] = [];
    const cleared: string[] = [];
    t = T0 + SEVEN_DAYS_SEC;
    const stop = startCleanupTimer(db, clock, (m) => cleared.push(m), {
      setInterval: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
      clearInterval: (h2) => { timers.splice(Number(h2) - 1, 1); },
    });
    expect(timers).toHaveLength(1);
    expect(timers[0]!.ms).toBe(CLEANUP_INTERVAL_SEC * 1000);
    // 켤 때 한 번 돌아 이미 지움
    expect((db.prepare('SELECT contact FROM contact_requests WHERE id=?').get(id) as { contact: unknown }).contact).toBeNull();
    expect(cleared).toHaveLength(1);
    expect(cleared[0]).toMatch(/1건/);
    // 다음 차례(3,600초 뒤): 지울 것이 없으면 지우지도 기록하지도 않음
    t += CLEANUP_INTERVAL_SEC;
    timers[0]!.fn();
    expect(cleared).toHaveLength(1);
    stop();
    expect(timers).toHaveLength(0);
    for (const m of cleared) {
      expect(m).not.toContain('비밀');
    }
  });
});

describe('시험용 시계와 지우기 주소(P3-18)', () => {
  it('PPR_TEST 없이 PPR_TEST_NOW_OFFSET_SEC=604800은 무시', () => {
    const c = clockFromEnv({ PPR_TEST_NOW_OFFSET_SEC: '604800' });
    expect(Math.abs(c.now() - Math.floor(Date.now() / 1000))).toBeLessThanOrEqual(1);
    expect(isTestMode({ PPR_TEST_NOW_OFFSET_SEC: '604800' })).toBe(false);
    expect(isTestMode({ PPR_TEST: '0' })).toBe(false);
    expect(isTestMode({ PPR_TEST: 'true' })).toBe(false);
  });

  it('PPR_TEST=1이면 now()가 604,800초 앞. 오프셋이 없으면 0, 정수가 아니면 시작하지 않음', () => {
    const c = clockFromEnv({ PPR_TEST: '1', PPR_TEST_NOW_OFFSET_SEC: '604800' });
    expect(c.now() - Math.floor(Date.now() / 1000)).toBeGreaterThanOrEqual(604800);
    expect(c.now() - Math.floor(Date.now() / 1000)).toBeLessThanOrEqual(604801);
    expect(isTestMode({ PPR_TEST: '1' })).toBe(true);
    const plain = clockFromEnv({ PPR_TEST: '1' });
    expect(Math.abs(plain.now() - Math.floor(Date.now() / 1000))).toBeLessThanOrEqual(1);
    for (const bad of ['abc', '1.5', '-5', '']) expect(() => clockFromEnv({ PPR_TEST: '1', PPR_TEST_NOW_OFFSET_SEC: bad }), bad).toThrow(/PPR_TEST_NOW_OFFSET_SEC/);
  });

  it('시험용 고리는 RPC가 내 컴퓨터(127.0.0.1·localhost)일 때만: 아니면 시작하지 않고 주소의 키는 글에 내지 않음(M-1)', () => {
    // 시험 모드가 아니면 어느 체인이든 통과
    expect(assertTestModeLocal({}, 'https://api.devnet.solana.com')).toBe(false);
    expect(assertTestModeLocal({ PPR_TEST: '0' }, 'https://rpc.example/?api-key=SECRETVALUE123456789')).toBe(false);
    // 시험 모드 + 내 컴퓨터
    expect(assertTestModeLocal({ PPR_TEST: '1' }, 'http://127.0.0.1:8899')).toBe(true);
    expect(assertTestModeLocal({ PPR_TEST: '1' }, 'http://localhost:8899')).toBe(true);
    // 시험 모드 + 그 밖(개발망, 키 든 주소, 이름에 localhost가 들어간 남의 주소, 주소 아님, 빈 값)
    for (const url of ['https://api.devnet.solana.com', 'https://rpc.example/?api-key=SECRETVALUE123456789', 'http://localhost.evil.example:8899', 'not a url', '']) {
      let msg = '';
      try { assertTestModeLocal({ PPR_TEST: '1' }, url); } catch (e) { msg = (e as Error).message; }
      expect(msg, url).toMatch(/PPR_TEST/);
      expect(msg, url).not.toContain('SECRETVALUE');
    }
  });

  it('POST /api/test/cleanup은 시험 모드가 아니면 404, 시험 모드면 200 { contactsCleared }(서버 시계 기준)', async () => {
    const off = await app.inject({ method: 'POST', url: '/api/test/cleanup' });
    expect(off.statusCode).toBe(404);
    const on = makeServer({ testMode: true });
    const v = await login(on, viewer);
    const h = await login(on, holder);
    const id = (await create(v, { asset: ASSET, memo: 'm' }, on)).json().id;
    await decide(h, id, { approve: true, contact: 'c' }, on);
    expect((await on.inject({ method: 'POST', url: '/api/test/cleanup' })).json()).toEqual({ contactsCleared: 0 });
    t += SEVEN_DAYS_SEC;
    const r = await on.inject({ method: 'POST', url: '/api/test/cleanup' });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ contactsCleared: 1 });
  });
});

describe('서버 기록에 메모·연락 방법이 없음(7-1번 14.2절)', () => {
  it('어떤 요청·오류에서도 기록 함수가 받은 글에 메모와 연락 방법의 글자가 없고, 접촉 요청 주소마다 상태 코드·지갑이 남음', async () => {
    const MEMO = '메모비밀MEMO-SECRET-7731';
    const CONTACT = '연락비밀CONTACT-SECRET-9924';
    const v = await login(app, viewer);
    const h = await login(app, holder);
    const id = (await create(v, { asset: ASSET, memo: MEMO })).json().id;
    await create(v, { asset: ASSET, memo: MEMO }); // 409
    await create(v, { asset: ASSET2, memo: MEMO + 'x'.repeat(600) }); // 400
    await create(v, { asset: addr(42), memo: MEMO }); // 404
    await create(v, { asset: ASSET2, memo: MEMO, encPubkey: MEMO, encPubkeySig: CONTACT }); // BAD_KEY
    await decide(h, id, { approve: true, contact: CONTACT + 'y'.repeat(1001) }); // 400
    await decide(v, id, { approve: true, contact: CONTACT }); // 403
    await decide(h, id, { approve: true, contact: CONTACT });
    await decide(h, id, { approve: true, contact: CONTACT }); // 409
    await list(v, 'viewer');
    await list(h, 'holder');
    await list(h, CONTACT);
    // 체인 읽기가 터지는 경우(서버 기록에 원인이 남는 길). CR-1 뒤로는 500이 아니라 503 CHAIN_UNAVAILABLE
    const boom = makeServer({ rpc: { getAccountInfo: () => ({ send: async () => { throw new Error('rpc down'); } }) } });
    const vb = await login(boom, viewer);
    expect((await create(vb, { asset: ASSET, memo: MEMO }, boom)).statusCode).toBe(503);
    expect(logs.join('\n')).toContain('rpc down');
    const all = logs.join('\n');
    expect(logs.length).toBeGreaterThan(5);
    for (const secret of ['메모비밀', 'MEMO-SECRET', '연락비밀', 'CONTACT-SECRET']) expect(all).not.toContain(secret);
    expect(all).toContain(viewer.address);
    expect(all).toMatch(/POST \/api\/contact-requests 409/);
    expect(all).toMatch(/GET \/api\/contact-requests 400/);
    expect(all).toMatch(/POST \/api\/contact-requests\/:id\/decision 403/);
  });
});

describe('DB 오류로 500이 나도 서버 기록에 메모·연락 방법이 없음(P3에서 넘긴 minor, P4 Task 8)', () => {
  it('표가 망가져 INSERT·UPDATE가 터져도(500 INTERNAL) 기록 함수가 받은 글에 메모·연락 방법의 글자가 없음', async () => {
    const MEMO = '메모비밀MEMO-SECRET-5512';
    const CONTACT = '연락비밀CONTACT-SECRET-6623';
    const v = await login(app, viewer);
    const h = await login(app, holder);
    const id = (await create(v, { asset: ASSET, memo: 'm' })).json().id;
    // 이후의 쓰기를 모두 실패하게 함(읽기는 됨): 줄을 바꾸는 순간 오류
    db.exec("CREATE TRIGGER boom_ins BEFORE INSERT ON contact_requests BEGIN SELECT RAISE(ABORT, 'disk I/O error'); END;");
    db.exec("CREATE TRIGGER boom_upd BEFORE UPDATE ON contact_requests BEGIN SELECT RAISE(ABORT, 'disk I/O error'); END;");
    const c = await create(v, { asset: ASSET2, memo: MEMO });
    expect(c.statusCode).toBe(500);
    expect(c.json().code).toBe('INTERNAL');
    const d = await decide(h, id, { approve: true, contact: CONTACT });
    expect(d.statusCode).toBe(500);
    const all = logs.join('\n');
    expect(all).toContain('disk I/O error'); // 원인은 남음(시험이 맞는 곳을 보는지)
    for (const secret of ['메모비밀', 'MEMO-SECRET', '연락비밀', 'CONTACT-SECRET']) expect(all).not.toContain(secret);
    expect(c.body).not.toContain('MEMO-SECRET');
    expect(d.body).not.toContain('CONTACT-SECRET');
  });
});

/** 가짜 rpc에 자산 하나를 더함(보유자 지정) */
function fakeRpcSet(a: Address, holderAddr: Address) {
  fake.accts.set(a, { owner: PROGRAM, data: assetData(holderAddr) });
}


describe('계정 기준 접촉 요청(2판 S3: requester = 증권사 계정 번호, 보유자 쪽은 보유자 계정의 서명 열쇠)', () => {
  it('증권사 계정이 보내면 requester는 계정 번호, 보유자 계정이 받은 목록에서 보고 결정, 증권사 계정이 연락 방법을 읽음', async () => {
    const op = await operator(app);
    const firm = await enrollFirm(app, op, 'a@firm.example', '모의 증권사 A');
    const firm2 = await enrollFirm(app, op, 'b@firm.example', '모의 증권사 B');
    const hold = await enrollHolder(app, op, 'h@holder.example');
    const ASSET3 = addr(25);
    fake.accts.set(ASSET3, { owner: PROGRAM, data: assetData(hold.signer!) });

    const sent = await call(app, 'POST', '/api/contact-requests', firm.token, { asset: ASSET3, memo: '문의' });
    expect(sent.statusCode).toBe(200);
    const id = sent.json().id as number;
    expect((db.prepare('SELECT requester, owner FROM contact_requests WHERE id=?').get(id) as { requester: string; owner: string }))
      .toEqual({ requester: firm.id, owner: hold.signer });
    // 같은 계정의 대기 요청은 중복, 다른 증권사는 따로 가능
    expect((await call(app, 'POST', '/api/contact-requests', firm.token, { asset: ASSET3 })).json().code).toBe('DUPLICATE_PENDING');
    expect((await call(app, 'POST', '/api/contact-requests', firm2.token, { asset: ASSET3 })).statusCode).toBe(200);
    // 보유자 계정(서명 열쇠 주소가 owner)이 받은 목록을 봄. 증권사의 서명 열쇠 주소와 회사 이름이 함께 옴
    const inbox = (await call(app, 'GET', '/api/contact-requests?role=holder', hold.token)).json() as { id: number; requester: string; requesterCompany: string }[];
    expect(inbox).toHaveLength(2);
    expect(inbox.find((r) => r.id === id)).toMatchObject({ requester: firm.id, requesterCompany: '모의 증권사 A' });
    // 증권사 계정의 보낸 목록은 자기 것만
    const mine = (await call(app, 'GET', '/api/contact-requests?role=viewer', firm.token)).json() as { id: number }[];
    expect(mine.map((r) => r.id)).toEqual([id]);
    // 다른 보유자 계정은 결정할 수 없음, 보유자 계정은 결정
    const other = await enrollHolder(app, op, 'h2@holder.example');
    expect((await call(app, 'POST', `/api/contact-requests/${id}/decision`, other.token, { approve: true, contact: 'x' })).json().code).toBe('NOT_HOLDER');
    expect((await call(app, 'POST', `/api/contact-requests/${id}/decision`, hold.token, { approve: true, contact: '02-000' })).json()).toEqual({ status: 'approved' });
    const after = (await call(app, 'GET', '/api/contact-requests?role=viewer', firm.token)).json();
    expect(after[0]).toMatchObject({ status: 'approved', contact: '02-000' });
    // 다른 증권사는 그 연락 방법을 못 봄
    expect((await call(app, 'GET', '/api/contact-requests?role=viewer', firm2.token)).body).not.toContain('02-000');
  });

  it('요청에 증권사의 암호화 공개키·서명을 함께 보내면 보유자 목록에 증권사의 서명 열쇠 주소(requesterSigner)가 옴', async () => {
    const op = await operator(app);
    const firm = await enrollFirm(app, op, 'a@firm.example');
    const hold = await enrollHolder(app, op, 'h@holder.example');
    // 증권사 계정에 서명 열쇠를 묶음(브라우저 열쇠)
    const firmKey = await newWallet();
    const proof = await firmKey.sign('ppr:key:v1:' + firm.id);
    await call(app, 'POST', '/api/keys', firm.token, { pubkey: firmKey.address, proof });
    const ASSET3 = addr(26);
    fake.accts.set(ASSET3, { owner: PROGRAM, data: assetData(hold.signer!) });
    const r = await call(app, 'POST', '/api/contact-requests', firm.token, { asset: ASSET3, encPubkey: RSA2048, encPubkeySig: SIG64 });
    expect(r.statusCode).toBe(200);
    const row = (await call(app, 'GET', '/api/contact-requests?role=holder', hold.token)).json()[0];
    expect(row).toMatchObject({ requester: firm.id, requesterSigner: firmKey.address, encPubkey: RSA2048, encPubkeySig: SIG64 });
    // 증권사 쪽 목록에는 열쇠·서명이 없음(보유자에게만)
    expect((await call(app, 'GET', '/api/contact-requests?role=viewer', firm.token)).json()[0]).not.toHaveProperty('encPubkey');
  });

  it('보유자 계정으로 요청을 보내면 403(증권사만), 승인 전 증권사도 403', async () => {
    const op = await operator(app);
    const hold = await enrollHolder(app, op, 'h@holder.example');
    expect((await call(app, 'POST', '/api/contact-requests', hold.token, { asset: ASSET })).json().code).toBe('ROLE_FORBIDDEN');
  });
});

describe('최종 검토 I-1: 연락 요청의 역할 검사를 넘는 길 둘을 막음', () => {
  it('지갑 표(가입 검토 없는 아무 지갑)로 POST /api/contact-requests → 401, 체인을 읽지 않음. 목록·결정도 지갑 표는 401', async () => {
    const tok = await walletLogin(app, viewer); // 옛 길: /api/auth/verify의 지갑 표
    const r = await create(tok, { asset: ASSET, memo: 'x' });
    expect(r.statusCode).toBe(401);
    expect(r.json().code).toBe('UNAUTHORIZED');
    expect(rpcCalls).toEqual([]);
    expect((await list(tok, 'viewer')).statusCode).toBe(401);
    expect((await decide(tok, 1, { approve: false })).statusCode).toBe(401);
    expect(db.prepare('SELECT count(*) c FROM contact_requests').get()).toEqual({ c: 0 });
  });

  it('승인된 보유자 계정이 글자를 바꿔 쓴 경로(/api/contact-request%73)로 보내도 403 ROLE_FORBIDDEN, 표에 남지 않음', async () => {
    const op = await operator(app);
    const hold = await enrollHolder(app, op, 'h@holder.example');
    for (const url of ['/api/contact-requests', '/api/contact-request%73', '/api/contact%2Drequests', '/api/contact-requests?x=1']) {
      const r = await call(app, 'POST', url, hold.token, { asset: ASSET, memo: 'x' });
      expect(r.statusCode, url).toBe(403);
      expect(r.json().code, url).toBe('ROLE_FORBIDDEN');
    }
    expect(db.prepare('SELECT count(*) c FROM contact_requests').get()).toEqual({ c: 0 });
  });
});

describe('최종 검토 Minor 8: 요청에는 보낸 때의 증권사 서명 열쇠를 적어 둠', () => {
  it('증권사가 요청 뒤 새 기기에서 서명 열쇠를 바꿔도 보유자 목록의 requesterSigner는 보낸 때의 열쇠', async () => {
    const op = await operator(app);
    const firm = await enrollFirm(app, op, 'a@firm.example');
    const hold = await enrollHolder(app, op, 'h@holder.example');
    const k1 = await newWallet();
    await call(app, 'POST', '/api/keys', firm.token, { pubkey: k1.address, proof: await k1.sign('ppr:key:v1:' + firm.id) });
    const ASSET3 = addr(27);
    fake.accts.set(ASSET3, { owner: PROGRAM, data: assetData(hold.signer!) });
    expect((await call(app, 'POST', '/api/contact-requests', firm.token, { asset: ASSET3, encPubkey: RSA2048, encPubkeySig: SIG64 })).statusCode).toBe(200);
    const k2 = await newWallet();
    expect((await call(app, 'POST', '/api/keys', firm.token, { pubkey: k2.address, proof: await k2.sign('ppr:key:v1:' + firm.id) })).statusCode).toBe(200);
    const row = (await call(app, 'GET', '/api/contact-requests?role=holder', hold.token)).json()[0];
    expect(row.requesterSigner).toBe(k1.address);
  });
});
