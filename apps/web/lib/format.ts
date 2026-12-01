// 화면 표기 (4번 탭 3.4절): 시각은 한국 시각으로 초까지, 주소와 해시는 앞 4자와 뒤 4자.
// 브라우저의 시간대 설정과 상관없이 늘 한국 시각(UTC+9, 서머타임 없음)으로 보이도록 직접 계산한다.

const KST_OFFSET_SEC = 9 * 60 * 60;
const p2 = (n: number) => String(n).padStart(2, "0");

/** 1970-01-01 0시(UTC)부터 센 초 → "2026-12-01 09:00:00" (한국 시각) */
export function formatKst(sec: number): string {
  const d = new Date((sec + KST_OFFSET_SEC) * 1000);
  return `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())} ${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}:${p2(d.getUTCSeconds())}`;
}

/** 앞 4자 … 뒤 4자. 8자 이하면 그대로 */
export function shorten(s: string): string {
  return s.length <= 9 ? s : `${s.slice(0, 4)}…${s.slice(-4)}`;
}

/** 실적 기간: 등록부터 계산 시각까지 며칠 (내림) */
export function periodDays(registeredAt: number, until: number): number {
  return Math.max(0, Math.floor((until - registeredAt) / 86400));
}

/** 주기 길이(초)를 읽기 쉬운 글자로. 체인에 올라가는 값(초)도 함께 */
export function formatPeriodSec(sec: number): string {
  if (sec % 86400 === 0) return `${sec / 86400}일 (${sec}초)`;
  if (sec % 3600 === 0) return `${sec / 3600}시간 (${sec}초)`;
  if (sec % 60 === 0) return `${sec / 60}분 (${sec}초)`;
  return `${sec}초`;
}

/** 파일 크기 */
export function formatBytes(n: number): string {
  if (n < 1024) return `${n}바이트`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)}KB`;
  return `${(n / 1024 / 1024).toFixed(1)}MB`;
}
