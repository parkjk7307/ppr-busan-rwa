/**
 * 증권사의 소싱 동작을 서버에 부르는 자리(2판 S3, 설계서 6.2~6.4). 계정 표(lib/session.ts AccountClient)로 부름.
 * - 저장·제외(+나만 보는 메모)·다시 보기·알림 켜기·마지막 방문·알림 목록, 그리고 계정 기준 연락 요청.
 * - 연락 요청의 암호화 공개키는 부르는 쪽이 증권사 브라우저 열쇠로 서명해 넘김(lib/handoff.ts ensureEncKey). 개인키·열쇠 사본은 보내지 않음.
 * - 오류는 그대로 올림(화면이 uiErrorText로 글을 만듦).
 */
import { toBase64 } from './base64';
import type { ContactRequestRow } from './api';
import type { NotificationItem, SourcingData } from './sourcing-view';

/** AccountClient가 갖는 전송(시험에서 가짜로 바꿈) */
export type SourcingTransport = {
  request<T>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T>;
};

const enc = encodeURIComponent;

export function sourcingApi(c: SourcingTransport) {
  return {
    sourcing: () => c.request<SourcingData>('GET', '/api/sourcing'),
    save: (asset: string) => c.request<{ saved: true }>('PUT', `/api/saved/${enc(asset)}`, {}),
    unsave: (asset: string) => c.request<{ saved: false }>('DELETE', `/api/saved/${enc(asset)}`),
    /** 제외 + 나만 보는 메모(저장함에서 빠짐). 이미 제외했으면 메모만 고침 */
    exclude: (asset: string, memo?: string) => c.request<{ excluded: true }>('PUT', `/api/exclusions/${enc(asset)}`, memo === undefined ? {} : { memo }),
    /** 다시 보기: 제외를 풀고 저장함으로 */
    restore: (asset: string) => c.request<{ excluded: false }>('DELETE', `/api/exclusions/${enc(asset)}`),
    setWatch: (asset: string, on: boolean) => c.request<{ on: boolean }>('PUT', `/api/watch/${enc(asset)}`, { on }),
    /** 자산 화면을 열었음(이 시각 뒤에 올라온 문서가 "새 문서") */
    visit: (asset: string) => c.request<{ at: number }>('POST', `/api/visit/${enc(asset)}`, {}),
    notifications: () => c.request<{ items: NotificationItem[] }>('GET', '/api/notifications'),
    readAll: () => c.request<{ read: true }>('POST', '/api/notifications/read', {}),
    /** 내가 보낸 연락 요청(상태·연락 방법·전달 상태) */
    myRequests: () => c.request<ContactRequestRow[]>('GET', '/api/contact-requests?role=viewer'),
    /** 연락 요청. 원본 받기면 암호화 공개키(spki)와 증권사 열쇠의 서명을 함께 */
    requestContact: (asset: string, encKey?: { encPubkey: Uint8Array; encPubkeySig: Uint8Array }) =>
      c.request<{ id: number }>('POST', '/api/contact-requests', encKey
        ? { asset, encPubkey: toBase64(encKey.encPubkey), encPubkeySig: toBase64(encKey.encPubkeySig) }
        : { asset }),
  };
}

export type SourcingApi = ReturnType<typeof sourcingApi>;
