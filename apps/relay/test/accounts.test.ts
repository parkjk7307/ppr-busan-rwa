import { describe, it, expect, beforeEach } from 'vitest';
import { generateKeyPair, getAddressDecoder, getAddressFromPublicKey, signBytes, type Address } from '@solana/kit';
import { REGISTRY_PROGRAM_ADDRESS, config2Pda, getConfigV2Encoder, getIssuerV2Encoder, issuer2Pda } from '@ppr/registry-client';
import { issuerNameHash, toHex } from '@ppr/core';
import type { FastifyInstance } from 'fastify';
import { buildServer, type ServerDeps } from '../src/server';
import { openDb, type Db } from '../src/db';
import { CODE_MAX_WRONG, CODE_PER_EMAIL_PER_DAY, CODE_PER_EMAIL_PER_HOUR, requireRole } from '../src/accounts';

const T0 = 1_796_187_785;
let t = T0;
const clock = { now: () => t };
let db: Db;
let app: FastifyInstance;

function make(extra: Partial<ServerDeps> = {}) {
  db = openDb(':memory:');
  const a = buildServer({
    db, rpc: null as never, feePayer: null as never, addresses: null as never, clock, siteOrigin: 'https://ppr.example',
    operatorEmails: ['ops@ppr.example'], testMode: true, fixedLoginCode: FIXED, ...extra,
  });
  a.get('/api/_firm-only', async (req) => ({ id: requireRole(req, 'firm').id }));
  return a;
}
beforeEach(() => { t = T0; app = make(); });

const post = (a: FastifyInstance, url: string, payload: unknown, token?: string, ip = '10.0.0.1') =>
  a.inject({ method: 'POST', url, payload: payload as object, headers: token ? { authorization: `Bearer ${token}` } : {}, remoteAddress: ip });
const get = (a: FastifyInstance, url: string, token?: string) =>
  a.inject({ method: 'GET', url, headers: token ? { authorization: `Bearer ${token}` } : {} });

/** 시험 모드의 고정 코드(운영자 이메일은 응답에 모의 코드가 오지 않음, 최종 검토 Minor 1). 다른 이메일은 응답의 모의 코드 */
const FIXED = '135790';
async function login(a: FastifyInstance, email: string) {
  const c = (await post(a, '/api/login/code', { email })).json();
  const r = await post(a, '/api/login/verify', { email, code: c.mockCode ?? FIXED });
  expect(r.statusCode).toBe(200);
  return r.json() as { token: string; account: { id: string; role: string | null; kyc: string } };
}
const KYC = { company: '모의 한강자산', bizNo: '123-45-67890', contact: '김담당', title: '팀장' };

async function newKey(accountId: string) {
  const kp = await generateKeyPair();
  const pubkey = await getAddressFromPublicKey(kp.publicKey);
  const proof = Buffer.from(await signBytes(kp.privateKey, new TextEncoder().encode('ppr:key:v1:' + accountId))).toString('base64');
  return { pubkey, proof };
}

