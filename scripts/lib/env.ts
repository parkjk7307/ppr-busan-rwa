import { createSolanaRpc, createSolanaRpcSubscriptions } from '@solana/kit';

export const RPC_URL = process.env.RPC_URL ?? 'http://127.0.0.1:8899';

/** 모든 읽기와 쓰기에 넘길 확정 수준('confirmed'). 정의는 @ppr/chain 한 곳 */
export { COMMITMENT } from '@ppr/chain';

/**
 * 공개 개발망은 429(너무 많은 요청) 제한이 몇십 초 가므로 스크립트는 더 오래 기다림:
 * 1·2·4·8초 뒤 12초씩 네 번, 합쳐 약 63초(Retry-After가 있으면 그만큼, 최대 60초. retryAfterCapMs를 준 쪽만 따름, CR-2)
 */
export const RATE_LIMIT_RETRY = { retries: 8, baseMs: 1000, maxDelayMs: 12_000, retryAfterCapMs: 60_000 } as const;

export function wsUrlFrom(rpcUrl: string): string {
  const u = new URL(rpcUrl);
  u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
  if (u.port === '8899') u.port = '8900';
  return u.toString().replace(/\/$/, '');
}

/** url을 주지 않으면 RPC_URL. 체인 통합 시험은 anchor test가 준 ANCHOR_PROVIDER_URL을 넘김(tests/helpers.ts) */
export function getRpc(url: string = RPC_URL) {
  return createSolanaRpc(url);
}

export function getRpcSubscriptions(url: string = RPC_URL) {
  return createSolanaRpcSubscriptions(wsUrlFrom(url));
}
