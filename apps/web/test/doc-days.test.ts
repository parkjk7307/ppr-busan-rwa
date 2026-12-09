/**
 * 자산 상세의 문서별 올린 기록(live-demo 브랜치, DECISIONS D-LIVE-12 → D-LIVE-17, 사용자 결정 2026-12-08).
 * - "문서 올린 날 달력"은 뺌. 문서 종류를 두 가지로 나눠 보임(한곳의 상수 DOC_CADENCE, 임시값):
 *   한 번 올리면 되는 서류 = 있음(마지막으로 올린 날, 건수) / 아직 없음
 *   달마다 올리는 서류 = 최근 12달, 칸 하나가 한 달. 그달 문서(문서 날짜, 없으면 올린 날)가
 *   그때그때(7일 안) = on, 문서 날짜 없는 기록 = uploaded(둘 다 꽉 찬 칸), 나중에만 = late(빗금), 없음 = none
 * - 모의 이력은 칸에 mock(점선)
 */
import { describe, it, expect } from 'vitest';
import { DOC_TYPE } from '@ppr/core';
import { COPY } from '../lib/copy';
import { FORBIDDEN_WORDS } from '../lib/copy-rules';
import { DOC_CADENCE, MONTHLY_MONTHS, docCadence, docMonthRows, docOnceRows } from '../lib/doc-days';

const kst = (s: string) => Math.floor(Date.parse(s.replace(' ', 'T') + ':00+09:00') / 1000);
const now = kst('2026-12-08 10:00');
const DAY = 86_400;

describe('문서 종류의 나눔(한곳의 상수)', () => {
  it('카탈로그의 모든 종류가 once 또는 monthly. 직접 입력·모르는 번호는 once', () => {
    for (const d of DOC_TYPE) expect(['once', 'monthly']).toContain(DOC_CADENCE[d.code]);
    expect(docCadence(6)).toBe('monthly'); // 정산 내역
    expect(docCadence(4)).toBe('monthly'); // 점검·보관 보고서
    expect(docCadence(2)).toBe('once'); // 소유권 증빙
    expect(docCadence(14)).toBe('once'); // 인허가
    expect(docCadence(0x8001)).toBe('once');
    expect(docCadence(99)).toBe('once');
  });
});

describe('한 번 올리면 되는 서류', () => {
  it('있으면 마지막으로 올린 때와 건수, 종류 번호 차례. 달마다 서류는 여기 없음', () => {
    const rows = docOnceRows([
      { docType: 14, createdAt: kst('2026-03-02 10:00') },
      { docType: 14, createdAt: kst('2026-05-02 10:00') },
      { docType: 2, createdAt: kst('2025-12-01 10:00') },
      { docType: 6, createdAt: kst('2026-11-01 10:00') },
    ], null);
    expect(rows.map((r) => r.docType)).toEqual([2, 14]);
    expect(rows[1]).toMatchObject({ count: 2, lastAt: kst('2026-05-02 10:00'), mock: false });
  });

  it('필수인데 아직 없는 종류도 "없음"으로(숨기지 않음)', () => {
    const rows = docOnceRows([{ docType: 2, createdAt: kst('2026-01-01 10:00') }], null, [1, 2, 6]);
    expect(rows.map((r) => [r.docType, r.count])).toEqual([[1, 0], [2, 1]]);
    expect(rows[0]!.lastAt).toBeNull();
  });

  it('모의 이력만으로 있으면 mock', () => {
    const rows = docOnceRows([], [{ docDate: kst('2026-01-01 10:00'), uploadedAt: kst('2026-01-01 10:00'), docType: 2 }]);
    expect(rows[0]).toMatchObject({ docType: 2, count: 1, mock: true });
  });
});

