/**
 * 화면 움직임의 규칙("세 칸 작업대", live-demo 브랜치, DECISIONS D-LIVE-23, 사용자 결정 2026-12-08).
 * - 시연에서 승인받은 길이 그대로. 모두 한 번 하고 끝나고 1초를 넘지 않음
 * - 240ms를 넘는 것은 정한 몇 가지뿐(나머지는 CSS 전환 규칙 240ms 이하 그대로, test/design-tokens.test.ts)
 * - 줄이기 설정이면 걸지 않음
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { MOTION, calm, play } from '../lib/motion';

// 로그인 화면의 들어오는 움직임 둘(heroIn, routeDraw)을 더함(D-LIVE-33, 사용자 요청 2026-12-09)
const LONG = ['paneIn', 'lineDraw', 'stationFill', 'rowMove', 'saveFly', 'railGrow', 'countTick', 'badgePop', 'bellWiggle', 'heroIn', 'routeDraw'];

describe('움직임 길이', () => {
  it('240ms를 넘는 것은 정한 열한 가지뿐(되풀이하는 꾸밈 Loop는 따로)', () => {
    const over = Object.entries(MOTION).filter(([k, v]) => v > 240 && !/Step|Lead|Delay|Loop/.test(k)).map(([k]) => k).sort();
    expect(over).toEqual([...LONG].sort());
  });
  it('가장 긴 것도 700ms 이하(한 번 하고 끝남)', () => {
    for (const [k, v] of Object.entries(MOTION)) if (!/Loop$/.test(k)) expect(v, k).toBeLessThanOrEqual(700);
  });
  // fullLoop를 더함(D-LIVE-38, 사용자 요청 2026-12-09: "필수 문서를 모두 올린 곳"에 움직이는 강조)
  it('되풀이하는 것은 꾸밈 그림 둘뿐이고(로그인 화면의 점, 둘러보기 첫 칸 머리의 점) 느림(6초 이상)', () => {
    const loops = Object.entries(MOTION).filter(([k]) => /Loop$/.test(k));
    expect(loops.map(([k]) => k)).toEqual(['trainLoop', 'fullLoop']);
    for (const [k, v] of loops) expect(v, k).toBeGreaterThanOrEqual(6000);
  });
  it('둘러보기 첫 칸의 줄이 차례로 들어오는 데 1초를 넘지 않음(늦춤은 열 줄까지만)', () => {
    expect(MOTION.introRows).toBeLessThanOrEqual(10);
    expect(MOTION.rowInDelay + MOTION.introRows * MOTION.stationStep + MOTION.rowIn).toBeLessThanOrEqual(1000);
  });
  it('노선 열두 역이 모두 채워지는 데 1초를 넘지 않음', () => {
    expect(MOTION.stationLead + 11 * MOTION.stationStep + MOTION.stationFill).toBeLessThanOrEqual(1000);
  });
});

describe('줄이기 설정', () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  const el = () => ({ animate: vi.fn(() => ({})) }) as unknown as Element & { animate: ReturnType<typeof vi.fn> };

  it('prefers-reduced-motion: reduce면 걸지 않음', () => {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: true }) });
    const e = el();
    expect(calm()).toBe(true);
    expect(play(e, [{ opacity: 0 }, { opacity: 1 }], { duration: 100 })).toBeNull();
    expect(e.animate).not.toHaveBeenCalled();
  });
  it('줄이기 설정이 아니면 한 번 걺', () => {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });
    const e = el();
    expect(calm()).toBe(false);
    expect(play(e, [{ opacity: 0 }, { opacity: 1 }], { duration: 100 })).not.toBeNull();
    expect(e.animate).toHaveBeenCalledTimes(1);
  });
  it('화면이 아니거나 요소가 없으면 걸지 않음', () => {
    vi.stubGlobal('window', undefined);
    expect(calm()).toBe(true);
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });
    expect(play(null, [], { duration: 1 })).toBeNull();
  });
});
