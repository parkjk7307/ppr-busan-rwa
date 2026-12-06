/** CORS(P2 최종 검토, D-51): 허용 목록은 SITE_ORIGIN(쉼표로 여럿). 목록 밖 출처에는 허용 머리글을 주지 않음 */
import { describe, it, expect } from 'vitest';
import { buildServer } from '../src/server';
import { openDb } from '../src/db';

const SITE = 'http://localhost:3000';
const OTHER_SITE = 'https://ppr.example';
const app = buildServer({
  db: openDb(':memory:'), rpc: null, feePayer: null, addresses: null, clock: { now: () => 1_800_000_000 },
  siteOrigin: SITE, corsOrigins: [SITE, OTHER_SITE],
});
const preflight = (origin: string, method = 'POST') =>
  app.inject({
    method: 'OPTIONS', url: '/api/auth/challenge',
    headers: { origin, 'access-control-request-method': method, 'access-control-request-headers': 'content-type,authorization' },
  });

describe('CORS', () => {
  it('허용한 출처의 사전 요청(preflight): 그 출처, DELETE·GET·POST·PUT(2판 S3: 저장·제외 해제), content-type·authorization·x-wrapped-key(전달함, P4 Task 8), 자격 증명 없음', async () => {
    for (const origin of [SITE, OTHER_SITE]) {
      const res = await preflight(origin);
      expect(res.statusCode).toBe(204);
      expect(res.headers['access-control-allow-origin']).toBe(origin);
      expect(String(res.headers['access-control-allow-methods']).split(',').map((s) => s.trim()).sort()).toEqual(['DELETE', 'GET', 'POST', 'PUT']);
      expect(String(res.headers['access-control-allow-headers']).toLowerCase().split(',').map((s) => s.trim()).sort()).toEqual(['authorization', 'content-type', 'x-wrapped-key']);
      expect(res.headers['access-control-allow-credentials']).toBeUndefined();
    }
  });
  it('전달함(API-04·05): PUT 사전 요청이 x-wrapped-key를 허락하고, 실제 답은 x-wrapped-key를 화면에 드러냄(exposedHeaders)', async () => {
    const pre = await app.inject({
      method: 'OPTIONS', url: '/api/handoffs/1',
      headers: { origin: SITE, 'access-control-request-method': 'PUT', 'access-control-request-headers': 'content-type,authorization,x-wrapped-key' },
    });
    expect(pre.statusCode).toBe(204);
    expect(String(pre.headers['access-control-allow-headers']).toLowerCase().split(',').map((s) => s.trim())).toContain('x-wrapped-key');
    const res = await app.inject({ method: 'GET', url: '/api/issuers', headers: { origin: SITE } });
    expect(String(res.headers['access-control-expose-headers']).toLowerCase().split(',').map((s) => s.trim())).toEqual(['x-wrapped-key']);
    // 목록 밖 출처에는 드러내지 않음
    const evil = await app.inject({ method: 'GET', url: '/api/issuers', headers: { origin: 'https://evil.example' } });
    expect(evil.headers['access-control-expose-headers']).toBeUndefined();
  });
  it('허용한 출처의 실제 요청에도 그 출처를 돌려줌', async () => {
    // 공개 읽기 길(로그인 없이 200). 2판 M0부터 /api/issuers는 로그인이 필요해 공개 길인 자산 소개 칸 목록으로 봄(D-M0-2)
    const res = await app.inject({ method: 'GET', url: '/api/asset-meta', headers: { origin: SITE } });
    expect(res.statusCode).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBe(SITE);
  });
  it('목록 밖 출처: 사전 요청과 실제 요청 모두 access-control-allow-origin이 없음', async () => {
    const pre = await preflight('https://evil.example');
    expect(pre.headers['access-control-allow-origin']).toBeUndefined();
    const res = await app.inject({ method: 'GET', url: '/api/issuers', headers: { origin: 'https://evil.example' } });
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
    // 허용 출처의 앞부분만 같은 출처도 거부
    const prefix = await preflight('http://localhost:3000.evil.example');
    expect(prefix.headers['access-control-allow-origin']).toBeUndefined();
  });
  it('corsOrigins를 주지 않으면 siteOrigin 하나만 허용', async () => {
    const one = buildServer({ db: openDb(':memory:'), rpc: null, feePayer: null, addresses: null, clock: { now: () => 1 }, siteOrigin: SITE });
    const ok = await one.inject({ method: 'GET', url: '/api/issuers', headers: { origin: SITE } });
    expect(ok.headers['access-control-allow-origin']).toBe(SITE);
    const no = await one.inject({ method: 'GET', url: '/api/issuers', headers: { origin: OTHER_SITE } });
    expect(no.headers['access-control-allow-origin']).toBeUndefined();
  });
});
