/**
 * 공개 소개 화면의 순수 함수(7-1번 14.5절, P4 Task 5, W16-1).
 * 소개는 보유자가 쓴 글이라 글자 그대로만 다룬다: HTML로 바꾸지 않고 링크로 바꾸지 않으며(화면은 글자로만 넣음), 서버 기록에 넣지 않는다.
 * 글자 수는 코드 포인트로 셈(@ppr/core, 중계 서버와 같음).
 */
import { INTRO_LINE_MAX, INTRO_MAX, codePointLength } from '@ppr/core';

export { INTRO_MAX, INTRO_LINE_MAX };

/** 글자가 있는 첫 줄. INTRO_LINE_MAX자(코드 포인트)를 넘으면 그 길이에서 자르고 "…"(SCR-01 목록, P4-10) */
export function introFirstLine(s: string): string {
  const line = s.split(/\r?\n/).find((l) => l.trim() !== '')?.trim() ?? '';
  const points = [...line];
  return points.length > INTRO_LINE_MAX ? `${points.slice(0, INTRO_LINE_MAX).join('')}…` : line;
}

/** 소개가 500자(코드 포인트)를 넘는가. 넘으면 SCR-04가 보내기 전에 막음(PF4-6) */
export const introTooLong = (s: string): boolean => codePointLength(s) > INTRO_MAX;

/**
 * SCR-04 소개 고치기를 열 때 "모든 사람에게 보이기"의 처음 값(최종 검토 CR-3). 저장된 값이 있으면 그대로(빈 글 + 비공개도 비공개),
 * 저장된 소개가 없으면(introPublic null) 공개가 기본
 */
export const introPublicInitial = (r: { intro: string | null; introPublic: boolean | null }): boolean => r.introPublic ?? true;
