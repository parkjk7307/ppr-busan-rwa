/**
 * 위쪽 틀의 찾기 칸과 둘러보기가 함께 쓰는 찾는 말(와이어플로우의 위쪽 틀, live-demo 브랜치, DECISIONS D-LIVE-26).
 * 이 탭의 메모리에만 둠(서버로 보내지 않음). 화면은 useSearchQuery()로 읽음(useSyncExternalStore).
 */
import { useSyncExternalStore } from 'react';

let query = '';
const listeners = new Set<() => void>();

export const getSearchQuery = (): string => query;

export function setSearchQuery(next: string): void {
  if (next === query) return;
  query = next;
  for (const l of listeners) l();
}

export function subscribeSearch(cb: () => void): () => void {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

export function useSearchQuery(): string {
  return useSyncExternalStore(subscribeSearch, getSearchQuery, () => '');
}
