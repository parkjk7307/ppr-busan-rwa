/**
 * pnpm perf:detail [--count N] — 상세 화면 속도 시험의 자료 만들기(TC-N-03, REQ-N-07). 2판(문서 모델, ADR-0006)으로 옮김(2판 M3, D-M3-4).
 * 시험용 체인(localnet)에서만 돈다(개발망 주소면 거래 전에 멈춤). seed의 마지막 고객사(이미 2판 등록, keys/seed-localnet/)가
 * 모의 자산(MOCK-PERF-…) 하나를 새로 등록하고 문서 N건(기본 500)을 올린다. 문서 종류 10가지에 나눠 종류마다 순번 0부터 차례로
 * (같은 종류는 순번이 이어져야 해서 차례대로, 종류끼리는 동시 8). 기간이 없는 문서 모델이라 체인 시계를 옮기지 않는다.
 * 그 자산 주소를 .surfpool/perf-asset.txt에 쓴다. 비용은 납부자(fee-payer)가 냄(체인에 직접, 중계 서버 한도를 거치지 않음).
 * 시연 자산에는 기록을 더하지 않는다. 필요: pnpm setup:chain, pnpm seed(시험용 체인).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Address } from '@solana/kit';
import { docHash, idHash, newSalt } from '@ppr/core';
import { mapLimit } from '@ppr/chain';
import { asset2Pda, getRegisterAssetInstruction, issuer2Pda } from '@ppr/registry-client';
import { assertDeployedBuildMatches } from './lib/deployed-build';
import { COMMITMENT, getRpc, RPC_URL } from './lib/env';
import { defaultKeysDir, loadFeePayer, loadOrCreateKeyFile } from './lib/keys';
import { buildCreateRecordIxV2 } from './lib/records-v2';
import { loadAddresses } from './lib/seed-files';
import { mockDocFile, seedPlanV2 } from './lib/seed-plan-v2';
import { sendIx } from './lib/send';
import { clusterOf, type AddressesV2 } from './lib/setup';
import { sol } from './lib/seed-v2';

const CONCURRENCY = 8;
/** 문서 종류 10가지(@ppr/core DOC_TYPE 1~10)에 나눠 올림 */
const DOC_TYPES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
/** 기록 하나의 어림(SAS 기록 보증금 + 수수료, 넉넉하게)과 문서 카운터·자산 보증금 */
const PER_RECORD = 2_000_000n;
const FIXED = 50_000_000n;
export const PERF_ASSET_FILE = join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), '.surfpool', 'perf-asset.txt');
const ASSET_CATEGORY = 9;

async function main() {
  const i = process.argv.indexOf('--count');
  const count = i >= 0 ? Number(process.argv[i + 1]) : 500;
  if (!Number.isInteger(count) || count < 1 || count > 500) throw new Error('--count는 1~500의 정수');
  const cluster = await clusterOf(RPC_URL);
  if (cluster !== 'localnet') throw new Error(`perf:detail은 시험용 체인(localnet)에서만 돈다: ${cluster}. 거래를 보내기 전에 멈춤`);
  const rpc = getRpc();
  await assertDeployedBuildMatches({ rpc });
  const a = loadAddresses(cluster) as AddressesV2;
  if (!('schema' in a)) throw new Error('addresses.localnet.json이 2판 모양이 아님. pnpm setup:chain을 먼저 돌릴 것');
  const feePayer = await loadFeePayer();
  const plan = seedPlanV2();
  const holder = await loadOrCreateKeyFile(join(defaultKeysDir(), `seed-${cluster}`, `${plan.holders.at(-1)!.key}.json`));
  const ctx = { rpc, feePayer };

  const need = FIXED + BigInt(count) * PER_RECORD;
  const balance = (await rpc.getBalance(feePayer.address, { commitment: COMMITMENT }).send()).value;
  console.log(`납부자 잔액 ${sol(balance)}, 이번에 쓸 어림 ${sol(need)}(문서 ${count}건)`);
  if (balance < need) throw new Error('납부자 잔액이 모자라 자산을 만들지 않음(시험용 체인을 새로 띄우고 setup:chain부터)');

  const runId = Date.now();
  const hash = idHash(ASSET_CATEGORY, `MOCK-PERF-${runId}`);
  const asset = await asset2Pda(holder.address, hash);
  await sendIx(ctx, [getRegisterAssetInstruction({ holder, payer: feePayer, issuer: await issuer2Pda(holder.address), asset, assetType: ASSET_CATEGORY, idHash: hash })], [holder]);
  console.log(`모의 자산 등록: ${asset}`);

  // 종류마다 순번 0..k-1(차례대로), 종류끼리 동시
  const per = DOC_TYPES.map((d, k) => ({ docType: d, n: Math.floor(count / DOC_TYPES.length) + (k < count % DOC_TYPES.length ? 1 : 0) }));
  let done = 0;
  const t0 = Date.now();
  await mapLimit(per, CONCURRENCY, async ({ docType, n }) => {
    for (let seq = 0; seq < n; seq++) {
      const file = mockDocFile('모의 속도 시험 자산', `문서 ${docType}`, '', seq);
      const r = await buildCreateRecordIxV2({
        holder, payer: feePayer, asset: asset as Address, credential: a.credential, schema: a.schema, docType, seq, docHash: docHash(newSalt(), file),
      });
      await sendIx(ctx, [r.ix], [holder]);
      done++;
      if (done % 50 === 0) console.log(`  ${done}/${count}건 (${Math.round((Date.now() - t0) / 1000)}초)`);
    }
  });
  mkdirSync(dirname(PERF_ASSET_FILE), { recursive: true });
  writeFileSync(PERF_ASSET_FILE, `${asset}\n`);
  console.log(`끝: 문서 ${done}건 → ${PERF_ASSET_FILE}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
