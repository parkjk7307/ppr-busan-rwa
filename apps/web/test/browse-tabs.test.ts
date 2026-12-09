/**
 * 둘러보기의 모아 보기 탭("세 칸 작업대", live-demo 브랜치, DECISIONS D-LIVE-23, 사용자 결정 2026-12-08).
 * - 묶음(D-LIVE-5·21·22)을 같은 표 위의 탭으로: 전체 / 이번 주 새 문서 / 필수 문서 1~2개 남음 / 꾸준히 올림 / 저장한 곳과 비슷
 * - 탭은 조건으로 거르기만 함. 줄의 차례는 고른 정렬 그대로(기록 수로 정렬하지 않음, 점수·순위 없음)
 * - 모의 이력 때문에 든 자산에는 모의 표시(mock)
 * - 증권사만 쓰는 탭(남은 필수 문서, 저장한 곳과 비슷)은 승인된 증권사에게만
 */
import { describe, it, expect } from 'vitest';
import type { Account } from '../lib/session';
import { sortCards, toCard, type MarketCard } from '../lib/market-view';
import { BROWSE_TABS, browseTabs, tabKeysFor, tabLabel, tabRows } from '../lib/browse-tabs';
import { attachMock, recentItems, steadyItems } from '../lib/interest';
import { mockHistoryFor } from '../lib/mock-history';
import { nearCompleteItems, nearLine } from '../lib/near-complete';
import { similarItems, similarReasonText } from '../lib/similar';
import { COPY } from '../lib/copy';
import { MARKET_FIXTURE } from './fixtures/judge-v2';

const firm: Account = { id: 'f', email: 'x', role: 'firm', kyc: 'approved', company: null, signer: null };
const cards = (): MarketCard[] => MARKET_FIXTURE.map((f) => toCard(f.result, f.meta, firm));
const names = (set: ReadonlySet<string>, all: MarketCard[]) => all.filter((c) => set.has(c.asset)).map((c) => c.name).sort();

describe('browseTabs', () => {
  it('탭은 다섯, 차례는 전체·이번 주·남은 필수 문서·꾸준히·비슷', () => {
    expect([...BROWSE_TABS]).toEqual(['all', 'week', 'near', 'steady', 'similar']);
    expect(BROWSE_TABS.map(tabLabel)).toEqual([C().all, C().week, C().near, C().steady, C().similar]);
  });

  it('전체는 모든 자산, 나머지는 기존 묶음 계산과 같은 자산', () => {
    const all = cards();
    const saved = new Set([all[0]!.asset]);
    const tabs = browseTabs(all, saved);
    const items = attachMock(all, (c) => mockHistoryFor(c.name, c.now));
    expect(tabs.all.assets.size).toBe(all.length);
    expect(names(tabs.week.assets, all)).toEqual(recentItems(items).map((i) => i.card.name).sort());
    expect(names(tabs.steady.assets, all)).toEqual(steadyItems(items).map((i) => i.card.name).sort());
    expect(names(tabs.near.assets, all)).toEqual(nearCompleteItems(all).map((i) => i.card.name).sort());
    expect(names(tabs.similar.assets, all)).toEqual(similarItems(all, saved).map((i) => i.card.name).sort());
  });

  it('저장한 것이 없으면 "저장한 곳과 비슷"은 비어 있음', () => {
    expect(browseTabs(cards(), null).similar.assets.size).toBe(0);
    expect(browseTabs(cards(), new Set()).similar.assets.size).toBe(0);
  });

  it('탭에 든 까닭을 사실 글로: 남은 문서 / 겹치는 조건', () => {
    const all = cards();
    const saved = new Set([all[0]!.asset]);
    const tabs = browseTabs(all, saved);
    for (const n of nearCompleteItems(all)) expect(tabs.near.notes.get(n.card.asset)?.line).toBe(nearLine(n));
    for (const s of similarItems(all, saved)) expect(tabs.similar.notes.get(s.card.asset)?.line).toBe(similarReasonText(s));
  });

  it('모의 이력 때문에 든 자산은 mock 표시, 탭에도 mock', () => {
    const all = cards();
    const tabs = browseTabs(all, null);
    const steady = steadyItems(attachMock(all, (c) => mockHistoryFor(c.name, c.now)));
    for (const s of steady) expect(tabs.steady.notes.get(s.card.asset)?.mock).toBe(true);
    expect(tabs.steady.mock).toBe(steady.length > 0);
    expect(tabs.all.mock).toBe(false);
    expect(tabs.near.mock).toBe(false);
  });
});

describe('tabRows', () => {
  it('탭은 거르기만 하고 줄의 차례는 고른 정렬 그대로', () => {
    const all = cards();
    const tabs = browseTabs(all, null);
    for (const by of ['recent', 'registered'] as const) {
      const sorted = sortCards(all, by);
      for (const key of BROWSE_TABS) {
        const rows = tabRows(sorted, tabs[key]);
        expect(rows.map((c) => c.asset)).toEqual(sorted.filter((c) => tabs[key].assets.has(c.asset)).map((c) => c.asset));
      }
    }
  });

  it('기록 수가 많은 자산을 앞에 두지 않음', () => {
    const all = cards();
    const tabs = browseTabs(all, null);
    const rows = tabRows(sortCards(all, 'registered'), tabs.all);
    const byTotal = [...rows].sort((a, b) => b.total - a.total).map((c) => c.asset);
    expect(rows.map((c) => c.asset)).not.toEqual(byTotal);
  });
});

describe('tabKeysFor', () => {
  it('승인된 증권사는 다섯, 그 밖은 전체·이번 주·꾸준히', () => {
    expect(tabKeysFor(true)).toEqual(['all', 'week', 'near', 'steady', 'similar']);
    expect(tabKeysFor(false)).toEqual(['all', 'week', 'steady']);
  });
});

function C() { return COPY.market.browse.tabs; }
