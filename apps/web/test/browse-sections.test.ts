/**
 * 증권사 둘러보기의 두 칸(live-demo 브랜치, DECISIONS D-LIVE-37, 사용자 결정 2026-12-09).
 * - 승인된 증권사에게는 필수 문서를 모두 올린 곳만 먼저 보이고, 아직 남은 곳은 따로 나눈 칸에서 펼쳐 봄
 * - 나누는 기준은 둘러보기의 거르기 "필수 문서를 모두 올린 곳"과 같음(올라온 필수 문서 수). 칸 안의 차례는 받은 그대로(기록 수로 정렬하지 않음)
 * - 증권사가 아니면(로그인 안 함·고객사) 나누지 않음
 */
import { describe, it, expect } from 'vitest';
import type { Account } from '../lib/session';
import { EMPTY_FILTER, filterCards, sortCards, toCard, type MarketCard } from '../lib/market-view';
import { browseSections, restOpen } from '../lib/browse-sections';
import { COPY } from '../lib/copy';
import { FORBIDDEN_WORDS } from '../lib/copy-rules';
import { MARKET_FIXTURE } from './fixtures/judge-v2';

const firm: Account = { id: 'f', email: 'x', role: 'firm', kyc: 'approved', company: null, signer: null };
const cards = (): MarketCard[] => sortCards(MARKET_FIXTURE.map((f) => toCard(f.result, f.meta, firm)), 'recent');
const ids = (cs: MarketCard[]) => cs.map((c) => c.asset);

describe('browseSections: 필수 문서를 모두 올린 곳 / 아직 남은 곳', () => {
  it('시험 자료에 두 가지가 모두 있다(시험이 뜻이 있으려면)', () => {
    const s = browseSections(cards(), true);
    expect(s.full.length).toBeGreaterThan(0);
    expect(s.rest.length).toBeGreaterThan(0);
  });

  it('증권사: 둘로 나누고, 어느 줄도 빠지거나 두 번 나오지 않으며, 기준은 거르기 "필수 문서를 모두 올린 곳"과 같다', () => {
    const all = cards();
    const s = browseSections(all, true);
    expect(s.split).toBe(true);
    expect(ids(s.full)).toEqual(ids(filterCards(all, { ...EMPTY_FILTER, fullDocs: true })));
    expect(s.full.every((c) => c.reqDone >= c.reqTotal)).toBe(true);
    expect(s.rest.every((c) => c.reqDone < c.reqTotal)).toBe(true);
    expect([...ids(s.full), ...ids(s.rest)].sort()).toEqual(ids(all).sort());
  });

  it('칸 안의 차례는 받은 차례 그대로(고른 정렬)', () => {
    const all = cards();
    const s = browseSections(all, true);
    const order = new Map(all.map((c, i) => [c.asset, i]));
    for (const part of [s.full, s.rest]) {
      const pos = part.map((c) => order.get(c.asset)!);
      expect(pos).toEqual([...pos].sort((a, b) => a - b));
    }
  });

  it('증권사가 아니면 나누지 않고 받은 줄 그대로', () => {
    const all = cards();
    const s = browseSections(all, false);
    expect(s.split).toBe(false);
    expect(ids(s.full)).toEqual(ids(all));
    expect(s.rest).toEqual([]);
  });
});

describe('restOpen: 남은 곳 칸을 펼칠지', () => {
  const all = cards();
  const s = browseSections(all, true);
  it('처음에는 접혀 있고, 사람이 고르면 그대로 따름', () => {
    expect(restOpen(null, s)).toBe(false);
    expect(restOpen(true, s)).toBe(true);
    expect(restOpen(false, s)).toBe(false);
  });
  it('모두 올린 곳이 하나도 없고 남은 곳만 있으면(탭·거르기·찾기 결과) 고르지 않아도 펼침', () => {
    const only = browseSections(s.rest, true);
    expect(only.full).toEqual([]);
    expect(restOpen(null, only)).toBe(true);
    expect(restOpen(false, only)).toBe(false);
  });
  it('남은 곳이 없으면 펼칠 것이 없음', () => {
    expect(restOpen(null, browseSections(s.full, true))).toBe(false);
    expect(restOpen(true, browseSections(s.full, true))).toBe(false);
  });
});

describe('두 칸의 화면 글자', () => {
  it('판단으로 읽히는 말이 없다', () => {
    const B = COPY.market.browse;
    const text = [B.sectionFull, B.sectionRest, B.sectionCount, B.restShow, B.restHide, B.fullNone, B.sectionNote].join(' ');
    for (const w of [...FORBIDDEN_WORDS, '추천', '성실', '인기', '이슈', '유망', '검증']) expect(text).not.toContain(w);
  });
});
