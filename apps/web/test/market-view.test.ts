/**
 * 둘러보기의 계산(lib/market-view.ts, 2판 S2, 설계서 6.2·6.3, 캔버스 Main).
 * - 카드는 사실만: 종류·지역·이름·최근 올림·필수 문서 N개 중 M개. 저장·비교·연락은 승인된 증권사에게만(보유자·로그인 안 함은 보기만).
 * - 보유자의 자기 자산에는 mine. 정렬은 최근 기록 순·기록한 기간 긴 순 둘뿐("기록 많은 순" 없음, CLAUDE.md).
 * - 거르기는 묶음끼리 AND(종류 안에서는 OR), 최근 올림은 지금(computedAt)에서 7일·30일·90일 안.
 */
import { describe, it, expect } from 'vitest';
import { requiredDocs } from '@ppr/core';
import type { Account } from '../lib/session';
import {
  SORT_KEYS, filterCards, sortCards, toCard, thisWeekCards, areaOf, monthStrip, EMPTY_FILTER, type MarketCard, type MarketFilter,
} from '../lib/market-view';
import { FIXTURE_NOW, MARKET_FIXTURE, fixtureHolder } from './fixtures/judge-v2';

const acct = (o: Partial<Account>): Account => ({ id: 'a1', email: 'x@mock.example', role: null, kyc: 'approved', company: null, signer: null, ...o });
const firm = acct({ role: 'firm' });
const cards = (me: Account | null = firm): MarketCard[] => MARKET_FIXTURE.map((f) => toCard(f.result, f.meta, me));
const names = (cs: MarketCard[]) => cs.map((c) => c.name);
const f = (o: Partial<MarketFilter>): MarketFilter => ({ ...EMPTY_FILTER, ...o });

describe('카드(toCard)', () => {
  it('보유자는 actions 없음. 로그인 안 함·승인 전 증권사도 없음, 승인된 증권사만 연락·저장·비교', () => {
    const { result, meta } = MARKET_FIXTURE[0]!;
    expect(toCard(result, meta, acct({ role: 'holder', signer: fixtureHolder(3) })).actions).toEqual([]);
    expect(toCard(result, meta, acct({ role: 'holder', signer: result.holder })).actions).toEqual([]);
    expect(toCard(result, meta, null).actions).toEqual([]);
    expect(toCard(result, meta, acct({ role: 'firm', kyc: 'pending' })).actions).toEqual([]);
    expect(toCard(result, meta, acct({ role: 'operator' })).actions).toEqual([]);
    expect(toCard(result, meta, firm).actions).toEqual(['contact', 'save', 'compare']);
  });

  it('mine 표시: 보유자 계정의 열쇠가 자산의 보유자일 때만', () => {
    const { result, meta } = MARKET_FIXTURE[2]!;
    expect(toCard(result, meta, acct({ role: 'holder', signer: result.holder })).mine).toBe(true);
    expect(toCard(result, meta, acct({ role: 'holder', signer: fixtureHolder(0) })).mine).toBe(false);
    expect(toCard(result, meta, acct({ role: 'holder', signer: null })).mine).toBe(false);
    // 증권사 계정은 열쇠가 같아도 내 자산이 아님(역할이 보유자일 때만)
    expect(toCard(result, meta, acct({ role: 'firm', signer: result.holder })).mine).toBe(false);
    expect(toCard(result, meta, null).mine).toBe(false);
  });

  it('필수 문서 N개 중 M개는 requiredDocs(종류)와 올린 문서로 센 사실', () => {
    const [whisky, , music] = cards();
    expect(whisky!.reqTotal).toBe(requiredDocs(4).length);
    expect(whisky!.reqDone).toBe(7);
    expect(music!.reqTotal).toBe(7);
    expect(music!.reqDone).toBe(6); // 재무제표(7)를 아직 올리지 않음
    expect(music!.uploadedRequired).not.toContain(7);
  });

  it('최근 올림·이번 달 건수·모두 건수·기록한 날은 computedAt 기준', () => {
    const c = cards()[0]!;
    expect(c.now).toBe(FIXTURE_NOW);
    expect(c.lastAt).toBe(MARKET_FIXTURE[0]!.result.records.at(-1)!.createdAt);
    expect(c.thisMonth).toBe(2); // 12월 3일·4일
    expect(c.total).toBe(MARKET_FIXTURE[0]!.result.records.length);
    expect(c.days).toBe(Math.floor((FIXTURE_NOW - MARKET_FIXTURE[0]!.result.registeredAt) / 86400));
  });

  it('지역은 시·도 이름으로 묶음(수도권·충청·영남·호남·강원·제주), 모르면 null', () => {
    expect(areaOf('서울')).toBe('capital');
    expect(areaOf('경남')).toBe('yeongnam');
    expect(areaOf('전북')).toBe('honam');
    expect(areaOf('대전')).toBe('chungcheong');
    expect(areaOf('어딘가')).toBeNull();
  });

  it('달 칸: 등록한 달부터 최대 12달, 그달에 문서를 올렸으면 채운 칸', () => {
    const strip = monthStrip(MARKET_FIXTURE[0]!.result.records.map((r) => r.createdAt), MARKET_FIXTURE[0]!.result.registeredAt, FIXTURE_NOW);
    expect(strip.cells).toHaveLength(12);
    expect(strip.cells.every((c) => c.on)).toBe(true);
    expect(strip.run).toBe(12);
    // 2026-10 등록 자산: 10·11·12월 세 칸, 11월은 비어 있음
    const late = MARKET_FIXTURE[7]!.result;
    const s2 = monthStrip(late.records.map((r) => r.createdAt), late.registeredAt, FIXTURE_NOW);
    expect(s2.cells.map((c) => c.on)).toEqual([true, false, false]);
    expect(s2.on).toBe(1);
  });
});