describe('이메일 로그인', () => {
  it('코드 맞으면 토큰과 계정(역할 없음, KYC none)', async () => {
    const r = await login(app, 'a@firm.example');
    expect(r.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(r.account).toMatchObject({ email: 'a@firm.example', role: null, kyc: 'none', company: null, signer: null });
    const me = await get(app, '/api/me', r.token);
    expect(me.statusCode).toBe(200);
    expect(me.json().id).toBe(r.account.id);
  });

  it('코드는 6자리 숫자, 응답에 sent: true', async () => {
    const c = (await post(app, '/api/login/code', { email: 'a@firm.example' })).json();
    expect(c.sent).toBe(true);
    expect(c.mockCode).toMatch(/^\d{6}$/);
  });

  it('코드 틀림 5번 뒤 그 코드는 무효(맞는 코드도 안 됨), 새 코드를 받으면 됨', async () => {
    const email = 'a@firm.example';
    const c = (await post(app, '/api/login/code', { email })).json();
    const wrong = c.mockCode === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) {
      const r = await post(app, '/api/login/verify', { email, code: wrong });
      expect(r.statusCode).toBe(401);
      expect(r.json().code).toBe('BAD_CODE');
    }
    const after = await post(app, '/api/login/verify', { email, code: c.mockCode });
    expect(after.statusCode).toBe(401);
    expect(after.json().code).toBe('CODE_EXPIRED');
    const c2 = (await post(app, '/api/login/code', { email })).json();
    expect((await post(app, '/api/login/verify', { email, code: c2.mockCode })).statusCode).toBe(200);
  });

  it('10분 뒤 만료, 9분 59초는 됨, 한 번 쓰면 다시 못 씀', async () => {
    const email = 'a@firm.example';
    const c = (await post(app, '/api/login/code', { email })).json();
    t += 600;
    const late = await post(app, '/api/login/verify', { email, code: c.mockCode });
    expect(late.statusCode).toBe(401);
    expect(late.json().code).toBe('CODE_EXPIRED');
    const c2 = (await post(app, '/api/login/code', { email })).json();
    t += 599;
    expect((await post(app, '/api/login/verify', { email, code: c2.mockCode })).statusCode).toBe(200);
    expect((await post(app, '/api/login/verify', { email, code: c2.mockCode })).statusCode).toBe(401);
  });

  it('mockCode는 PPR_TEST·시연 모드에서만', async () => {
    const plain = make({ testMode: false, demoMode: false });
    const c1 = (await post(plain, '/api/login/code', { email: 'a@firm.example' })).json();
    expect(c1).toEqual({ sent: true });
    const demo = make({ testMode: false, demoMode: true });
    expect((await post(demo, '/api/login/code', { email: 'a@firm.example' })).json().mockCode).toMatch(/^\d{6}$/);
    const test = make({ testMode: true, demoMode: false });
    expect((await post(test, '/api/login/code', { email: 'a@firm.example' })).json().mockCode).toMatch(/^\d{6}$/);
  });

  it('시험 모드에서만 코드를 고정할 수 있음', async () => {
    const fixed = make({ testMode: true, fixedLoginCode: '424242' });
    expect((await post(fixed, '/api/login/code', { email: 'a@firm.example' })).json().mockCode).toBe('424242');
    const prod = make({ testMode: false, demoMode: true, fixedLoginCode: '424242' });
    expect((await post(prod, '/api/login/code', { email: 'a@firm.example' })).json().mockCode).not.toBe('424242');
  });

  it('회사 이메일 형식이 아니면 400 BAD_EMAIL, 표 없이 /api/me는 401', async () => {
    for (const email of ['', 'abc', 'a@b', 'a b@c.com', 5]) {
      const r = await post(app, '/api/login/code', { email });
      expect(r.statusCode, String(email)).toBe(400);
      expect(r.json().code).toBe('BAD_EMAIL');
    }
    expect((await get(app, '/api/me')).statusCode).toBe(401);
  });

  it('로그인 시도 한도: 접속지별 1분 20번(시험에서만 바꿈), 넘으면 429', async () => {
    const limited = make({ loginRatePerMin: 3 });
    for (let i = 0; i < 3; i++) expect((await post(limited, '/api/login/code', { email: `x${i}@firm.example` })).statusCode).toBe(200);
    const r = await post(limited, '/api/login/code', { email: 'x9@firm.example' });
    expect(r.statusCode).toBe(429);
    expect(r.json().code).toBe('RATE_LIMITED');
    // 다른 접속지는 따로 셈
    expect((await post(limited, '/api/login/code', { email: 'x9@firm.example' }, undefined, '10.0.0.2')).statusCode).toBe(200);
  });
});

