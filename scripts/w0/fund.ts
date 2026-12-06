import { COMMITMENT } from '../lib/env';
import type { W0Ctx } from './types';

export class FundsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FundsError';
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function top(ctx: W0Ctx, who: 'admin' | 'feePayer', need: bigint, failed: string[], airdrop: boolean) {
  const addr = ctx[who].address;
  const bal = async () => (await ctx.rpc.getBalance(addr as never, { commitment: COMMITMENT }).send()).value as bigint;
  const have = await bal();
  if (have >= need) return;
  if (!airdrop) {
    failed.push(`${who} ${addr}: 잔액 ${have} lamports < 최소 ${need}`);
    return;
  }
  try {
    await ctx.rpc.requestAirdrop(addr as never, (need * 2n) as never, { commitment: COMMITMENT } as never).send();
    for (let i = 0; i < 30; i++) {
      if ((await bal()) >= need) return;
      await sleep(500);
    }
    failed.push(`${who} ${addr}: airdrop 후에도 잔액 부족`);
  } catch (e) {
    failed.push(`${who} ${addr}: airdrop 실패(${(e as Error).message})`);
  }
}

/** 모자라면 airdrop을 시도. 실패하면 두 주소와 faucet 안내를 담은 FundsError */
export async function ensureFunds(ctx: W0Ctx, needs: { admin: bigint; feePayer: bigint }, opts: { airdrop?: boolean } = {}): Promise<void> {
  const airdrop = opts.airdrop ?? true;
  const failed: string[] = [];
  await top(ctx, 'admin', needs.admin, failed, airdrop);
  await top(ctx, 'feePayer', needs.feePayer, failed, airdrop);
  if (failed.length === 0) return;
  throw new FundsError(
    [
      airdrop ? 'SOL이 모자라고 airdrop도 되지 않았습니다.' : 'SOL이 최소 잔액보다 적습니다(개발망에서는 airdrop을 부르지 않습니다).',
      ...failed.map((f) => `- ${f}`),
      `관리 열쇠(admin): ${ctx.admin.address}  (필요 ${needs.admin} lamports)`,
      `수수료 열쇠(fee-payer): ${ctx.feePayer.address}  (필요 ${needs.feePayer} lamports)`,
      '두 주소에 https://faucet.solana.com 에서 devnet SOL을 받은 뒤 다시 실행하세요.',
    ].join('\n'),
  );
}
