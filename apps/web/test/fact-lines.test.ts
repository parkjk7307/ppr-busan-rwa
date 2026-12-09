/**
 * 자산 카드·자산 상세 위쪽의 "판단 재료" 세 줄(live-demo 브랜치, DECISIONS D-LIVE-7, 사용자 결정 2026-12-08, 데모데이용, 정의서 밖).
 * - 돈이 나오는 곳: 자산 종류별 기본 문구(임시값) + 정산 내역(6) 기록이 몇 달 이어졌는지
 * - 이미 걸린 권리: 담보·권리 관계(13) 서류 있음(YYYY-MM 올림) / 없음
 * - 소유: 소유권 증빙(2) 있음 + 발급처 구분 / 없음
 * - 서류 유무와 날짜만. 없는 줄도 숨기지 않음. 모의 이력이 값을 바꾸면 mock 표시
 */
import { describe, it, expect } from 'vitest';
import { ASSET_CATEGORY } from '@ppr/core';
import { COPY } from '../lib/copy';
import { FORBIDDEN_WORDS } from '../lib/copy-rules';
import { EARNS_BY_CATEGORY, factLines, settlementRun } from '../lib/fact-lines';
import { toCard } from '../lib/market-view';
import { MOCK_ASSET_NAMES, mockHistoryFor } from '../lib/mock-history';
import { MARKET_FIXTURE } from './fixtures/judge-v2';

const kst = (s: string) => Math.floor(Date.parse(s.replace(' ', 'T') + ':00+09:00') / 1000);
const rec = (docType: number, at: string) => ({ docType, at: kst(at) });
const F = COPY.market.facts;

describe('돈이 나오는 곳', () => {
  it('자산 종류 10개 모두 기본 문구가 한곳(상수)에 있음. 기타는 "고객사가 적은 내용 없음"', () => {
    for (const c of ASSET_CATEGORY) expect(EARNS_BY_CATEGORY[c.code], c.label).toBeTruthy();
    expect(EARNS_BY_CATEGORY[6]).toBe('전력 판매 수익');
    expect(EARNS_BY_CATEGORY[3]).toBe('출하 대금');
    expect(EARNS_BY_CATEGORY[7]).toBe('임대료');
    expect(EARNS_BY_CATEGORY[10]).toBe('고객사가 적은 내용 없음');
  });

  it('정산 개월 수 = 가장 최근 정산 기록의 달부터 거꾸로 이어진 달 수(한국 시각 달)', () => {
    expect(settlementRun([rec(6, '2026-10-05 10:00'), rec(6, '2026-11-05 10:00'), rec(6, '2026-12-01 00:10')])).toBe(3);
    // 9월이 비면 끊김
    expect(settlementRun([rec(6, '2026-08-05 10:00'), rec(6, '2026-10-05 10:00'), rec(6, '2026-11-05 10:00')])).toBe(2);
    // 한 달에 여러 건이어도 한 달, 다른 종류는 세지 않음
    expect(settlementRun([rec(6, '2026-11-01 10:00'), rec(6, '2026-11-20 10:00'), rec(4, '2026-10-05 10:00')])).toBe(1);
    // 11월 30일 23시 KST와 12월 1일 0시 KST는 다른 달
    expect(settlementRun([rec(6, '2026-11-30 23:00'), rec(6, '2026-12-01 00:00')])).toBe(2);
    expect(settlementRun([])).toBe(0);
  });

  it('글자: "{기본 문구} · 정산 기록 N개월 연속" / 없으면 "정산 기록 없음"', () => {
    const f = factLines(6, [rec(6, '2026-11-05 10:00'), rec(6, '2026-12-05 10:00')], null);
    expect(f.earns.text).toBe('전력 판매 수익 · 정산 기록 2개월 연속');
    expect(f.earns.has).toBe(true);
    const none = factLines(6, [rec(4, '2026-11-05 10:00')], null);
    expect(none.earns.text).toBe('전력 판매 수익 · 정산 기록 없음');
    expect(none.earns.has).toBe(false);
  });
});

describe('이미 걸린 권리', () => {
  it('담보·권리 관계 서류가 있으면 가장 최근에 올린 달, 없으면 없음', () => {
    expect(factLines(7, [rec(13, '2026-03-02 10:00'), rec(13, '2026-11-30 23:30')], null).rights.text).toBe('담보·권리 관계 서류 있음 (2026-11 올림)');
    const none = factLines(7, [rec(2, '2026-03-02 10:00')], null).rights;
    expect(none.text).toBe('담보·권리 관계 서류 없음');
    expect(none.has).toBe(false);
  });
});

