import { beforeEach, describe, it, expect, vi } from 'vitest';
import {
  getAddressDecoder,
  getBase64EncodedWireTransaction,
  type Address,
  type Transaction,
} from '@solana/kit';
import { COPY } from '../lib/copy';
import { loginMessage } from '@ppr/relay/auth';
import { relayErrorText, uiErrorText } from '../lib/errors';
import { ApiError, LoginCancelledError, LoginMessageError, RelayClient, ServerUnreachableError, pingServer } from '../lib/api';
import { WalletRejectedError, type WalletPort } from '../lib/wallet';
import { BlobFormatError } from '@ppr/crypto';

const addr = (n: number): Address => getAddressDecoder().decode(new Uint8Array(32).fill(n));
const BASE = 'http://relay.test';
const SIG = new Uint8Array(64).map((_, i) => i);
/** 화면의 주소(로그인 글의 "사이트:" 줄과 같아야 함, M-11) */
const ORIGIN = 'http://localhost:3000';
/** 중계 서버의 진짜 로그인 글(apps/relay/src/auth.ts loginMessage, T3-b) */
const LOGIN_TEXT = loginMessage(ORIGIN, 1_796_187_785, 'abc_DEF-123');

type Call = { method: string; path: string; auth: string | null; body: unknown };
type Answer = { status: number; body?: unknown; raw?: string };
type Route = (c: Call, n: number) => Answer;

