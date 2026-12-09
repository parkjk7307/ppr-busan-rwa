/**
 * 노선에 그리는 달마다 올린 기록(live-demo 브랜치, DECISIONS D-LIVE-25, 사용자 결정 2026-12-08).
 * 시연 자산은 모두 같은 달에 등록돼 공개 장부 기록만으로는 역이 하나뿐임. 와이어플로우처럼 열두 달이 보이게 모의 이력(lib/mock-history.ts)을 겹쳐 그림.
 * - 모의 이력이 없는 자산: 공개 장부 기록만. 늘 열두 달을 그리고 등록 전의 달은 빈 역(와이어플로우, D-LIVE-26)
 * - 모의 이력이 있는 자산: 지금 달까지 열두 달. 공개 장부 기록이 있는 달 = 채운 역, 모의 이력만 있는 달 = 모의 역(mock)
 * - 모의 역은 화면에서 모양(점선 테두리 + 옅은 채움)과 "모의" 글로 가름. 카드의 실제 값(strip·기록 수·마지막 올림·필수 문서)은 바꾸지 않음
 */
import type { DatedUpload } from './interest';
import { kstMonth, type MarketCard } from './market-view';
import { mockHistoryFor } from './mock-history';

export type LineCell = { y: number; m: number; on: boolean; mock: boolean };
/** MonthStrip과 같은 모양 + 모의 역 표시(stripHint·stripLabel에 그대로 넘길 수 있음) */
export type LineStrip = { cells: LineCell[]; on: number; run: number; mock: boolean };

const MONTHS = 12;
const index = (unix: number) => { const { y, m } = kstMonth(unix); return y * 12 + (m - 1); };

/** 마지막 달(그달이 비었으면 그 앞달)부터 거꾸로 이어서 채운 달 수(monthStrip과 같은 셈) */
function runOf(cells: { on: boolean }[]): number {
  let k = cells.length - 1;
  if (k >= 0 && !cells[k]!.on) k--;
  let run = 0;
  while (k >= 0 && cells[k]!.on) { run++; k--; }
  return run;
}

export function lineStrip(card: Pick<MarketCard, 'strip' | 'docTimes' | 'now'>, mock: readonly DatedUpload[] | null): LineStrip {
  // 늘 지금 달까지 열두 달(와이어플로우, D-LIVE-26). 등록 전의 달은 올린 것이 없으니 빈 역
  const last = index(card.now);
  const real = new Set(card.docTimes.map((d) => index(d.at)));
  const fake = new Set((mock ?? []).filter((u) => u.uploadedAt <= card.now).map((u) => index(u.uploadedAt)));
  const cells: LineCell[] = [];
  for (let i = last - (MONTHS - 1); i <= last; i++) {
    const isReal = real.has(i);
    cells.push({ y: Math.floor(i / 12), m: (i % 12) + 1, on: isReal || fake.has(i), mock: !isReal && fake.has(i) });
  }
  return { cells, on: cells.filter((c) => c.on).length, run: runOf(cells), mock: cells.some((c) => c.mock) };
}

/** 화면용: 그 자산 이름의 모의 이력을 찾아 겹침 */
export const lineStripOf = (card: Pick<MarketCard, 'strip' | 'docTimes' | 'now' | 'name'>): LineStrip =>
  lineStrip(card, mockHistoryFor(card.name, card.now));