describe('KYC와 역할', () => {
  it('KYC 양식을 내면 pending, 역할이 정해짐. 승인 전 role 기능은 403 ROLE_FORBIDDEN', async () => {
    const { token } = await login(app, 'a@firm.example');
    const before = await get(app, '/api/_firm-only', token);
    expect(before.statusCode).toBe(403);
    expect(before.json().code).toBe('ROLE_FORBIDDEN');
    const k = await post(app, '/api/kyc', { role: 'firm', ...KYC }, token);
    expect(k.statusCode).toBe(200);
    expect(k.json()).toMatchObject({ role: 'firm', kyc: 'pending', company: KYC.company });
    const pending = await get(app, '/api/_firm-only', token);
    expect(pending.statusCode).toBe(403);
    expect(pending.json().code).toBe('ROLE_FORBIDDEN');
  });

  it('사업자등록번호 형식(숫자 10자리)·빈 칸·역할 값을 검사함', async () => {
    const { token } = await login(app, 'a@firm.example');
    for (const bad of [{ bizNo: '123' }, { bizNo: 'abcdefghij' }, { company: '' }, { contact: ' ' }, { title: '' }, { role: 'operator' }, { role: 'x' }]) {
      const r = await post(app, '/api/kyc', { role: 'firm', ...KYC, ...bad }, token);
      expect(r.statusCode, JSON.stringify(bad)).toBe(400);
      expect(r.json().code).toBe('BAD_KYC');
    }
    expect((await post(app, '/api/kyc', { role: 'firm', ...KYC })).statusCode).toBe(401);
  });

  it('운영자(운영자 이메일 목록)는 처음부터 역할 operator, KYC approved. 운영자는 KYC를 낼 수 없고 일반 계정은 운영자 API가 403', async () => {
    const op = await login(app, 'ops@ppr.example');
    expect(op.account).toMatchObject({ role: 'operator', kyc: 'approved' });
    expect((await post(app, '/api/kyc', { role: 'firm', ...KYC }, op.token)).statusCode).toBe(409);
    const { token } = await login(app, 'a@firm.example');
    expect((await get(app, '/api/admin/kyc', token)).statusCode).toBe(403);
    expect((await get(app, '/api/admin/kyc', op.token)).statusCode).toBe(200);
  });

  it('증권사 승인 뒤 role 기능이 열림. 운영자가 목록에서 대기를 먼저 봄', async () => {
    const op = await login(app, 'ops@ppr.example');
    const firm = await login(app, 'a@firm.example');
    await post(app, '/api/kyc', { role: 'firm', ...KYC }, firm.token);
    const list = (await get(app, '/api/admin/kyc', op.token)).json();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: firm.account.id, email: 'a@firm.example', role: 'firm', kyc: 'pending', company: KYC.company, bizNo: '1234567890', contact: KYC.contact, title: KYC.title });
    const ok = await post(app, `/api/admin/kyc/${firm.account.id}/approve`, {}, op.token);
    expect(ok.statusCode).toBe(200);
    expect(ok.json().account.kyc).toBe('approved');
    expect(ok.json().registration).toBeUndefined();
    expect((await get(app, '/api/_firm-only', firm.token)).statusCode).toBe(200);
  });

  it('보유자 승인 응답의 nameHash == issuerNameHash(salt, company), 다시 눌러도 같은 소금', async () => {
    const op = await login(app, 'ops@ppr.example');
    const h = await login(app, 'h@holder.example');
    await post(app, '/api/kyc', { role: 'holder', ...KYC }, h.token);
    // 열쇠 없이는 승인해도 등록할 수 없음
    const noKey = await post(app, `/api/admin/kyc/${h.account.id}/approve`, {}, op.token);
    expect(noKey.statusCode).toBe(409);
    expect(noKey.json().code).toBe('KEY_MISSING');
    const key = await newKey(h.account.id);
    expect((await post(app, '/api/keys', key, h.token)).statusCode).toBe(200);
    const r = await post(app, `/api/admin/kyc/${h.account.id}/approve`, {}, op.token);
    expect(r.statusCode).toBe(200);
    const { registration } = r.json();
    expect(registration.signer).toBe(key.pubkey);
    expect(registration.salt).toMatch(/^[0-9a-f]{64}$/);
    const salt = Uint8Array.from(Buffer.from(registration.salt, 'hex'));
    expect(registration.nameHash).toBe(toHex(issuerNameHash(salt, KYC.company)));
    const again = (await post(app, `/api/admin/kyc/${h.account.id}/approve`, {}, op.token)).json();
    expect(again.registration).toEqual(registration);
  });
});