/** 가짜 fetch: 길(메서드 + 경로)마다 답을 정함. 부른 것을 차례로 적어 둠 */
function fakeServer(routes: Record<string, Route>) {
  const calls: Call[] = [];
  const counts: Record<string, number> = {};
  const fetchImpl = vi.fn(async (url: string | URL, init?: RequestInit) => {
    const u = new URL(String(url));
    expect(u.origin).toBe(BASE);
    const method = init?.method ?? 'GET';
    const headers = new Headers(init?.headers);
    const c: Call = { method, path: u.pathname + u.search, auth: headers.get('authorization'), body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(c);
    const key = `${method} ${u.pathname}`;
    counts[key] = (counts[key] ?? 0) + 1;
    const r = routes[key];
    if (!r) throw new Error(`없는 길: ${key}`);
    const a = r(c, counts[key]!);
    return new Response(a.raw ?? JSON.stringify(a.body), { status: a.status, headers: { 'content-type': 'application/json' } });
  });
  return { fetchImpl, calls, counts };
}

function wallet(a = addr(30)) {
  const signed: Uint8Array[] = [];
  const w: WalletPort = {
    kind: 'test',
    address: a,
    signTransaction: async (tx: Transaction) => tx,
    signMessage: async (b: Uint8Array) => { signed.push(b); return SIG; },
  };
  return { w, signed };
}

// 표는 sessionStorage(지갑 주소별)에도 둠. Node에도 sessionStorage가 있어 시험마다 비움
beforeEach(() => {
  try {
    globalThis.sessionStorage?.clear();
  } catch {
    // sessionStorage가 없는 실행 환경
  }
});

const loginRoutes = (tokens: string[]): Record<string, Route> => {
  let i = 0;
  return {
    'POST /api/auth/challenge': () => ({ status: 200, body: { message: LOGIN_TEXT } }),
    'POST /api/auth/verify': () => ({ status: 200, body: { token: tokens[i++] ?? 'T?' } }),
  };
};

describe('RelayClient.login(계획 "본인 확인과 역할", D-39)', () => {
  it('challenge → signMessage(글 전체의 UTF-8) → verify(signature base64) → 표', async () => {
    const { w, signed } = wallet();
    const { fetchImpl, calls } = fakeServer(loginRoutes(['T1']));
    const c = new RelayClient(BASE, () => w, fetchImpl as typeof fetch, { siteOrigin: ORIGIN });
    expect(await c.login()).toBe('T1');
    expect(calls.map((x) => `${x.method} ${x.path}`)).toEqual(['POST /api/auth/challenge', 'POST /api/auth/verify']);
    expect(calls[0]!.body).toEqual({ wallet: w.address });
    expect(signed).toEqual([new TextEncoder().encode(LOGIN_TEXT)]);
    expect(calls[1]!.body).toEqual({ wallet: w.address, signature: Buffer.from(SIG).toString('base64') });
  });

  it('지갑이 없으면 던지고 서버를 부르지 않는다', async () => {
    const { fetchImpl } = fakeServer({});
    const c = new RelayClient(BASE, () => null, fetchImpl as typeof fetch, { siteOrigin: ORIGIN });
    await expect(c.login()).rejects.toThrow();
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('로그인 서명을 거절함(I-1, T3-e)', () => {
  /** Phantom처럼 서명 창을 닫는 가짜 지갑 */
  const declining = (): WalletPort => ({
    kind: 'phantom', address: addr(30),
    signTransaction: async (tx: Transaction) => tx,
    signMessage: async () => { throw new WalletRejectedError(new Error('User rejected the request.')); },
  });

  it('지갑이 로그인 글 서명을 거절하면 LoginCancelledError이고 verify·목록 요청을 보내지 않는다. 화면 글은 "서버가 알 수 없는 답"이 아니라 로그인 취소', async () => {
    const { fetchImpl, counts } = fakeServer({ ...loginRoutes(['T1']), 'GET /api/contact-requests': () => ({ status: 200, body: [] }) });
    const c = new RelayClient(BASE, () => declining(), fetchImpl as typeof fetch, { siteOrigin: ORIGIN });
    const err = await c.listContactRequests('viewer').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LoginCancelledError);
    expect(counts['POST /api/auth/challenge']).toBe(1);
    expect(counts['POST /api/auth/verify']).toBeUndefined();
    expect(counts['GET /api/contact-requests']).toBeUndefined();
    expect(uiErrorText(err)).toBe(COPY.errors.loginCancelled);
    expect(uiErrorText(err)).not.toBe(COPY.errors.unknown);
    expect(COPY.errors.loginCancelled).not.toContain('서버');
  });

  it('지갑이 WalletRejectedError가 아닌 오류로 서명하지 못해도 로그인 취소로 본다(서버 탓이 아님)', async () => {
    const { fetchImpl } = fakeServer({ ...loginRoutes(['T1']) });
    const odd: WalletPort = { ...declining(), signMessage: async () => { throw new Error('popup closed'); } };
    const c = new RelayClient(BASE, () => odd, fetchImpl as typeof fetch, { siteOrigin: ORIGIN });
    const err = await c.createContactRequest(addr(50), '메모').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LoginCancelledError);
    expect(uiErrorText(err)).toBe(COPY.errors.loginCancelled);
  });

  // 기대 하나를 바꿈(P4 Task 3 리뷰 지시, D-118): 그 밖의 오류는 서버를 탓하는 unknown이 아니라 중립 글 clientFailed
  it('uiErrorText: ApiError는 서버 code의 글, 닿지 않음은 연결 글, 그 밖은 중립 글', () => {
    expect(uiErrorText(new ApiError('DUPLICATE_PENDING', 409))).toBe(COPY.errors.DUPLICATE_PENDING);
    expect(uiErrorText(new ServerUnreachableError())).toBe(COPY.errors.serverUnreachable);
    expect(uiErrorText(new LoginMessageError('x'))).toBe(COPY.errors.loginMessageMismatch);
    expect(uiErrorText(new Error('?'))).toBe(COPY.errors.clientFailed);
  });
});

describe('로그인 글의 모양을 확인한 뒤에만 서명함(M-11, T3-a)', () => {
  const lines = LOGIN_TEXT.split('\n');
  const bad: Record<string, string> = {
    '다른 사이트의 글': loginMessage('https://evil.example', 1_796_187_785, 'abc'),
    '줄이 넷': lines.slice(0, 4).join('\n'),
    '줄이 여섯': [...lines, 'ppr:login:v1:more'].join('\n'),
    '마지막 줄의 판이 다름': [...lines.slice(0, 4), 'ppr:login:v2:abc'].join('\n'),
    '마지막 줄의 무작위 문구에 다른 글자': [...lines.slice(0, 4), 'ppr:login:v1:abc def'].join('\n'),
    '마지막 줄의 무작위 문구가 없음': [...lines.slice(0, 4), 'ppr:login:v1:'].join('\n'),
    '첫 줄이 다름': ['다른 서비스에 로그인합니다.', ...lines.slice(1)].join('\n'),
    '셋째 줄이 다름': [...lines.slice(0, 2), '이 서명으로 돈을 보냅니다.', ...lines.slice(3)].join('\n'),
    '시각 줄이 다름': [...lines.slice(0, 3), '발급 시각: 어제', lines[4]].join('\n'),
    '글이 아님': '',
  };

  for (const [name, message] of Object.entries(bad)) {
    it(`${name}이면 서명하지 않고 LoginMessageError, verify를 부르지 않음`, async () => {
      const { w, signed } = wallet();
      const { fetchImpl, counts } = fakeServer({
        'POST /api/auth/challenge': () => ({ status: 200, body: { message } }),
        'POST /api/auth/verify': () => ({ status: 200, body: { token: 'T' } }),
      });
      const c = new RelayClient(BASE, () => w, fetchImpl as typeof fetch, { siteOrigin: ORIGIN });
      const err = await c.login().catch((e: unknown) => e);
      expect(err).toBeInstanceOf(LoginMessageError);
      expect(signed).toEqual([]);
      expect(counts['POST /api/auth/verify']).toBeUndefined();
      expect(uiErrorText(err)).toBe(COPY.errors.loginMessageMismatch);
    });
  }

  it('화면 주소를 모르면(siteOrigin 없음, location 없음) 서명하지 않음', async () => {
    const { w, signed } = wallet();
    const { fetchImpl } = fakeServer(loginRoutes(['T1']));
    const c = new RelayClient(BASE, () => w, fetchImpl as typeof fetch);
    expect(await c.login().catch((e: unknown) => e)).toBeInstanceOf(LoginMessageError);
    expect(signed).toEqual([]);
  });

  it('중계 서버의 진짜 글(사이트 = 화면 주소)이면 서명함', async () => {
    const { w, signed } = wallet();
    const { fetchImpl } = fakeServer(loginRoutes(['T1']));
    const c = new RelayClient(BASE, () => w, fetchImpl as typeof fetch, { siteOrigin: ORIGIN });
    expect(await c.login()).toBe('T1');
    expect(signed.length).toBe(1);
    expect(LOGIN_TEXT.split('\n')).toHaveLength(5);
  });
});

describe('표가 만료돼 401이 옴(Review Focus 4)', () => {
  it('표가 있는 요청이 401이면 한 번 다시 로그인하고 같은 요청을 다시 보내 성공한다', async () => {
    const { w } = wallet();
    const { fetchImpl, calls, counts } = fakeServer({
      ...loginRoutes(['T1', 'T2']),
      'POST /api/issuers': (c) => (c.auth === 'Bearer T2' ? { status: 200, body: { pubkey: addr(40), name: '모의' } } : { status: 401, body: { code: 'UNAUTHORIZED', message: 'x' } }),
    });
    const c = new RelayClient(BASE, () => w, fetchImpl as typeof fetch, { siteOrigin: ORIGIN });
    await c.login(); // T1을 받아 둠(만료된 표 흉내)
    await c.putIssuerName(addr(40), '모의');
    expect(counts['POST /api/issuers']).toBe(2);
    expect(counts['POST /api/auth/verify']).toBe(2);
    const sends = calls.filter((x) => x.path === '/api/issuers');
    expect(sends.map((x) => x.auth)).toEqual(['Bearer T1', 'Bearer T2']);
    expect(sends[0]!.body).toEqual(sends[1]!.body); // 같은 요청(적은 내용 그대로)
    expect(sends[1]!.body).toEqual({ pubkey: addr(40), name: '모의' });
  });

  it('두 번째도 401이면 ApiError(UNAUTHORIZED)이고 세 번째 시도는 없다', async () => {
    const { w } = wallet();
    const { fetchImpl, counts } = fakeServer({
      ...loginRoutes(['T1', 'T2', 'T3']),
      'GET /api/contact-requests': () => ({ status: 401, body: { code: 'UNAUTHORIZED', message: 'x' } }),
    });
    const c = new RelayClient(BASE, () => w, fetchImpl as typeof fetch, { siteOrigin: ORIGIN });
    const err = await c.listContactRequests('viewer').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).code).toBe('UNAUTHORIZED');
    expect((err as ApiError).status).toBe(401);
    expect((err as ApiError).userText).toBe(COPY.errors.UNAUTHORIZED);
    expect(counts['GET /api/contact-requests']).toBe(2);
  });

  it('표가 없으면 먼저 로그인하고, 받은 표는 다음 요청에 다시 쓴다', async () => {
    const { w } = wallet();
    const { fetchImpl, calls, counts } = fakeServer({
      ...loginRoutes(['T1']),
      'GET /api/contact-requests': () => ({ status: 200, body: [] }),
      'POST /api/contact-requests': () => ({ status: 200, body: { id: 7 } }),
      'POST /api/contact-requests/7/decision': () => ({ status: 200, body: { status: 'approved' } }),
    });
    const c = new RelayClient(BASE, () => w, fetchImpl as typeof fetch, { siteOrigin: ORIGIN });
    expect(await c.listContactRequests('holder')).toEqual([]);
    expect(await c.createContactRequest(addr(50), '메모')).toEqual({ id: 7 });
    expect(await c.decide(7, true, '담당 부서')).toEqual({ status: 'approved' });
    expect(counts['POST /api/auth/verify']).toBe(1);
    const p = calls.filter((x) => !x.path.startsWith('/api/auth'));
    expect(p.map((x) => `${x.method} ${x.path} ${x.auth}`)).toEqual([
      'GET /api/contact-requests?role=holder Bearer T1',
      'POST /api/contact-requests Bearer T1',
      'POST /api/contact-requests/7/decision Bearer T1',
    ]);
    expect(p[1]!.body).toEqual({ asset: addr(50), memo: '메모' });
    expect(p[2]!.body).toEqual({ approve: true, contact: '담당 부서' });
  });

  it('다른 지갑으로 바꾸면 그 지갑의 표를 새로 받는다', async () => {
    const a = wallet(addr(31));
    const b = wallet(addr(32));
    let current = a.w;
    const { fetchImpl, counts } = fakeServer({ ...loginRoutes(['TA', 'TB']), 'GET /api/contact-requests': () => ({ status: 200, body: [] }) });
    const c = new RelayClient(BASE, () => current, fetchImpl as typeof fetch, { siteOrigin: ORIGIN });
    await c.listContactRequests('viewer');
    current = b.w;
    await c.listContactRequests('viewer');
    expect(counts['POST /api/auth/verify']).toBe(2);
  });

  it('받은 표는 sessionStorage(지갑 주소별)에도 두어 새 RelayClient도 다시 쓴다', async () => {
    const { w } = wallet(addr(33));
    const { fetchImpl, counts } = fakeServer({ ...loginRoutes(['TS']), 'GET /api/contact-requests': () => ({ status: 200, body: [] }) });
    await new RelayClient(BASE, () => w, fetchImpl as typeof fetch, { siteOrigin: ORIGIN }).login();
    if (typeof sessionStorage !== 'undefined') expect(sessionStorage.getItem(`ppr:token:${w.address}`)).toBe('TS');
    const c2 = new RelayClient(BASE, () => w, fetchImpl as typeof fetch, { siteOrigin: ORIGIN });
    await c2.listContactRequests('viewer');
    expect(counts['POST /api/auth/verify']).toBe(typeof sessionStorage !== 'undefined' ? 1 : 2);
    c2.forget(w.address);
    if (typeof sessionStorage !== 'undefined') expect(sessionStorage.getItem(`ppr:token:${w.address}`)).toBeNull();
  });
});

describe('서버 부르기의 오류', () => {
  it('fetch가 TypeError면 ServerUnreachableError', async () => {
    const { w } = wallet();
    const fetchImpl = vi.fn(async () => { throw new TypeError('Failed to fetch'); });
    const c = new RelayClient(BASE, () => w, fetchImpl as unknown as typeof fetch, { siteOrigin: ORIGIN });
    await expect(c.issuers()).rejects.toBeInstanceOf(ServerUnreachableError);
    const tx = { messageBytes: new Uint8Array([1, 2, 3]), signatures: { [addr(1)]: null } } as unknown as Transaction;
    await expect(c.relay(tx)).rejects.toBeInstanceOf(ServerUnreachableError);
  });

  it('오류 JSON은 ApiError로 바뀌고 userText는 relayErrorText의 결과', async () => {
    const { w } = wallet();
    const detail = { code: 6007 };
    const { fetchImpl } = fakeServer({
      'GET /api/assets': () => ({ status: 400, body: { code: 'BAD_QUERY', message: 'server words' } }),
      'GET /api/assets/X': () => ({ status: 500, raw: 'not json' }),
    });
    const c = new RelayClient(BASE, () => w, fetchImpl as typeof fetch, { siteOrigin: ORIGIN });
    const e1 = (await c.assets({ type: 999 }).catch((e: unknown) => e)) as ApiError;
    expect(e1).toBeInstanceOf(ApiError);
    expect(e1.code).toBe('BAD_QUERY');
    expect(e1.status).toBe(400);
    expect(e1.userText).toBe(relayErrorText({ code: 'BAD_QUERY' }));
    const e2 = (await c.assetText('X' as Address).catch((e: unknown) => e)) as ApiError;
    expect(e2).toBeInstanceOf(ApiError);
    expect(e2.status).toBe(500);
    expect(e2.userText).toBe(COPY.errors.unknown);
    // CHAIN_REJECTED의 detail.code는 등록부 오류 번호의 글
    const e3 = new ApiError('CHAIN_REJECTED', 422, detail);
    expect(e3.userText).toBe(COPY.errors.chain[6007]);
  });
});

describe('서버 주소와 본문', () => {
  it('relay(tx)의 본문은 {"tx": <base64 wire>}이고 {signature}를 돌려줌', async () => {
    const { w } = wallet();
    const { fetchImpl, calls } = fakeServer({ 'POST /api/relay': () => ({ status: 200, body: { signature: 'S' } }) });
    const c = new RelayClient(BASE, () => w, fetchImpl as typeof fetch, { siteOrigin: ORIGIN });
    const messageBytes = new Uint8Array([1, 2, 3]) as never;
    const tx = { messageBytes, signatures: { [addr(1)]: null } } as unknown as Transaction;
    expect(await c.relay(tx)).toEqual({ signature: 'S' });
    expect(calls[0]!.body).toEqual({ tx: getBase64EncodedWireTransaction(tx) });
    expect(calls[0]!.auth).toBeNull(); // API-01은 표를 쓰지 않음
  });

  it('assets(q)는 type·idHash를 쿼리로, assetText는 API-03 글 그대로, issuers는 목록', async () => {
    const { w } = wallet();
    const text = '{"asset":"A","assetType":1}';
    const rows = [{ asset: 'A', assetType: 1, registeredAt: 1, computedAt: 2, slot: 3, records: 0, lastRecordAt: null, duplicates: 0 }];
    const { fetchImpl, calls } = fakeServer({
      'GET /api/assets': () => ({ status: 200, body: rows }),
      [`GET /api/assets/${addr(8)}`]: () => ({ status: 200, raw: text }),
      'GET /api/issuers': () => ({ status: 200, body: [{ pubkey: 'P', name: 'N' }] }),
    });
    const c = new RelayClient(`${BASE}/`, () => w, fetchImpl as typeof fetch, { siteOrigin: ORIGIN });
    const idHash = 'ab'.repeat(32);
    expect(await c.assets({ type: 1, idHash })).toEqual(rows);
    expect(await c.assets()).toEqual(rows);
    expect(await c.assetText(addr(8))).toBe(text);
    expect(await c.issuers()).toEqual([{ pubkey: 'P', name: 'N' }]);
    expect(calls.map((x) => x.path)).toEqual([`/api/assets?type=1&idHash=${idHash}`, '/api/assets', `/api/assets/${addr(8)}`, '/api/issuers']);
    expect(calls.every((x) => x.auth === null)).toBe(true);
  });
});

describe('서버에 닿아 보기(pingServer, P3-24, Task 5 리뷰)', () => {
  const relayWith = (issuers: () => Promise<unknown>) => ({ issuers }) as unknown as Pick<RelayClient, 'issuers'>;

  it('답이 오면 true. 오류 답(ApiError)도 서버가 답한 것이라 true', async () => {
    expect(await pingServer(relayWith(async () => []))).toBe(true);
    expect(await pingServer(relayWith(async () => { throw new ApiError('INTERNAL', 500); }))).toBe(true);
  });

  it('닿지 않으면(ServerUnreachableError) false', async () => {
    expect(await pingServer(relayWith(async () => { throw new ServerUnreachableError(); }))).toBe(false);
  });

  it('한도 안에 답이 없으면 false', async () => {
    const started = Date.now();
    expect(await pingServer(relayWith(() => new Promise(() => {})), 50)).toBe(false);
    expect(Date.now() - started).toBeLessThan(2_000);
  });
});

describe('로그인 하나를 나눠 씀(Task 3 리뷰, Task 10)', () => {
  it('표 없이 동시에 인증 요청을 여러 개 보내도 로그인(서명)은 한 번이다', async () => {
    const { w, signed } = wallet();
    const { fetchImpl, counts } = fakeServer({
      ...loginRoutes(['T1', 'T2']),
      'GET /api/contact-requests': () => ({ status: 200, body: [] }),
      'POST /api/contact-requests': () => ({ status: 200, body: { id: 1 } }),
    });
    const c = new RelayClient(BASE, () => w, fetchImpl as typeof fetch, { siteOrigin: ORIGIN });
    await Promise.all([c.listContactRequests('viewer'), c.listContactRequests('holder'), c.createContactRequest(addr(50), '메모')]);
    expect(signed.length).toBe(1);
    expect(counts['POST /api/auth/challenge']).toBe(1);
    expect(counts['POST /api/auth/verify']).toBe(1);
  });

  it('로그인이 실패하면 다음 요청은 다시 로그인을 시도한다(실패를 붙들고 있지 않음)', async () => {
    const { w, signed } = wallet();
    let n = 0;
    const { fetchImpl } = fakeServer({
      'POST /api/auth/challenge': () => ({ status: 200, body: { message: LOGIN_TEXT } }),
      'POST /api/auth/verify': () => (++n === 1 ? { status: 401, body: { code: 'UNAUTHORIZED', message: 'x' } } : { status: 200, body: { token: 'T2' } }),
      'GET /api/contact-requests': () => ({ status: 200, body: [] }),
    });
    const c = new RelayClient(BASE, () => w, fetchImpl as typeof fetch, { siteOrigin: ORIGIN });
    await expect(c.listContactRequests('viewer')).rejects.toBeInstanceOf(ApiError);
    await expect(c.listContactRequests('viewer')).resolves.toEqual([]);
    expect(signed.length).toBe(2);
  });

  it('만료된 표로 동시에 보낸 요청들이 함께 401을 받아도 다시 서명은 한 번이다', async () => {
    const { w, signed } = wallet();
    const { fetchImpl } = fakeServer({
      ...loginRoutes(['T1', 'T2', 'T3']),
      'GET /api/contact-requests': (c) => (c.auth === 'Bearer T2' ? { status: 200, body: [] } : { status: 401, body: { code: 'UNAUTHORIZED', message: 'x' } }),
    });
    const c = new RelayClient(BASE, () => w, fetchImpl as typeof fetch, { siteOrigin: ORIGIN });
    await c.login(); // T1(만료된 표)
    signed.length = 0;
    await Promise.all([c.listContactRequests('viewer'), c.listContactRequests('holder')]);
    expect(signed.length).toBe(1);
  });
});

describe('로그인이 다시 필요해도 적던 글은 남는다(PF-5)', () => {
  it('접촉 요청의 메모는 401 뒤 다시 로그인하고 같은 글 그대로 다시 보낸다', async () => {
    const { w } = wallet();
    const memo = '<i>견적 문의</i> & 줄바꿈\n두 번째 줄';
    const { fetchImpl, calls } = fakeServer({
      ...loginRoutes(['T1', 'T2']),
      'POST /api/contact-requests': (c) => (c.auth === 'Bearer T2' ? { status: 200, body: { id: 9 } } : { status: 401, body: { code: 'UNAUTHORIZED', message: 'x' } }),
    });
    const c = new RelayClient(BASE, () => w, fetchImpl as typeof fetch, { siteOrigin: ORIGIN });
    await c.login();
    expect(await c.createContactRequest(addr(50), memo)).toEqual({ id: 9 });
    const sends = calls.filter((x) => x.path === '/api/contact-requests');
    expect(sends.map((x) => x.body)).toEqual([{ asset: addr(50), memo }, { asset: addr(50), memo }]);
  });

  it('승인의 연락 방법도 401 뒤 같은 글 그대로 다시 보낸다', async () => {
    const { w } = wallet();
    const { fetchImpl, calls } = fakeServer({
      ...loginRoutes(['T1', 'T2']),
      'POST /api/contact-requests/5/decision': (c) => (c.auth === 'Bearer T2' ? { status: 200, body: { status: 'approved' } } : { status: 401, body: { code: 'UNAUTHORIZED', message: 'x' } }),
    });
    const c = new RelayClient(BASE, () => w, fetchImpl as typeof fetch, { siteOrigin: ORIGIN });
    await c.login();
    expect(await c.decide(5, true, '담당 부서 02-000')).toEqual({ status: 'approved' });
    const sends = calls.filter((x) => x.path.endsWith('/decision'));
    expect(sends.map((x) => x.body)).toEqual([{ approve: true, contact: '담당 부서 02-000' }, { approve: true, contact: '담당 부서 02-000' }]);
  });
});

describe('로그인 나눠 쓰기의 뒷정리와 지갑 구분', () => {
  it('로그인하는 사이 연결을 끊으면(forget) 그 표를 저장하지 않고, 새 로그인의 기록을 지우지 않는다', async () => {
    const { w } = wallet();
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let n = 0;
    const { fetchImpl } = fakeServer({
      'POST /api/auth/challenge': () => ({ status: 200, body: { message: LOGIN_TEXT } }),
      'POST /api/auth/verify': () => ({ status: 200, body: { token: `T${++n}` } }),
    });
    // 첫 로그인의 서명을 붙잡아 둠
    let first = true;
    const slow: WalletPort = { ...w, signMessage: async (b) => { if (first) { first = false; await gate; } return w.signMessage(b); } };
    const c = new RelayClient(BASE, () => slow, fetchImpl as typeof fetch, { siteOrigin: ORIGIN });
    const p1 = c.login();
    await Promise.resolve();
    c.forget(slow.address); // 연결 끊기
    const p2 = c.login(); // 새 로그인(다시 연결)
    expect(await p2).toBe('T1'); // 새 로그인이 먼저 끝남(서버가 준 첫 표)
    release();
    expect(await p1).toBe('T2'); // 끊기 전 로그인은 뒤늦게 끝남
    // 끊은 뒤 시작한 로그인(T1)의 표만 저장돼 있음: 뒤늦게 끝난 끊기 전 로그인(T2)이 덮어쓰지 않음
    expect(sessionStorage.getItem(`ppr:token:${slow.address}`)).toBe('T1');
  });

  it('지갑마다 로그인과 표가 따로다', async () => {
    const a = wallet(addr(31));
    const b = wallet(addr(32));
    let cur = a.w;
    let n = 0;
    const { fetchImpl, counts } = fakeServer({
      'POST /api/auth/challenge': () => ({ status: 200, body: { message: LOGIN_TEXT } }),
      'POST /api/auth/verify': () => ({ status: 200, body: { token: `T${++n}` } }),
    });
    const c = new RelayClient(BASE, () => cur, fetchImpl as typeof fetch, { siteOrigin: ORIGIN });
    const ta = c.login();
    cur = b.w;
    const tb = c.login();
    const [x, y] = await Promise.all([ta, tb]);
    expect(x).not.toBe(y);
    expect(counts['POST /api/auth/verify']).toBe(2);
    expect(a.signed.length).toBe(1);
    expect(b.signed.length).toBe(1);
    expect(sessionStorage.getItem(`ppr:token:${a.w.address}`)).toBe(x);
    expect(sessionStorage.getItem(`ppr:token:${b.w.address}`)).toBe(y);
  });
});

describe('RelayClient 소개(API-03 소개 읽기, API-10 쓰기, P4 Task 5)', () => {
  const A = addr(55);
  it('putIntro는 PUT /api/assets/:address/intro에 표를 붙여 { intro, isPublic }을 보낸다', async () => {
    const { w } = wallet();
    const { fetchImpl, calls } = fakeServer({
      ...loginRoutes(['T1']),
      [`PUT /api/assets/${A}/intro`]: (c) => ({ status: 200, body: c.body }),
    });
    const c = new RelayClient(BASE, () => w, fetchImpl as typeof fetch, { siteOrigin: ORIGIN });
    expect(await c.putIntro(A, '소개\n둘째', false)).toEqual({ intro: '소개\n둘째', isPublic: false });
    const put = calls.find((x) => x.method === 'PUT')!;
    expect(put.auth).toBe('Bearer T1');
    expect(put.body).toEqual({ intro: '소개\n둘째', isPublic: false });
  });

  it('putIntro의 서버 오류는 ApiError이고 INTRO_TOO_LONG 글이 보인다', async () => {
    const { w } = wallet();
    const { fetchImpl } = fakeServer({ ...loginRoutes(['T1']), [`PUT /api/assets/${A}/intro`]: () => ({ status: 400, body: { code: 'INTRO_TOO_LONG', message: 'x' } }) });
    const c = new RelayClient(BASE, () => w, fetchImpl as typeof fetch, { siteOrigin: ORIGIN });
    const e = await c.putIntro(A, 'x', true).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ApiError);
    expect((e as ApiError).userText).toBe(COPY.errors.INTRO_TOO_LONG);
  });

  it('getIntro: 보유자의 표면 introPublic이 오고 그대로 돌려줌(저장된 표가 없으면 로그인부터)', async () => {
    const { w } = wallet();
    const { fetchImpl, calls } = fakeServer({
      ...loginRoutes(['T1']),
      [`GET /api/assets/${A}`]: () => ({ status: 200, body: { asset: A, intro: '비공개 글', introPublic: false } }),
    });
    const c = new RelayClient(BASE, () => w, fetchImpl as typeof fetch, { siteOrigin: ORIGIN });
    expect(await c.getIntro(A)).toEqual({ intro: '비공개 글', introPublic: false });
    expect(calls.at(-1)!.auth).toBe('Bearer T1');
  });

  it('getIntro: 저장해 둔 표가 만료돼 introPublic이 없으면 API-07로 확인하지 않고 바로 다시 서명해 다시 읽는다(최종 검토 CR-4)', async () => {
    const { w } = wallet();
    let reads = 0;
    const { fetchImpl, calls } = fakeServer({
      ...loginRoutes(['OLD', 'NEW']),
      [`GET /api/assets/${A}`]: (c) => {
        reads++;
        return c.auth === 'Bearer NEW'
          ? { status: 200, body: { intro: '비공개 글', introPublic: false } }
          : { status: 200, body: { intro: null } };
      },
    });
    const c = new RelayClient(BASE, () => w, fetchImpl as typeof fetch, { siteOrigin: ORIGIN });
    await c.login(); // OLD
    expect(await c.getIntro(A)).toEqual({ intro: '비공개 글', introPublic: false });
    expect(reads).toBe(2);
    expect(calls.filter((x) => x.path === '/api/auth/verify')).toHaveLength(2);
    expect(calls.filter((x) => x.path.startsWith('/api/contact-requests'))).toHaveLength(0);
  });

  it('getIntro: 소개가 아직 없는 보유자는 서버가 introPublic: null을 주고 그대로 { null, null }. 다시 읽지 않음(최종 검토 CR-4)', async () => {
    const { w } = wallet();
    let reads = 0;
    const { fetchImpl, calls } = fakeServer({
      ...loginRoutes(['T1']),
      [`GET /api/assets/${A}`]: () => { reads++; return { status: 200, body: { intro: null, introPublic: null } }; },
    });
    const c = new RelayClient(BASE, () => w, fetchImpl as typeof fetch, { siteOrigin: ORIGIN });
    await c.login();
    expect(await c.getIntro(A)).toEqual({ intro: null, introPublic: null });
    expect(reads).toBe(1);
    expect(calls.filter((x) => x.path.startsWith('/api/contact-requests'))).toHaveLength(0);
  });
});

