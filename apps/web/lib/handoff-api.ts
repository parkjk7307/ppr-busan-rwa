/**
 * 계정 표로 부르는 연락 요청·전달함(2판 M2, 설계서 6.1절 "접촉 요청·전달함의 주체는 계정(증권사)과 보유자 열쇠(보유자)").
 * 보유자(받은 연락 요청)와 증권사(받은 꾸러미)가 지갑 로그인 없이 이메일 계정 표로 API-04·05·07·08·11을 부른다.
 * - 올리기(API-04)는 잠근 바이트만 받는다(부르는 쪽이 lib/handoff.ts sealForRequest를 거침). 잠그지 않은 꾸러미를 받는 칸은 없다.
 * - 받기(API-05)는 감싼 열쇠 머리글이 없거나 꼴이 틀리면 BlobFormatError(풀어 보지 않음).
 */
import { BlobFormatError } from '@ppr/crypto';
import type { ContactRequestRow } from './api';
import { fromBase64, toBase64 } from './base64';

const WRAPPED_KEY_HEADER = 'x-wrapped-key';

/** AccountClient가 갖는 전송(시험에서 가짜로 바꿈) */
export type RawTransport = {
  request<T>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T>;
  raw(method: 'GET' | 'PUT', path: string, raw?: { bytes: Uint8Array; headers: Record<string, string> }): Promise<{
    headers: { get(name: string): string | null }; bytes: Uint8Array; json(): Promise<unknown>;
  }>;
};

const id = (n: number) => encodeURIComponent(String(n));

export function handoffApi(c: RawTransport) {
  return {
    /** API-07 요청 목록(holder: 내 자산으로 온 것, viewer: 내가 보낸 것) */
    list: (role: 'holder' | 'viewer') => c.request<ContactRequestRow[]>('GET', `/api/contact-requests?role=${role}`),
    /** API-08 수락(연락 방법) 또는 받지 않기 */
    decide: (n: number, approve: boolean, contact?: string) =>
      c.request<{ status: string }>('POST', `/api/contact-requests/${id(n)}/decision`, approve ? { approve, contact } : { approve }),
    /** API-04 전달함에 올리기: 잠근 바이트 그대로 + 감싼 열쇠(base64) 머리글 */
    upload: async (n: number, blob: Uint8Array, wrappedKey: Uint8Array) =>
      (await (await c.raw('PUT', `/api/handoffs/${id(n)}`, { bytes: blob, headers: { [WRAPPED_KEY_HEADER]: toBase64(wrappedKey) } })).json()) as { uploadedAt: number; expiresAt: number },
    /** API-05 받기: 암호문과 감싼 열쇠 */
    download: async (n: number): Promise<{ blob: Uint8Array; wrappedKey: Uint8Array }> => {
      const res = await c.raw('GET', `/api/handoffs/${id(n)}`);
      const header = res.headers.get(WRAPPED_KEY_HEADER);
      const wrappedKey = header ? fromBase64(header) : null;
      if (!wrappedKey) throw new BlobFormatError('감싼 열쇠 머리글이 없거나 꼴이 틀립니다.');
      return { blob: res.bytes, wrappedKey };
    },
    /** API-11 받았음 */
    markReceived: async (n: number) => { await c.request('POST', `/api/handoffs/${id(n)}/received`, {}); },
  };
}

export type HandoffApi = ReturnType<typeof handoffApi>;

/** lib/handoff.ts receiveHandoff가 부르는 모양으로 */
export const receiveClient = (api: HandoffApi) => ({ downloadHandoff: api.download, markReceived: api.markReceived });
