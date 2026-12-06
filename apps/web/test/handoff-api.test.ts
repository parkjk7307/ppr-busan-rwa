/**
 * 계정 표로 부르는 연락 요청·전달함(lib/handoff-api.ts, 2판 M2, 설계서 6.1 "접촉 요청·전달함의 주체는 계정과 보유자 열쇠").
 * - 보유자(받은 연락 요청)·증권사(받은 꾸러미)가 지갑 로그인 없이 이메일 계정 표로 API-04·05·07·08·11을 부름.
 * - 전달함 올리기는 잠근 바이트 그대로(application/octet-stream) + X-Wrapped-Key(base64). 잠그지 않은 꾸러미를 받는 칸은 없음.
 * - 받기는 감싼 열쇠 머리글이 없으면 BlobFormatError(풀어 보지 않음).
 */
import { describe, it, expect, vi } from 'vitest';
import { BlobFormatError } from '@ppr/crypto';
import { handoffApi, type RawTransport } from '../lib/handoff-api';
import { toBase64 } from '../lib/base64';

function transport(reply: { status?: number; headers?: Record<string, string>; bytes?: Uint8Array; json?: unknown } = {}) {
  const calls: { method: string; path: string; body?: unknown; raw?: { bytes: Uint8Array; headers: Record<string, string> } }[] = [];
  const t: RawTransport = {
    request: vi.fn(async (method, path, body) => { calls.push({ method, path, body }); return (reply.json ?? {}) as never; }),
    raw: vi.fn(async (method, path, raw) => {
      calls.push({ method, path, raw });
      return { headers: { get: (k: string) => reply.headers?.[k.toLowerCase()] ?? null }, bytes: reply.bytes ?? new Uint8Array(), json: async () => reply.json ?? {} };
    }),
  };
  return { t, calls };
}

describe('handoffApi(계정 표)', () => {
  it('목록·결정은 계정 표 JSON 길(API-07·08)', async () => {
    const { t, calls } = transport({ json: [] });
    const api = handoffApi(t);
    await api.list('holder');
    await api.decide(7, true, '모의 연락처');
    await api.decide(8, false);
    expect(calls).toEqual([
      { method: 'GET', path: '/api/contact-requests?role=holder', body: undefined },
      { method: 'POST', path: '/api/contact-requests/7/decision', body: { approve: true, contact: '모의 연락처' } },
      { method: 'POST', path: '/api/contact-requests/8/decision', body: { approve: false } },
    ]);
  });

  it('올리기(API-04): PUT 잠근 바이트 + X-Wrapped-Key(base64)', async () => {
    const { t, calls } = transport({ json: { uploadedAt: 1, expiresAt: 2 } });
    const blob = new Uint8Array([9, 8, 7]);
    const wrapped = new Uint8Array([1, 2]);
    expect(await handoffApi(t).upload(5, blob, wrapped)).toEqual({ uploadedAt: 1, expiresAt: 2 });
    expect(calls[0]).toEqual({ method: 'PUT', path: '/api/handoffs/5', raw: { bytes: blob, headers: { 'x-wrapped-key': toBase64(wrapped) } } });
  });

  it('받기(API-05): 바이트와 감싼 열쇠. 머리글이 없으면 BlobFormatError, 받았음(API-11)은 POST', async () => {
    const ok = transport({ headers: { 'x-wrapped-key': toBase64(new Uint8Array([4, 5])) }, bytes: new Uint8Array([1, 2, 3]) });
    expect(await handoffApi(ok.t).download(5)).toEqual({ blob: new Uint8Array([1, 2, 3]), wrappedKey: new Uint8Array([4, 5]) });
    expect(ok.calls[0]).toMatchObject({ method: 'GET', path: '/api/handoffs/5' });
    const bad = transport({ bytes: new Uint8Array([1]) });
    await expect(handoffApi(bad.t).download(5)).rejects.toBeInstanceOf(BlobFormatError);
    const r = transport();
    await handoffApi(r.t).markReceived(5);
    expect(r.calls[0]).toEqual({ method: 'POST', path: '/api/handoffs/5/received', body: {} });
  });
});
