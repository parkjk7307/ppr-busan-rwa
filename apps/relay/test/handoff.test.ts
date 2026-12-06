/**
 * 전달함 API-04·05·11(7-1번 14.2절, 5번 2.3절)과 7일 지우기, 서버 저장물에 평문이 없음(P4 Task 8, W7-2, TC-ENC-05~07의 서버 부분).
 * 가짜 시계, 실제 열쇠로 로그인, 임시 폴더(HANDOFF_DIR). 요청 줄은 표에 바로 넣는다(접촉 요청의 길은 contact.test.ts가 봄).
 * P4-17: 파일 이름은 요청 번호, 권한 0600. P4-18: ①~③은 본문을 읽기 전, 한도 20,971,520바이트(넘으면 413 TOO_LARGE).
 * PF4-2: runCleanup(db, now)의 모양은 그대로이고 전달함은 runHandoffCleanup(db, now, dir).
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { generateKeyPair, getAddressDecoder, getAddressFromPublicKey, signBytes, type Address } from '@solana/kit';
import { HANDOFF_MAX_BYTES, buildBundle } from '@ppr/core';
import { encryptBundle, wrapKey } from '@ppr/crypto';
import type { FastifyInstance } from 'fastify';
import { buildServer } from '../src/server';
import { openDb, type Db } from '../src/db';
import { SEVEN_DAYS_SEC } from '../src/clock';
import { runAllCleanup, runCleanup, runHandoffCleanup, startCleanupTimer, CLEANUP_INTERVAL_SEC } from '../src/cleanup';
import { HANDOFF_CODES, REQUEST_TIMEOUT_MS } from '../src/handoffs';
import { call, enrollFirm, enrollHolder, operator, seedAccount } from './accounts-helper';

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

const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
const SPKI = rsa.publicKey.export({ format: 'der', type: 'spki' });
const SIG64 = Buffer.alloc(64, 7);

let dir: string;
let db: Db;
let app: FastifyInstance;
let logs: string[];
let holder: Wallet, viewer: Wallet, third: Wallet;

function makeServer(opts: { handoffDir?: string | null; ratePerMin?: number; testMode?: boolean; database?: Db } = {}) {
  return buildServer({
    db: opts.database ?? db, rpc: null, feePayer: null, addresses: null, clock, siteOrigin: 'http://localhost',
    log: (m) => logs.push(m), testMode: opts.testMode, contactRatePerMin: opts.ratePerMin,
    operatorEmails: ['ops@ppr.example'], demoMode: true, // 계정 기준 시험(S3)
    handoffDir: opts.handoffDir === null ? undefined : (opts.handoffDir ?? dir),
  });
}

/** 옛 지갑 표(/api/auth/verify). 전달함은 이 표를 받지 않음(최종 검토 I-1) */
async function walletLogin(a: FastifyInstance, w: Wallet): Promise<string> {
  const { message } = (await a.inject({ method: 'POST', url: '/api/auth/challenge', payload: { wallet: w.address } })).json();
  const r = await a.inject({ method: 'POST', url: '/api/auth/verify', payload: { wallet: w.address, signature: await w.sign(message) } });
  expect(r.statusCode).toBe(200);
  return r.json().token;
}
/** 계정 표(I-1 뒤): holder 지갑은 그 주소를 서명 열쇠로 묶은 승인된 보유자 계정, 그 밖은 계정 번호가 그 지갑 주소인 승인된 증권사 계정 */
async function login(a: FastifyInstance, w: Wallet): Promise<string> {
  return w === holder
    ? seedAccount(a, { id: `holder-${w.address}`, role: 'holder', signer: w.address, company: '모의 보유사' })
    : seedAccount(a, { id: w.address, role: 'firm', company: '모의 증권사' });
}
const auth = (token: string | null) => (token ? { authorization: `Bearer ${token}` } : {});

/** 요청 한 줄을 표에 바로 넣음. 보유자 holder, 요청자 viewer */
function insertReq(o: { status?: 'pending' | 'approved' | 'rejected'; encKey?: boolean; owner?: Address; requester?: Address; asset?: Address; database?: Db } = {}): number {
  const status = o.status ?? 'approved';
  const r = (o.database ?? db).prepare(
    'INSERT INTO contact_requests(asset, owner, requester, memo, enc_pubkey, enc_pubkey_sig, status, contact, created_at, decided_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
  ).run(o.asset ?? addr(21), o.owner ?? holder.address, o.requester ?? viewer.address, 'm', o.encKey === false ? null : SPKI,
    o.encKey === false ? null : SIG64, status, status === 'approved' ? 'c' : null, T0, status === 'pending' ? null : T0);
  return Number(r.lastInsertRowid);
}

/** PPR1 머리 + 초기값 12 + 암호화 결과(GCM 꼬리 16 포함). 모양만 맞춘 바이트 */
const blobOf = (size: number, fill?: number) => {
  const b = fill === undefined ? randomBytes(size) : Buffer.alloc(size, fill);
  b.write('PPR1', 0, 'ascii');
  return b;
};
const wrapped = (n = 256) => randomBytes(n).toString('base64');

const put = (token: string | null, id: number | string, body: Buffer | Readable, wk: string | null = wrapped(), extra: Record<string, string> = {}, a = app) =>
  a.inject({
    method: 'PUT', url: `/api/handoffs/${id}`, payload: body,
    headers: { ...auth(token), 'content-type': 'application/octet-stream', ...(wk === null ? {} : { 'x-wrapped-key': wk }), ...extra },
  });
const get = (token: string | null, id: number | string, a = app) => a.inject({ method: 'GET', url: `/api/handoffs/${id}`, headers: auth(token) });
const received = (token: string | null, id: number | string, a = app) => a.inject({ method: 'POST', url: `/api/handoffs/${id}/received`, headers: auth(token) });
const list = (token: string, role: 'holder' | 'viewer', a = app) =>
  a.inject({ method: 'GET', url: `/api/contact-requests?role=${role}`, headers: auth(token) });
const rowOf = (id: number, database = db) =>
  database.prepare('SELECT path, wrapped_key, size, uploaded_at, state FROM handoffs WHERE request_id=?').get(id) as
    { path: string | null; wrapped_key: Buffer | null; size: number; uploaded_at: number; state: string } | undefined;

