import { it, expect } from 'vitest';
import { retryingRpc, waitForConfirmation } from '@ppr/chain';
import { generateKeyPairSigner } from '@solana/kit';
import { chainNow } from '../lib/chain-time';
import { sendIx } from '../lib/send';
/** 늘 429만 내는 가짜 rpc. calls는 메서드별 호출 수 */
function storm() {
  const calls: Record<string, number> = {};
  const m = (name: string) => () => ({ send: async () => { calls[name] = (calls[name] ?? 0) + 1; throw new Error('HTTP error (429): Too Many Requests'); } });
  return { calls, rpc: { getSlot: m('getSlot'), getBlockTime: m('getBlockTime'), getLatestBlockhash: m('getLatestBlockhash'), getSignatureStatuses: m('getSignatureStatuses'), getBlockHeight: m('getBlockHeight'), sendTransaction: m('sendTransaction') } };
}
it('retryingRpc는 두 번 감싸도 한 겹: 429 폭풍에서 retries+1번만 부름', async () => {
  const s = storm();
  const once = retryingRpc(s.rpc, { retries: 3, baseMs: 1, jitterMs: 0 });
  expect(retryingRpc(once)).toBe(once);
  await expect(retryingRpc(once).getSlot().send()).rejects.toThrow(/429/);
  expect(s.calls.getSlot).toBe(4);
});
it('429 폭풍: 감싼 rpc로 chainNow·waitForConfirmation·sendIx를 불러도 다시 시도는 한 겹(retries+1번)', async () => {
  const s = storm();
  const rpc = retryingRpc(s.rpc, { retries: 3, baseMs: 1, jitterMs: 0 }) as any;
  await expect(chainNow(rpc)).rejects.toThrow(/429/);
  expect(s.calls.getSlot).toBe(4);
  await expect(waitForConfirmation(rpc, 'SIG' as any, 100n, { pollMs: 1 })).rejects.toThrow(/429/);
  expect(s.calls.getSignatureStatuses).toBe(4);
  const feePayer = await generateKeyPairSigner();
  await expect(sendIx({ rpc, feePayer } as any, [], [])).rejects.toThrow(/429/);
  expect(s.calls.getLatestBlockhash).toBe(4);
});
it('429 폭풍: 감싸지 않은 rpc도 한 겹으로 다시 시도함(기본 5번 + 처음 1번)', async () => {
  const s = storm();
  await expect(chainNow(s.rpc as any, { baseMs: 1 })).rejects.toThrow(/429/);
  expect(s.calls.getSlot).toBe(6);
});
it('스크립트의 RATE_LIMIT_RETRY만 Retry-After를 따름(최대 60초). 기본값은 따르지 않으므로 이 값이 한계를 직접 줌(CR-2)', async () => {
  const { RATE_LIMIT_RETRY } = await import('../lib/env');
  expect(RATE_LIMIT_RETRY.retryAfterCapMs).toBe(60_000);
});
