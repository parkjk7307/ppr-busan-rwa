import { describe, it, expect } from 'vitest';
import { formatKst } from '../src';

describe('formatKst: 한국 시각 초까지(PF-10)', () => {
  it('UTC+9, YYYY-MM-DD HH:mm:ss', () => {
    expect(formatKst(1796187785)).toBe('2026-12-02 14:03:05');
    expect(formatKst(0)).toBe('1970-01-01 09:00:00');
  });
  it('수가 아니면 던짐', () => {
    expect(() => formatKst(Number.NaN)).toThrow();
    expect(() => formatKst(Number.POSITIVE_INFINITY)).toThrow();
  });
});
