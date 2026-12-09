/**
 * 둘러보기(캔버스 Main·Phone)의 계산(2판 S2, 설계서 6.2·6.3, ADR-0008). 2판 판정 결과(JudgeResultV2) + 자산 소개 칸(AssetMeta) → 카드.
 * - 카드는 사실만: 종류·지역·이름·최근 올림·이번 달 건수·필수 문서 N개 중 M개. 점수·순위·판단어 없음.
 * - 저장·비교·연락(actions)은 승인된 증권사에게만. 보유자·운영자·로그인 안 함은 보기만이고, 보유자의 자기 자산이면 mine.
 * - 정렬은 최근 기록 순(recent)과 기록한 기간 긴 순(registered) 둘뿐. 기록 수로 정렬하지 않음(CLAUDE.md).
 * - "지금"은 판정 결과의 computedAt(화면은 스스로 새로 읽지 않음, P3-25). 날짜는 한국 시각(KST) 달력으로 셈.
 */
import { requiredDocs } from '@ppr/core';
import type { JudgeResultV2 } from '@ppr/judge';
import { COPY, t } from './copy';
import { docSourceCounts } from './doc-source';
import { periodDays, shortAddr } from './format';
import type { Account } from './session';

/** 자산 소개 칸(중계 서버 asset_intros, 체인에 없음). holderName은 확인된 보유자 회사 이름(합친 뒤 API-09 이름 확인, 모르면 null) */
export type AssetMeta = { name: string; region: string; howItEarns: string | null; holderName?: string | null };

export type CardAction = 'contact' | 'save' | 'compare';
export type AreaKey = keyof typeof COPY.market.areas;
export const AREA_KEYS = Object.keys(COPY.market.areas) as AreaKey[];

/** 시·도 이름 → 지역 묶음(자료의 값, 화면 글자가 아님) */
const AREA_OF: Record<string, AreaKey> = {
  서울: 'capital', 경기: 'capital', 인천: 'capital',
  대전: 'chungcheong', 세종: 'chungcheong', 충북: 'chungcheong', 충남: 'chungcheong',
  부산: 'yeongnam', 대구: 'yeongnam', 울산: 'yeongnam', 경북: 'yeongnam', 경남: 'yeongnam',
  광주: 'honam', 전북: 'honam', 전남: 'honam',
  강원: 'gangwon', 제주: 'jeju',
};
export const areaOf = (region: string): AreaKey | null => AREA_OF[region.trim()] ?? null;

const DAY = 86_400;
const KST = 9 * 3600;
/** 한국 시각 달력의 날 번호(1970-01-01 = 0) */
export const kstDay = (unix: number): number => Math.floor((unix + KST) / DAY);
/** 한국 시각의 (년, 월 1~12) */
export function kstMonth(unix: number): { y: number; m: number } {
  const d = new Date((unix + KST) * 1000);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1 };
}
const monthIndex = (unix: number) => { const { y, m } = kstMonth(unix); return y * 12 + (m - 1); };

export type MonthStrip = {
  /** 왼쪽이 오래된 달. 등록한 달부터 최대 12달 */
  cells: { y: number; m: number; on: boolean }[];
  /** 칸 가운데 채운 칸 수 */
  on: number;
  /** 마지막 달(그달이 비었으면 그 앞달)부터 거꾸로 이어서 채운 달 수 */
  run: number;
};

/** 최근 12달(등록한 달 앞은 빼고)의 칸: 그달에 하나라도 올렸으면 채운 칸 */
export function monthStrip(times: number[], registeredAt: number, now: number, maxMonths = 12): MonthStrip {
  const last = monthIndex(now);
  const first = Math.max(last - (maxMonths - 1), Math.min(monthIndex(registeredAt), last));
  const have = new Set(times.map(monthIndex));
  const cells = [];
  for (let i = first; i <= last; i++) cells.push({ y: Math.floor(i / 12), m: (i % 12) + 1, on: have.has(i) });
  let k = cells.length - 1;
  if (k >= 0 && !cells[k]!.on) k--;
  let run = 0;
  while (k >= 0 && cells[k]!.on) { run++; k--; }
  return { cells, on: cells.filter((c) => c.on).length, run };
}