beforeEach(async () => {
  t = T0;
  logs = [];
  dir = mkdtempSync(join(tmpdir(), 'ppr-handoff-'));
  db = openDb(':memory:');
  [holder, viewer, third] = await Promise.all([newWallet(), newWallet(), newWallet()]);
  app = makeServer();
});
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

describe('API-04 전달함에 올리기(PUT /api/handoffs/:id)', () => {
  it('code 목록(P4-18)', () => {
    expect([...HANDOFF_CODES]).toEqual(['UNAUTHORIZED', 'BAD_REQUEST', 'NOT_FOUND', 'NOT_HOLDER', 'NOT_APPROVED', 'NO_ENC_KEY', 'TOO_LARGE', 'BAD_BLOB', 'NOT_ALLOWED', 'EMPTY', 'RATE_LIMITED']);
    expect(HANDOFF_MAX_BYTES).toBe(20_971_520);
  });

  it('표 없음 → 401 UNAUTHORIZED, 파일 없음', async () => {
    const id = insertReq();
    const r = await put(null, id, blobOf(100));
    expect(r.statusCode).toBe(401);
    expect(r.json().code).toBe('UNAUTHORIZED');
    expect(readdirSync(dir)).toEqual([]);
  });

  it('보유자가 아님(요청자, 상관없는 지갑) → 403 NOT_HOLDER', async () => {
    const id = insertReq();
    for (const w of [viewer, third]) {
      const r = await put(await login(app, w), id, blobOf(100));
      expect(r.statusCode).toBe(403);
      expect(r.json().code).toBe('NOT_HOLDER');
    }
    expect(rowOf(id)).toBeUndefined();
  });

  it('대기 중·거절된 요청 → 409 NOT_APPROVED, 열쇠 없는 승인 요청 → 409 NO_ENC_KEY', async () => {
    const h = await login(app, holder);
    for (const status of ['pending', 'rejected'] as const) {
      const r = await put(h, insertReq({ status, asset: addr(status === 'pending' ? 31 : 32) }), blobOf(100));
      expect(r.statusCode, status).toBe(409);
      expect(r.json().code).toBe('NOT_APPROVED');
    }
    const r = await put(h, insertReq({ encKey: false }), blobOf(100));
    expect(r.statusCode).toBe(409);
    expect(r.json().code).toBe('NO_ENC_KEY');
    expect(readdirSync(dir)).toEqual([]);
  });

  it('없는 번호 → 404 NOT_FOUND, 번호 꼴이 아님 → 400 BAD_REQUEST(경로로 쓰지 않음)', async () => {
    const h = await login(app, holder);
    const r = await put(h, 99999, blobOf(100));
    expect(r.statusCode).toBe(404);
    expect(r.json().code).toBe('NOT_FOUND');
    for (const bad of ['abc', '0', '-1', '1.5', '..%2F..%2Fx', '1%00']) {
      const b = await put(h, bad, blobOf(100));
      expect(b.statusCode, bad).toBe(400);
      expect(b.json().code, bad).toBe('BAD_REQUEST');
    }
    // 경로 꼴이 바뀌어 이 주소에 닿지 않는 것(%2E%2E → ..)은 다른 주소의 답(4xx)이고 파일을 만들지 않음
    const dots = await put(h, '%2E%2E', blobOf(100));
    expect(dots.statusCode).toBeGreaterThanOrEqual(400);
    expect(dots.statusCode).toBeLessThan(500);
    expect(readdirSync(dir)).toEqual([]);
  });

  it('20,971,521바이트 → 413 TOO_LARGE, 파일 없음. 꼭 20,971,520바이트는 받음(한도 경계 두 쪽)', async () => {
    const h = await login(app, holder);
    const id = insertReq();
    const over = await put(h, id, blobOf(HANDOFF_MAX_BYTES + 1, 1));
    expect(over.statusCode).toBe(413);
    expect(over.json().code).toBe('TOO_LARGE');
    expect(readdirSync(dir)).toEqual([]);
    expect(rowOf(id)).toBeUndefined();
    const exact = blobOf(HANDOFF_MAX_BYTES, 2);
    const ok = await put(h, id, exact);
    expect(ok.statusCode, ok.body).toBe(200);
    expect(statSync(join(dir, String(id))).size).toBe(HANDOFF_MAX_BYTES);
    expect(rowOf(id)?.size).toBe(HANDOFF_MAX_BYTES);
  });

  it('길이를 알리지 않고(content-length 없이) 한도를 넘겨 흘려보내도 413 TOO_LARGE이고 파일이 없음(끝없이 받아 두지 않음)', async () => {
    const h = await login(app, holder);
    const id = insertReq();
    const chunk = blobOf(1024 * 1024, 3);
    let sent = 0;
    const stream = new Readable({
      read() {
        if (sent > HANDOFF_MAX_BYTES * 2) { this.push(null); return; }
        sent += chunk.length;
        this.push(chunk);
      },
    });
    const r = await put(h, id, stream);
    expect(r.statusCode).toBe(413);
    expect(r.json().code).toBe('TOO_LARGE');
    expect(readdirSync(dir)).toEqual([]);
    expect(rowOf(id)).toBeUndefined();
  });

  it('content-length가 한도를 넘으면 본문을 읽기 전에 413 TOO_LARGE', async () => {
    const h = await login(app, holder);
    const id = insertReq();
    // 실제로는 몇 바이트만 보내지만 머리글은 한도 + 1: 머리글만 보고 거절
    const r = await app.inject({
      method: 'PUT', url: `/api/handoffs/${id}`, payload: blobOf(64),
      headers: { ...auth(h), 'content-type': 'application/octet-stream', 'x-wrapped-key': wrapped(), 'content-length': String(HANDOFF_MAX_BYTES + 1) },
    });
    expect(r.statusCode).toBe(413);
    expect(r.json().code).toBe('TOO_LARGE');
    expect(readdirSync(dir)).toEqual([]);
  });

  it('차례(P4-18): 보유자가 아닌 표로 25MB를 보내면 NOT_HOLDER(본문을 읽기 전에 막힘). 승인 안 됨도 TOO_LARGE보다 먼저', async () => {
    const id = insertReq();
    const big = blobOf(25 * 1024 * 1024, 4);
    const r = await put(await login(app, third), id, big);
    expect(r.statusCode).toBe(403);
    expect(r.json().code).toBe('NOT_HOLDER');
    const pend = insertReq({ status: 'pending', asset: addr(33) });
    const p = await put(await login(app, holder), pend, big);
    expect(p.json().code).toBe('NOT_APPROVED');
    const nokey = insertReq({ encKey: false, asset: addr(34) });
    expect((await put(await login(app, holder), nokey, big)).json().code).toBe('NO_ENC_KEY');
    expect(readdirSync(dir)).toEqual([]);
  });

  it('PPR1이 아님, 32바이트보다 짧음, 빈 본문 → 400 BAD_BLOB', async () => {
    const h = await login(app, holder);
    const id = insertReq();
    const notMagic = Buffer.alloc(100, 5);
    notMagic.write('PPR2', 0, 'ascii');
    for (const [name, body] of [['PPR2', notMagic], ['짧음', blobOf(31)], ['빈 본문', Buffer.alloc(0)], ['ZIP', Buffer.concat([Buffer.from('PK\u0003\u0004'), randomBytes(100)])]] as const) {
      const r = await put(h, id, body);
      expect(r.statusCode, name).toBe(400);
      expect(r.json().code, name).toBe('BAD_BLOB');
    }
    // 꼭 32바이트(머리 4 + 초기값 12 + 꼬리 16, 빈 묶음)는 모양이 맞음
    expect((await put(h, id, blobOf(32))).statusCode).toBe(200);
  });

  it('감싼 열쇠가 255·257바이트, base64가 아님, 없음 → 400 BAD_BLOB', async () => {
    const h = await login(app, holder);
    const id = insertReq();
    for (const [name, wk] of [['255', wrapped(255)], ['257', wrapped(257)], ['base64 아님', '@@@not base64@@@'], ['없음', null], ['빈 글', '']] as const) {
      const r = await put(h, id, blobOf(100), wk);
      expect(r.statusCode, name).toBe(400);
      expect(r.json().code, name).toBe('BAD_BLOB');
    }
    expect(readdirSync(dir)).toEqual([]);
  });

  it('본문 형식이 octet-stream이 아님 → 4xx BAD_REQUEST, 파일 없음', async () => {
    const h = await login(app, holder);
    const id = insertReq();
    const r = await put(h, id, blobOf(100), wrapped(), { 'content-type': 'application/json' });
    expect(r.statusCode).toBeGreaterThanOrEqual(400);
    expect(r.statusCode).toBeLessThan(500);
    expect(r.json().code).toBe('BAD_REQUEST');
    expect(readdirSync(dir)).toEqual([]);
  });

  it('정상 → 200 { uploadedAt: T, expiresAt: T + 604800 }, <dir>/<번호>의 바이트 = 본문, 권한 0600, 표 state = uploaded', async () => {
    const h = await login(app, holder);
    const id = insertReq();
    t = T0 + 50;
    const body = blobOf(5000);
    const wk = wrapped();
    const r = await put(h, id, body, wk);
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toEqual({ uploadedAt: T0 + 50, expiresAt: T0 + 50 + SEVEN_DAYS_SEC });
    const file = join(dir, String(id));
    expect(readFileSync(file).equals(body)).toBe(true);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(readdirSync(dir)).toEqual([String(id)]);
    const row = rowOf(id)!;
    expect(row).toMatchObject({ path: file, size: 5000, uploaded_at: T0 + 50, state: 'uploaded' });
    expect(Buffer.from(row.wrapped_key!).toString('base64')).toBe(wk);
  });

  it('다시 올리면 파일은 하나이고 새 바이트·새 시각·새 감싼 열쇠(임시 파일이 남지 않음)', async () => {
    const h = await login(app, holder);
    const id = insertReq();
    await put(h, id, blobOf(3000));
    t += 100;
    const second = blobOf(4000);
    const wk2 = wrapped();
    const r = await put(h, id, second, wk2);
    expect(r.json()).toEqual({ uploadedAt: T0 + 100, expiresAt: T0 + 100 + SEVEN_DAYS_SEC });
    expect(readdirSync(dir)).toEqual([String(id)]);
    expect(readFileSync(join(dir, String(id))).equals(second)).toBe(true);
    expect(rowOf(id)).toMatchObject({ size: 4000, uploaded_at: T0 + 100, state: 'uploaded' });
    expect(Buffer.from(rowOf(id)!.wrapped_key!).toString('base64')).toBe(wk2);
  });

  it('지갑별 1분 한도(시험에서 3): 넘으면 429 RATE_LIMITED. 표 없는 요청은 세지 않음. 1분 뒤 다시 받음', async () => {
    const a = makeServer({ ratePerMin: 3 });
    const h = await login(a, holder);
    const id = insertReq();
    for (let i = 0; i < 3; i++) expect((await put(h, id, blobOf(100), wrapped(), {}, a)).statusCode).toBe(200);
    expect((await put(null, id, blobOf(100), wrapped(), {}, a)).statusCode).toBe(401);
    const over = await put(h, id, blobOf(100), wrapped(), {}, a);
    expect(over.statusCode).toBe(429);
    expect(over.json().code).toBe('RATE_LIMITED');
    // 받기·받았음도 같은 지갑 한도를 씀(요청자는 따로)
    const v = await login(a, viewer);
    expect((await get(v, id, a)).statusCode).toBe(200);
    t += 60;
    expect((await put(await login(a, holder), id, blobOf(100), wrapped(), {}, a)).statusCode).toBe(200);
  });

  it('전달함 폴더를 주지 않으면 전달함 주소가 없음(404)', async () => {
    const a = makeServer({ handoffDir: null });
    const h = await login(a, holder);
    const r = await put(h, insertReq(), blobOf(100), wrapped(), {}, a);
    expect(r.statusCode).toBe(404);
  });
});