describe('서명 열쇠(POST /api/keys)', () => {
  it('그 열쇠로 "ppr:key:v1:"+계정 번호에 서명한 증명이 맞으면 묶임, /api/me의 signer', async () => {
    const { token, account } = await login(app, 'a@firm.example');
    const k = await newKey(account.id);
    const r = await post(app, '/api/keys', k, token);
    expect(r.statusCode).toBe(200);
    expect(r.json().signer).toBe(k.pubkey);
    expect((await get(app, '/api/me', token)).json().signer).toBe(k.pubkey);
  });

  it('다른 계정 번호로 만든 증명, 깨진 증명, 주소 형식 오류는 400 BAD_KEY_PROOF', async () => {
    const { token, account } = await login(app, 'a@firm.example');
    const other = await newKey('someone-else');
    expect((await post(app, '/api/keys', other, token)).json().code).toBe('BAD_KEY_PROOF');
    const k = await newKey(account.id);
    expect((await post(app, '/api/keys', { ...k, proof: Buffer.alloc(64).toString('base64') }, token)).statusCode).toBe(400);
    expect((await post(app, '/api/keys', { pubkey: 'zzz', proof: k.proof }, token)).statusCode).toBe(400);
  });

  it('승인된 보유자는 열쇠를 바꿀 수 없음(KEY_LOCKED), 새 열쇠는 replace: true로 요청만 남김', async () => {
    const op = await login(app, 'ops@ppr.example');
    const h = await login(app, 'h@holder.example');
    await post(app, '/api/kyc', { role: 'holder', ...KYC }, h.token);
    const k1 = await newKey(h.account.id);
    await post(app, '/api/keys', k1, h.token);
    await post(app, `/api/admin/kyc/${h.account.id}/approve`, {}, op.token);
    const k2 = await newKey(h.account.id);
    const blocked = await post(app, '/api/keys', k2, h.token);
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().code).toBe('KEY_LOCKED');
    const req = await post(app, '/api/keys', { ...k2, replace: true }, h.token);
    expect(req.statusCode).toBe(200);
    expect(req.json().signer).toBe(k1.pubkey); // 등록된 열쇠는 그대로
    const row = (await get(app, '/api/admin/kyc', op.token)).json().find((x: { id: string }) => x.id === h.account.id);
    expect(row.newSigner).toBe(k2.pubkey);
  });
});

/** 체인 읽기 가짜: 설정 계정(관리 열쇠 admin)과 등록된 보유자(IssuerV2, 서명 열쇠 → 해지 시각). 표는 읽을 때마다 봄 */
async function fakeChain(admin: Address, issuers: Map<string, bigint>) {
  const program = REGISTRY_PROGRAM_ADDRESS;
  const cfgAt = await config2Pda(program);
  const z = getAddressDecoder().decode(new Uint8Array(32));
  const cfg = new Uint8Array(getConfigV2Encoder().encode({ admin, pendingAdmin: z, credential: z, schema: z }));
  const acct = (data: Uint8Array) => ({ lamports: 1n, owner: program, executable: false, space: BigInt(data.length), rentEpoch: 0n, data: [Buffer.from(data).toString('base64'), 'base64'] as const });
  const issuerData = async (a: Address) => {
    for (const [signer, revokedAt] of issuers) {
      if ((await issuer2Pda(signer as Address, program)) !== a) continue;
      return new Uint8Array(getIssuerV2Encoder().encode({
        signer: signer as Address, kind: 6, nameHash: new Uint8Array(32), registeredAt: 1n, revokedAt, revokeReason: 0, reserved: new Uint8Array(32),
      }));
    }
    return null;
  };
  return {
    getAccountInfo: (a: Address) => ({
      send: async () => {
        const d = a === cfgAt ? cfg : await issuerData(a);
        return { context: { slot: 1n }, value: d ? acct(d) : null };
      },
    }),
  };
}

async function walletOf() {
  const kp = await generateKeyPair();
  const address = await getAddressFromPublicKey(kp.publicKey);
  const sign = async (m: string) => Buffer.from(await signBytes(kp.privateKey, new TextEncoder().encode(m))).toString('base64');
  return { address, sign };
}
async function walletToken(a: FastifyInstance, w: Awaited<ReturnType<typeof walletOf>>) {
  const { message } = (await post(a, '/api/auth/challenge', { wallet: w.address })).json();
  const r = await post(a, '/api/auth/verify', { wallet: w.address, signature: await w.sign(message) });
  expect(r.statusCode).toBe(200);
  return r.json().token as string;
}

