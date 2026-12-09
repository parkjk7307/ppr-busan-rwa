/**
 * 저장한 자산과 비슷한 곳(live-demo 브랜치에만, DECISIONS D-LIVE-21, 사용자 결정 2026-12-08: 추천 방식 1번, 정의서 밖).
 * 자산을 평가하지 않음: 증권사가 저장한 자산과 겹치는 사실만 셈.
 * - 겹치는 조건: 같은 자산 종류(category) · 같은 지역 권역(area) · 둘 다 필수 문서를 모두 올림(full)
 * - 저장하지 않은 자산 가운데 조건이 1개 이상 겹치는 것. 까닭은 가장 많이 겹치는 저장 자산 하나 기준
 * - 차례: 겹치는 조건 수가 많은 곳부터, 같으면 최근 기록 순(sortCards 'recent'). 점수는 화면에 보이지 않고 기준을 글로 밝힘
 */
import { COPY, t } from './copy';
import { categoryLabel, sortCards, type MarketCard } from './market-view';

export type SimilarKind = 'category' | 'area' | 'full';
export type SimilarReason = { kind: SimilarKind; saved: MarketCard };
export type SimilarItem = { card: MarketCard; reasons: SimilarReason[] };

const full = (c: MarketCard) => c.reqTotal > 0 && c.reqDone >= c.reqTotal;

function overlap(c: MarketCard, s: MarketCard): SimilarKind[] {
  const out: SimilarKind[] = [];
  if (c.category === s.category) out.push('category');
  if (c.area !== null && c.area === s.area) out.push('area');
  if (full(c) && full(s)) out.push('full');
  return out;
}

export function similarItems(cards: MarketCard[], saved: ReadonlySet<string> | null): SimilarItem[] {
  if (!saved || saved.size === 0) return [];
  const savedCards = cards.filter((c) => saved.has(c.asset));
  if (savedCards.length === 0) return [];
  const items: SimilarItem[] = [];
  for (const c of sortCards(cards.filter((x) => !saved.has(x.asset)), 'recent')) {
    let best: SimilarReason[] = [];
    for (const s of savedCards) {
      const kinds = overlap(c, s);
      if (kinds.length > best.length) best = kinds.map((kind) => ({ kind, saved: s }));
    }
    if (best.length > 0) items.push({ card: c, reasons: best });
  }
  // 겹치는 수가 많은 곳부터. 같은 수 안에서는 위의 최근 기록 순을 그대로(안정 정렬)
  return items.sort((a, b) => b.reasons.length - a.reasons.length);
}

/** 둘러보기 위에 바로 보이는 줄에 드는 수 */
export const STRIP_LIMIT = 3;
/** saved: 저장한 자산 기준, picked: 저장한 것이 없어 지금 고른 자산 기준 */
export type SimilarBasis = 'saved' | 'picked';
export type SimilarStrip = { basis: SimilarBasis; items: SimilarItem[] };

/** 줄에 드는 것: 필수 문서를 모두 올린 곳(증권사 둘러보기의 첫 칸과 같음) 가운데 자산 종류나 지역이 겹치는 곳 */
const forStrip = (items: SimilarItem[]): SimilarItem[] =>
  items.filter((i) => i.card.reqDone >= i.card.reqTotal && i.reasons.some((r) => r.kind !== 'full')).slice(0, STRIP_LIMIT);

/**
 * 둘러보기 위에 바로 보이는 "비슷한 곳"(D-LIVE-37, 사용자 결정 2026-12-09: 탭을 누르지 않아도 보이게).
 * 저장한 자산이 있으면 그것을 기준으로, 없으면 지금 고른 자산을 기준으로 겹치는 사실을 셈(similarItems 그대로: 겹치는 조건이 많은 곳부터, 같으면 최근 기록 순).
 * 기준이 없거나 겹치는 곳이 없으면 null
 */
export function similarStrip(cards: MarketCard[], saved: ReadonlySet<string> | null, picked: string | null): SimilarStrip | null {
  const bySaved = forStrip(similarItems(cards, saved));
  if (bySaved.length > 0) return { basis: 'saved', items: bySaved };
  const byPicked = picked ? forStrip(similarItems(cards, new Set([picked]))) : [];
  return byPicked.length > 0 ? { basis: 'picked', items: byPicked } : null;
}

/** 겹치는 사실만: "같은 {종류} · 같은 {권역} · 둘 다 필수 문서를 모두 올림" */
export function similarFactsText(item: SimilarItem): string {
  const S = COPY.market.similar;
  const saved = item.reasons[0]!.saved;
  return item.reasons.map((r) =>
    r.kind === 'category' ? t(S.sameCategory, { category: categoryLabel(saved.category) })
      : r.kind === 'area' ? t(S.sameArea, { area: saved.area ? COPY.market.areas[saved.area] : '' })
        : S.bothFull).join(S.join);
}

/** 무엇과 견줬는지: "저장한 {name} 기준" / "지금 고른 {name} 기준" */
export const similarBasisText = (item: SimilarItem, basis: SimilarBasis): string =>
  t(basis === 'picked' ? COPY.market.similar.basisPicked : COPY.market.similar.basisSaved, { name: item.reasons[0]!.saved.name });

/** 까닭 글: "저장한 {name}와 같은 {종류} · 같은 {권역} · 둘 다 필수 문서를 모두 올림"(지금 고른 자산 기준이면 "지금 고른 …") */
export function similarReasonText(item: SimilarItem, basis: SimilarBasis = 'saved'): string {
  const S = COPY.market.similar;
  return t(basis === 'picked' ? S.reasonPicked : S.reason, { name: item.reasons[0]!.saved.name, facts: similarFactsText(item) });
}