describe('API-05 전달함에서 받기(GET /api/handoffs/:id)', () => {
  it('상관없는 지갑·보유자 → 403 NOT_ALLOWED, 요청자인데 올리기 전 → 404 EMPTY, 표 없음 → 401, 없는 번호 → 404 NOT_FOUND', async () => {
    const id = insertReq();
    for (const w of [third, holder]) {
      const r = await get(await login(app, w), id);
      expect(r.statusCode).toBe(403);
      expect(r.json().code).toBe('NOT_ALLOWED');
    }
    const v = await login(app, viewer);
    const empty = await get(v, id);
    expect(empty.statusCode).toBe(404);
    expect(empty.json().code).toBe('EMPTY');
    expect((await get(null, id)).statusCode).toBe(401);
    const none = await get(v, 99999);
    expect(none.statusCode).toBe(404);
    expect(none.json().code).toBe('NOT_FOUND');
    expect((await get(v, 'abc')).json().code).toBe('BAD_REQUEST');
  });

  it('올린 뒤: 요청자에게 같은 바이트와 x-wrapped-key. GET 뒤에도 파일이 남음. 다른 지갑은 그대로 NOT_ALLOWED', async () => {
    const id = insertReq();
    const body = blobOf(7000);
    const wk = wrapped();
    expect((await put(await login(app, holder), id, body, wk)).statusCode).toBe(200);
    const v = await login(app, viewer);
    for (let i = 0; i < 2; i++) {
      const r = await get(v, id);
      expect(r.statusCode).toBe(200);
      expect(r.rawPayload.equals(body)).toBe(true);
      expect(r.headers['x-wrapped-key']).toBe(wk);
      expect(r.headers['content-type']).toBe('application/octet-stream');
      expect(r.headers['cache-control']).toBe('no-store');
    }
    expect(existsSync(join(dir, String(id)))).toBe(true);
    expect(rowOf(id)?.state).toBe('uploaded');
    expect((await get(await login(app, third), id)).json().code).toBe('NOT_ALLOWED');
  });

  it('TC-ENC-07 서버: 승인 전의 요청자·거절된 요청자는 받지 못함(EMPTY), 다른 요청의 요청자는 NOT_ALLOWED', async () => {
    const pend = insertReq({ status: 'pending', asset: addr(41) });
    const rej = insertReq({ status: 'rejected', asset: addr(42) });
    const ok = insertReq({ asset: addr(43), requester: third.address });
    expect((await put(await login(app, holder), ok, blobOf(100))).statusCode).toBe(200);
    const v = await login(app, viewer);
    for (const id of [pend, rej]) expect((await get(v, id)).json().code).toBe('EMPTY');
    const r = await get(v, ok);
    expect(r.statusCode).toBe(403);
    expect(r.json().code).toBe('NOT_ALLOWED');
  });
});

