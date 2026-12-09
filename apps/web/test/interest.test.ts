/**
 * 관심 분야(live-demo 브랜치, DECISIONS D-LIVE-5, 사용자 결정 2026-12-08, 데모데이용, 정의서 밖).
 * - 증권사가 카탈로그의 자산 종류 가운데 여러 개를 고름. 브라우저 저장소(계정별 열쇠)에 두고, 막혀도 화면은 돎
 * - "내 관심 분야 자산": 고른 종류의 자산만 모음(저희가 고르거나 순위를 매기지 않음, 최근 기록 순)
 * - "최근 새 문서가 올라온 자산": 최근 7일 안에 새 기록이 생긴 자산, 최근 순
 * - 카드마다 필수 문서 N개 중 M개(카드의 reqTotal·reqDone, packages/core의 requiredDocs)
 */
import { describe, it, expect } from 'vitest';
import { ASSET_CATEGORY, requiredDocs } from '@ppr/core';
import type { Account } from '../lib/session';
import { toCard, type MarketCard } from '../lib/market-view';
import {
  ON_TIME_DAYS, RECENT_NEW_DAYS, STEADY_MONTHS, attachMock, isOnTime, recentItems, recentNewCards, steadyItems, steadyStrip, type DatedUpload,
} from '../lib/interest';
import * as interestLib from '../lib/interest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MOCK_ASSET_NAMES, mockHistoryFor } from '../lib/mock-history';
import { COPY } from '../lib/copy';
import { FORBIDDEN_WORDS } from '../lib/copy-rules';
import { MARKET_FIXTURE } from './fixtures/judge-v2';

const firm: Account = { id: 'firm-1', email: 'x@mock.example', role: 'firm', kyc: 'approved', company: null, signer: null };
const cards = (): MarketCard[] => MARKET_FIXTURE.map((f) => toCard(f.result, f.meta, firm));
const names = (cs: MarketCard[]) => cs.map((c) => c.name);

/** 시험용 저장소(Storage의 쓰는 부분만) */
function memStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() { return m.size; },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => { m.delete(k); },
    setItem: (k, v) => { m.set(k, String(v)); },
  };
}
/** 읽기·쓰기가 모두 막힌 저장소(사생활 보호 창 등) */
const brokenStorage = (): Storage => ({
  length: 0,
  clear: () => { throw new Error('blocked'); },
  getItem: () => { throw new Error('blocked'); },
  key: () => null,
  removeItem: () => { throw new Error('blocked'); },
  setItem: () => { throw new Error('blocked'); },
});

describe('최근 새 문서가 올라온 자산 묶음', () => {
  it('7일', () => {
    expect(RECENT_NEW_DAYS).toBe(7);
  });

  it('지금(12-06 09:30)에서 7일 안에 새 기록이 생긴 자산만, 최근 순', () => {
    const got = recentNewCards(cards());
    expect(names(got)).toEqual([
      '타워크레인 6대', // 12-06 09:12
      '드라마 음악 저작권 묶음', // 12-06 08:03
      '한우 번식우 120두', // 12-05
      '위스키 숙성 원액 300캐스크', // 12-04
      '현대미술 소장품 12점', // 12-03
      '물류센터 지분 10%', // 12-02
      '배터리 소재 특허 3건', // 11-30
    ]);
    expect(names(got)).not.toContain('벌크선 추진 엔진 1기'); // 11-28
    expect(names(got)).not.toContain('식자재 납품 매출채권 묶음'); // 10-20
    for (const c of got) expect(c.lastAt!).toBeGreaterThanOrEqual(c.now - 7 * 86_400);
  });
});

describe('묶음 카드의 필수 문서 수', () => {
  it('카드마다 필수 문서 N개(requiredDocs) 가운데 M개(올린 것)', () => {
    for (const c of [...cards(), ...recentNewCards(cards())]) {
      expect(c.reqTotal).toBe(requiredDocs(c.category).length);
      expect(c.reqDone).toBe(c.uploadedRequired.length);
      expect(c.reqDone).toBeLessThanOrEqual(c.reqTotal);
    }
  });
});