describe('달마다 올리는 서류', () => {
  it('최근 12달, 마지막 칸이 이번 달(한국 시각)', () => {
    expect(MONTHLY_MONTHS).toBe(12);
    const rows = docMonthRows([{ docType: 6, createdAt: kst('2026-12-01 10:00') }], null, now);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.cells).toHaveLength(12);
    expect(rows[0]!.cells.at(-1)).toMatchObject({ y: 2026, m: 12, state: 'uploaded' });
    expect(rows[0]!.cells[0]).toMatchObject({ y: 2026, m: 1, state: 'none' });
  });

  it('문서 날짜가 있으면 그 달에: 7일 안 on, 넘으면 late, 같은 달에 둘 다면 on', () => {
    const rows = docMonthRows([
      { docType: 6, createdAt: kst('2026-11-08 12:00'), docDate: kst('2026-11-01 00:00') },
      { docType: 6, createdAt: kst('2026-11-03 12:00'), docDate: kst('2026-10-20 00:00') },
      { docType: 4, createdAt: kst('2026-09-20 12:00'), docDate: kst('2026-09-01 00:00') },
      { docType: 4, createdAt: kst('2026-09-03 12:00'), docDate: kst('2026-09-01 00:00') },
    ], null, now);
    const r6 = rows.find((r) => r.docType === 6)!;
    expect(r6.cells.find((c) => c.m === 11)!.state).toBe('on');
    expect(r6.cells.find((c) => c.m === 10)!.state).toBe('late');
    expect(rows.find((r) => r.docType === 4)!.cells.find((c) => c.m === 9)).toMatchObject({ state: 'on', count: 2 });
  });

  it('한 번 서류는 여기 없음, 12달보다 오래된 기록만 있는 종류도 줄은 있음(모두 빈칸)', () => {
    const rows = docMonthRows([{ docType: 2, createdAt: kst('2026-12-01 10:00') }, { docType: 4, createdAt: kst('2024-01-01 10:00') }], null, now);
    expect(rows.map((r) => r.docType)).toEqual([4]);
    expect(rows[0]!.cells.every((c) => c.state === 'none')).toBe(true);
  });

  it('모의 이력은 문서 날짜 달에, mock', () => {
    const rows = docMonthRows([], [{ docDate: kst('2026-10-10 10:00'), uploadedAt: kst('2026-10-25 10:00'), docType: 6 }], now);
    expect(rows[0]!.cells.find((c) => c.m === 10)).toMatchObject({ state: 'late', mock: true });
  });
});

describe('해상풍력 모의 자산(D-LIVE-15)', () => {
  it('모의 이력: 지난 18개월, 달마다 정산·분기 REC·해마다 정기검사, 일부는 나중(빗금), 꾸준히에 듦', async () => {
    const { WIND_NAME, mockHistoryFor } = await import('../lib/mock-history');
    const { steadyStrip } = await import('../lib/interest');
    expect(WIND_NAME).toBe('부산 앞바다 해상풍력 발전소(모의)');
    for (const n of [now, kst('2027-01-01 00:30'), kst('2027-03-31 23:00')]) {
      const h = mockHistoryFor(WIND_NAME, n)!;
      const oldest = Math.min(...h.map((u) => u.uploadedAt));
      expect(oldest).toBeLessThan(n - 480 * DAY);
      expect(oldest).toBeGreaterThan(n - 560 * DAY);
      expect(h.filter((u) => u.docType === 6).length).toBeGreaterThanOrEqual(17);
      expect(h.filter((u) => u.docType === 15).length).toBeGreaterThanOrEqual(5);
      expect(h.filter((u) => u.docType === 4).length).toBeGreaterThanOrEqual(1);
      expect(h.some((u) => (u.uploadedAt - u.docDate) / DAY > 8)).toBe(true);
      expect(steadyStrip(h, n).steady).toBe(true);
      // 달마다 정산 줄에 빗금 칸이 있음
      const settle = docMonthRows([], h, n).find((r) => r.docType === 6)!;
      expect(settle.cells.some((c) => c.state === 'late')).toBe(true);
    }
  });

  it('시연 자산 바로 가기: 이름으로 찾음, 없으면 null', async () => {
    const { WIND_NAME } = await import('../lib/mock-history');
    const { demoAssetOf } = await import('../lib/demo-login');
    expect(demoAssetOf([{ asset: 'A', name: '다른 자산' }, { asset: 'W', name: WIND_NAME }])).toBe('W');
    expect(demoAssetOf([{ asset: 'A', name: '다른 자산' }])).toBeNull();
  });

  it('/demo 안내가 해상풍력 자산을 먼저 말함', async () => {
    const { WIND_NAME } = await import('../lib/mock-history');
    expect(COPY.demo.firmSteps[0]).toContain('해상풍력');
    expect(COPY.market.demoAssetGo).toContain('해상풍력');
    expect(WIND_NAME.includes('다대포')).toBe(false);
  });
});

describe('화면 글자', () => {
  const G = COPY.market.grass;
  it('두 묶음 이름과 범례', () => {
    expect(G.onceTitle).toBe('한 번 올리면 되는 서류');
    expect(G.monthlyTitle).toBe('달마다 올리는 서류');
    expect(G.legendOn).toContain('꽉 찬 칸');
    expect(G.legendLate).toContain('빗금 칸');
    expect(G.legendMock).toContain('모의');
  });
  it('금지어 없음', () => {
    const all = Object.values(G).flatMap((v) => (typeof v === 'string' ? [v] : Object.values(v)));
    for (const w of [...FORBIDDEN_WORDS, '검증됨', '확인됨']) expect(all.some((s) => s.includes(w)), w).toBe(false);
  });
});
