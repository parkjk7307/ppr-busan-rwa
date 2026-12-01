// 7-1번 탭 2.1절 clock.ts: now() 하나. 시험에서만 시각을 옮김 (14.1절, 14.2절).
// 서버는 시각을 이 함수로만 읽는다(초 단위). 판정기의 "현재 시각"은 블록 시각이라 여기와 상관없음 (5번 탭 3.4절).

/** 7일 (14.1절). 전달함의 암호문과 승인 뒤 연락 방법을 지우는 기한 */
export const SEVEN_DAYS_SEC = 604800;

/** 환경 변수 PPR_TEST=1일 때만 시험용 기능(시계 옮기기, POST /api/test/cleanup)이 켜짐 (14.2절) */
export function isTestMode(): boolean {
  return process.env.PPR_TEST === "1";
}

/** 지금 시각(초). PPR_TEST=1이면 PPR_TEST_NOW_OFFSET_SEC만큼 앞으로 감. 시험이 도중에 바꿀 수 있게 부를 때마다 읽음 */
export function now(): number {
  const base = Math.floor(Date.now() / 1000);
  if (!isTestMode()) return base;
  const off = Number(process.env.PPR_TEST_NOW_OFFSET_SEC ?? 0);
  return base + (Number.isFinite(off) ? Math.trunc(off) : 0);
}