const DAY = 86_400;
/** 한국 시각 'YYYY-MM-DD HH:MM' → unix */
const kst = (s: string) => Math.floor(Date.parse(s.replace(' ', 'T') + ':00+09:00') / 1000);
const up = (doc: string, at: string): DatedUpload => ({ docDate: kst(doc), uploadedAt: kst(at) });

describe('그때그때 올림(문서 날짜에서 7일 안)', () => {
  it('값은 상수 한곳: 7일, 6달(임시)', () => {
    expect(ON_TIME_DAYS).toBe(7);
    expect(STEADY_MONTHS).toBe(6);
  });

  it('7일째는 그때그때, 8일째는 나중(한국 시각 날짜로 셈)', () => {
    expect(isOnTime(up('2026-11-01 09:00', '2026-11-01 18:00'))).toBe(true); // 같은 날
    expect(isOnTime(up('2026-11-01 09:00', '2026-11-08 23:59'))).toBe(true); // 7일째
    expect(isOnTime(up('2026-11-01 09:00', '2026-11-09 00:00'))).toBe(false); // 8일째
    expect(isOnTime(up('2026-11-01 23:30', '2026-11-08 00:10'))).toBe(true); // 날짜 차이 7
  });
});

describe('꾸준히 올림(최근 6달 동안 달마다 그때그때 올린 기록 1건 이상)', () => {
  const now = kst('2026-12-20 12:00');
  /** 달마다 10일 문서를 lagDays 뒤에 올림 */
  const monthly = (months: string[], lagDays: number): DatedUpload[] =>
    months.map((m) => { const docDate = kst(`${m}-10 10:00`); return { docDate, uploadedAt: docDate + lagDays * DAY + 3600 }; });

  it('6달 모두 그때그때 올렸으면 꾸준히, 칸 6개가 모두 꽉 참', () => {
    const s = steadyStrip(monthly(['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12'], 3), now);
    expect(s.cells).toHaveLength(6);
    expect(s.cells.map((c) => c.state)).toEqual(['on', 'on', 'on', 'on', 'on', 'on']);
    expect(s.cells[5]).toMatchObject({ y: 2026, m: 12 });
    expect(s.steady).toBe(true);
  });

  it('한 달이 나중에만 올렸으면(8일 뒤) 빗금 칸, 꾸준히 아님', () => {
    const ups = [...monthly(['2026-07', '2026-08', '2026-10', '2026-11', '2026-12'], 2), ...monthly(['2026-09'], 8)];
    const s = steadyStrip(ups, now);
    expect(s.cells.map((c) => c.state)).toEqual(['on', 'on', 'late', 'on', 'on', 'on']);
    expect(s.steady).toBe(false);
  });

  it('한 달이 비었으면 빈칸, 꾸준히 아님', () => {
    const s = steadyStrip(monthly(['2026-07', '2026-08', '2026-09', '2026-11', '2026-12'], 1), now);
    expect(s.cells.map((c) => c.state)).toEqual(['on', 'on', 'on', 'none', 'on', 'on']);
    expect(s.steady).toBe(false);
  });

  it('이번 달에 아직 그때그때 올린 것이 없으면 지난달까지 6달을 봄', () => {
    const s = steadyStrip(monthly(['2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11'], 7), now);
    expect(s.cells[5]).toMatchObject({ y: 2026, m: 11, state: 'on' });
    expect(s.steady).toBe(true);
  });

  it('문서 날짜가 없는 공개 장부 기록만 있으면 꾸준히에 들지 않음', () => {
    expect(steadyStrip([], now).steady).toBe(false);
  });
});

