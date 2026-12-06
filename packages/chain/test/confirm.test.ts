import { describe, it, expect } from 'vitest';
import { BlockhashExpiredError, TransactionFailedError, waitForConfirmation } from '../src/confirm';
const wait = (rpc: any, last = 100n) => waitForConfirmation(rpc, 'SIG' as any, last, { pollMs: 1, retryBaseMs: 1 });
const rpcOf = (statuses: (() => any)[], height: () => bigint = () => 10n) => {
  let i = 0;
  return {
    getSignatureStatuses: () => ({ send: async () => { const f = statuses[Math.min(i++, statuses.length - 1)]; return { value: [f()] }; } }),
    getBlockHeight: () => ({ send: async () => height() }),
  };
};
describe('waitForConfirmation', () => {
  it('상태를 읽다 429가 한 번 나도 다시 시도해 확정되면 성공', async () => {
    const rpc = rpcOf([() => null, () => { throw new Error('429 Too Many Requests'); }, () => ({ err: null, confirmationStatus: 'confirmed' })]);
    await expect(wait(rpc)).resolves.toBeUndefined();
  });
  it('status.err가 있으면 던짐', async () => {
    const rpc = rpcOf([() => ({ err: { InstructionError: [0, { Custom: 5 }] }, confirmationStatus: 'confirmed' })]);
    await expect(wait(rpc)).rejects.toThrow(/거래 실패.*Custom/);
  });
  it('블록 높이가 유효 한도를 넘었는데 상태가 없으면 거래 만료', async () => {
    const rpc = rpcOf([() => null], () => 101n);
    await expect(wait(rpc, 100n)).rejects.toThrow(/거래 만료/);
  });
  it('거래 만료는 BlockhashExpiredError(부르는 쪽이 글이 아니라 종류로 가름, M-5). 거래 실패와 시간 초과는 그것이 아님', async () => {
    const expired = await wait(rpcOf([() => null], () => 101n), 100n).catch((e: unknown) => e);
    expect(expired).toBeInstanceOf(BlockhashExpiredError);
    expect((expired as BlockhashExpiredError).signature).toBe('SIG');
    const failed = await wait(rpcOf([() => ({ err: { InstructionError: [0, { Custom: 5 }] }, confirmationStatus: 'confirmed' })])).catch((e: unknown) => e);
    expect(failed).toBeInstanceOf(TransactionFailedError);
    expect(failed).not.toBeInstanceOf(BlockhashExpiredError);
    const timeout = await waitForConfirmation(rpcOf([() => null]) as any, 'SIG' as any, 100n, { pollMs: 1, maxMs: 0, retryBaseMs: 1 }).catch((e: unknown) => e);
    expect(timeout).not.toBeInstanceOf(BlockhashExpiredError);
  });
  it('한도를 넘은 직후 마지막 확인에서 확정이 보이면 성공', async () => {
    const rpc = rpcOf([() => null, () => ({ err: null, confirmationStatus: 'finalized' })], () => 101n);
    await expect(wait(rpc, 100n)).resolves.toBeUndefined();
  });
  it('한도를 넘은 때 마지막 상태가 processed(상태는 있으나 confirmed 아님)면 만료가 아님: 늦게 확정될 수 있으므로 다시 서명시키지 않음(Task 4 리뷰). maxMs까지 기다려도 processed면 일반 오류', async () => {
    const rpc = rpcOf([() => null, () => ({ err: null, confirmationStatus: 'processed' })], () => 101n);
    const e = await waitForConfirmation(rpc as any, 'SIG' as any, 100n, { pollMs: 1, maxMs: 30, retryBaseMs: 1 }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(Error);
    expect(e).not.toBeInstanceOf(BlockhashExpiredError);
    expect(e).not.toBeInstanceOf(TransactionFailedError);
    expect((e as Error).message).toMatch(/processed/);
  });
  it('최종 검토 CR-2: 한도를 넘었고 processed면 바로 던지지 않고 maxMs까지 계속 봄. 그사이 confirmed가 되면 성공', async () => {
    const rpc = rpcOf([() => null, () => ({ err: null, confirmationStatus: 'processed' }), () => ({ err: null, confirmationStatus: 'processed' }), () => ({ err: null, confirmationStatus: 'confirmed' })], () => 101n);
    await expect(waitForConfirmation(rpc as any, 'SIG' as any, 100n, { pollMs: 1, maxMs: 5_000, retryBaseMs: 1 })).resolves.toBeUndefined();
  });
  it('최종 검토 CR-2: processed를 보다가 거래 오류가 보이면 TransactionFailedError, 상태가 사라지면(null) 그때 BlockhashExpiredError', async () => {
    const failed = await waitForConfirmation(rpcOf([() => ({ err: null, confirmationStatus: 'processed' }), () => ({ err: null, confirmationStatus: 'processed' }), () => ({ err: { InstructionError: [0, { Custom: 5 }] }, confirmationStatus: 'confirmed' })], () => 101n) as any, 'SIG' as any, 100n, { pollMs: 1, maxMs: 5_000, retryBaseMs: 1 }).catch((x: unknown) => x);
    expect(failed).toBeInstanceOf(TransactionFailedError);
    const gone = await waitForConfirmation(rpcOf([() => ({ err: null, confirmationStatus: 'processed' }), () => ({ err: null, confirmationStatus: 'processed' }), () => null], () => 101n) as any, 'SIG' as any, 100n, { pollMs: 1, maxMs: 5_000, retryBaseMs: 1 }).catch((x: unknown) => x);
    expect(gone).toBeInstanceOf(BlockhashExpiredError);
  });
});
