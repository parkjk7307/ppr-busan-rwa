/**
 * 둘러보기의 "새로 올라온 기록" 묶음(live-demo 브랜치, DECISIONS D-LIVE-5·18, 사용자 결정 2026-12-08, 데모데이용, 정의서 밖).
 * - 관심 분야 고르기와 "내 관심 분야 자산"은 없앰(D-LIVE-18): 자산 종류 고르기는 둘러보기의 기존 거르기 하나만
 * - 묶음은 사실로만: 이번 주(최근 7일) 새 문서가 올라온 자산 / 꾸준히 올린 자산. 최근 기록 순(market-view sortCards).
 *   저희가 고르거나 순위를 매기지 않고, 기록 수로 정렬하지 않음(CLAUDE.md)
 * - 꾸준히 올린 자산(사용자 결정 2026-12-08): "그때그때 올림" = 문서 날짜에서 ON_TIME_DAYS일 안에 올린 기록,
 *   "꾸준히" = 최근 STEADY_MONTHS달 동안 달마다(올린 날짜의 한국 시각 달) 그때그때 올린 기록이 1건 이상.
 *   공개 장부 기록에는 아직 문서 날짜가 없어(12/7 스펙 변경, 아직 만들지 않음) 지금은 모의 이력(lib/mock-history.ts)만 판정됨
 */
import { useEffect, useState } from 'react';
import { filterCards, sortCards, EMPTY_FILTER, kstDay, kstMonth, type MarketCard } from './market-view';

/** "최근 새 문서가 올라온 자산"의 날 수(둘러보기 거르기의 '7'과 같은 셈) */
export const RECENT_NEW_DAYS = 7;

/** 그때그때 올림: 문서 날짜에서 이 날 수 안(한국 시각 날짜 차이, 7일째까지). 사용자 결정 2026-12-08 */
export const ON_TIME_DAYS = 7;
/** 꾸준히: 최근 이 달 수 동안 달마다. 임시값(사용자 확인 전) */
export const STEADY_MONTHS = 6;

const DAY = 86_400;
function defaultStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** 필수 문서를 다 갖춘 자산만(D-LIVE-9): 둘러보기 거르기(fullDocs)와 같은 계산 */
export const fullDocsOnly = (cards: MarketCard[]): MarketCard[] => filterCards(cards, { ...EMPTY_FILTER, fullDocs: true });

/** 최근 새 문서가 올라온 자산: 지금(카드의 판정 시각)에서 7일 안에 새 기록이 생긴 자산, 최근 순 */
export function recentNewCards(cards: MarketCard[]): MarketCard[] {
  return sortCards(filterCards(cards, { ...EMPTY_FILTER, recent: String(RECENT_NEW_DAYS) as '7' }), 'recent');
}

// ── 이번 주·꾸준히 묶음(문서 날짜가 있는 기록) ──────────────────────────

/** 문서 날짜와 올린 날짜가 있는 기록 한 건 */
export type DatedUpload = { docDate: number; uploadedAt: number; docType?: number };

export const isOnTime = (u: DatedUpload): boolean => {
  const d = kstDay(u.uploadedAt) - kstDay(u.docDate);
  return d >= 0 && d <= ON_TIME_DAYS;
};

export type SteadyState = 'on' | 'late' | 'none';
export type SteadyStrip = { cells: { y: number; m: number; state: SteadyState }[]; steady: boolean };

const monthNo = (unix: number) => { const { y, m } = kstMonth(unix); return y * 12 + (m - 1); };

/**
 * 최근 STEADY_MONTHS달 칸(왼쪽이 오래된 달). on = 그때그때 올린 기록 있음, late = 나중에 올린 기록만, none = 없음.
 * 이번 달에 아직 그때그때 올린 기록이 없으면 지난달까지를 봄(달이 막 바뀐 날 비어 보이지 않게)
 */
export function steadyStrip(uploads: DatedUpload[], now: number): SteadyStrip {
  const state = new Map<number, SteadyState>();
  for (const u of uploads) {
    if (u.uploadedAt > now) continue;
    const k = monthNo(u.uploadedAt);
    if (isOnTime(u)) state.set(k, 'on');
    else if (!state.has(k)) state.set(k, 'late');
  }
  let last = monthNo(now);
  if (state.get(last) !== 'on') last -= 1;
  const cells = [];
  for (let i = last - (STEADY_MONTHS - 1); i <= last; i++) cells.push({ y: Math.floor(i / 12), m: (i % 12) + 1, state: state.get(i) ?? 'none' });
  return { cells, steady: cells.every((c) => c.state === 'on') };
}

