import { describe, it, expect, beforeEach } from 'vitest';
import { generateKeyPair, getAddressFromPublicKey, signBytes } from '@solana/kit';
import { buildServer } from '../src/server';
import { openDb } from '../src/db';
import type { FastifyInstance } from 'fastify';

const SITE = 'https://ppr.example';
let t = 1_796_187_785; // 2026-12-02 05:03:05 UTC = 14:03:05 KST
const clock = { now: () => t };

async function newWallet() {
  const kp = await generateKeyPair();
  const address = await getAddressFromPublicKey(kp.publicKey);
  const sign = async (msg: string) =>
    Buffer.from(await signBytes(kp.privateKey, new TextEncoder().encode(msg))).toString('base64');
  return { address, sign };
}

let app: FastifyInstance;
beforeEach(() => {
  t = 1_796_187_785;
  const db = openDb(':memory:');
  app = buildServer({ db, rpc: null as never, feePayer: null as never, addresses: null as never, clock, siteOrigin: SITE });
  app.get('/api/_whoami', async (req) => ({ wallet: (await import('../src/auth')).requireWallet(req) }));
});

const challenge = async (wallet: string, ip = '10.0.0.1') =>
  app.inject({ method: 'POST', url: '/api/auth/challenge', payload: { wallet }, remoteAddress: ip });
const verify = (wallet: string, signature: string) =>
  app.inject({ method: 'POST', url: '/api/auth/verify', payload: { wallet, signature } });
const whoami = (token: string) =>
  app.inject({ method: 'GET', url: '/api/_whoami', headers: { authorization: `Bearer ${token}` } });

