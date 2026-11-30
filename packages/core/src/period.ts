// 7-1번 탭 3.2절
/** startsAt + (k + 1) × periodSec */
export function periodEnd(startsAt: number, periodSec: number, k: number): number {
  return startsAt + (k + 1) * periodSec;
}

/** until이 startsAt보다 작으면 0, 아니면 (until − startsAt)을 periodSec로 나눈 몫 */
export function endedPeriods(startsAt: number, periodSec: number, until: number): number {
  if (until < startsAt) return 0;
  return Math.floor((until - startsAt) / periodSec);
}
