/**
 * 비교함(캔버스 Main의 아래 띠, Shortlist). 이 탭(sessionStorage)에만 두고 서버로 보내지 않음. 3곳까지, 담은 차례 그대로.
 * 저장이 막히면 메모리에만 둠. 화면은 useTray()로 읽음(useSyncExternalStore).
 */
import { useSyncExternalStore } from 'react';

export const TRAY_MAX = 3;
const KEY = 'ppr:compare-tray';
const EMPTY: readonly string[] = [];
let cache: readonly string[] | null = null;
const listeners = new Set<() => void>();

function store(): Storage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}

export function trayItems(): readonly string[] {
  if (cache) return cache;
  try {
    const raw = store()?.getItem(KEY);
    const v = raw ? (JSON.parse(raw) as unknown) : [];
    cache = Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, TRAY_MAX) : [];
  } catch {
    cache = [];
  }
  return cache;
}

function write(list: string[]): void {
  cache = list;
  try {
    store()?.setItem(KEY, JSON.stringify(list));
  } catch {
    // 저장이 막혀도 메모리로 계속
  }
  for (const l of listeners) l();
}

/** 담기/빼기. 이미 3곳이면 담지 않고 'full' */
export function toggleTray(asset: string): 'added' | 'removed' | 'full' {
  const cur = [...trayItems()];
  const i = cur.indexOf(asset);
  if (i >= 0) {
    cur.splice(i, 1);
    write(cur);
    return 'removed';
  }
  if (cur.length >= TRAY_MAX) return 'full';
  write([...cur, asset]);
  return 'added';
}

export const removeFromTray = (asset: string): void => write(trayItems().filter((a) => a !== asset));
export const clearTray = (): void => write([]);

export function subscribeTray(cb: () => void): () => void {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

/** 시험용: 메모리 사본을 비움(다음 읽기에서 저장소를 다시 읽음) */
export function resetTrayCache(): void { cache = null; }

export function useTray(): readonly string[] {
  return useSyncExternalStore(subscribeTray, trayItems, () => EMPTY);
}