describe('RelayClient 전달함(API-06 열쇠, API-04·05·11, P4 Task 9)', () => {
  type Seen = { method: string; path: string; headers: Headers; body: BodyInit | null | undefined };
  /** 바이트 본문과 머리글을 그대로 적어 두는 가짜 fetch(위 fakeServer는 JSON만 다룸) */
  function binServer(answer: (s: Seen) => Response) {
    const seen: Seen[] = [];
    const fetchImpl = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const u = new URL(String(url));
      const s: Seen = { method: init?.method ?? 'GET', path: u.pathname, headers: new Headers(init?.headers), body: init?.body };
      seen.push(s);
      if (s.path === '/api/auth/challenge') return new Response(JSON.stringify({ message: LOGIN_TEXT }), { status: 200 });
      if (s.path === '/api/auth/verify') return new Response(JSON.stringify({ token: 'T1' }), { status: 200 });
      return answer(s);
    });
    return { fetchImpl, seen };
  }

  it('createContactRequest에 열쇠를 주면 encPubkey·encPubkeySig를 base64로 함께 보냄. 안 주면 P3와 같은 본문', async () => {
    const { w } = wallet();
    const { fetchImpl, seen } = binServer(() => new Response(JSON.stringify({ id: 3 }), { status: 200 }));
    const c = new RelayClient(BASE, () => w, fetchImpl as typeof fetch, { siteOrigin: ORIGIN });
    const encPubkey = new Uint8Array([1, 2, 3, 250]);
    const encPubkeySig = new Uint8Array(64).fill(9);
    expect(await c.createContactRequest(addr(50), '메모', { encPubkey, encPubkeySig })).toEqual({ id: 3 });
    await c.createContactRequest(addr(50), '메모2');
    const posts = seen.filter((s) => s.path === '/api/contact-requests');
    expect(JSON.parse(String(posts[0]!.body))).toEqual({
      asset: addr(50), memo: '메모', encPubkey: Buffer.from(encPubkey).toString('base64'), encPubkeySig: Buffer.from(encPubkeySig).toString('base64'),
    });
    expect(JSON.parse(String(posts[1]!.body))).toEqual({ asset: addr(50), memo: '메모2' });
  });

  it('uploadHandoff: PUT 본문은 암호문 바이트 그대로(octet-stream), 감싼 열쇠는 X-Wrapped-Key base64, 표를 붙임', async () => {
    const { w } = wallet();
    const { fetchImpl, seen } = binServer(() => new Response(JSON.stringify({ uploadedAt: 10, expiresAt: 604_810 }), { status: 200 }));
    const c = new RelayClient(BASE, () => w, fetchImpl as typeof fetch, { siteOrigin: ORIGIN });
    const blob = new Uint8Array([0x50, 0x50, 0x52, 0x31, 0, 255, 7]);
    const wrappedKey = new Uint8Array(256).map((_, i) => i);
    expect(await c.uploadHandoff(12, blob, wrappedKey)).toEqual({ uploadedAt: 10, expiresAt: 604_810 });
    const put = seen.find((s) => s.method === 'PUT')!;
    expect(put.path).toBe('/api/handoffs/12');
    expect(put.headers.get('content-type')).toBe('application/octet-stream');
    expect(put.headers.get('x-wrapped-key')).toBe(Buffer.from(wrappedKey).toString('base64'));
    expect(put.headers.get('authorization')).toBe('Bearer T1');
    expect(new Uint8Array(put.body as Uint8Array)).toEqual(blob);
  });

  it('downloadHandoff: 본문 바이트와 X-Wrapped-Key를 돌려줌. 머리글이 없으면 BlobFormatError, 오류 답은 ApiError(EMPTY)', async () => {
    const { w } = wallet();
    const blob = new Uint8Array([0x50, 0x50, 0x52, 0x31, 1, 2, 3]);
    const wk = new Uint8Array(256).fill(4);
    let mode: 'ok' | 'nohdr' | 'empty' = 'ok';
    const { fetchImpl, seen } = binServer((s) => {
      if (s.method === 'POST') return new Response(JSON.stringify({ state: 'received' }), { status: 200 });
      if (mode === 'empty') return new Response(JSON.stringify({ code: 'EMPTY', message: 'x' }), { status: 404 });
      const headers: Record<string, string> = { 'content-type': 'application/octet-stream' };
      if (mode === 'ok') headers['x-wrapped-key'] = Buffer.from(wk).toString('base64');
      return new Response(blob, { status: 200, headers });
    });
    const c = new RelayClient(BASE, () => w, fetchImpl as typeof fetch, { siteOrigin: ORIGIN });
    const got = await c.downloadHandoff(5);
    expect(got.blob).toEqual(blob);
    expect(got.wrappedKey).toEqual(wk);
    mode = 'nohdr';
    await expect(c.downloadHandoff(5)).rejects.toBeInstanceOf(BlobFormatError);
    mode = 'empty';
    const err = await c.downloadHandoff(5).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).code).toBe('EMPTY');
    await c.markReceived(5);
    expect(seen.filter((s) => s.method === 'POST' && s.path === '/api/handoffs/5/received')).toHaveLength(1);
  });
});
