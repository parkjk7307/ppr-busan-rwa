import { it, expect, describe } from 'vitest';
import { ensureFunds, FundsError } from '../w0/fund';

it('airdrop이 막히면 FundsError에 두 주소와 faucet 안내', async () => {
  const ctx: any = {
    admin: { address: 'Admin1111111111111111111111111111111111111' },
    feePayer: { address: 'Fee11111111111111111111111111111111111111' },
    rpc: {
      getBalance: () => ({ send: async () => ({ value: 0n }) }),
      requestAirdrop: () => ({ send: async () => { throw new Error('429 Too Many Requests'); } }),
    },
  };
  const err = await ensureFunds(ctx, { admin: 1n, feePayer: 1n }).catch((e) => e);
  expect(err).toBeInstanceOf(FundsError);
  expect(err.message).toContain(ctx.admin.address);
  expect(err.message).toContain(ctx.feePayer.address);
  expect(err.message).toContain('https://faucet.solana.com');
});

it('잔액이 충분하면 airdrop을 부르지 않음', async () => {
  let called = 0;
  const ctx: any = {
    admin: { address: 'A' }, feePayer: { address: 'F' },
    rpc: {
      getBalance: () => ({ send: async () => ({ value: 10n }) }),
      requestAirdrop: () => ({ send: async () => { called++; return 'sig'; } }),
    },
  };
  await ensureFunds(ctx, { admin: 5n, feePayer: 5n });
  expect(called).toBe(0);
});

import { ensureClusterFunds } from '../lib/setup';
const fundCtx = (start: bigint) => {
  let called = 0;
  let bal = start;
  const ctx: any = {
    admin: { address: 'AdminAddr' }, feePayer: { address: 'FeeAddr' },
    rpc: {
      getBalance: () => ({ send: async () => ({ value: bal }) }),
      requestAirdrop: () => ({ send: async () => { called++; bal = 100n * 1_000_000_000n; return 'sig'; } }),
    },
  };
  return { ctx, called: () => called };
};
describe('ensureClusterFunds', () => {
  it('devnet: 최소(1 SOL / 0.5 SOL) 이상이면 airdrop 없이 통과', async () => {
    const f = fundCtx(2_000_000_000n);
    await ensureClusterFunds(f.ctx, 'devnet');
    expect(f.called()).toBe(0);
  });
  it('devnet: 최소 미만이면 airdrop 없이 FundsError(주소와 faucet 안내)', async () => {
    const f = fundCtx(100n);
    const err = await ensureClusterFunds(f.ctx, 'devnet').catch((e) => e);
    expect(err).toBeInstanceOf(FundsError);
    expect(err.message).toContain('AdminAddr');
    expect(err.message).toContain('FeeAddr');
    expect(err.message).toContain('https://faucet.solana.com');
    expect(f.called()).toBe(0);
  });
  it('localnet: 기준(10 SOL) 미만이면 airdrop을 부름', async () => {
    const f = fundCtx(0n);
    await ensureClusterFunds(f.ctx, 'localnet');
    expect(f.called()).toBeGreaterThan(0);
  });
});
