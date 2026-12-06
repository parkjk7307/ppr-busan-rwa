/** pnpm setup:chain — 발급 권한·양식·설정을 만들고 addresses.<cluster>.json(공개 주소만, 수수료 지갑 공개키 포함)을 저장소 루트에 씀. 수수료 지갑 열쇠는 FEE_PAYER_KEY_FILE 또는 keys/fee-payer.json */
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getRpc, getRpcSubscriptions, RATE_LIMIT_RETRY, RPC_URL } from './lib/env';
import { retryingRpc } from '@ppr/chain';
import { loadFeePayer, loadSigner } from './lib/keys';
import { payerNoop, sendIx, sendPartiallySigned } from './lib/send';
import { clusterOf, ensureClusterFunds, setupChain, toAddresses } from './lib/setup';
import type { W0Ctx } from './w0/types';

async function main() {
  const cluster = await clusterOf(RPC_URL);
  const base = {
    rpc: retryingRpc(getRpc(), RATE_LIMIT_RETRY),
    rpcSubscriptions: getRpcSubscriptions(),
    admin: await loadSigner('admin'),
    feePayer: await loadFeePayer(),
    holders: [await loadSigner('holder-1'), await loadSigner('holder-2'), await loadSigner('holder-3')],
    runId: 0,
    notes: [],
  } as W0Ctx;
  await ensureClusterFunds(base, cluster);
  const r = await setupChain({
    rpc: base.rpc,
    admin: base.admin,
    feePayer: base.feePayer,
    payerNoop: payerNoop(base),
    sendIx: (ixs, signers = []) => sendIx(base, ixs, signers),
    sendPartiallySigned: (ixs, authority) => sendPartiallySigned(base, ixs, authority),
  });
  const out = toAddresses(cluster, r, base.feePayer.address);
  const file = join(dirname(fileURLToPath(import.meta.url)), '..', `addresses.${cluster}.json`);
  writeFileSync(file, JSON.stringify(out, null, 2) + '\n');
  console.log(JSON.stringify(out, null, 2));
  console.log(`저장: ${file}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