describe('API-11 받았음(POST /api/handoffs/:id/received)', () => {
  it('요청자 → { state: received }, 파일 없음, path·wrapped_key NULL. 다시 GET → EMPTY, 다시 received → EMPTY', async () => {
    const id = insertReq();
    await put(await login(app, holder), id, blobOf(2000));
    const v = await login(app, viewer);
    const r = await received(v, id);
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ state: 'received' });
    expect(existsSync(join(dir, String(id)))).toBe(false);
    expect(readdirSync(dir)).toEqual([]);
    expect(rowOf(id)).toMatchObject({ path: null, wrapped_key: null, state: 'received' });
    const g = await get(v, id);
    expect(g.statusCode).toBe(404);
    expect(g.json().code).toBe('EMPTY');
    const again = await received(v, id);
    expect(again.statusCode).toBe(404);
    expect(again.json().code).toBe('EMPTY');
  });

  it('다른 지갑(상관없는 지갑, 보유자) → 403 NOT_ALLOWED, 파일은 남음. 올리기 전 → EMPTY. 표 없음 → 401', async () => {
    const id = insertReq();
    const v = await login(app, viewer);
    expect((await received(v, id)).json().code).toBe('EMPTY');
    await put(await login(app, holder), id, blobOf(2000));
    for (const w of [third, holder]) {
      const r = await received(await login(app, w), id);
      expect(r.statusCode).toBe(403);
      expect(r.json().code).toBe('NOT_ALLOWED');
    }
    expect((await received(null, id)).statusCode).toBe(401);
    expect(existsSync(join(dir, String(id)))).toBe(true);
    expect(rowOf(id)?.state).toBe('uploaded');
  });

  it('받은 뒤 보유자가 다시 올리면 다시 uploaded(5번 2.3절 "다시 받으려면 보유자가 다시 올림")', async () => {
    const id = insertReq();
    const h = await login(app, holder);
    await put(h, id, blobOf(100));
    await received(await login(app, viewer), id);
    t += 10;
    const r = await put(h, id, blobOf(200));
    expect(r.statusCode).toBe(200);
    expect(rowOf(id)).toMatchObject({ state: 'uploaded', size: 200, uploaded_at: T0 + 10 });
  });
});

describe('API-07의 handoff(전달 상태)', () => {
  it('올리기 전에는 null, 올린 뒤에는 보유자·요청자 모두 { state, uploadedAt, expiresAt }, 받은 뒤 received', async () => {
    const id = insertReq();
    const h = await login(app, holder);
    const v = await login(app, viewer);
    expect((await list(h, 'holder')).json()[0].handoff).toBeNull();
    expect((await list(v, 'viewer')).json()[0].handoff).toBeNull();
    t = T0 + 7;
    await put(h, id, blobOf(100));
    const want = { state: 'uploaded', uploadedAt: T0 + 7, expiresAt: T0 + 7 + SEVEN_DAYS_SEC };
    expect((await list(h, 'holder')).json()[0].handoff).toEqual(want);
    expect((await list(v, 'viewer')).json()[0].handoff).toEqual(want);
    await received(v, id);
    expect((await list(h, 'holder')).json()[0].handoff).toEqual({ ...want, state: 'received' });
    expect((await list(v, 'viewer')).json()[0].handoff).toEqual({ ...want, state: 'received' });
  });
});

