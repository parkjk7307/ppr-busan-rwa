/**
 * 자산 종류의 노선 색과 글자 표시("노선 색" 테마, live-demo 브랜치, DECISIONS D-LIVE-23, 사용자 결정 2026-12-08).
 * - 종류마다 노선 색 하나(styles/tokens.css의 --cat-번호)와 종류 이름의 첫 글자를 둥근 표시에 씀. 색만으로 나타내지 않음
 * - 올린 달은 노선 위의 역: 채운 역 = 그달에 문서를 올림, 빈 역 = 안 올림(달 칸과 같은 자료, lib/market-view.ts의 monthStrip)
 * - 색은 종류를 가를 뿐 좋고 나쁨을 뜻하지 않음
 */
import type { CSSProperties } from 'react';
import { ASSET_CATEGORY } from '@ppr/core';
import { categoryLabel, type MonthStrip } from './market-view';

export type CategoryLine = { code: number; token: string; glyph: string };

const OTHER = 10;
const KNOWN = new Set(ASSET_CATEGORY.map((c) => c.code));

/** 종류 번호 → 노선(토큰 이름, 글자). 모르는 번호는 "기타" */
export function categoryLine(code: number): CategoryLine {
  const c = KNOWN.has(code) ? code : OTHER;
  return { code: c, token: `--cat-${c}`, glyph: [...categoryLabel(c)][0] ?? '' };
}

/** 화면 요소에 노선 색을 --c로 넘김(색 값은 tokens.css에만) */
export const lineStyle = (code: number): CSSProperties => ({ '--c': `var(${categoryLine(code).token})` }) as CSSProperties;

export type Station = { y: number; m: number; on: boolean; i: number; mock: boolean };
type Cells = { cells: (MonthStrip['cells'][number] & { mock?: boolean })[] };

/** 달 칸 → 역(왼쪽이 오래된 달). i는 차례(채워지는 움직임의 늦춤에 씀). mock = 모의 이력만 있는 달(lib/line-strip.ts, D-LIVE-25) */
export const stationCells = (strip: Cells): Station[] => strip.cells.map((c, i) => ({ y: c.y, m: c.m, on: c.on, i, mock: c.mock === true }));