describe('정렬(sortCards)', () => {
  it('정렬 키에 count 없음: 최근 기록 순·기록한 기간 긴 순 둘뿐', () => {
    expect([...SORT_KEYS]).toEqual(['recent', 'registered']);
    expect(SORT_KEYS.some((k) => /count|many|records|total/i.test(k))).toBe(false);
  });

  it('recent: 최근 올림이 늦은 것부터. 올린 문서 수는 차례에 영향이 없다', () => {
    const cs = cards();
    const sorted = sortCards(cs, 'recent');
    // 문서 2건뿐인 타워크레인(오늘 09:12)이 문서 수십 건의 자산보다 앞
    expect(sorted[0]!.name).toBe('타워크레인 6대');
    for (let i = 1; i < sorted.length; i++) expect((sorted[i - 1]!.lastAt ?? 0) >= (sorted[i]!.lastAt ?? 0)).toBe(true);
    // 건수를 크게 바꿔도 차례는 그대로
    const inflated = cs.map((c) => ({ ...c, total: c.total * 100 + (c.name.length % 7) * 1000 }));
    expect(names(sortCards(inflated, 'recent'))).toEqual(names(sorted));
    expect(names(cs)).toEqual(MARKET_FIXTURE.map((x) => x.meta.name)); // 원래 배열은 그대로
  });

  it('registered: 등록이 오래된 것부터(기록한 기간 긴 순)', () => {
    const sorted = sortCards(cards(), 'registered');
    expect(sorted[0]!.name).toBe('공장 지붕 태양광 2기');
    for (let i = 1; i < sorted.length; i++) expect(sorted[i - 1]!.registeredAt <= sorted[i]!.registeredAt).toBe(true);
  });
});

describe('거르기(filterCards)', () => {
  it('거르기 종류+지역 AND(종류끼리는 OR)', () => {
    const cs = cards();
    expect(names(filterCards(cs, f({ categories: [4, 5], areas: ['yeongnam'] }))).sort()).toEqual(['벌크선 추진 엔진 1기', '위스키 숙성 원액 300캐스크'].sort());
    expect(filterCards(cs, f({ categories: [4, 5], areas: ['capital'] }))).toEqual([]);
    expect(names(filterCards(cs, f({ categories: [1, 7], areas: ['capital'] }))).sort()).toEqual(['물류센터 지분 10%', '현대미술 소장품 12점'].sort());
    expect(names(filterCards(cs, f({ categories: [8] })))).toEqual(['식자재 납품 매출채권 묶음']);
    expect(filterCards(cs, EMPTY_FILTER)).toHaveLength(cs.length);
  });

  it('최근 올림 7일·30일: computedAt에서 7일(30일) 안에 올린 자산만', () => {
    const cs = cards();
    const in7 = names(filterCards(cs, f({ recent: '7' }))).sort();
    expect(in7).toEqual(['드라마 음악 저작권 묶음', '물류센터 지분 10%', '배터리 소재 특허 3건', '위스키 숙성 원액 300캐스크', '타워크레인 6대', '한우 번식우 120두', '현대미술 소장품 12점'].sort());
    const in30 = names(filterCards(cs, f({ recent: '30' })));
    expect(in30).toContain('벌크선 추진 엔진 1기'); // 8일 전
    expect(in30).not.toContain('공장 지붕 태양광 2기'); // 32일 전
    expect(in30).not.toContain('식자재 납품 매출채권 묶음'); // 47일 전
    expect(names(filterCards(cs, f({ recent: '90' })))).toContain('공장 지붕 태양광 2기');
  });

  it('필수 문서를 모두 올린 곳, 찾기 글(이름·회사·종류·지역)', () => {
    const cs = cards();
    const full = filterCards(cs, f({ fullDocs: true }));
    expect(full.every((c) => c.reqDone === c.reqTotal)).toBe(true);
    expect(names(full)).not.toContain('드라마 음악 저작권 묶음');
    expect(names(filterCards(cs, f({ query: '위스키' })))).toEqual(['위스키 숙성 원액 300캐스크']);
    expect(names(filterCards(cs, f({ query: '갤러리' })))).toEqual(['현대미술 소장품 12점']);
    expect(names(filterCards(cs, f({ query: '대전' })))).toEqual(['배터리 소재 특허 3건']);
  });

  it('이번 주 문서가 올라온 곳: 한국 시각 월요일 0시부터, 최근 올림 순', () => {
    const week = thisWeekCards(cards());
    // 2026-12-06(일)의 주 = 11월 30일(월)부터
    expect(week.since).toEqual({ month: 11, day: 30 });
    expect(names(week.cards)).toContain('배터리 소재 특허 3건'); // 11-30 15:47
    expect(names(week.cards)).not.toContain('벌크선 추진 엔진 1기'); // 11-28
    expect(week.cards[0]!.name).toBe('타워크레인 6대');
  });
});