describe('소유', () => {
  it('소유권 증빙이 있으면 발급처 구분과 함께, 없으면 없음', () => {
    expect(factLines(1, [rec(2, '2026-03-02 10:00')], null).owner.text).toBe('소유권 증빙 있음 · 발급처 있음');
    const none = factLines(1, [rec(1, '2026-03-02 10:00')], null).owner;
    expect(none.text).toBe('소유권 증빙 없음');
    expect(none.has).toBe(false);
  });
});

describe('세 줄은 늘 셋(없는 줄도 숨기지 않음)', () => {
  it('기록이 하나도 없어도 세 줄 모두 "없음"으로', () => {
    const f = factLines(10, [], null);
    expect([f.earns.text, f.rights.text, f.owner.text]).toEqual([
      '고객사가 적은 내용 없음 · 정산 기록 없음', '담보·권리 관계 서류 없음', '소유권 증빙 없음',
    ]);
    expect(f.mock).toBe(false);
  });

  it('카드는 판정 결과의 기록(docTimes)으로 셈', () => {
    const x = MARKET_FIXTURE[0]!; // 위스키: 소유권 증빙(2) 있음, 정산 내역(6) 매달
    const c = toCard(x.result, x.meta, null);
    expect(c.docTimes).toHaveLength(x.result.records.length);
    const f = factLines(c.category, c.docTimes, null);
    expect(f.owner.has).toBe(true);
    expect(f.earns.has).toBe(true);
  });
});

describe('모의 이력(lib/mock-history.ts)으로 채움', () => {
  const now = kst('2026-12-08 10:00');
  it('모의 이력이 값을 바꾸면 mock = true, 실제 기록만으로 같으면 false', () => {
    const real = [rec(2, '2026-01-02 10:00')];
    const mock = [{ docDate: kst('2026-11-01 10:00'), uploadedAt: kst('2026-11-02 10:00'), docType: 6 }];
    expect(factLines(6, real, mock).mock).toBe(true);
    expect(factLines(6, real, mock).earns.text).toBe('전력 판매 수익 · 정산 기록 1개월 연속');
    expect(factLines(6, real, null).mock).toBe(false);
    // 모의 기록이 세 줄을 바꾸지 않으면 mock 표시 없음
    expect(factLines(6, real, [{ docDate: kst('2026-11-01 10:00'), uploadedAt: kst('2026-11-02 10:00'), docType: 4 }]).mock).toBe(false);
  });

  it('시연 자산 모의 이력으로 세 줄이 채워짐: 정산 개월이 있는 곳, 권리 서류 있는 곳·없는 곳, 소유권 있는 곳', () => {
    const fs = MOCK_ASSET_NAMES.map((n) => factLines(6, [], mockHistoryFor(n, now)));
    expect(fs.some((f) => f.earns.has)).toBe(true);
    expect(fs.some((f) => f.rights.has)).toBe(true);
    expect(fs.some((f) => !f.rights.has)).toBe(true);
    expect(fs.some((f) => f.owner.has)).toBe(true);
    expect(fs.every((f) => f.mock || (!f.earns.has && !f.rights.has && !f.owner.has))).toBe(true);
  });
});

describe('새 화면 글자(COPY.market.facts)', () => {
  const texts = (n: unknown): string[] => (typeof n === 'string' ? [n] : Object.values(n as Record<string, unknown>).flatMap(texts));
  const all = [...texts(F), ...Object.values(EARNS_BY_CATEGORY)];
  it('줄 이름 셋', () => {
    expect(F.earnsLabel).toBe('돈이 나오는 곳');
    expect(F.rightsLabel).toBe('이미 걸린 권리');
    expect(F.ownerLabel).toBe('소유');
  });
  it('금지어와 판단 문구가 글자 일부로도 없음', () => {
    for (const w of [...FORBIDDEN_WORDS, '검증됨', '확인됨', '믿을 수 있는', '수익 좋음', '위험 낮음', '추천']) {
      expect(all.filter((s) => s.includes(w)), w).toEqual([]);
    }
  });
});
