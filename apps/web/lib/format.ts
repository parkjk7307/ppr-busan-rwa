/**
 * 표시 규칙(4번 탭 3.4절, 설계서 6.2절).
 * - 주소와 해시는 앞 4자 + "…" + 뒤 4자.
 * - 시각은 한국 시각 초까지(@ppr/core formatKst를 다시 내보냄, PF-10).
 * - 실적 기간은 체인 시각 computedAt 기준(P3-23).
 * - 탐색기 링크: 개발망은 cluster=devnet, 시험용 체인은 cluster=custom(P3-10).
 */
export { formatKst } from '@ppr/core';

const SHORT_KEEP = 4;
const DAY_SEC = 86_400;
/** 시험용 체인의 기본 RPC(계획의 공통 규칙 "환경": NEXT_PUBLIC_RPC_URL 기본값) */
const DEFAULT_LOCAL_RPC = 'http://127.0.0.1:8899';

/** 앞 4자 … 뒤 4자. 줄여도 짧아지지 않는 9자 이하는 그대로 */
export function shortAddr(a: string): string {
  if (a.length <= SHORT_KEEP * 2 + 1) return a;
  return `${a.slice(0, SHORT_KEEP)}…${a.slice(-SHORT_KEEP)}`;
}

/** 실적 기간(일) = floor((computedAt − registeredAt) / 86400). 계산 시각이 앞이면 0 */
export function periodDays(registeredAt: number, computedAt: number): number {
  return Math.max(0, Math.floor((computedAt - registeredAt) / DAY_SEC));
}

export function explorerUrl(kind: 'tx' | 'address', id: string, cluster: 'devnet' | 'localnet', rpcUrl?: string): string {
  const base = `https://explorer.solana.com/${kind}/${encodeURIComponent(id)}`;
  if (cluster === 'devnet') return `${base}?cluster=devnet`;
  return `${base}?cluster=custom&customUrl=${encodeURIComponent(rpcUrl ?? DEFAULT_LOCAL_RPC)}`;
}