describe('7일 지우기(TC-ENC-06 서버, runHandoffCleanup)', () => {
  it('T에 올림 → T + 604799에는 그대로, T + 604800에는 expired·파일 없음·handoffsExpired 1. 요청 상태는 approved 그대로', async () => {
    const id = insertReq();
    const other = insertReq({ asset: addr(51) });
    t = T0 + 100;
    const T = t;
    await put(await login(app, holder), id, blobOf(100));
    // 받은 것은 지우는 대상이 아님
    await put(await login(app, holder), other, blobOf(100));
    await received(await login(app, viewer), other);
    expect(runHandoffCleanup(db, T + SEVEN_DAYS_SEC - 1, dir)).toEqual({ handoffsExpired: 0 });
    expect(rowOf(id)?.state).toBe('uploaded');
    expect(existsSync(join(dir, String(id)))).toBe(true);
    expect(runHandoffCleanup(db, T + SEVEN_DAYS_SEC, dir)).toEqual({ handoffsExpired: 1 });
    expect(rowOf(id)).toMatchObject({ path: null, wrapped_key: null, state: 'expired', uploaded_at: T });
    expect(existsSync(join(dir, String(id)))).toBe(false);
    expect(rowOf(other)?.state).toBe('received');
    expect((db.prepare('SELECT status FROM contact_requests WHERE id=?').get(id) as { status: string }).status).toBe('approved');
    expect(runHandoffCleanup(db, T + SEVEN_DAYS_SEC + 10, dir)).toEqual({ handoffsExpired: 0 });
    // 지운 뒤: 받기는 EMPTY, 목록의 전달 상태는 expired
    t = T + SEVEN_DAYS_SEC;
    const v = await login(app, viewer);
    expect((await get(v, id)).json().code).toBe('EMPTY');
    const row = (await list(v, 'viewer')).json().find((x: { id: number }) => x.id === id);
    expect(row.handoff).toEqual({ state: 'expired', uploadedAt: T, expiresAt: T + SEVEN_DAYS_SEC });
  });

  it('파일이 이미 없어도 표는 expired로(지우기가 멈추지 않음)', async () => {
    const id = insertReq();
    await put(await login(app, holder), id, blobOf(100));
    rmSync(join(dir, String(id)));
    expect(runHandoffCleanup(db, T0 + SEVEN_DAYS_SEC, dir)).toEqual({ handoffsExpired: 1 });
    expect(rowOf(id)?.state).toBe('expired');
  });

  it('runCleanup(db, now)의 모양은 그대로 { contactsCleared }(PF4-2)', () => {
    insertReq();
    expect(runCleanup(db, T0 + SEVEN_DAYS_SEC)).toEqual({ contactsCleared: 1 });
  });

  it('startCleanupTimer에 전달함 폴더를 주면 ① 전달함 ② 연락 방법을 함께 지우고 기록에는 건수만', async () => {
    const id = insertReq();
    await put(await login(app, holder), id, blobOf(100));
    t = T0 + SEVEN_DAYS_SEC;
    const out: string[] = [];
    const timers: { fn: () => void; ms: number }[] = [];
    const stop = startCleanupTimer(db, clock, (m) => out.push(m), {
      setInterval: (fn, ms) => { timers.push({ fn, ms }); return 1; },
      clearInterval: () => { timers.length = 0; },
    }, dir);
    expect(timers[0]!.ms).toBe(CLEANUP_INTERVAL_SEC * 1000);
    expect(rowOf(id)?.state).toBe('expired');
    expect((db.prepare('SELECT contact FROM contact_requests WHERE id=?').get(id) as { contact: unknown }).contact).toBeNull();
    expect(out.join('\n')).toMatch(/전달함 1건/);
    expect(out.join('\n')).toMatch(/연락 방법 1건/);
    stop();
  });

  it('POST /api/test/cleanup: 전달함 폴더가 있으면 { handoffsExpired, contactsCleared }', async () => {
    const on = makeServer({ testMode: true });
    const id = insertReq();
    await put(await login(on, holder), id, blobOf(100), wrapped(), {}, on);
    expect((await on.inject({ method: 'POST', url: '/api/test/cleanup' })).json()).toEqual({ handoffsExpired: 0, contactsCleared: 0 });
    t += SEVEN_DAYS_SEC;
    expect((await on.inject({ method: 'POST', url: '/api/test/cleanup' })).json()).toEqual({ handoffsExpired: 1, contactsCleared: 1 });
    expect(rowOf(id)?.state).toBe('expired');
  });
});

