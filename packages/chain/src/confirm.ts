import type { Signature } from '@solana/kit';
import { retryingRpc } from './retry';

/** 모든 읽기와 쓰기에 넘길 확정 수준. RPC 노드 기본값은 finalized라서 적지 않으면 읽기가 늦다. */
export const COMMITMENT = 'confirmed' as const;

export type WaitOpts = { pollMs?: number; maxMs?: number; retryBaseMs?: number };

type Status = { err: unknown; confirmationStatus?: string | null } | null;
export type WaitRpc = {
  getSignatureStatuses(sigs: Signature[]): { send(): Promise<{ value: readonly Status[] }> };
  getBlockHeight(cfg?: { commitment: typeof COMMITMENT }): { send(): Promise<bigint> };
};

const errText = (err: unknown) => JSON.stringify(err, (_, v) => (typeof v === 'bigint' ? v.toString() : v));
const isConfirmed = (st: Status) => !!st && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 거래가 체인에서 실패로 끝남(status.err). err는 체인이 준 그대로 */
export class TransactionFailedError extends Error {
  constructor(public err: unknown) { super(`거래 실패: ${errText(err)}`); }
}

/**
 * 블록해시 수명(lastValidBlockHeight)이 지나도록 거래 상태가 없음. 이 거래는 더는 들어갈 수 없으므로
 * 부르는 쪽은 거래를 새로 만들어(새 블록해시) 다시 서명받으면 됨(M-5). 글을 맞춰 보지 않고 이 종류로 가름
 */
export class BlockhashExpiredError extends Error {
  constructor(public readonly signature: string, height: bigint, lastValidBlockHeight: bigint) {
    super(`거래 만료: 블록 높이 ${height} > 유효 한도 ${lastValidBlockHeight}인데 거래 ${signature}의 상태가 없음`);
    this.name = 'BlockhashExpiredError';
  }
}

/**
 * 거래가 confirmed가 될 때까지 기다림. 확정되면 반환, 거래 오류면 던짐(TransactionFailedError), 블록해시 수명(lastValidBlockHeight)이 지나도
 * 마지막 확인에도 상태가 없으면(null) BlockhashExpiredError("거래 만료")를 던짐. 수명이 지났어도 상태가 있으나 confirmed가 아니면(processed)
 * 늦게 확정될 수 있으므로 maxMs까지 계속 봄(최종 검토 CR-2). maxMs가 지나도 확정되지 않으면 일반 오류(만료 아님, 중계 서버는 NOT_CONFIRMED).
 * 호출마다 429를 다시 시도함(retryingRpc 한 겹. 이미 감싼 rpc면 그 설정, 아니면 retryBaseMs). maxMs는 넉넉한 상한(기본 120초)
 */
export async function waitForConfirmation(
  rawRpc: WaitRpc, signature: Signature, lastValidBlockHeight: bigint,
  opts: WaitOpts = {},
): Promise<void> {
  const pollMs = opts.pollMs ?? 500;
  const maxMs = opts.maxMs ?? 120_000;
  const rpc = retryingRpc(rawRpc, { baseMs: opts.retryBaseMs ?? 200 });
  const status = async () => (await rpc.getSignatureStatuses([signature]).send()).value[0];
  const start = Date.now();
  for (;;) {
    const st = await status();
    if (st?.err) throw new TransactionFailedError(st.err);
    if (isConfirmed(st)) return;
    const height = await rpc.getBlockHeight({ commitment: COMMITMENT }).send();
    /** 수명이 지났는데 상태가 processed로 남아 있음(이때 시간 초과 글에 그 상태를 적음) */
    let lateStatus: string | null = null;
    if (height > lastValidBlockHeight) {
      // 마지막으로 한 번 더 봄: 수명 끝 무렵에 들어간 거래를 만료로 잘못 판정하지 않음
      const again = await status();
      if (again?.err) throw new TransactionFailedError(again.err);
      if (isConfirmed(again)) return;
      if (!again) throw new BlockhashExpiredError(signature, height, lastValidBlockHeight);
      // 상태가 있으나 confirmed가 아님(processed): 늦게 확정될 수 있으므로 만료로 단정하지 않고 maxMs까지 계속 봄(다시 서명하면 같은 일이 두 번 올라갈 수 있음)
      lateStatus = again.confirmationStatus ?? '알 수 없음';
    }
    if (Date.now() - start > maxMs) {
      if (lateStatus !== null) throw new Error(`블록해시 수명이 지났지만 거래 ${signature}의 상태가 ${maxMs}ms 동안 ${lateStatus}이라 만료로 보지 않음(늦게 확정될 수 있음)`);
      throw new Error(`confirmed까지 기다리다 시간 초과(${maxMs}ms)`);
    }
    await sleep(pollMs);
  }
}
