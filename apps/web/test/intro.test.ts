/**
 * 소개 화면의 순수 함수(lib/intro.ts, P4 Task 5, W16-1).
 * - 소개는 보유자가 쓴 글이라 글자 그대로만 다룬다(HTML로 바꾸지 않음, 링크로 바꾸지 않음).
 * - SCR-01 목록은 첫 줄만, 60자(코드 포인트)에서 자르고 잘랐으면 "…"(P4-10).
 */
import { describe, it, expect } from 'vitest';
import { INTRO_LINE_MAX, INTRO_MAX } from '@ppr/core';
import { introFirstLine, introPublicInitial, introTooLong } from '../lib/intro';

describe('introFirstLine', () => {
  it('첫 줄만(줄바꿈 앞)', () => {
    expect(introFirstLine('첫 줄\n둘째')).toBe('첫 줄');
    expect(introFirstLine('첫 줄\r\n둘째')).toBe('첫 줄');
    expect(introFirstLine('한 줄')).toBe('한 줄');
  });
  it('앞 빈 줄은 건너뛰고 첫 글자가 있는 줄을 씀. 빈 글은 빈 글', () => {
    expect(introFirstLine('\n\n  둘째 줄\n셋째')).toBe('둘째 줄');
    expect(introFirstLine('')).toBe('');
    expect(introFirstLine(' \n ')).toBe('');
  });
  it('61자는 60자 + "…", 60자는 그대로', () => {
    expect(introFirstLine('가'.repeat(61))).toBe('가'.repeat(60) + '…');
    expect(introFirstLine('가'.repeat(60))).toBe('가'.repeat(60));
    expect(INTRO_LINE_MAX).toBe(60);
  });
  it('이모지가 60번째 자리에 걸려도 깨지지 않음(코드 포인트로 자름)', () => {
    const s = '가'.repeat(59) + '😀' + '나';
    const out = introFirstLine(s);
    expect(out).toBe('가'.repeat(59) + '😀' + '…');
    expect(() => encodeURIComponent(out)).not.toThrow(); // 짝 없는 서로게이트가 없음
    const only = '😀'.repeat(61);
    expect(introFirstLine(only)).toBe('😀'.repeat(60) + '…');
  });
  it('HTML은 바꾸지 않고 글자 그대로', () => {
    expect(introFirstLine('<b>x</b>')).toBe('<b>x</b>');
    expect(introFirstLine('<script>alert(1)</script>\n둘째')).toBe('<script>alert(1)</script>');
  });
});

describe('introTooLong', () => {
  it('500자(코드 포인트)까지 됨, 501자부터 길다', () => {
    expect(INTRO_MAX).toBe(500);
    expect(introTooLong('가'.repeat(500))).toBe(false);
    expect(introTooLong('가'.repeat(501))).toBe(true);
    expect(introTooLong('😀'.repeat(500))).toBe(false);
    expect(introTooLong('😀'.repeat(501))).toBe(true);
  });
});

describe('introPublicInitial: SCR-04 소개 고치기의 "모든 사람에게 보이기" 처음 값(최종 검토 CR-3)', () => {
  it('저장된 값이 있으면 그대로. 빈 글 + 비공개도 비공개로 다시 열림', () => {
    expect(introPublicInitial({ intro: null, introPublic: false })).toBe(false);
    expect(introPublicInitial({ intro: '글', introPublic: false })).toBe(false);
    expect(introPublicInitial({ intro: '글', introPublic: true })).toBe(true);
  });
  it('저장된 소개가 없으면(introPublic null) 공개가 기본', () => {
    expect(introPublicInitial({ intro: null, introPublic: null })).toBe(true);
  });
});