describe('모의 이력(lib/mock-history.ts 한 파일)', () => {
  it('시연 자산 이름에만 붙고 서로 다른 자산 종류. 일부는 꾸준히, 일부는 아님(어느 날에 봐도)', () => {
    expect(MOCK_ASSET_NAMES.length).toBeGreaterThanOrEqual(4);
    expect(mockHistoryFor('타워크레인 6대', kst('2026-12-08 10:00'))).toBeNull();
    for (const now of [kst('2026-12-08 10:00'), kst('2027-01-01 00:30'), kst('2027-03-31 23:00')]) {
      const steady = MOCK_ASSET_NAMES.filter((n) => steadyStrip(mockHistoryFor(n, now)!, now).steady);
      expect(steady.length).toBeGreaterThanOrEqual(2);
      expect(steady.length).toBeLessThan(MOCK_ASSET_NAMES.length);
      for (const n of MOCK_ASSET_NAMES) {
        const h = mockHistoryFor(n, now)!;
        expect(h.length).toBeGreaterThan(0);
        // 앞날 기록 없음, 문서 날짜는 올린 날짜 앞
        for (const u of h) { expect(u.uploadedAt).toBeLessThanOrEqual(now); expect(u.docDate).toBeLessThanOrEqual(u.uploadedAt); }
        // 지난 18달 안(해상풍력 모의 자산은 18개월, D-LIVE-15. 나머지는 12달)
        expect(Math.min(...h.map((u) => u.uploadedAt))).toBeGreaterThan(now - 560 * DAY);
      }
      // 이번 주 묶음에 드는 모의 자산도 있음
      expect(MOCK_ASSET_NAMES.some((n) => mockHistoryFor(n, now)!.some((u) => u.uploadedAt >= now - 7 * DAY))).toBe(true);
    }
  });
});

describe('모의 이력을 붙인 묶음(이번 주·꾸준히)', () => {
  // 시험 자료의 이름은 시연 자산 이름과 달라서, 위스키·한우 카드에 모의 이력을 직접 붙임
  const now = MARKET_FIXTURE[0]!.result.computedAt;
  const steadyHist = Array.from({ length: 6 }, (_, k) => ({ docDate: now - (k * 30 + 2) * DAY, uploadedAt: now - (k * 30 + 1) * DAY }));
  const lateHist = [{ docDate: now - 40 * DAY, uploadedAt: now - 2 * DAY }];
  const items = () => attachMock(cards(), (c) => (c.name === '벌크선 추진 엔진 1기' ? steadyHist : c.name === '식자재 납품 매출채권 묶음' ? lateHist : null));

  it('이번 주: 실제 기록이 7일 안인 자산 + 모의 이력이 7일 안인 자산. 모의로 든 카드는 mock 표시', () => {
    const got = recentItems(items());
    const n = got.map((i) => i.card.name);
    expect(n).toContain('타워크레인 6대'); // 실제 기록
    expect(n).toContain('벌크선 추진 엔진 1기'); // 모의(1일 전)
    expect(n).toContain('식자재 납품 매출채권 묶음'); // 모의(2일 전, 늦게 올렸어도 새 문서)
    expect(got.find((i) => i.card.name === '벌크선 추진 엔진 1기')!.mockShown).toBe(true);
    expect(got.find((i) => i.card.name === '타워크레인 6대')!.mockShown).toBe(false);
    // 최근 순(실제·모의 가운데 늦은 것)
    const at = got.map((i) => i.lastAt);
    expect([...at].sort((a, b) => b - a)).toEqual(at);
  });

  it('꾸준히: 6달 판정을 넘은 자산만, 모두 mock 표시와 6칸 줄', () => {
    const got = steadyItems(items());
    expect(got.map((i) => i.card.name)).toEqual(['벌크선 추진 엔진 1기']);
    expect(got[0]!.mockShown).toBe(true);
    expect(got[0]!.strip.cells).toHaveLength(6);
  });

  it('모의 이력은 카드의 실제 값(기록 수·최근 올림)을 바꾸지 않음', () => {
    const before = cards().find((c) => c.name === '벌크선 추진 엔진 1기')!;
    const after = items().find((i) => i.card.name === '벌크선 추진 엔진 1기')!.card;
    expect(after.total).toBe(before.total);
    expect(after.lastAt).toBe(before.lastAt);
  });
});