describe('최종 검토 Minor 1: 운영자 이메일은 모의 코드를 응답에 주지 않음, 시연의 운영자는 관리 열쇠 지갑으로 들어감', () => {
  it('시연 모드: 일반 이메일은 모의 코드가 오고, 운영자 이메일은 sent만 옴(코드 없음)', async () => {
    const a = make({ testMode: false, demoMode: true, fixedLoginCode: undefined });
    const firm = (await post(a, '/api/login/code', { email: 'a@firm.example' })).json();
    expect(firm.mockCode).toMatch(/^\d{6}$/);
    const op = (await post(a, '/api/login/code', { email: 'OPS@ppr.example' })).json();
    expect(op).toEqual({ sent: true });
  });

  it('시험 모드도 운영자 이메일에는 모의 코드를 주지 않음(시험은 고정 코드로 들어감)', async () => {
    expect((await post(app, '/api/login/code', { email: 'ops@ppr.example' })).json()).toEqual({ sent: true });
    expect((await login(app, 'ops@ppr.example')).account).toMatchObject({ role: 'operator', kyc: 'approved' });
  });

  it('POST /api/login/admin-wallet: 관리 열쇠 지갑 표면 운영자 세션, 다른 지갑 403 NOT_ADMIN, 표 없음 401, 체인 없음 503', async () => {
    const admin = await walletOf();
    const other = await walletOf();
    const a = make({ rpc: (await fakeChain(admin.address, new Map())) as never, addresses: { program: REGISTRY_PROGRAM_ADDRESS }, testMode: false, demoMode: true });
    expect((await post(a, '/api/login/admin-wallet', {})).statusCode).toBe(401);
    const no = await post(a, '/api/login/admin-wallet', {}, await walletToken(a, other));
    expect(no.statusCode).toBe(403);
    expect(no.json().code).toBe('NOT_ADMIN');
    const ok = await post(a, '/api/login/admin-wallet', {}, await walletToken(a, admin));
    expect(ok.statusCode).toBe(200);
    expect(ok.json().account).toMatchObject({ email: 'ops@ppr.example', role: 'operator', kyc: 'approved' });
    expect((await get(a, '/api/admin/kyc', ok.json().token)).statusCode).toBe(200);
    // 체인 접속이 없는 서버
    const off = make({ testMode: false, demoMode: true });
    const r = await post(off, '/api/login/admin-wallet', {}, await walletToken(off, admin));
    expect(r.statusCode).toBe(503);
  });
});

describe('최종 검토 Minor 3: 로그아웃이 서버 세션을 지움', () => {
  it('POST /api/logout 뒤 같은 표로 /api/me가 401. 표 없이 불러도 200', async () => {
    const { token } = await login(app, 'a@firm.example');
    expect((await get(app, '/api/me', token)).statusCode).toBe(200);
    expect((await post(app, '/api/logout', {}, token)).statusCode).toBe(200);
    expect((await get(app, '/api/me', token)).statusCode).toBe(401);
    expect((await post(app, '/api/logout', {})).statusCode).toBe(200);
  });
});

