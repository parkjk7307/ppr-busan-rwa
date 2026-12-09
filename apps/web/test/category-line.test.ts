/**
 * 자산 종류의 노선 색과 글자 표시("노선 색" 테마, live-demo 브랜치, DECISIONS D-LIVE-23, 사용자 결정 2026-12-08).
 * - 종류마다 노선 색 하나(tokens.css의 --cat-번호)와 종류 이름의 첫 글자. 색만으로 나타내지 않음: 글자가 늘 함께 있고 옆에 종류 이름을 적음
 * - 색은 종류를 가를 뿐 좋고 나쁨을 뜻하지 않음(빨강·초록의 신호등 뜻으로 쓰지 않음, 알림 빨강과 겹치지 않음)
 * - 노선 색 위의 흰 글자는 명도 대비 4.5:1 이상
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ASSET_CATEGORY } from '@ppr/core';
import { categoryLine, lineStyle, stationCells } from '../lib/category-line';
import { categoryLabel, monthStrip } from '../lib/market-view';

const here = dirname(fileURLToPath(import.meta.url));
const tokensSrc = readFileSync(join(here, '..', 'styles', 'tokens.css'), 'utf8');
const token = (name: string): string | null => new RegExp(`${name}:\\s*(#[0-9A-Fa-f]{6})\\s*;`).exec(tokensSrc)?.[1]?.toUpperCase() ?? null;

const lum = (hex: string): number => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
};
const contrast = (a: string, b: string): number => {
  const [x, y] = [lum(a), lum(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

describe('categoryLine', () => {
  it('자산 종류 열 가지에 저마다 다른 노선 색 토큰과 글자가 있다', () => {
    const lines = ASSET_CATEGORY.map((c) => categoryLine(c.code));
    expect(lines.map((l) => l.token)).toEqual(ASSET_CATEGORY.map((c) => `--cat-${c.code}`));
    const colors = lines.map((l) => token(l.token));
    expect(colors.every((c) => c !== null), colors.join(' ')).toBe(true);
    expect(new Set(colors).size).toBe(ASSET_CATEGORY.length);
    expect(new Set(lines.map((l) => l.glyph)).size).toBe(ASSET_CATEGORY.length);
  });

  it('글자는 그 종류 이름의 첫 글자(화면 글자는 COPY의 종류 이름에서)', () => {
    for (const c of ASSET_CATEGORY) expect(categoryLine(c.code).glyph).toBe([...categoryLabel(c.code)][0]);
  });

  it('모르는 종류 번호는 "기타"의 노선', () => {
    expect(categoryLine(99)).toEqual(categoryLine(10));
    expect(categoryLine(0).token).toBe('--cat-10');
  });

  it('노선 색 위의 흰 글자는 4.5:1 이상, 알림 빨강과 같은 색이 없다', () => {
    const white = token('--surface')!;
    const alert = token('--alert')!;
    for (const c of ASSET_CATEGORY) {
      const color = token(`--cat-${c.code}`)!;
      expect(contrast(color, white), `${c.label} ${color}`).toBeGreaterThanOrEqual(4.5);
      expect(color).not.toBe(alert);
    }
  });

  it('lineStyle은 그 종류의 토큰을 --c로 넘긴다(색 값을 화면 파일에 적지 않음)', () => {
    expect(lineStyle(6)).toEqual({ '--c': 'var(--cat-6)' });
  });
});

describe('stationCells(달마다 역 하나)', () => {
  const at = (y: number, m: number, d = 10) => Math.floor(Date.UTC(y, m - 1, d, 3) / 1000);
  it('달 칸과 같은 수·같은 차례, 올린 달은 채운 역(on)', () => {
    const strip = monthStrip([at(2026, 9), at(2026, 11)], at(2026, 8), at(2026, 12));
    const cells = stationCells(strip);
    expect(cells.map((c) => c.m)).toEqual([8, 9, 10, 11, 12]);
    expect(cells.map((c) => c.on)).toEqual([false, true, false, true, false]);
    expect(cells.map((c) => c.i)).toEqual([0, 1, 2, 3, 4]);
  });
});
