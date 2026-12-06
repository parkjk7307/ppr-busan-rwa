import { checkPositiveInt, checkUint } from './check';

const MAX_SAFE = Number.MAX_SAFE_INTEGER;

/** k번째(0부터) 주기가 끝나는 시각(초) = startsAt + periodSec*(k+1) */
export function periodEnd(startsAt: number, periodSec: number, k: number): number {
  checkUint('startsAt', startsAt, MAX_SAFE); checkPositiveInt('periodSec', periodSec); checkUint('k', k, MAX_SAFE);
  return startsAt + periodSec * (k + 1);
}

/** until 시각까지 끝난 주기의 수 */
export function endedPeriods(startsAt: number, periodSec: number, until: number): number {
  checkUint('startsAt', startsAt, MAX_SAFE); checkPositiveInt('periodSec', periodSec); checkUint('until', until, MAX_SAFE);
  if (until < startsAt) return 0;
  return Math.floor((until - startsAt) / periodSec);
}
