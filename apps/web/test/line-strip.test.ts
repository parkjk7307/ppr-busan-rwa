/**
 * 노선에 그리는 달마다 올린 기록(live-demo 브랜치, DECISIONS D-LIVE-25, 사용자 결정 2026-12-08: 시연 자산이 모두 12월에 등록돼 역이 하나뿐이라
 * 와이어플로우처럼 열두 달이 보이게).
 * - 모의 이력이 없는 자산: 공개 장부 기록 그대로(등록한 달부터). 바뀌는 것 없음
 * - 모의 이력이 있는 시연 자산: 최근 열두 달. 공개 장부 기록이 있는 달은 채운 역, 모의 이력만 있는 달은 모의 역(mock) — 화면에서 모양과 "모의" 글로 가름
 * - 카드의 실제 값(strip·기록 수·마지막 올림)은 바꾸지 않음
 */
import { describe, it, expect } from 'vitest';
import { lineStrip, lineStripOf } from '../lib/line-strip';
import { MOCK_ASSET_NAMES, mockHistoryFor } from '../lib/mock-history';
import { toCard, type MarketCard } from '../lib/market-view';
import { MARKET_FIXTURE, kst } from './fixtures/judge-v2';

const cards: MarketCard[] = MARKET_FIXTURE.map((f) => toCard(f.result, f.meta, null));
const DAY = 86_400;

describe('lineStrip', () => {
  it('모의 이력이 없으면 공개 장부 기록만. 늘 열두 달을 그리고(와이어플로우, D-LIVE-26) 등록 전의 달은 빈 역', () => {
    for (const c of cards) {
      const s = lineStrip(c, null);
      expect(s.cells).toHaveLength(12);
      // 끝쪽은 카드의 달 칸과 같고, 그 앞(등록 전)은 모두 빈 역
      const tail = s.cells.slice(12 - c.strip.cells.length);
      expect(tail.map(({ y, m, on }) => ({ y, m, on }))).toEqual(c.strip.cells);
      expect(s.cells.slice(0, 12 - c.strip.cells.length).every((x) => !x.on)).toBe(true);
      expect(s.cells.every((x) => !x.mock)).toBe(true);
      expect(s).toMatchObject({ on: c.strip.on, run: c.strip.run, mock: false });
    }
  });

  it('모의 이력이 있으면 지금 달까지 열두 달, 모의 이력만 있는 달은 모의 역', () => {
    const now = kst('2026-12-09 10:00:00');
    const card = { ...cards[0]!, now, registeredAt: now - 2 * DAY, docTimes: [{ docType: 4, at: now - DAY }] };
    const mock = [
      { docDate: kst('2026-10-03 10:00:00'), uploadedAt: kst('2026-10-05 10:00:00'), docType: 6 },
      { docDate: kst('2026-12-01 10:00:00'), uploadedAt: kst('2026-12-02 10:00:00'), docType: 6 },
      { docDate: kst('2026-01-03 10:00:00'), uploadedAt: kst('2026-01-04 10:00:00'), docType: 6 },
      { docDate: kst('2025-11-03 10:00:00'), uploadedAt: kst('2025-11-04 10:00:00'), docType: 6 }, // 열두 달 밖
      { docDate: kst('2026-12-20 10:00:00'), uploadedAt: kst('2026-12-21 10:00:00'), docType: 6 }, // 앞날
    ];
    const s = lineStrip(card, mock);
    expect(s.cells).toHaveLength(12);
    expect(s.cells[0]).toMatchObject({ y: 2026, m: 1, on: true, mock: true });
    expect(s.cells[11]).toMatchObject({ y: 2026, m: 12, on: true, mock: false }); // 공개 장부 기록이 있는 달은 모의 역이 아님
    expect(s.cells[9]).toMatchObject({ m: 10, on: true, mock: true });
    expect(s.cells[10]).toMatchObject({ m: 11, on: false, mock: false });
    expect(s.on).toBe(3);
    expect(s.run).toBe(1);
    expect(s.mock).toBe(true);
  });

  it('카드의 실제 값은 그대로', () => {
    const c = cards[0]!;
    const before = JSON.stringify(c);
    lineStripOf(c);
    expect(JSON.stringify(c)).toBe(before);
  });
});

describe('시연 자산의 모의 이력', () => {
  const SEEDED = [
    '모의 위스키 숙성 원액 300캐스크', '모의 근대 회화 연작 12점', '모의 웹툰 연재작 판권 묶음', '모의 한우 번식우 40두', '모의 선박 주기관 2기',
    '모의 지붕 태양광 1.2MW', '모의 물류창고 지분 30%', '모의 납품 대금 채권 묶음', '모의 배터리 소재 특허 3건', '모의 냉동 수산물 보관 재고',
    '부산 앞바다 해상풍력 발전소(모의)',
    // 더한 시연 고객사 20곳(scripts/lib/seed-plan-extra.ts, D-LIVE-27)
    '모의 현대 조각 소장품 8점', '모의 드라마 음악 저작권 묶음', '모의 비육우 120두', '모의 와인 숙성 재고 2,000병', '모의 항공기 엔진 1기',
    '모의 육상 풍력 3기', '모의 오피스 빌딩 지분 15%', '모의 식자재 납품 채권 묶음', '모의 진단 기술 특허 5건', '모의 타워크레인 6대',
    '모의 사진 작품 컬렉션 30점', '모의 게임 캐릭터 IP 묶음', '모의 양돈 농장 출하 물량', '모의 전통주 숙성 재고 500독', '모의 벌크선 추진 엔진 1기',
    '모의 연료전지 발전 설비 2MW', '모의 물류센터 지분 10%', '모의 장비 렌털료 채권 묶음', '모의 반도체 소재 특허 2건', '모의 양식장 설비',
  ];
  it('시연 자산 서른한 곳 모두에 모의 이력이 있다', () => {
    expect([...MOCK_ASSET_NAMES].sort()).toEqual([...SEEDED].sort());
  });
  it('채운 달 수가 자산마다 달라 한 가지 모양으로 보이지 않는다(꽉 찬 곳, 듬성듬성한 곳)', () => {
    const now = kst('2026-12-09 10:00:00');
    const base = { ...cards[0]!, now, registeredAt: now - 2 * DAY, docTimes: [] };
    const on = SEEDED.map((name) => lineStrip(base, mockHistoryFor(name, now)).on);
    expect(Math.max(...on)).toBe(12);
    expect(Math.min(...on)).toBeLessThanOrEqual(4);
    expect(new Set(on).size).toBeGreaterThanOrEqual(5);
  });
});