describe('관심 분야의 화면 글자(COPY.market.interest)', () => {
  const texts = (node: unknown): string[] =>
    typeof node === 'string' ? [node] : Object.values(node as Record<string, unknown>).flatMap(texts);
  const all = texts(COPY.market.interest);

  it('묶음 이름이 한곳(COPY)에 있음. "내 관심 분야 자산"·관심 분야 고르기 글자는 없앰(사용자 결정 2026-12-08, D-LIVE-18)', () => {
    expect(COPY.market.interest.recentTitle).toBe('이번 주 새 문서가 올라온 자산');
    expect(COPY.market.interest.steadyTitle).toBe('꾸준히 올린 자산');
    for (const k of ['interestTitle', 'interestLead', 'pickFirst', 'interestEmpty', 'pickLabel', 'storedNote', 'notStored']) {
      expect(k in COPY.market.interest, k).toBe(false);
    }
  });

  it('모의 표시 글자가 있음("모의")', () => {
    expect(COPY.market.interest.mockTag).toBe('모의');
    expect(COPY.market.interest.mockNote).toContain('모의');
  });

  it('금지어와 "추천·성실·인기·이슈"가 글자 일부로도 없음', () => {
    for (const w of [...FORBIDDEN_WORDS, '추천', '성실', '인기', '이슈', '순위']) {
      expect(all.filter((s) => s.includes(w)), w).toEqual([]);
    }
  });
});

describe('필수 문서를 다 갖춘 자산만(D-LIVE-9)', () => {
  it('둘러보기 거르기(fullDocs)와 같은 계산: reqDone = reqTotal인 카드만', async () => {
    const { fullDocsOnly } = await import('../lib/interest');
    const { filterCards, EMPTY_FILTER } = await import('../lib/market-view');
    const cs = cards();
    const got = fullDocsOnly(cs);
    expect(got.map((c) => c.asset)).toEqual(filterCards(cs, { ...EMPTY_FILTER, fullDocs: true }).map((c) => c.asset));
    expect(got.every((c) => c.reqDone === c.reqTotal)).toBe(true);
    expect(got.length).toBeLessThan(cs.length);
    expect(got.length).toBeGreaterThan(0);
  });

  it('세 묶음 모두에 걸림: 거른 카드로 계산하면 덜 갖춘 자산이 빠짐', async () => {
    const { fullDocsOnly } = await import('../lib/interest');
    const partial = cards().find((c) => c.reqDone < c.reqTotal && c.lastAt !== null && c.lastAt >= c.now - 7 * DAY)!;
    expect(recentNewCards(cards()).map((c) => c.asset)).toContain(partial.asset);
    expect(recentNewCards(fullDocsOnly(cards())).map((c) => c.asset)).not.toContain(partial.asset);
    expect(steadyItems(attachMock(fullDocsOnly(cards()), () => null)).every((i) => i.card.reqDone === i.card.reqTotal)).toBe(true);
  });

  it('거르기 이름은 둘러보기와 같은 글자', () => {
    expect(COPY.market.interest.fullOnly).toBe(COPY.market.filterFullDocs);
  });
});

describe('관심 분야 고르기를 없앰(사용자 결정 2026-12-08, D-LIVE-18)', () => {
  it('고르기·저장 함수와 "내 관심 분야 자산" 계산이 없음', () => {
    for (const k of ['interestCards', 'useInterests', 'readInterests', 'writeInterests', 'toggleInterest', 'interestKey', 'INTEREST_CODES']) {
      expect(k in interestLib, k).toBe(false);
    }
  });
  it('화면에 관심 분야 칩·내 관심 분야 묶음이 없음(묶음은 둘러보기의 모아 보기 탭으로 옮김, D-LIVE-23)', () => {
    const src = readFileSync(join(import.meta.dirname, '..', 'components', 'market', 'BrowseTabs.tsx'), 'utf8');
    expect(src).not.toContain('"interest-chip"');
    expect(src).not.toContain('"interest-bundle"');
    expect(src).toContain('"recent-new-bundle"');
    expect(src).toContain('"steady-bundle"');
  });
});