export type MarketCard = {
  asset: string;
  short: string;
  holder: string;
  category: number;
  name: string;
  region: string;
  area: AreaKey | null;
  holderName: string | null;
  howItEarns: string | null;
  registeredAt: number;
  /** 판정 시각(이 카드의 "지금") */
  now: number;
  /** 기록한 날 = floor((now − registeredAt) / 86400) */
  days: number;
  lastAt: number | null;
  total: number;
  thisMonth: number;
  strip: MonthStrip;
  reqTotal: number;
  reqDone: number;
  /** 올린 필수 문서 종류(requiredDocs 차례) */
  uploadedRequired: number[];
  actions: CardAction[];
  mine: boolean;
  /** 기록을 서류 출처로 나눈 건수(live-demo D-LIVE-6, 문서 종류 기준) */
  sourceCounts: { issued: number; self: number };
  /** 기록마다 문서 종류와 올린 때(판단 재료 세 줄, live-demo D-LIVE-7) */
  docTimes: { docType: number; at: number }[];
};

/** 승인된 증권사만 연락·저장·비교(설계서 6.2) */
export function actionsFor(me: Account | null): CardAction[] {
  return me && me.role === 'firm' && me.kyc === 'approved' ? ['contact', 'save', 'compare'] : [];
}

export function toCard(r: JudgeResultV2, meta: AssetMeta, me: Account | null): MarketCard {
  const now = r.computedAt;
  const times = r.records.map((x) => x.createdAt);
  const lastAt = times.length ? Math.max(...times) : null;
  const month = monthIndex(now);
  const req = requiredDocs(r.assetType);
  const has = new Set(r.docs.filter((d) => d.uploads > 0).map((d) => d.docType));
  const uploadedRequired = req.filter((d) => has.has(d));
  return {
    asset: r.asset,
    short: shortAddr(r.asset),
    holder: r.holder,
    category: r.assetType,
    name: meta.name,
    region: meta.region,
    area: areaOf(meta.region),
    holderName: meta.holderName ?? null,
    howItEarns: meta.howItEarns,
    registeredAt: r.registeredAt,
    now,
    days: periodDays(r.registeredAt, now),
    lastAt,
    total: r.records.length,
    thisMonth: times.filter((x) => monthIndex(x) === month).length,
    strip: monthStrip(times, r.registeredAt, now),
    reqTotal: req.length,
    reqDone: uploadedRequired.length,
    uploadedRequired,
    actions: actionsFor(me),
    mine: !!me && me.role === 'holder' && me.signer !== null && me.signer === r.holder,
    sourceCounts: docSourceCounts(r.records),
    docTimes: r.records.map((x) => ({ docType: x.docType, at: x.createdAt })),
  };
}

export const SORT_KEYS = ['recent', 'registered'] as const;
export type SortKey = (typeof SORT_KEYS)[number];

const byAsset = (a: MarketCard, b: MarketCard) => (a.asset < b.asset ? -1 : a.asset > b.asset ? 1 : 0);
const byRegistered = (a: MarketCard, b: MarketCard) => (a.registeredAt - b.registeredAt) || byAsset(a, b);

/** recent: 최근 올림이 늦은 것부터(없으면 맨 뒤), 같으면 등록이 오래된 것. registered: 등록이 오래된 것부터. 건수는 보지 않음 */
export function sortCards(cards: MarketCard[], by: SortKey): MarketCard[] {
  if (by === 'registered') return [...cards].sort(byRegistered);
  return [...cards].sort((a, b) => {
    if (a.lastAt !== b.lastAt) {
      if (a.lastAt === null) return 1;
      if (b.lastAt === null) return -1;
      return b.lastAt - a.lastAt;
    }
    return byRegistered(a, b);
  });
}

export const RECENT_KEYS = ['all', '7', '30', '90'] as const;
export type RecentKey = (typeof RECENT_KEYS)[number];

