/**
 * 저장한 자산 주소의 모음(2판 S3). 카드·상세의 "저장하기" 단추가 저장됨/저장하기를 서버 값으로 그리게, 계정마다 한 번 읽어 나눠 씀.
 * 서버가 기준(GET /api/sourcing). 이 모음은 화면에 보이는 사본이고, 단추를 누르면 서버를 부른 뒤에만 바꿈.
 */
import { useSyncExternalStore } from 'react';
import type { SourcingApi } from './sourcing';

let owner: string | null = null;
let saved: ReadonlySet<string> | null = null;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/** 이 계정의 저장 모음을 한 번 읽음(계정이 바뀌면 다시). 읽지 못하면 비워 둠(저장하기로 보임) */
export function loadSaved(api: Pick<SourcingApi, 'sourcing'>, accountId: string): Promise<void> {
  if (owner !== accountId) { owner = accountId; saved = null; loading = null; }
  if (saved) return Promise.resolve();
  if (!loading) {
    const mine = accountId;
    loading = api.sourcing().then(
      (d) => { if (owner === mine) { saved = new Set(d.saved.map((r) => r.asset)); emit(); } },
      () => { if (owner === mine) { loading = null; } },
    );
  }
  return loading;
}

export function setSaved(asset: string, on: boolean): void {
  const next = new Set(saved ?? []);
  if (on) next.add(asset); else next.delete(asset);
  saved = next;
  emit();
}

export function resetSaved(): void { owner = null; saved = null; loading = null; emit(); }

export const isSavedNow = (asset: string): boolean => saved?.has(asset) ?? false;

export function useIsSaved(asset: string): boolean {
  return useSyncExternalStore(
    (cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; },
    () => isSavedNow(asset),
    () => false,
  );
}
