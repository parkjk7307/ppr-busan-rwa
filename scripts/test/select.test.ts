import { describe, it, expect } from 'vitest';
import { parseOnly, expandWithDeps } from '../w0/select';

describe('--only 해석', () => {
  it('목록과 범위', () => {
    expect(parseOnly('1,2')).toEqual([1, 2]);
    expect(parseOnly('1-4')).toEqual([1, 2, 3, 4]);
    expect(parseOnly('7,1-2,2')).toEqual([1, 2, 7]);
    expect(parseOnly(undefined)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });
  it('잘못된 값은 오류', () => {
    expect(() => parseOnly('x')).toThrow();
    expect(() => parseOnly('0')).toThrow();
    expect(() => parseOnly('5-2')).toThrow();
    expect(() => parseOnly('10')).toThrow();
  });
  it('앞 확인 자동 추가', () => {
    expect(expandWithDeps([1])).toEqual({ order: [1], auto: [] });
    expect(expandWithDeps([4])).toEqual({ order: [2, 3, 4], auto: [2, 3] });
    expect(expandWithDeps([9])).toEqual({ order: [2, 3, 5, 9], auto: [2, 3, 5] });
    expect(expandWithDeps([1, 2])).toEqual({ order: [1, 2], auto: [] });
    expect(expandWithDeps([6])).toEqual({ order: [2, 6], auto: [2] });
    expect(expandWithDeps([8])).toEqual({ order: [2, 3, 8], auto: [2, 3] });
    expect(expandWithDeps([7])).toEqual({ order: [2, 3, 7], auto: [2, 3] });
  });
});
