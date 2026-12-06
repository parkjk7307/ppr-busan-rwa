/**
 * 문서 올리기 다섯 단계의 그리기 계산(2판 M1, 캔버스 Upload-Step1~4·Done·Fail, 설계서 6.3절). 보내기는 lib/upload.ts.
 * - 단계: 자산·문서 고르기(pick) → 파일(file) → 확인(confirm: 남는 것·남지 않는 것·꾸러미 저장) → 서명·보내기(sign: 세 단계) → 끝(done)
 * - 안 됐을 때(캔버스 Fail): 서명 취소(cancelled) / 보내지 못함(sendFailed: 연결 끊김·요청 시간 지남, 새 요청으로 처음부터 서명) /
 *   같은 파일(sameFile, 보내기 전에 이 기기의 목록에서 찾음). 그리고 순번 경쟁(seqRace: 그사이 같은 문서가 먼저 올라감, 차례를 다시 읽고 새로 서명)·
 *   한도(limit, B3)·그 밖(other: 서버·체인의 글 그대로)
 * - "어느 기간 문서인가요": 체인 시계 기준 한국 날짜로 올해·이번 달·지난달·기간 없음
 */
import { ApiError, ServerUnreachableError } from './api';
import { COPY, t } from './copy';
import { txErrorText } from './tx';
import { WalletRejectedError } from './wallet-errors';

export const UPLOAD_STEPS = ['pick', 'file', 'confirm', 'sign', 'done'] as const;
export type UploadStep = (typeof UPLOAD_STEPS)[number];

export type FailureKind = 'cancelled' | 'sendFailed' | 'seqRace' | 'limit' | 'other';
/** 등록부 오류 번호: 원본 순번이 카운터의 next_seq와 다름(SeqMismatch) */
const SEQ_MISMATCH = 6016;

/** 보내기 실패를 캔버스의 경우로 나눔. text는 그 경우의 화면 글(그 밖은 서버·체인 오류의 글 그대로) */
export function failureOf(e: unknown): { kind: FailureKind; text: string } {
  if (e instanceof WalletRejectedError) return { kind: 'cancelled', text: COPY.holder.failCancelText };
  if (e instanceof ServerUnreachableError) return { kind: 'sendFailed', text: COPY.holder.failSendText };
  if (e instanceof ApiError) {
    if (e.code === 'BLOCKHASH_EXPIRED') return { kind: 'sendFailed', text: COPY.holder.failSendText };
    const chainCode = (e.detail as { code?: unknown } | undefined)?.code;
    if (e.code === 'ALREADY_RECORDED' || (e.code === 'CHAIN_REJECTED' && chainCode === SEQ_MISMATCH)) return { kind: 'seqRace', text: COPY.holder.failRaceText };
    if (e.code === 'LIMIT_REACHED' || e.code === 'MONTH_LIMIT_REACHED') return { kind: 'limit', text: e.userText };
  }
  return { kind: 'other', text: txErrorText(e) };
}

const KST_SEC = 9 * 3600;

/** "2026" → 2026년분, "2026-08" → 2026년 8월분, "" → "" */
export function periodLabel(p: string): string {
  const m = /^(\d{4})(?:-(\d{2}))?$/.exec(p);
  if (!m) return '';
  return m[2] ? t(COPY.holder.periodMonth, { year: m[1], month: Number(m[2]) }) : t(COPY.holder.periodYear, { year: m[1] });
}

/** 기간 고르기 칸(캔버스 Step1): 올해, 이번 달, 지난달, 기간 없음. now는 체인 시계(초) */
export function periodOptions(now: number): { value: string; label: string }[] {
  const d = new Date((now + KST_SEC) * 1000);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + 1;
  const prev = m === 1 ? { y: y - 1, m: 12 } : { y, m: m - 1 };
  const ym = (yy: number, mm: number) => `${yy}-${String(mm).padStart(2, '0')}`;
  return [String(y), ym(y, m), ym(prev.y, prev.m)].map((value) => ({ value, label: periodLabel(value) }))
    .concat([{ value: '', label: COPY.holder.periodNone }]);
}

/** 파일 크기 글(캔버스 "2.4MB") */
export function fileSizeText(n: number): string {
  if (n < 1024) return `${n}B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)}KB`;
  return `${(n / 1024 / 1024).toFixed(1)}MB`;
}
