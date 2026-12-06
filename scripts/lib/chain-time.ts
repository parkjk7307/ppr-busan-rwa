/**
 * 체인 시계(7-1번 10절, Review Focus 5). 주기 판단에는 이 시계만 쓴다: 컴퓨터 시계(Date.now)는 쓰지 않는다.
 * 시험용 체인(surfpool)의 시계는 컴퓨터 시계보다 약 11초 느리다. 판정기가 나오면 P2에서 judge로 옮긴다.
 */
import { endedPeriods, periodEnd } from '@ppr/core';
import { COMMITMENT, type getRpc } from './env';
import { retryingRpc } from '@ppr/chain';

type Rpc = Pick<ReturnType<typeof getRpc>, 'getSlot' | 'getBlockTime'>;
export type ChainNowOpts = { maxBack?: number; baseMs?: number };

/**
 * 최근 confirmed 슬롯의 blockTime(초). null이면 이전 슬롯을 maxBack(기본 20)개까지 거슬러 올라감.
 * 429는 retryingRpc 한 겹으로 다시 시도(이미 감싼 rpc면 그 설정 그대로, 아니면 baseMs)
 */
export async function chainNow(rawRpc: Rpc, opts: ChainNowOpts = {}): Promise<number> {
  const rpc = retryingRpc(rawRpc, { baseMs: opts.baseMs ?? 200 });
  const maxBack = opts.maxBack ?? 20;
  const slot = await rpc.getSlot({ commitment: COMMITMENT }).send();
  for (let back = 0; back < maxBack && BigInt(back) <= slot; back++) {
    const t = await rpc.getBlockTime(slot - BigInt(back)).send().catch((e: unknown) => {
      // 지워졌거나 아직 없는 슬롯은 이전 슬롯으로. 그 밖의 오류는 그대로
      if (/not available|cleaned up|Block not available|was skipped|skipped|-32004|-32007|-32009/i.test(String((e as Error)?.message) + JSON.stringify((e as { context?: unknown })?.context ?? ''))) return null;
      throw e;
    });
    if (t !== null) return Number(t);
  }
  throw new Error(`blockTime을 찾지 못함: 슬롯 ${slot}에서 ${maxBack}개 이전까지 모두 비어 있음`);
}

/** 체인 시계가 t(초) 이상이 될 때까지 기다리고, 그때의 체인 시각을 돌려줌 */
export async function waitUntilChainTime(rpc: Rpc, t: number, opts: { pollMs?: number; maxMs?: number } = {}): Promise<number> {
  const pollMs = opts.pollMs ?? 1000;
  const maxMs = opts.maxMs ?? 30 * 60_000;
  const start = Date.now(); // 기다림의 상한을 재는 데만 씀. 주기 판단에는 쓰지 않음
  for (;;) {
    const now = await chainNow(rpc);
    if (now >= t) return now;
    if (Date.now() - start > maxMs) throw new Error(`체인 시계가 ${t}에 닿기를 기다리다 시간 초과(${maxMs}ms, 마지막 ${now})`);
    await new Promise((r) => setTimeout(r, pollMs));
  }
}

/** 방금 끝난 주기(없으면 0번)의 번호. 그 주기가 끝나고 graceSec초가 지날 때까지 체인 시계로 기다린 뒤 돌려줌 */
export async function latestEnded(
  rpc: Rpc, startsAt: number, periodSec: number, graceSec: number,
  opts: { pollMs?: number; onWait?: (now: number, at: number) => void } = {},
): Promise<number> {
  const now = await chainNow(rpc);
  const k = Math.max(endedPeriods(startsAt, periodSec, now) - 1, 0);
  const at = periodEnd(startsAt, periodSec, k) + graceSec;
  if (now < at) {
    opts.onWait?.(now, at);
    await waitUntilChainTime(rpc, at, { pollMs: opts.pollMs });
  }
  return k;
}