describe('최종 검토 I-4: 운영자의 "새 열쇠 등록"(자산 잇기는 만들지 않음)', () => {
  async function holderWithNewKey(a: FastifyInstance) {
    const op = await login(a, 'ops@ppr.example');
    const h = await login(a, 'h@holder.example');
    await post(a, '/api/kyc', { role: 'holder', ...KYC }, h.token);
    const k1 = await newKey(h.account.id);
    await post(a, '/api/keys', k1, h.token);
    const first = (await post(a, `/api/admin/kyc/${h.account.id}/approve`, {}, op.token)).json().registration;
    const k2 = await newKey(h.account.id);
    await post(a, '/api/keys', { ...k2, replace: true }, h.token);
    return { op, h, k1, k2, first };
  }

  it('new-key: 같은 이름·같은 소금의 등록 값(새 열쇠 주소)을 줌. 새 열쇠 요청이 없으면 409 NO_NEW_KEY, 운영자만', async () => {
    const { op, h, k2, first } = await holderWithNewKey(app);
    expect((await post(app, `/api/admin/kyc/${h.account.id}/new-key`, {}, h.token)).statusCode).toBe(403);
    const r = await post(app, `/api/admin/kyc/${h.account.id}/new-key`, {}, op.token);
    expect(r.statusCode).toBe(200);
    expect(r.json().registration).toEqual({ signer: k2.pubkey, nameHash: first.nameHash, salt: first.salt });
    // 다시 불러도 같은 값
    expect((await post(app, `/api/admin/kyc/${h.account.id}/new-key`, {}, op.token)).json().registration).toEqual(r.json().registration);
    // 새 열쇠 줄의 이름·소금은 자기 줄만(보유자 계정의 이름 읽기는 아직 옛 열쇠)
    const f = await login(app, 'f@firm.example');
    await post(app, '/api/kyc', { role: 'firm', ...KYC }, f.token);
    await post(app, `/api/admin/kyc/${f.account.id}/approve`, {}, op.token);
    const none = await post(app, `/api/admin/kyc/${f.account.id}/new-key`, {}, op.token);
    expect(none.statusCode).toBe(409);
    expect(none.json().code).toBe('NO_NEW_KEY');
  });

  it('new-key/done: 체인에 새 열쇠가 등록(해지 안 됨)됐을 때만 계정의 서명 열쇠를 바꿈. 아니면 409 NOT_ON_CHAIN, 체인 없으면 503', async () => {
    const off = await holderWithNewKey(app);
    expect((await post(app, `/api/admin/kyc/${off.h.account.id}/new-key/done`, {}, off.op.token)).statusCode).toBe(503);

    const issuers = new Map<string, bigint>();
    const admin = await walletOf();
    const a = make({ rpc: (await fakeChain(admin.address, issuers)) as never, addresses: { program: REGISTRY_PROGRAM_ADDRESS } });
    const { op, h, k1, k2 } = await holderWithNewKey(a);
    const done = () => post(a, `/api/admin/kyc/${h.account.id}/new-key/done`, {}, op.token);
    expect((await post(a, `/api/admin/kyc/${h.account.id}/new-key/done`, {}, h.token)).statusCode).toBe(403);
    const notYet = await done();
    expect(notYet.statusCode).toBe(409);
    expect(notYet.json().code).toBe('NOT_ON_CHAIN');
    issuers.set(k2.pubkey, 5n); // 해지된 채로 있음
    expect((await done()).json().code).toBe('NOT_ON_CHAIN');
    expect((await get(a, '/api/me', h.token)).json().signer).toBe(k1.pubkey);
    issuers.set(k2.pubkey, 0n);
    const ok = await done();
    expect(ok.statusCode).toBe(200);
    expect(ok.json().account.signer).toBe(k2.pubkey);
    expect((await get(a, '/api/me', h.token)).json().signer).toBe(k2.pubkey);
    const row = (await get(a, '/api/admin/kyc', op.token)).json().find((x: { id: string }) => x.id === h.account.id);
    expect(row.newSigner).toBeNull();
    expect(row.registration.signer).toBe(k2.pubkey);
    // 바꾼 뒤에는 요청이 없으므로 409
    expect((await done()).json().code).toBe('NO_NEW_KEY');
  });
});

describe('최종 검토 Minor 2: 이메일마다 코드를 받는 수에 시간·하루 상한(맞혀 보기 한도)', () => {
  it('한 이메일에 1시간 10번, 하루 30번까지 코드를 줌(넘으면 429). 다른 이메일은 따로', async () => {
    const email = 'guess@firm.example';
    const code = (e = email) => post(app, '/api/login/code', { email: e }, undefined, `10.9.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`);
    for (let i = 0; i < CODE_PER_EMAIL_PER_HOUR; i++) { expect((await code()).statusCode, `${i}`).toBe(200); t += 61; }
    expect((await code()).json().code).toBe('RATE_LIMITED');
    expect((await code('other@firm.example')).statusCode).toBe(200);
    // 한 시간 뒤 다시 되지만 하루 상한까지
    let ok = CODE_PER_EMAIL_PER_HOUR;
    while (ok < CODE_PER_EMAIL_PER_DAY) {
      t += 3600;
      for (let i = 0; i < CODE_PER_EMAIL_PER_HOUR && ok < CODE_PER_EMAIL_PER_DAY; i++) { expect((await code()).statusCode).toBe(200); ok++; t += 61; }
    }
    t += 3600;
    expect((await code()).json().code).toBe('RATE_LIMITED');
    t += 24 * 3600;
    expect((await code()).statusCode).toBe(200);
    expect(CODE_PER_EMAIL_PER_HOUR * CODE_MAX_WRONG).toBeLessThanOrEqual(50);
  });
});
