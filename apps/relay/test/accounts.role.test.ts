import { describe, it, expect, beforeAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildServer } from '../src/server';
import { openDb } from '../src/db';

const clock = { now: () => 1_796_187_785 };
let app: FastifyInstance;
const tokens: Record<'firm' | 'holder' | 'pendingFirm', string> = { firm: '', holder: '', pendingFirm: '' };
const KYC = { company: '모의 회사', bizNo: '123-45-67890', contact: '김담당', title: '팀장' };

const post = (url: string, payload: unknown, token?: string) =>
  app.inject({ method: 'POST', url, payload: payload as object, headers: token ? { authorization: `Bearer ${token}` } : {}, remoteAddress: '10.1.1.1' });

async function enroll(email: string, role: 'firm' | 'holder', approve: boolean, opToken: string) {
  const c = (await post('/api/login/code', { email })).json();
  const v = (await post('/api/login/verify', { email, code: c.mockCode })).json();
  await post('/api/kyc', { role, ...KYC }, v.token);
  if (approve) {
    // 보유자는 열쇠가 있어야 승인할 수 있으므로 증권사만 이 도우미로 승인한다(보유자는 아래에서 따로)
    await post(`/api/admin/kyc/${v.account.id}/approve`, {}, opToken);
  }
  return v as { token: string; account: { id: string } };
}

beforeAll(async () => {
  const db = openDb(':memory:');
  app = buildServer({ db, rpc: null as never, feePayer: null as never, addresses: null as never, clock, siteOrigin: 'https://ppr.example', operatorEmails: ['ops@ppr.example'], testMode: true, fixedLoginCode: '135790' });
  // 운영자 이메일은 모의 코드가 응답에 오지 않음(최종 검토 Minor 1): 시험 모드의 고정 코드로 들어감
  await post('/api/login/code', { email: 'ops@ppr.example' });
  const op = (await post('/api/login/verify', { email: 'ops@ppr.example', code: '135790' })).json();
  tokens.firm = (await enroll('f@firm.example', 'firm', true, op.token)).token;
  tokens.pendingFirm = (await enroll('p@firm.example', 'firm', false, op.token)).token;
  // 보유자: 승인된 계정이어야 하므로 열쇠 없이 승인하는 길이 없다 → 승인 대신 역할 규칙만 보는 시험이라 KYC 승인 + 열쇠를 시험 도우미로 채움
  const h = await enroll('h@holder.example', 'holder', false, op.token);
  const { generateKeyPair, getAddressFromPublicKey, signBytes } = await import('@solana/kit');
  const kp = await generateKeyPair();
  const pubkey = await getAddressFromPublicKey(kp.publicKey);
  const proof = Buffer.from(await signBytes(kp.privateKey, new TextEncoder().encode('ppr:key:v1:' + h.account.id))).toString('base64');
  await post('/api/keys', { pubkey, proof }, h.token);
  await post(`/api/admin/kyc/${h.account.id}/approve`, {}, op.token);
  tokens.holder = h.token;
});

describe('역할별 API 막기(설계서 6.2)', () => {
  it('보유자 토큰으로 접촉·저장·제외는 403 ROLE_FORBIDDEN', async () => {
    for (const url of ['/api/contact', '/api/saved', '/api/exclusions', '/api/contact-requests']) {
      const r = await post(url, {}, tokens.holder);
      expect(r.statusCode, url).toBe(403);
      expect(r.json().code, url).toBe('ROLE_FORBIDDEN');
    }
  });

  it('증권사 토큰으로 /api/relay(대납)는 403', async () => {
    const r = await post('/api/relay', {}, tokens.firm);
    expect(r.statusCode).toBe(403);
    expect(r.json().code).toBe('ROLE_FORBIDDEN');
  });

  it('승인 전 증권사도 접촉은 403, 승인된 증권사는 역할 막기를 지나감(그 뒤는 각 기능이 답함)', async () => {
    expect((await post('/api/contact', {}, tokens.pendingFirm)).statusCode).toBe(403);
    expect((await post('/api/saved', {}, tokens.firm)).statusCode).not.toBe(403);
  });

  it('보유자는 받은 연락 요청 목록(GET)은 막지 않음', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/contact-requests?role=holder', headers: { authorization: `Bearer ${tokens.holder}` } });
    expect(r.statusCode).not.toBe(403);
  });
});
