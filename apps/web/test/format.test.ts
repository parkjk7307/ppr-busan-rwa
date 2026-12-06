import { describe, it, expect } from 'vitest';
import { shortAddr, formatKst, periodDays, explorerUrl } from '../lib/format';
import { formatKst as coreFormatKst } from '@ppr/core';

describe('표시 규칙(4번 3.4절)', () => {
  it('주소와 해시는 앞 4자 … 뒤 4자, 9자 이하는 그대로', () => {
    expect(shortAddr('EhZLerfNeMqj4f6D47i28ajabeaunsgYU9MfDUcYTkey')).toBe('EhZL…Tkey');
    expect(shortAddr('123456789')).toBe('123456789');
    expect(shortAddr('1234567890')).toBe('1234…7890');
    expect(shortAddr('')).toBe('');
  });

  it('시각은 한국 시각 YYYY-MM-DD HH:mm:ss', () => {
    expect(formatKst(1796187785)).toBe('2026-12-02 14:03:05');
    expect(formatKst(0)).toBe('1970-01-01 09:00:00');
    // 한국 시각으로 날짜가 넘어감
    expect(formatKst(1796223599)).toBe('2026-12-02 23:59:59');
    expect(formatKst(1796223600)).toBe('2026-12-03 00:00:00');
  });

  it('formatKst는 @ppr/core의 것을 다시 내보낸다(PF-10)', () => {
    expect(formatKst).toBe(coreFormatKst);
  });

  it('실적 기간 = floor((computedAt − registeredAt) / 86400)일(P3-23)', () => {
    expect(periodDays(1796185821, 1796185821 + 3 * 86400 + 5)).toBe(3);
    expect(periodDays(1796185821, 1796185821 + 86399)).toBe(0);
    expect(periodDays(1796185821, 1796185821 + 86400)).toBe(1);
    // 계산 시각이 등록보다 앞이면 0(음수 기간을 보이지 않음)
    expect(periodDays(1796185821, 1796185800)).toBe(0);
  });

  it('탐색기 링크: 개발망과 시험용 체인(P3-10)', () => {
    expect(explorerUrl('tx', 'abc', 'devnet')).toBe('https://explorer.solana.com/tx/abc?cluster=devnet');
    expect(explorerUrl('address', 'abc', 'localnet', 'http://127.0.0.1:8899'))
      .toBe('https://explorer.solana.com/address/abc?cluster=custom&customUrl=http%3A%2F%2F127.0.0.1%3A8899');
    // 시험용 체인인데 주소를 주지 않으면 기본 주소
    expect(explorerUrl('address', 'abc', 'localnet'))
      .toBe('https://explorer.solana.com/address/abc?cluster=custom&customUrl=http%3A%2F%2F127.0.0.1%3A8899');
  });
});
