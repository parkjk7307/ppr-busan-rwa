/**
 * 화면과 서버가 함께 쓰는 시각 표시(4번 탭 3.4절, P3 PF-10).
 * 한국 시각(Asia/Seoul, UTC+9, 일광 절약 시간 없음)으로 초까지: "2026-12-02 14:03:05".
 * 체인 시계(unix_timestamp, 초)를 그대로 받는다. 기기 시계를 읽지 않는다.
 */
export function formatKst(unixSec: number): string {
  if (!Number.isFinite(unixSec)) throw new RangeError(`formatKst: 수가 아님 ${unixSec}`);
  return new Date((unixSec + 9 * 3600) * 1000).toISOString().slice(0, 19).replace('T', ' ');
}
