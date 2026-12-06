import { describe, it, expect } from 'vitest';
import { generateKeyPairSigner, getPublicKeyFromAddress, verifySignature, type SignatureBytes } from '@solana/kit';
import { pushNames, pushNamesProblem } from '../lib/push-names';

const res = (status: number, body: unknown) => ({ ok: status < 300, status, json: async () => body });

describe('seed --push-names', () => {
  it('RELAY_URL이 없으면 건너뜀(seed는 그대로 동작)', async () => {
    const admin = await generateKeyPairSigner();
    expect(await pushNames({ relayUrl: undefined, admin, issuers: { a: 'A' } })).toEqual({ skipped: expect.stringContaining('RELAY_URL') });
  });

  it('서버에 닿지 않으면 건너뜀', async () => {
    const admin = await generateKeyPairSigner();
    const r = await pushNames({ relayUrl: 'http://x', admin, issuers: {}, fetch: async () => { throw new Error('ECONNREFUSED'); } });
    expect(r).toEqual({ skipped: expect.stringContaining('닿지 않음') });
  });

  it('받은 글 전체에 관리 열쇠로 서명해 표를 받고, 이름마다 Bearer로 POST', async () => {
    const admin = await generateKeyPairSigner();
    const MESSAGE = 'RWA장터 플랫폼에 로그인합니다.\nppr:login:v1:abc';
    const calls: { url: string; auth?: string; body: Record<string, string> }[] = [];
    const r = await pushNames({
      relayUrl: 'http://relay/', admin, issuers: { P1: '가', P2: '나' },
      fetch: async (url, init) => {
        const body = JSON.parse(init!.body!) as Record<string, string>;
        calls.push({ url, auth: init!.headers!.authorization, body });
        if (url.endsWith('/api/auth/challenge')) return res(200, { message: MESSAGE });
        if (url.endsWith('/api/auth/verify')) {
          const ok = await verifySignature(await getPublicKeyFromAddress(admin.address), new Uint8Array(Buffer.from(body.signature!, 'base64')) as SignatureBytes, new TextEncoder().encode(MESSAGE));
          return ok ? res(200, { token: 'TOK' }) : res(401, { code: 'UNAUTHORIZED' });
        }
        return body.pubkey === 'P2' ? res(400, { code: 'NAME_MISMATCH' }) : res(200, body);
      },
    });
    expect(r).toEqual({ pushed: ['P1'], failed: [{ pubkey: 'P2', status: 400, code: 'NAME_MISMATCH' }] });
    expect(calls.map((c) => c.url)).toEqual(['http://relay/api/auth/challenge', 'http://relay/api/auth/verify', 'http://relay/api/issuers', 'http://relay/api/issuers']);
    expect(calls[2]).toMatchObject({ auth: 'Bearer TOK', body: { pubkey: 'P1', name: '가' } });
  });
  it('값이 {name, salt}면 본문에 소금도 넣음(ADR-0007, Task C3)', async () => {
    const admin = await generateKeyPairSigner();
    const bodies: Record<string, string>[] = [];
    const salt = 'ab'.repeat(32);
    const r = await pushNames({
      relayUrl: 'http://relay', admin, issuers: { P1: { name: '가', salt } },
      fetch: async (url, init) => {
        const body = JSON.parse(init!.body!) as Record<string, string>;
        if (url.endsWith('/api/auth/challenge')) return res(200, { message: 'm' });
        if (url.endsWith('/api/auth/verify')) return res(200, { token: 'TOK' });
        bodies.push(body);
        return res(200, body);
      },
    });
    expect(r).toEqual({ pushed: ['P1'], failed: [] });
    expect(bodies).toEqual([{ pubkey: 'P1', name: '가', salt }]);
  });
});

describe('seed --push-names의 끝 판단(pushNamesProblem)', () => {
  it('모두 넣었으면 문제 없음(null)', () => {
    expect(pushNamesProblem({ pushed: ['a', 'b'], failed: [] })).toBeNull();
    expect(pushNamesProblem({ pushed: [], failed: [] })).toBeNull();
  });

  it('건너뛰었거나 못 넣은 이름이 있으면 그 까닭을 돌려줌(seed가 0이 아닌 값으로 끝나게)', () => {
    expect(pushNamesProblem({ skipped: '중계 서버에 닿지 않음(ECONNREFUSED)' })).toContain('ECONNREFUSED');
    const m = pushNamesProblem({ pushed: ['a'], failed: [{ pubkey: 'ECYYmyWWaWBc9HRAa7R3wbZHHz5wbxbjHNKn8bTz6VXK', status: 403, code: 'NOT_ADMIN' }] });
    expect(m).toContain('1건');
    expect(m).toContain('NOT_ADMIN');
  });
});