describe('본인 확인', () => {
  it('서명할 글: 사이트, 목적, 돈이 안 나감, 한국 시각, 마지막 줄 ppr:login:v1:', async () => {
    const w = await newWallet();
    const { message } = (await challenge(w.address)).json();
    const lines = message.split('\n');
    expect(lines).toHaveLength(5);
    expect(lines[0]).toBe('RWA장터 플랫폼에 로그인합니다.');
    expect(lines[1]).toBe(`사이트: ${SITE}`);
    expect(lines[2]).toBe('이 서명은 본인 확인용이며 돈이 나가지 않습니다.');
    expect(lines[3]).toBe('발급 시각: 2026-12-02 14:03:05 (한국 시각)');
    expect(lines[4]).toMatch(/^ppr:login:v1:[A-Za-z0-9_-]{16,}$/);
  });

  it('정상: challenge → 서명 → verify → 표로 지갑 주소를 얻는다', async () => {
    const w = await newWallet();
    const { message } = (await challenge(w.address)).json();
    const r = await verify(w.address, await w.sign(message));
    expect(r.statusCode).toBe(200);
    const { token } = r.json();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const me = await whoami(token);
    expect(me.statusCode).toBe(200);
    expect(me.json().wallet).toBe(w.address);
  });

  it('표가 없거나 틀리면 401', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/_whoami' })).statusCode).toBe(401);
    expect((await whoami('nope')).statusCode).toBe(401);
  });

  it('다른 지갑의 서명 → 401', async () => {
    const a = await newWallet();
    const b = await newWallet();
    const { message } = (await challenge(a.address)).json();
    const r = await verify(a.address, await b.sign(message));
    expect(r.statusCode).toBe(401);
    expect(r.json().code).toBe('UNAUTHORIZED');
  });

  it('글 전체가 서명돼야 한다(일부만 서명하면 401)', async () => {
    const w = await newWallet();
    const { message } = (await challenge(w.address)).json();
    const r = await verify(w.address, await w.sign(message.split('\n').slice(-1)[0]));
    expect(r.statusCode).toBe(401);
  });

  it('5분 지난 문구 → 401', async () => {
    const w = await newWallet();
    const { message } = (await challenge(w.address)).json();
    t += 5 * 60 + 1;
    expect((await verify(w.address, await w.sign(message))).statusCode).toBe(401);
  });

  it('같은 문구로 두 번째 verify → 401', async () => {
    const w = await newWallet();
    const { message } = (await challenge(w.address)).json();
    const sig = await w.sign(message);
    expect((await verify(w.address, sig)).statusCode).toBe(200);
    expect((await verify(w.address, sig)).statusCode).toBe(401);
  });

  it('10분 지난 표 → 401', async () => {
    const w = await newWallet();
    const { message } = (await challenge(w.address)).json();
    const { token } = (await verify(w.address, await w.sign(message))).json();
    t += 9 * 60;
    expect((await whoami(token)).statusCode).toBe(200);
    t += 61;
    expect((await whoami(token)).statusCode).toBe(401);
  });

  it('문구를 받지 않은 지갑 → 401, 잘못된 주소 → 400', async () => {
    const w = await newWallet();
    expect((await verify(w.address, 'AAAA')).statusCode).toBe(401);
    expect((await challenge('not-an-address')).statusCode).toBe(400);
  });

  it('남이 같은 지갑의 문구를 다시 받아도 먼저 받은 글의 서명은 통한다', async () => {
    const w = await newWallet();
    const first = (await challenge(w.address)).json().message;
    await challenge(w.address, '10.0.0.2');
    await challenge(w.address, '10.0.0.3');
    expect((await verify(w.address, await w.sign(first))).statusCode).toBe(200);
  });

  it('지갑마다 대기 문구는 5개까지, 오래된 것부터 버린다', async () => {
    const w = await newWallet();
    const msgs: string[] = [];
    for (let i = 0; i < 6; i++) { t += 1; msgs.push((await challenge(w.address, `10.1.0.${i}`)).json().message); }
    expect((await verify(w.address, await w.sign(msgs[0]))).statusCode).toBe(401);
    expect((await verify(w.address, await w.sign(msgs[5]))).statusCode).toBe(200);
  });

  it('만료된 문구와 표는 challenge 때 지운다', async () => {
    const db = (app as any).authCtx.db;
    const w = await newWallet();
    const { message } = (await challenge(w.address)).json();
    const { token } = (await verify(w.address, await w.sign(message))).json();
    await challenge((await newWallet()).address);
    expect(db.prepare('SELECT count(*) c FROM auth_challenges').get().c).toBe(1);
    t += 11 * 60;
    await challenge((await newWallet()).address);
    expect(db.prepare('SELECT count(*) c FROM auth_challenges').get().c).toBe(1);
    expect(db.prepare('SELECT count(*) c FROM auth_tokens WHERE token=?').get(token).c).toBe(0);
  });

  it('같은 접속지에서 1분에 20번 넘게 challenge → 429, 1분 뒤 다시 된다', async () => {
    for (let i = 0; i < 20; i++) expect((await challenge((await newWallet()).address, '10.2.0.1')).statusCode).toBe(200);
    const r = await challenge((await newWallet()).address, '10.2.0.1');
    expect(r.statusCode).toBe(429);
    expect(r.json().code).toBe('RATE_LIMITED');
    expect((await challenge((await newWallet()).address, '10.2.0.9')).statusCode).toBe(200);
    t += 61;
    expect((await challenge((await newWallet()).address, '10.2.0.1')).statusCode).toBe(200);
  });

  it('서버 전체로 1분에 600번 넘으면 429', async () => {
    for (let i = 0; i < 600; i++) {
      const r = await app.inject({ method: 'POST', url: '/api/auth/challenge', payload: { wallet: (await newWallet()).address }, remoteAddress: `10.3.${i >> 8}.${i & 255}` });
      expect(r.statusCode).toBe(200);
    }
    expect((await challenge((await newWallet()).address, '10.4.0.1')).statusCode).toBe(429);
  });

  it('서버 전체 한도로 거절된 요청은 접속지 한도를 쓰지 않음(P2 코드 리뷰 8): 전체가 찬 동안 20번 거절된 접속지도 전체가 풀리면 바로 받음', async () => {
    for (let i = 0; i < 600; i++) {
      await app.inject({ method: 'POST', url: '/api/auth/challenge', payload: { wallet: (await newWallet()).address }, remoteAddress: `10.5.${i >> 8}.${i & 255}` });
    }
    t += 30;
    for (let i = 0; i < 20; i++) expect((await challenge((await newWallet()).address, '10.6.0.1')).statusCode).toBe(429);
    t += 31; // 처음 600번은 1분이 지남. 거절된 20번(30초 전)이 접속지 한도에 세졌다면 여기서도 429
    expect((await challenge((await newWallet()).address, '10.6.0.1')).statusCode).toBe(200);
  });
});

