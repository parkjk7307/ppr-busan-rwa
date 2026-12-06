/**
 * 증권사의 소싱 동작을 서버에 부르는 자리(lib/sourcing.ts, 2판 S3). 가짜 전송으로 방식·주소·본문만 봄.
 */
import { describe, it, expect } from 'vitest';
import { ApiError } from '../lib/api';
import { sourcingApi, type SourcingTransport } from '../lib/sourcing';

function fake(answers: Record<string, unknown> = {}) {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  const transport: SourcingTransport = {
    async request<T>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T> {
      calls.push({ method, path, body });
      return (answers[`${method} ${path}`] ?? {}) as T;
    },
  };
  return { api: sourcingApi(transport), calls };
}
const A = 'AssetAddr';

describe('sourcingApi', () => {
  it('저장·저장 해제·제외(메모)·다시 보기·알림 켜기·방문', async () => {
    const { api, calls } = fake();
    await api.save(A);
    await api.unsave(A);
    await api.exclude(A, '메모');
    await api.restore(A);
    await api.setWatch(A, false);
    await api.visit(A);
    expect(calls).toEqual([
      { method: 'PUT', path: `/api/saved/${A}`, body: {} },
      { method: 'DELETE', path: `/api/saved/${A}`, body: undefined },
      { method: 'PUT', path: `/api/exclusions/${A}`, body: { memo: '메모' } },
      { method: 'DELETE', path: `/api/exclusions/${A}`, body: undefined },
      { method: 'PUT', path: `/api/watch/${A}`, body: { on: false } },
      { method: 'POST', path: `/api/visit/${A}`, body: {} },
    ]);
  });

  it('주소는 경로에 안전하게 넣음', async () => {
    const { api, calls } = fake();
    await api.save('a/b?c');
    expect(calls[0]!.path).toBe('/api/saved/a%2Fb%3Fc');
  });

  it('소싱·알림 읽기와 모두 읽음', async () => {
    const { api, calls } = fake({
      'GET /api/sourcing': { saved: [], contacting: [], past: [] },
      'GET /api/notifications': { items: [{ asset: A, docType: 1, at: 1, read: false }] },
    });
    expect(await api.sourcing()).toEqual({ saved: [], contacting: [], past: [] });
    expect((await api.notifications()).items).toHaveLength(1);
    await api.readAll();
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(['GET /api/sourcing', 'GET /api/notifications', 'POST /api/notifications/read']);
  });

  it('연락 요청: 원본 없이는 주소만, 원본 받기는 공개키와 서명을 base64로 함께(개인키·열쇠 사본은 보내지 않음)', async () => {
    const { api, calls } = fake({ 'POST /api/contact-requests': { id: 7 } });
    expect(await api.requestContact(A)).toEqual({ id: 7 });
    await api.requestContact(A, { encPubkey: new Uint8Array([1, 2, 3]), encPubkeySig: new Uint8Array([4, 5]) });
    expect(calls[0]).toEqual({ method: 'POST', path: '/api/contact-requests', body: { asset: A } });
    expect(calls[1]!.body).toEqual({ asset: A, encPubkey: 'AQID', encPubkeySig: 'BAU=' });
  });

  it('내가 보낸 요청 목록(viewer)', async () => {
    const { api, calls } = fake({ 'GET /api/contact-requests?role=viewer': [] });
    expect(await api.myRequests()).toEqual([]);
    expect(calls[0]!.path).toBe('/api/contact-requests?role=viewer');
  });

  it('오류는 그대로 올림(화면이 글로 바꿈)', async () => {
    const transport: SourcingTransport = { request: async () => { throw new ApiError('DUPLICATE_PENDING', 409); } };
    await expect(sourcingApi(transport).requestContact(A)).rejects.toBeInstanceOf(ApiError);
  });
});