/** 카드 + 모의 이력(없으면 null). 모의 이력은 카드의 실제 값을 바꾸지 않고 옆에 붙기만 함 */
export type ShelfItem = { card: MarketCard; mock: DatedUpload[] | null };
export type ShownItem = ShelfItem & {
  /** 이 묶음에서 쓰는 최근 올림(실제·모의 가운데 늦은 것) */
  lastAt: number;
  /** 모의 이력 때문에 묶음에 들거나 칸을 그리면 true → 화면에 "모의" */
  mockShown: boolean;
  strip: SteadyStrip;
};

export const attachMock = (cards: MarketCard[], lookup: (c: MarketCard) => DatedUpload[] | null): ShelfItem[] =>
  cards.map((card) => ({ card, mock: lookup(card) }));

const mockLast = (i: ShelfItem) => (i.mock && i.mock.length ? Math.max(...i.mock.map((u) => u.uploadedAt)) : null);
const byLast = (a: ShownItem, b: ShownItem) => (b.lastAt - a.lastAt) || (a.card.registeredAt - b.card.registeredAt) || (a.card.asset < b.card.asset ? -1 : 1);

/** 이번 주 새 문서가 올라온 자산: 실제 기록 또는 모의 이력이 최근 RECENT_NEW_DAYS일 안. 최근 순 */
export function recentItems(items: ShelfItem[]): ShownItem[] {
  const out: ShownItem[] = [];
  for (const i of items) {
    const since = i.card.now - RECENT_NEW_DAYS * DAY;
    const real = i.card.lastAt !== null && i.card.lastAt >= since ? i.card.lastAt : null;
    const m = mockLast(i);
    const mock = m !== null && m >= since && m <= i.card.now ? m : null;
    if (real === null && mock === null) continue;
    out.push({ ...i, lastAt: Math.max(real ?? 0, mock ?? 0), mockShown: mock !== null && (real === null || mock > real), strip: steadyStrip(i.mock ?? [], i.card.now) });
  }
  return out.sort(byLast);
}

/** 꾸준히 올린 자산: 최근 STEADY_MONTHS달 달마다 그때그때 올린 기록이 있는 자산. 최근 순(기록 수 아님) */
export function steadyItems(items: ShelfItem[]): ShownItem[] {
  const out: ShownItem[] = [];
  for (const i of items) {
    if (!i.mock) continue; // 공개 장부 기록에는 아직 문서 날짜가 없음
    const strip = steadyStrip(i.mock, i.card.now);
    if (!strip.steady) continue;
    out.push({ ...i, lastAt: mockLast(i) ?? 0, mockShown: true, strip });
  }
  return out.sort(byLast);
}

// ── 화면 안 새 자산 알림(D-LIVE-11) ──────────────────────────────────

const VISIT_PREFIX = 'ppr:interest-visit:';
export const lastVisitKey = (accountId: string): string => `${VISIT_PREFIX}${accountId}`;

/** 마지막으로 관심 분야 칸을 본 때(공개 장부 시각과 같은 unix 초). 없거나 깨졌거나 막히면 null */
export function readLastVisit(accountId: string, storage: Storage | null = defaultStorage()): number | null {
  try {
    const raw = storage?.getItem(lastVisitKey(accountId));
    if (!raw) return null;
    const n = Number(raw);
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

export function writeLastVisit(accountId: string, at: number, storage: Storage | null = defaultStorage()): boolean {
  if (!storage) return false;
  try {
    storage.setItem(lastVisitKey(accountId), String(Math.floor(at)));
    return true;
  } catch {
    return false;
  }
}

/** since 뒤 등록된 자산 수와 since 뒤 기록 수(모든 자산, 공개 장부 기록만, 모의 이력은 세지 않음) */
export function sinceLastVisit(cards: MarketCard[], since: number): { assets: number; docs: number; total: number } {
  let assets = 0;
  let docs = 0;
  for (const c of cards) {
    if (c.registeredAt > since) assets++;
    docs += c.docTimes.filter((d) => d.at > since).length;
  }
  return { assets, docs, total: assets + docs };
}

/**
 * 화면용: 계정마다 처음 한 번 지난 방문 시각(prev)을 읽어 두고, 지금(판정 시각)을 새 방문 시각으로 씀.
 * prev가 null이면 처음 들어온 것
 */
export function useLastVisit(accountId: string | null, now: number | null): { prev: number | null; ready: boolean } {
  const [state, setState] = useState<{ owner: string | null; prev: number | null; ready: boolean }>({ owner: null, prev: null, ready: false });
  useEffect(() => {
    if (!accountId || now === null || state.owner === accountId) return;
    const prev = readLastVisit(accountId);
    writeLastVisit(accountId, now);
    setState({ owner: accountId, prev, ready: true });
  }, [accountId, now, state.owner]);
  return { prev: state.prev, ready: state.ready && state.owner === accountId };
}
