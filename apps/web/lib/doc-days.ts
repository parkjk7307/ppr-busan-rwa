/**
 * 자산 상세의 문서별 올린 기록(live-demo 브랜치에만, DECISIONS D-LIVE-12 → D-LIVE-17, 사용자 결정 2026-12-08, 정의서 밖).
 * - 문서 종류를 둘로 나눔(DOC_CADENCE, 임시값): 한 번 올리면 되는 서류 / 달마다 올리는 서류
 * - 한 번 서류: 있음(마지막으로 올린 때·건수) / 아직 없음. 필수인데 없는 종류도 줄로 보임
 * - 달마다 서류: 최근 MONTHLY_MONTHS달, 칸 하나가 한 달(한국 시각). 그달 문서(문서 날짜, 없으면 올린 날)가
 *   그때그때(문서 날짜에서 ON_TIME_DAYS일 안, lib/interest.ts isOnTime) = 'on', 문서 날짜 없는 기록 = 'uploaded'(둘 다 꽉 찬 칸),
 *   나중에만 = 'late'(빗금), 없음 = 'none'. 한 칸에 여럿이면 on > uploaded > late
 * - 모의 이력(lib/mock-history.ts)은 문서 날짜로 같은 규칙, 칸·줄에 mock(점선, "모의")
 * - 공개 장부 기록에 문서 날짜가 생기면(F, D-LIVE-13) docDate만 채우면 그대로 바뀜
 */
import { isOnTime, type DatedUpload } from './interest';
import { kstMonth } from './market-view';

export type Cadence = 'once' | 'monthly';

/** 문서 종류 → 한 번 / 달마다(임시값). 달마다: 점검·보관 보고서, 정산 내역, 시세·거래 내역, 현황 사진 기록. 나머지·직접 입력은 한 번 */
export const DOC_CADENCE: Record<number, Cadence> = {
  1: 'once', 2: 'once', 3: 'once', 4: 'monthly', 5: 'once', 6: 'monthly', 7: 'once', 8: 'once',
  9: 'monthly', 10: 'once', 11: 'monthly', 12: 'once', 13: 'once', 14: 'once', 15: 'once',
};
export const docCadence = (docType: number): Cadence => DOC_CADENCE[docType] ?? 'once';

export const MONTHLY_MONTHS = 12;

export type DocRecord = { docType: number; createdAt: number; docDate?: number | null };
export type MonthState = 'on' | 'uploaded' | 'late' | 'none';
export type MonthCell = { y: number; m: number; state: MonthState; count: number; mock: boolean };
export type MonthRow = { docType: number; cells: MonthCell[] };
export type OnceRow = { docType: number; count: number; lastAt: number | null; mock: boolean };

type Mark = { docType: number; at: number; state: Exclude<MonthState, 'none'>; mock: boolean; uploadedAt: number };

function marks(records: readonly DocRecord[], mock: readonly DatedUpload[] | null): Mark[] {
  const out: Mark[] = [];
  for (const r of records) {
    if (r.docDate === undefined || r.docDate === null) out.push({ docType: r.docType, at: r.createdAt, state: 'uploaded', mock: false, uploadedAt: r.createdAt });
    else out.push({ docType: r.docType, at: r.docDate, state: isOnTime({ docDate: r.docDate, uploadedAt: r.createdAt }) ? 'on' : 'late', mock: false, uploadedAt: r.createdAt });
  }
  for (const u of mock ?? []) {
    if (u.docType === undefined) continue;
    out.push({ docType: u.docType, at: u.docDate, state: isOnTime(u) ? 'on' : 'late', mock: true, uploadedAt: u.uploadedAt });
  }
  return out;
}

const RANK: Record<MonthState, number> = { on: 3, uploaded: 2, late: 1, none: 0 };
const monthNo = (unix: number) => { const { y, m } = kstMonth(unix); return y * 12 + (m - 1); };

/** 한 번 올리면 되는 서류: 기록(모의 포함)이 있는 종류 + 필수 목록(required)의 한 번 서류. 종류 번호 차례 */
export function docOnceRows(records: readonly DocRecord[], mock: readonly DatedUpload[] | null, required: readonly number[] = []): OnceRow[] {
  const ms = marks(records, mock).filter((x) => docCadence(x.docType) === 'once');
  const types = [...new Set([...ms.map((x) => x.docType), ...required.filter((d) => docCadence(d) === 'once')])].sort((a, b) => a - b);
  return types.map((docType) => {
    const mine = ms.filter((x) => x.docType === docType);
    return {
      docType,
      count: mine.length,
      lastAt: mine.length ? Math.max(...mine.map((x) => x.uploadedAt)) : null,
      mock: mine.length > 0 && mine.every((x) => x.mock),
    };
  });
}

/** 달마다 올리는 서류: 기록(모의 포함)이 있는 달마다 종류, 최근 MONTHLY_MONTHS달 칸 */
export function docMonthRows(records: readonly DocRecord[], mock: readonly DatedUpload[] | null, now: number): MonthRow[] {
  const ms = marks(records, mock).filter((x) => docCadence(x.docType) === 'monthly' && x.uploadedAt <= now);
  const last = monthNo(now);
  const first = last - (MONTHLY_MONTHS - 1);
  const types = [...new Set(ms.map((x) => x.docType))].sort((a, b) => a - b);
  return types.map((docType) => {
    const cells: MonthCell[] = [];
    for (let i = first; i <= last; i++) {
      const here = ms.filter((x) => x.docType === docType && monthNo(x.at) === i);
      const state = here.reduce<MonthState>((s, x) => (RANK[x.state] > RANK[s] ? x.state : s), 'none');
      cells.push({ y: Math.floor(i / 12), m: (i % 12) + 1, state, count: here.length, mock: here.some((x) => x.mock) });
    }
    return { docType, cells };
  });
}
