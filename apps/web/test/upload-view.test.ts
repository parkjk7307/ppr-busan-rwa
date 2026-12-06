/**
 * 문서 올리기 다섯 단계의 그리기 계산(2판 M1, 캔버스 Upload-Step1~4·Done·Fail).
 * - 단계: 자산·문서 고르기 → 파일 → 확인 → 서명·보내기 → 끝
 * - 안 됐을 때 셋(캔버스 Fail): 서명 취소 / 보내지 못함(새 요청) / 같은 파일. 그리고 순번 경쟁(다른 창에서 같은 문서가 먼저 올라감)·한도
 * - "어느 기간 문서인가요": 체인 시계 기준 올해·이번 달·지난달·기간 없음(한국 날짜)
 */
import { describe, it, expect } from 'vitest';
import { ApiError, ServerUnreachableError } from '../lib/api';
import { COPY } from '../lib/copy';
import { WalletRejectedError } from '../lib/wallet-errors';
import { UPLOAD_STEPS, failureOf, periodLabel, periodOptions } from '../lib/upload-view';

describe('문서 올리기 단계', () => {
  it('다섯 단계(캔버스 순서)', () => {
    expect([...UPLOAD_STEPS]).toEqual(['pick', 'file', 'confirm', 'sign', 'done']);
  });

  it('안 됐을 때: 서명 취소·보내지 못함·순번 경쟁·한도·그 밖', () => {
    expect(failureOf(new WalletRejectedError()).kind).toBe('cancelled');
    expect(failureOf(new ServerUnreachableError(new TypeError('x'))).kind).toBe('sendFailed');
    expect(failureOf(new ApiError('BLOCKHASH_EXPIRED', 422)).kind).toBe('sendFailed');
    // 같은 순번의 기록이 그사이 올라감(중계 서버가 미리 읽어 409) 또는 체인이 순번을 거부(6016)
    expect(failureOf(new ApiError('ALREADY_RECORDED', 409)).kind).toBe('seqRace');
    expect(failureOf(new ApiError('CHAIN_REJECTED', 422, { code: 6016 })).kind).toBe('seqRace');
    expect(failureOf(new ApiError('LIMIT_REACHED', 429)).kind).toBe('limit');
    expect(failureOf(new ApiError('LIMIT_REACHED', 429)).text).toBe('오늘 올릴 수 있는 양을 다 썼어요. 내일 다시 올려 주세요.');
    expect(failureOf(new ApiError('MONTH_LIMIT_REACHED', 429)).kind).toBe('limit');
    expect(failureOf(new ApiError('CHAIN_REJECTED', 422, { code: 6009 })).kind).toBe('other');
    expect(failureOf(new ApiError('NOT_CONFIRMED', 504, { signature: 'abcdefghijk' })).kind).toBe('other');
  });

  it('순번 경쟁의 글은 무엇이·왜·이제 무엇을(수수료는 한 번도 더 나가지 않음)', () => {
    expect(failureOf(new ApiError('ALREADY_RECORDED', 409)).text).toBe(COPY.holder.failRaceText);
    expect(COPY.holder.failRaceText).toContain('다시');
  });

  it('기간: 올해·이번 달·지난달·기간 없음(한국 날짜, 1월이면 지난달은 작년 12월)', () => {
    const dec6 = Date.UTC(2026, 11, 6, 1) / 1000;
    expect(periodOptions(dec6).map((o) => o.value)).toEqual(['2026', '2026-12', '2026-11', '']);
    expect(periodOptions(dec6).map((o) => o.label)).toEqual(['2026년분', '2026년 12월분', '2026년 11월분', '기간 없음']);
    const jan1 = Date.UTC(2026, 11, 31, 16) / 1000; // 한국 2027-01-01 01:00
    expect(periodOptions(jan1).map((o) => o.value)).toEqual(['2027', '2027-01', '2026-12', '']);
    expect(periodLabel('2026-08')).toBe('2026년 8월분');
    expect(periodLabel('2026')).toBe('2026년분');
    expect(periodLabel('')).toBe('');
  });
});
