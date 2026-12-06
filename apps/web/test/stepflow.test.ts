/**
 * 단계 흐름의 순수 계산(D Task 2, lib/stepflow.ts). 화면이 단계 목록을 고르고(조건이 거짓인 단계는 뺌),
 * 다음·앞 단계와 "N단계 중 M단계"를 셈. 없는 단계 이름은 RangeError(조용히 첫 단계로 가지 않게).
 */
import { describe, it, expect } from 'vitest';
import { activeSteps, nextId, prevId, progress } from '../lib/stepflow';

describe('단계 흐름 계산(D Task 2)', () => {
  it('조건이 거짓인 단계는 뺀다(when 없음 = 있음)', () => {
    expect(activeSteps([{ id: 'a' }, { id: 'b', when: false }, { id: 'c' }])).toEqual(['a', 'c']);
    expect(activeSteps([{ id: 'a', when: true }, { id: 'b' }])).toEqual(['a', 'b']);
  });

  it('다음 단계: 마지막이면 null', () => {
    expect(nextId(['a', 'b', 'c'], 'a')).toBe('b');
    expect(nextId(['a', 'b', 'c'], 'c')).toBeNull();
  });

  it('앞 단계: 처음이면 null', () => {
    expect(prevId(['a', 'b', 'c'], 'a')).toBeNull();
    expect(prevId(['a', 'b', 'c'], 'c')).toBe('b');
  });

  it('진행: N단계 중 M단계', () => {
    expect(progress(['a', 'b', 'c'], 'b')).toEqual({ n: 2, of: 3 });
    expect(progress(['a', 'b', 'c'], 'a')).toEqual({ n: 1, of: 3 });
  });

  it('없는 단계 이름은 RangeError', () => {
    expect(() => nextId(['a', 'b'], 'x')).toThrow(RangeError);
    expect(() => prevId(['a', 'b'], 'x')).toThrow(RangeError);
    expect(() => progress(['a', 'b'], 'x')).toThrow(RangeError);
  });
});