export type MarketFilter = {
  categories: number[];
  areas: AreaKey[];
  recent: RecentKey;
  fullDocs: boolean;
  query: string;
};
export const EMPTY_FILTER: MarketFilter = { categories: [], areas: [], recent: 'all', fullDocs: false, query: '' };

export const categoryLabel = (code: number): string => (COPY.market.categories as Record<number, string>)[code] ?? COPY.market.categories[10];
export const docLabel = (code: number): string => (COPY.market.docTypes as Record<number, string>)[code] ?? COPY.market.customDoc;

/** 묶음 하나를 빼고 거른다(skip): 필터 칸 옆의 수(그 칸을 켰을 때 남을 수)에 씀 */
export function passes(c: MarketCard, f: MarketFilter, skip?: 'categories' | 'areas'): boolean {
  if (skip !== 'categories' && f.categories.length && !f.categories.includes(c.category)) return false;
  if (skip !== 'areas' && f.areas.length && (c.area === null || !f.areas.includes(c.area))) return false;
  if (f.recent !== 'all' && (c.lastAt === null || c.lastAt < c.now - Number(f.recent) * DAY)) return false;
  if (f.fullDocs && c.reqDone < c.reqTotal) return false;
  const q = f.query.trim().toLowerCase();
  if (q) {
    const hay = [c.name, c.holderName ?? '', c.region, categoryLabel(c.category), c.asset, c.short].join(' ').toLowerCase();
    if (!hay.includes(q)) return false;
  }
  return true;
}

export const filterCards = (cards: MarketCard[], f: MarketFilter): MarketCard[] => cards.filter((c) => passes(c, f));

/** 켠 필터 수(종류·지역은 고른 칸 수) */
export const activeFilterCount = (f: MarketFilter): number =>
  f.categories.length + f.areas.length + (f.recent !== 'all' ? 1 : 0) + (f.fullDocs ? 1 : 0);

/** 이번 주(한국 시각 월요일 0시부터) 문서가 올라온 곳, 최근 올림 순. now는 카드들의 판정 시각 가운데 가장 늦은 것 */
export function thisWeekCards(cards: MarketCard[]): { since: { month: number; day: number }; cards: MarketCard[] } {
  const now = cards.reduce((m, c) => Math.max(m, c.now), 0);
  const today = kstDay(now);
  const dow = (today + 3) % 7; // 1970-01-01(목) → 월요일이 0
  const monday = today - dow;
  const d = new Date(monday * DAY * 1000);
  const start = monday * DAY - KST;
  return {
    since: { month: d.getUTCMonth() + 1, day: d.getUTCDate() },
    cards: sortCards(cards.filter((c) => c.lastAt !== null && c.lastAt >= start), 'recent'),
  };
}

// 글자 만들기(COPY에서). 화면 파일에는 한글을 적지 않음

/** 오늘 / 어제 / N일 전(한국 시각 달력 날짜로) */
export function agoText(at: number, now: number): string {
  const d = kstDay(now) - kstDay(at);
  if (d <= 0) return COPY.market.agoToday;
  if (d === 1) return COPY.market.agoYesterday;
  return t(COPY.market.agoDays, { days: d });
}

export const badgeText = (c: MarketCard): string =>
  c.lastAt === null ? COPY.market.badgeNone : t(COPY.market.badge, { ago: agoText(c.lastAt, c.now), count: c.thisMonth });

export function stripHint(s: MonthStrip): string {
  return s.run >= 3 ? t(COPY.market.hintRun, { months: s.run }) : t(COPY.market.hintSome, { months: s.cells.length, on: s.on });
}

export const cardHint = (c: MarketCard): string => t(COPY.market.hintTotal, { hint: stripHint(c.strip), total: c.total });
export const stripLabel = (s: MonthStrip): string => t(COPY.market.stripLabel, { months: s.cells.length, on: s.on });
export const daysText = (days: number): string => (days === 0 ? COPY.market.daysToday : t(COPY.market.daysRecording, { days: days.toLocaleString('ko-KR') }));