describe('서버 저장물과 기록에 평문·열쇠가 없음(TC-ENC-05 서버 부분)', () => {
  it('PPR-PLAINTEXT-CHECK와 deposit-secret.csv가 든 묶음을 잠가 올리면 DB 파일·-wal·전달함 폴더 어디에도 두 글자가 없고 서버 기록에 본문·감싼 열쇠가 없음', async () => {
    const work = mkdtempSync(join(tmpdir(), 'ppr-handoff-db-'));
    try {
      const dbPath = join(work, 'relay.sqlite');
      const fdb = openDb(dbPath);
      const hdir = join(work, 'handoffs');
      const a = makeServer({ database: fdb, handoffDir: hdir });
      const id = insertReq({ database: fdb });
      const csv = new TextEncoder().encode('date,amount\n2026-12-01,PPR-PLAINTEXT-CHECK 1234567\n');
      const bundle = buildBundle([{
        meta: {
          asset: addr(21), item: 2, commitmentVersion: 0, period: 3, amendSeq: 0, signer: holder.address,
          nonce: 'a'.repeat(64), salt: 'b'.repeat(64), fileName: 'deposit-secret.csv', fileSize: csv.length, docHash: 'c'.repeat(64),
        },
        bytes: csv,
      }]);
      // 시험이 맞는 곳을 보는지: 평문 묶음에는 두 글자가 있음
      expect(Buffer.from(bundle).includes('PPR-PLAINTEXT-CHECK')).toBe(true);
      expect(Buffer.from(bundle).includes('deposit-secret.csv')).toBe(true);
      const { blob, fileKey } = await encryptBundle(bundle);
      const wk = Buffer.from(await wrapKey(fileKey, new Uint8Array(SPKI))).toString('base64');
      const r = await put(await login(a, holder), id, Buffer.from(blob), wk, {}, a);
      expect(r.statusCode, r.body).toBe(200);
      const g = await get(await login(a, viewer), id, a);
      expect(g.rawPayload.equals(Buffer.from(blob))).toBe(true);
      const files = [dbPath, `${dbPath}-wal`, `${dbPath}-shm`, ...readdirSync(hdir).map((f) => join(hdir, f))].filter((f) => existsSync(f));
      expect(files).toContain(join(hdir, String(id)));
      for (const f of files) {
        const bytes = readFileSync(f);
        for (const needle of ['PPR-PLAINTEXT-CHECK', 'deposit-secret.csv']) expect(bytes.includes(needle), `${f} ${needle}`).toBe(false);
      }
      // 서버 기록: 주소 꼴·상태 코드·지갑·걸린 시간만. 본문·감싼 열쇠(base64·16진수)·평문이 없음
      const all = logs.join('\n');
      expect(all).toMatch(/\[handoff\] PUT \/api\/handoffs\/:id 200/);
      expect(all).toMatch(/\[handoff\] GET \/api\/handoffs\/:id 200/);
      for (const s of [wk, wk.slice(0, 40), Buffer.from(blob).toString('base64').slice(0, 40), Buffer.from(fileKey).toString('hex'), 'PPR-PLAINTEXT-CHECK', 'deposit-secret.csv']) {
        expect(all).not.toContain(s);
      }
      fdb.close();
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });

  it('받은 뒤(API-11)·7일 뒤 지운 감싼 열쇠의 바이트가 DB 파일과 -wal에 남지 않음(D-95와 같은 방식)', async () => {
    const work = mkdtempSync(join(tmpdir(), 'ppr-handoff-db-'));
    try {
      const dbPath = join(work, 'relay.sqlite');
      const fdb = openDb(dbPath);
      const hdir = join(work, 'handoffs');
      const a = makeServer({ database: fdb, handoffDir: hdir });
      const one = insertReq({ database: fdb });
      const two = insertReq({ database: fdb, asset: addr(61) });
      const k1 = Buffer.alloc(256, 0);
      k1.write('WRAPPED-KEY-ONE-7731', 0, 'ascii');
      const k2 = Buffer.alloc(256, 0);
      k2.write('WRAPPED-KEY-TWO-8842', 0, 'ascii');
      const h = await login(a, holder);
      expect((await put(h, one, blobOf(100), k1.toString('base64'), {}, a)).statusCode).toBe(200);
      fdb.pragma('wal_checkpoint(TRUNCATE)'); // 하나는 DB 파일까지 내려감
      expect((await put(h, two, blobOf(100), k2.toString('base64'), {}, a)).statusCode).toBe(200);
      const bytes = () => Buffer.concat([readFileSync(dbPath), existsSync(`${dbPath}-wal`) ? readFileSync(`${dbPath}-wal`) : Buffer.alloc(0)]);
      expect(bytes().includes('WRAPPED-KEY-ONE-7731')).toBe(true);
      expect(bytes().includes('WRAPPED-KEY-TWO-8842')).toBe(true);
      expect((await received(await login(a, viewer), one, a)).statusCode).toBe(200);
      expect(bytes().includes('WRAPPED-KEY-ONE-7731')).toBe(false);
      expect(runHandoffCleanup(fdb, T0 + SEVEN_DAYS_SEC, hdir)).toEqual({ handoffsExpired: 1 });
      expect(bytes().includes('WRAPPED-KEY-TWO-8842')).toBe(false);
      expect(readdirSync(hdir)).toEqual([]);
      fdb.close();
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });

  it('폴더에 남의 파일이 있어도 번호 이름의 파일만 다룸(받기는 표의 줄을 보고 폴더를 뒤지지 않음)', async () => {
    const id = insertReq();
    writeFileSync(join(dir, String(id)), 'stale');
    const v = await login(app, viewer);
    expect((await get(v, id)).json().code).toBe('EMPTY');
  });
});

describe('리뷰 1회차 반영(지우기 실패, 시간 초과, 남은 파일, 폴더 권한, 기한, 파서 범위, 거짓 길이)', () => {
  /** 파일 하나를 지울 수 없게 함: 그 이름을 빈 폴더가 아닌 폴더로 바꿈(unlink가 EPERM·EISDIR) */
  const makeUndeletable = (d: string, id: number) => {
    rmSync(join(d, String(id)));
    mkdirSync(join(d, String(id)));
    writeFileSync(join(d, String(id), 'x'), 'x');
  };

  it('Important 1: 파일 하나를 지울 수 없어도 다른 전달함은 expired, 그 줄의 감싼 열쇠는 지우고 다음 차례에 다시. 체크포인트가 돌아 -wal에 감싼 열쇠가 없고 연락 방법도 지움', async () => {
    const work = mkdtempSync(join(tmpdir(), 'ppr-handoff-fail-'));
    try {
      const dbPath = join(work, 'relay.sqlite');
      const fdb = openDb(dbPath);
      const hdir = join(work, 'handoffs');
      const a = makeServer({ database: fdb, handoffDir: hdir });
      const bad = insertReq({ database: fdb });
      const good = insertReq({ database: fdb, asset: addr(71) });
      const good2 = insertReq({ database: fdb, asset: addr(72) });
      const key = (s: string) => { const k = Buffer.alloc(256, 0); k.write(s, 0, 'ascii'); return k.toString('base64'); };
      const h = await login(a, holder);
      expect((await put(h, bad, blobOf(100), key('WK-BAD-1111'), {}, a)).statusCode).toBe(200);
      expect((await put(h, good, blobOf(100), key('WK-GOOD-2222'), {}, a)).statusCode).toBe(200);
      expect((await put(h, good2, blobOf(100), key('WK-GOOD-3333'), {}, a)).statusCode).toBe(200);
      makeUndeletable(hdir, bad);
      const bytes = () => Buffer.concat([readFileSync(dbPath), existsSync(`${dbPath}-wal`) ? readFileSync(`${dbPath}-wal`) : Buffer.alloc(0)]);
      for (const k of ['WK-BAD-1111', 'WK-GOOD-2222', 'WK-GOOD-3333']) expect(bytes().includes(k), k).toBe(true);
      // 지울 줄이 앞에 있어도(요청 번호 차례) 뒤의 줄과 연락 방법까지 감
      const r = runAllCleanup(fdb, T0 + SEVEN_DAYS_SEC, hdir);
      expect(r).toEqual({ handoffsExpired: 2, handoffsFailed: 1, contactsCleared: 3 });
      expect(rowOf(good, fdb)?.state).toBe('expired');
      expect(rowOf(good2, fdb)?.state).toBe('expired');
      // 지우지 못한 줄: 상태는 uploaded로 남아 다음 차례에 다시 지우고, 감싼 열쇠는 이미 없음(받을 수 없음)
      expect(rowOf(bad, fdb)).toMatchObject({ state: 'uploaded', wrapped_key: null });
      for (const k of ['WK-BAD-1111', 'WK-GOOD-2222', 'WK-GOOD-3333']) expect(bytes().includes(k), k).toBe(false);
      const v = await login(a, viewer);
      expect((await get(v, bad, a)).json().code).toBe('EMPTY');
      // 막힌 것이 풀리면 다음 차례에 expired
      rmSync(join(hdir, String(bad)), { recursive: true });
      expect(runHandoffCleanup(fdb, T0 + SEVEN_DAYS_SEC + 3600, hdir)).toEqual({ handoffsExpired: 1 });
      expect(rowOf(bad, fdb)?.state).toBe('expired');
      fdb.close();
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });

  it('Important 1: 전달함 지우기가 통째로 실패해도(표를 읽지 못함) 연락 방법 지우기는 돌고, 그 뒤 오류를 던짐. 타이머는 기록하고 계속', () => {
    insertReq();
    db.exec('DROP TABLE handoffs');
    expect(() => runAllCleanup(db, T0 + SEVEN_DAYS_SEC, dir)).toThrow(/handoffs/);
    expect((db.prepare('SELECT contact FROM contact_requests').get() as { contact: unknown }).contact).toBeNull();
    insertReq({ asset: addr(73) });
    t = T0 + SEVEN_DAYS_SEC;
    const out: string[] = [];
    const stop = startCleanupTimer(db, clock, (m) => out.push(m), { setInterval: () => 1, clearInterval: () => {} }, dir);
    expect(out.join('\n')).toMatch(/연락 방법 1건/);
    expect(out.join('\n')).toMatch(/지우기 실패/);
    stop();
  });

  it('Important 1: 타이머는 지우지 못한 전달함 건수를 기록함(글자에 경로·열쇠 없음)', async () => {
    const id = insertReq();
    await put(await login(app, holder), id, blobOf(100));
    makeUndeletable(dir, id);
    t = T0 + SEVEN_DAYS_SEC;
    const out: string[] = [];
    const stop = startCleanupTimer(db, clock, (m) => out.push(m), { setInterval: () => 1, clearInterval: () => {} }, dir);
    expect(out.join('\n')).toMatch(/전달함 1건을 지우지 못함/);
    expect(out.join('\n')).not.toContain(dir);
    stop();
  });

  it('minor 1: 서버의 requestTimeout은 120,000ms(느린 올리기가 연결을 끝없이 붙잡지 못함)', () => {
    expect(REQUEST_TIMEOUT_MS).toBe(120_000);
    expect((app.initialConfig as { requestTimeout?: number }).requestTimeout).toBe(REQUEST_TIMEOUT_MS);
  });

  it('minor 2: 이름 바꾼 뒤 표 쓰기가 실패하면(500) 파일을 지움. 남은 임시 파일은 켤 때와 지우기 때 치움', async () => {
    const id = insertReq();
    db.exec("CREATE TRIGGER boom_h BEFORE INSERT ON handoffs BEGIN SELECT RAISE(ABORT, 'disk I/O error'); END;");
    const r = await put(await login(app, holder), id, blobOf(100));
    expect(r.statusCode).toBe(500);
    expect(readdirSync(dir)).toEqual([]);
    db.exec('DROP TRIGGER boom_h');
    // 꺼지기 전에 남은 임시 파일(서버가 만든 이름 꼴만 치움)
    const stale = join(dir, `.${id}.0123456789abcdef.tmp`);
    writeFileSync(stale, 'x');
    writeFileSync(join(dir, 'keep.txt'), 'x');
    expect(runHandoffCleanup(db, T0, dir)).toEqual({ handoffsExpired: 0 });
    expect(existsSync(stale)).toBe(false);
    writeFileSync(stale, 'x');
    makeServer();
    expect(existsSync(stale)).toBe(false);
    expect(existsSync(join(dir, 'keep.txt'))).toBe(true);
  });

  it('최종 검토 m-5: 표에 uploaded 줄이 없는 번호 이름의 파일(이름 바꾼 뒤 첫 표 쓰기 전에 꺼짐)은 지우기와 켤 때 치움. uploaded 줄의 파일과 남의 파일은 그대로', async () => {
    const live = insertReq();
    await put(await login(app, holder), live, blobOf(100));
    const orphan = insertReq({ asset: addr(81) }); // 표에 handoffs 줄이 없음
    writeFileSync(join(dir, String(orphan)), blobOf(100));
    writeFileSync(join(dir, '999'), 'x'); // 요청 줄도 없음
    writeFileSync(join(dir, 'keep.txt'), 'x');
    expect(runHandoffCleanup(db, T0, dir)).toEqual({ handoffsExpired: 0 });
    expect(readdirSync(dir).sort()).toEqual([String(live), 'keep.txt'].sort());
    // 받은 뒤(received) 남은 파일도 치움
    writeFileSync(join(dir, String(orphan)), blobOf(100));
    db.prepare("INSERT INTO handoffs(request_id, path, wrapped_key, size, uploaded_at, state) VALUES(?, NULL, NULL, 0, ?, 'received')").run(orphan, T0);
    // 켤 때도 치움
    makeServer();
    expect(readdirSync(dir).sort()).toEqual([String(live), 'keep.txt'].sort());
  });

  it('최종 검토 m-6: 다시 올려 감싼 열쇠를 바꾸면 체크포인트가 돌아 앞의 감싼 열쇠가 -wal·DB 파일에 남지 않음', async () => {
    const work = mkdtempSync(join(tmpdir(), 'ppr-handoff-reup-'));
    try {
      const dbPath = join(work, 'relay.sqlite');
      const fdb = openDb(dbPath);
      const a = makeServer({ database: fdb, handoffDir: join(work, 'handoffs') });
      const id = insertReq({ database: fdb });
      const key = (s: string) => { const k = Buffer.alloc(256, 0); k.write(s, 0, 'ascii'); return k.toString('base64'); };
      const bytes = () => Buffer.concat([readFileSync(dbPath), existsSync(`${dbPath}-wal`) ? readFileSync(`${dbPath}-wal`) : Buffer.alloc(0)]);
      const h = await login(a, holder);
      expect((await put(h, id, blobOf(100), key('WK-OLD-5151'), {}, a)).statusCode).toBe(200);
      expect(bytes().includes('WK-OLD-5151')).toBe(true);
      expect((await put(h, id, blobOf(100), key('WK-NEW-6262'), {}, a)).statusCode).toBe(200);
      expect(bytes().includes('WK-NEW-6262')).toBe(true);
      expect(bytes().includes('WK-OLD-5151')).toBe(false);
      fdb.close();
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });

  it('minor 3: 이미 있는 전달함 폴더도 0700으로 바꿈', () => {
    const d = join(dir, 'box');
    mkdirSync(d, { mode: 0o755 });
    chmodSync(d, 0o755);
    makeServer({ handoffDir: d });
    expect(statSync(d).mode & 0o777).toBe(0o700);
  });

  it('minor 4: 지우기가 돌기 전이라도 uploaded_at + 604800 <= 지금이면 받기·받았음은 EMPTY(expiresAt이 정확함)', async () => {
    const id = insertReq();
    await put(await login(app, holder), id, blobOf(100));
    t = T0 + SEVEN_DAYS_SEC - 1;
    const v = await login(app, viewer);
    expect((await get(v, id)).statusCode).toBe(200);
    t = T0 + SEVEN_DAYS_SEC;
    const v2 = await login(app, viewer);
    const g = await get(v2, id);
    expect(g.statusCode).toBe(404);
    expect(g.json().code).toBe('EMPTY');
    expect((await received(v2, id)).json().code).toBe('EMPTY');
    // 받았음으로 바뀌지 않음(지우기가 expired로 바꿈)
    expect(rowOf(id)?.state).toBe('uploaded');
    expect(runHandoffCleanup(db, t, dir)).toEqual({ handoffsExpired: 1 });
  });

  it('minor 5: application/octet-stream 파서는 전달함 경로의 범위에만 있음(서버 전체에는 없음)', async () => {
    await app.ready();
    expect(app.hasContentTypeParser('application/octet-stream')).toBe(false);
    const r = await app.inject({ method: 'POST', url: '/api/auth/challenge', payload: Buffer.from('{}'), headers: { 'content-type': 'application/octet-stream' } });
    expect(r.statusCode).toBe(415);
  });

  it('minor 6: content-length가 실제 본문보다 작거나 크면 400 BAD_REQUEST, 파일 없음', async () => {
    const h = await login(app, holder);
    const id = insertReq();
    for (const len of [50, 150]) {
      const r = await app.inject({
        method: 'PUT', url: `/api/handoffs/${id}`, payload: blobOf(100),
        headers: { ...auth(h), 'content-type': 'application/octet-stream', 'x-wrapped-key': wrapped(), 'content-length': String(len) },
      });
      expect(r.statusCode, String(len)).toBe(400);
      expect(r.json().code, String(len)).toBe('BAD_REQUEST');
    }
    expect(readdirSync(dir)).toEqual([]);
    expect(rowOf(id)).toBeUndefined();
  });
});


describe('계정 기준 전달함(2판 S3: 요청자 = 증권사 계정 번호, 보유자 = 보유자 계정의 서명 열쇠)', () => {
  it('보유자 계정이 올리고 그 요청을 보낸 증권사 계정만 받음(다른 증권사 계정은 NOT_ALLOWED), 받았음으로 비움', async () => {
    const op = await operator(app);
    const firm = await enrollFirm(app, op, 'a@firm.example');
    const firm2 = await enrollFirm(app, op, 'b@firm.example');
    const hold = await enrollHolder(app, op, 'h@holder.example');
    const id = insertReq({ owner: hold.signer!, requester: firm.id as unknown as Address });
    const blob = blobOf(300, 5);
    expect((await put(hold.token, id, blob)).statusCode).toBe(200);
    // 요청한 증권사가 아닌 계정, 보유자 계정 자신도 받을 수 없음
    expect((await get(firm2.token, id)).json().code).toBe('NOT_ALLOWED');
    expect((await get(hold.token, id)).json().code).toBe('NOT_ALLOWED');
    const got = await get(firm.token, id);
    expect(got.statusCode).toBe(200);
    expect(Buffer.from(got.rawPayload).equals(blob)).toBe(true);
    // 보낸 목록의 전달 상태
    const mine = (await list(firm.token, 'viewer')).json() as { handoff: { state: string } | null }[];
    expect(mine[0]!.handoff?.state).toBe('uploaded');
    expect((await received(firm.token, id)).statusCode).toBe(200);
    expect(rowOf(id)?.state).toBe('received');
    // 보유자가 아닌 계정(증권사)은 올릴 수 없음
    expect((await put(firm.token, id, blobOf(100))).json().code).toBe('NOT_HOLDER');
  });
});

describe('최종 검토 I-1: 전달함도 계정 표만 받음', () => {
  it('지갑 표로 올리기·받기·받음 표시 → 401, 파일이 남지 않음', async () => {
    const id = insertReq();
    const ht = await walletLogin(app, holder);
    const vt = await walletLogin(app, viewer);
    expect((await put(ht, id, blobOf(100))).statusCode).toBe(401);
    expect((await get(vt, id)).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: `/api/handoffs/${id}/received`, headers: auth(vt) })).statusCode).toBe(401);
    expect(rowOf(id)).toBeUndefined();
  });
});