describe('로그인 한도를 시험에서만 바꿈(D Task 9, D-229 이어서)', () => {
  it('challengeRatePerMinFromEnv: PPR_TEST=1일 때만 PPR_TEST_CHALLENGE_RATE_PER_MIN을 씀. 양의 정수가 아니면 시작하지 않음', async () => {
    const { challengeRatePerMinFromEnv } = await import('../src/auth');
    expect(challengeRatePerMinFromEnv({})).toBeUndefined();
    expect(challengeRatePerMinFromEnv({ PPR_TEST_CHALLENGE_RATE_PER_MIN: '200' })).toBeUndefined();
    expect(challengeRatePerMinFromEnv({ PPR_TEST: '1' })).toBeUndefined();
    expect(challengeRatePerMinFromEnv({ PPR_TEST: '1', PPR_TEST_CHALLENGE_RATE_PER_MIN: '200' })).toBe(200);
    for (const bad of ['0', '-1', '1.5', 'abc', '', ' 20']) {
      expect(() => challengeRatePerMinFromEnv({ PPR_TEST: '1', PPR_TEST_CHALLENGE_RATE_PER_MIN: bad }), bad).toThrow(/PPR_TEST_CHALLENGE_RATE_PER_MIN/);
    }
  });

  it('buildServer에 challengeRatePerMin을 주면 접속지 한도가 그 값(전체 한도 600은 그대로). 주지 않으면 20 그대로', async () => {
    const db = openDb(':memory:');
    const wide = buildServer({ db, rpc: null as never, feePayer: null as never, addresses: null as never, clock, siteOrigin: SITE, challengeRatePerMin: 25 });
    const ask = async (ip: string) => wide.inject({ method: 'POST', url: '/api/auth/challenge', payload: { wallet: (await newWallet()).address }, remoteAddress: ip });
    for (let i = 0; i < 25; i++) expect((await ask('10.7.0.1')).statusCode).toBe(200);
    expect((await ask('10.7.0.1')).statusCode).toBe(429);
    // 기본 서버(beforeEach의 app)는 20 그대로
    for (let i = 0; i < 20; i++) expect((await challenge((await newWallet()).address, '10.8.0.1')).statusCode).toBe(200);
    expect((await challenge((await newWallet()).address, '10.8.0.1')).statusCode).toBe(429);
  });
});

describe('쉬운 문구(P2 코드 리뷰 7)', () => {
  it('체인 접속 없이 보유자 이름 넣기 → 503 CHAIN_UNAVAILABLE, 글에 "체인"·"해시"가 없음', async () => {
    const w = await newWallet();
    const { message } = (await challenge(w.address)).json();
    const { token } = (await verify(w.address, await w.sign(message))).json();
    const r = await app.inject({ method: 'POST', url: '/api/issuers', payload: { pubkey: w.address, name: '가' }, headers: { authorization: `Bearer ${token}` } });
    expect(r.statusCode).toBe(503);
    expect(r.json()).toEqual({ code: 'CHAIN_UNAVAILABLE', message: '지금 기록 저장소에 연결할 수 없습니다. 잠시 뒤 다시 시도하세요.' });
  });
  it('중계 서버의 사용자 글(RELAY_ERRORS)에 "체인"·"해시"·"블록"이 없음', async () => {
    const { RELAY_ERRORS } = await import('../src/relay');
    for (const [code, { message }] of Object.entries(RELAY_ERRORS)) expect(message, code).not.toMatch(/체인|해시|블록/);
  });
});
