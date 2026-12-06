/**
 * 받은 꾸러미·공개 대조 화면의 글 만들기(2판 M2, 캔버스 Receive·Verify). 순수 함수.
 * - 결과는 판단 말 없이 사실만: "올렸을 때와 같아요 / 달라요". 같음이면 늘 안내 문장(기록 당시의 그 파일 ≠ 내용이 사실)을 함께 보임(화면 쪽).
 * - 문서 이름: 플랫폼 문서는 docLabel, 직접 입력 문서(0x8000~)는 서버 doc_labels의 이름(없으면 "기타 문서").
 */
import { formatKst } from '@ppr/core';
import { COPY, t } from './copy';
import { docLabel } from './market-view';
import type { BundleRow, VerifyResult } from './bundle-verify';

/** 기간 표시(YYYY·YYYY-MM·빈 글) → "2026년분", "2026년 11월분", "기간 표시 없음" */
export function periodText(period: string): string {
  const m = /^(\d{4})(?:-(\d{2}))?$/.exec(period);
  if (!m) return COPY.receive.periodNone;
  return m[2] ? t(COPY.receive.periodMonth, { year: m[1]!, month: Number(m[2]) }) : t(COPY.receive.periodYear, { year: m[1]! });
}

/** 문서 이름. labels = 그 자산의 직접 입력 문서 이름(서버 GET /api/doc-labels) */
export function rowDocName(docType: number, labels: Record<number, string> = {}): string {
  return labels[docType] ?? docLabel(docType);
}

/** 맞춰 본 결과의 한 줄 요약(받은 꾸러미) */
export function receiveSummary(totals: Record<VerifyResult, number>): { same: boolean; text: string } {
  const total = totals.match + totals.mismatch + totals.notOnChain;
  const diff = totals.mismatch + totals.notOnChain;
  if (diff === 0) return { same: true, text: t(COPY.receive.allSame, { count: total }) };
  if (totals.match === 0) return { same: false, text: t(COPY.receive.noneSame, { count: total }) };
  return { same: false, text: t(COPY.receive.someDiffer, { total, same: totals.match, diff }) };
}

/** 공개 대조의 요약(맞춰 본 문서가 없으면 null) */
export function checkSummary(totals: Record<VerifyResult, number>): { same: boolean; text: string } | null {
  const total = totals.match + totals.mismatch + totals.notOnChain;
  if (total === 0) return null;
  const diff = total - totals.match;
  return diff === 0
    ? { same: true, text: t(COPY.check.allSame, { count: total }) }
    : { same: false, text: t(COPY.check.someDiffer, { total, same: totals.match, diff }) };
}

/** 받은 꾸러미 한 줄의 상태 글 */
export function receiveRowState(r: Pick<BundleRow, 'result' | 'createdAt'>): string {
  const word = r.result === 'match' ? COPY.receive.same : r.result === 'mismatch' ? COPY.receive.diff : COPY.receive.missing;
  return r.createdAt === null ? word : `${word} · ${t(COPY.receive.recordedAt, { time: formatKst(r.createdAt) })}`;
}

/** 지문을 앞 4자 … 뒤 4자로 */
export const shortFp = (hex: string): string => `${hex.slice(0, 4)}…${hex.slice(-4)}`;
