/** 계정 세션 부르기(lib/session.ts): 최종 검토 Minor 1(관리 열쇠 지갑으로 운영자 세션)·Minor 3(로그아웃이 서버 세션을 지움) */
import { describe, it, expect } from 'vitest';
import { AccountClient } from '../lib/session';

type Call = { url: string; method: string; auth: string | null; body: unknown };
function fakeFetch(answers: Record<string, unknown>) {
  const calls: Call[] = [];
  const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const h = (init?.headers ?? {}) as Record<string, string>;
    calls.push({ url, method: init?.method ?? 'GET', auth: h.authorization ?? null, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const path = url.replace('https://relay.example', '');
    return new Response(JSON.stringify(answers[path] ?? {}), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  return { f, calls };
}
const OP = { id: 'op', email: 'ops@ppr.example', role: 'operator', kyc: 'approved', company: null, signer: null };

describe('AccountClient', () => {
  it('adminWalletLogin: 지갑 표를 붙여 POST /api/login/admin-wallet, 받은 세션 표를 저장하고 계정을 돌려줌', async () => {
    const { f, calls } = fakeFetch({ '/api/login/admin-wallet': { token: 'sess-1', account: OP } });
    const c = new AccountClient('https://relay.example', f);
    expect(await c.adminWalletLogin('wallet-tok')).toEqual(OP);
    expect(calls[0]).toMatchObject({ url: 'https://relay.example/api/login/admin-wallet', method: 'POST', auth: 'Bearer wallet-tok' });
    expect(c.loggedIn).toBe(true);
    await c.me();
    expect(calls[1]).toMatchObject({ url: 'https://relay.example/api/me', auth: 'Bearer sess-1' });
  });

  it('logout: 서버에 POST /api/logout(그 표로)을 보내고 표를 지움. 서버에 닿지 않아도 표는 지움', async () => {
    const { f, calls } = fakeFetch({ '/api/login/admin-wallet': { token: 'sess-2', account: OP } });
    const c = new AccountClient('https://relay.example', f);
    await c.adminWalletLogin('w');
    await c.logout();
    expect(calls.at(-1)).toMatchObject({ url: 'https://relay.example/api/logout', method: 'POST', auth: 'Bearer sess-2' });
    expect(c.loggedIn).toBe(false);
    const down = new AccountClient('https://relay.example', (async () => { throw new TypeError('fetch failed'); }) as typeof fetch);
    down.setToken('t');
    await down.logout();
    expect(down.loggedIn).toBe(false);
  });
});
