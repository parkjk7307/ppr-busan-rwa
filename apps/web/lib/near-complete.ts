/**
 * 필수 문서를 거의 다 갖춘 곳(live-demo 브랜치에만, DECISIONS D-LIVE-22, 사용자 결정 2026-12-08, 정의서 밖).
 * - 조건 거르기(순위 아님): 남은 필수 문서가 1~NEAR_MAX_MISSING개인 자산, 최근 기록 순. 기록 수로 정렬하지 않음
 * - 사실 글만: "필수 문서 N개 중 M개 · 남은 것: …". 보이는 것은 문서 종류·개수까지(원본은 고객사 허락 뒤에만)
 * - 알림: 지난번 볼 때 남아 있던 필수 문서가 올라왔는지(브라우저 저장소, 계정별 열쇠 ppr:near-missing:<계정>, try/catch). 이메일 없음
 * - 필수 목록은 @ppr/core requiredDocs(카드의 uploadedRequired와 같은 기준)
 */
import { useEffect, useState } from 'react';
import { requiredDocs } from '@ppr/core';
import { COPY, t } from './copy';
import { docLabel, sortCards, type MarketCard } from './market-view';

export const NEAR_MAX_MISSING = 2;

export type NearItem = { card: MarketCard; missing: number[] };

export const missingRequired = (c: MarketCard): number[] => requiredDocs(c.category).filter((d) => !c.uploadedRequired.includes(d));

export function nearCompleteItems(cards: MarketCard[]): NearItem[] {
  return sortCards(cards, 'recent')
    .map((card) => ({ card, missing: missingRequired(card) }))
    .filter((x) => x.missing.length >= 1 && x.missing.length <= NEAR_MAX_MISSING);
}

export const nearLine = (x: NearItem): string =>
  t(COPY.market.near.line, { total: x.card.reqTotal, done: x.card.reqDone, docs: x.missing.map(docLabel).join(COPY.market.listJoin) });

// ── 알림(지난번 남아 있던 문서가 올라옴) ─────────────────────────────

export type NearSnapshot = Record<string, number[]>;
export const nearKey = (accountId: string): string => `ppr:near-missing:${accountId}`;
export const snapshotOf = (items: NearItem[]): NearSnapshot => Object.fromEntries(items.map((x) => [x.card.asset, x.missing]));

function defaultStorage(): Storage | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
}

export function readNearSnapshot(accountId: string, storage: Storage | null = defaultStorage()): NearSnapshot | null {
  try {
    const raw = storage?.getItem(nearKey(accountId));
    if (!raw) return null;
    const v = JSON.parse(raw) as unknown;
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    const out: NearSnapshot = {};
    for (const [k, arr] of Object.entries(v as Record<string, unknown>)) {
      if (Array.isArray(arr)) out[k] = arr.filter((n): n is number => Number.isInteger(n));
    }
    return out;
  } catch {
    return null;
  }
}

export function writeNearSnapshot(accountId: string, snap: NearSnapshot, storage: Storage | null = defaultStorage()): boolean {
  if (!storage) return false;
  try { storage.setItem(nearKey(accountId), JSON.stringify(snap)); return true; } catch { return false; }
}

/** 지난번 남아 있던 필수 문서 가운데 지금은 올라온 것(자산마다) */
export function filledSince(prev: NearSnapshot | null, cards: MarketCard[]): { card: MarketCard; docs: number[] }[] {
  if (!prev) return [];
  const out: { card: MarketCard; docs: number[] }[] = [];
  for (const c of cards) {
    const before = prev[c.asset];
    if (!before) continue;
    const docs = before.filter((d) => c.uploadedRequired.includes(d));
    if (docs.length) out.push({ card: c, docs });
  }
  return out;
}

/** 화면용: 계정마다 처음 한 번 지난 스냅숏을 읽어 두고, 지금 것을 저장 */
export function useNearAlerts(accountId: string, cards: MarketCard[]): { card: MarketCard; docs: number[] }[] {
  const [state, setState] = useState<{ owner: string | null; filled: { card: MarketCard; docs: number[] }[] }>({ owner: null, filled: [] });
  useEffect(() => {
    if (cards.length === 0 || state.owner === accountId) return;
    const prev = readNearSnapshot(accountId);
    const filled = filledSince(prev, cards);
    writeNearSnapshot(accountId, snapshotOf(nearCompleteItems(cards)));
    setState({ owner: accountId, filled });
  }, [accountId, cards, state.owner]);
  return state.owner === accountId ? state.filled : [];
}
