/**
 * 증권사 둘러보기의 두 칸(live-demo 브랜치에만, DECISIONS D-LIVE-37, 사용자 결정 2026-12-09: "서류가 다 모인 곳만 보이게, 아닌 곳은 칸을 나눠 따로").
 * - 승인된 증권사에게는 필수 문서를 모두 올린 곳만 먼저 보이고, 아직 남은 곳은 아래의 따로 나눈 칸에서 펼쳐 봄
 * - 나누는 기준은 거르기 "필수 문서를 모두 올린 곳"(MarketFilter.fullDocs)과 같음: 올라온 필수 문서 수(사실). 자산을 평가하지 않음
 * - 칸 안의 차례는 받은 그대로(고른 정렬). 기록 수로 정렬하지 않음, 점수·순위 없음
 */
import type { MarketCard } from './market-view';

export type BrowseSections = { split: boolean; full: MarketCard[]; rest: MarketCard[] };

/** 필수 문서를 모두 올렸는가(filterCards의 fullDocs와 같은 셈) */
export const hasAllRequired = (c: MarketCard): boolean => c.reqDone >= c.reqTotal;

/** 증권사면 둘로 나눔. 아니면 나누지 않고 모두 full에 */
export function browseSections(rows: MarketCard[], firm: boolean): BrowseSections {
  if (!firm) return { split: false, full: rows, rest: [] };
  return { split: true, full: rows.filter(hasAllRequired), rest: rows.filter((c) => !hasAllRequired(c)) };
}

/**
 * 남은 곳 칸을 펼칠지. 사람이 고른 것(choice)을 따르고, 고르지 않았으면 접어 둠.
 * 다만 모두 올린 곳이 하나도 없고 남은 곳만 있으면(탭·거르기·찾기 결과) 고르지 않아도 펼침: 빈 화면으로 보이지 않게
 */
export const restOpen = (choice: boolean | null, s: BrowseSections): boolean =>
  s.rest.length > 0 && (choice ?? s.full.length === 0);
