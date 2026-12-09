/**
 * 둘러보기의 모아 보기 탭("세 칸 작업대", live-demo 브랜치, DECISIONS D-LIVE-23, 사용자 결정 2026-12-08).
 * - 묶음(D-LIVE-5 이번 주·꾸준히, D-LIVE-21 저장한 곳과 비슷, D-LIVE-22 남은 필수 문서)을 같은 표 위의 탭으로 옮김. 계산은 기존 함수 그대로
 * - 탭은 조건으로 거르기만 함. 줄의 차례는 고른 정렬 그대로(기록 수로 정렬하지 않음, 점수·순위 없음)
 * - 모의 이력(lib/mock-history.ts) 때문에 든 자산은 mock → 화면에 "모의"
 */
import { COPY, t } from './copy';
import { ON_TIME_DAYS, STEADY_MONTHS, attachMock, recentItems, steadyItems, type DatedUpload, type SteadyStrip } from './interest';
import { agoText, type MarketCard } from './market-view';
import { mockHistoryFor } from './mock-history';
import { nearCompleteItems, nearLine } from './near-complete';
import { similarItems, similarReasonText } from './similar';

export const BROWSE_TABS = ['all', 'week', 'near', 'steady', 'similar'] as const;
export type BrowseTab = (typeof BROWSE_TABS)[number];

/** 그 탭에 든 까닭(사실 글 한 줄), 모의 이력 때문이면 mock, 꾸준히 탭은 6칸 줄 */
export type TabNote = { line: string | null; mock: boolean; strip?: SteadyStrip };
export type TabView = { key: BrowseTab; assets: ReadonlySet<string>; notes: ReadonlyMap<string, TabNote>; mock: boolean };

const FIRM_ONLY: ReadonlySet<BrowseTab> = new Set(['near', 'similar']);
/** 남은 필수 문서·저장한 곳과 비슷은 승인된 증권사에게만(저장이 있어야 하고, 상위 기능 표시) */
export const tabKeysFor = (firm: boolean): BrowseTab[] => BROWSE_TABS.filter((k) => firm || !FIRM_ONLY.has(k));

export const tabLabel = (key: BrowseTab): string => COPY.market.browse.tabs[key];

const view = (key: BrowseTab, rows: [string, TabNote][]): TabView => ({
  key, assets: new Set(rows.map(([a]) => a)), notes: new Map(rows), mock: rows.some(([, n]) => n.mock),
});

export function browseTabs(
  cards: MarketCard[],
  saved: ReadonlySet<string> | null,
  lookup: (c: MarketCard) => DatedUpload[] | null = (c) => mockHistoryFor(c.name, c.now),
): Record<BrowseTab, TabView> {
  const items = attachMock(cards, lookup);
  const I = COPY.market.interest;
  return {
    all: view('all', cards.map((c) => [c.asset, { line: null, mock: false }])),
    week: view('week', recentItems(items).map((i) => [i.card.asset, {
      line: i.mockShown ? t(I.mockRecent, { ago: agoText(i.lastAt, i.card.now) }) : null, mock: i.mockShown,
    }])),
    near: view('near', nearCompleteItems(cards).map((n) => [n.card.asset, { line: nearLine(n), mock: false }])),
    steady: view('steady', steadyItems(items).map((i) => [i.card.asset, {
      line: t(I.steadyFact, { months: STEADY_MONTHS, days: ON_TIME_DAYS }), mock: i.mockShown, strip: i.strip,
    }])),
    similar: view('similar', similarItems(cards, saved).map((s) => [s.card.asset, { line: similarReasonText(s), mock: false }])),
  };
}

/** 정렬된 줄에서 그 탭에 든 것만(차례는 그대로) */
export const tabRows = (sorted: MarketCard[], tab: TabView): MarketCard[] => sorted.filter((c) => tab.assets.has(c.asset));
