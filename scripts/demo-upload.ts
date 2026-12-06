/**
 * pnpm demo:upload [--scene2] — 2판 시연(2판 M2): seed의 첫 고객사(모의 증류소 A사)가 그 자산에 "점검·보관 보고서" 새 판을 하나 올림.
 * 화면과 같은 길(보유자 서명 → 중계 서버 API-01, 기간 표시 = 이번 달). 저장·연락한 증권사에게 새 문서 알림이 감.
 * --scene2: 거부되는 모습을 한 줄씩 보임(같은 순번 다시, 등록되지 않은 열쇠, 다른 고객사의 열쇠). 거부는 보내기 전 서버 검사나 체인에서 남.
 * 필요: pnpm seed를 먼저(seed.<cluster>.json, keys/seed-<cluster>/), 중계 서버(RELAY_URL). 개발망은 배포 빌드 확인 + 첫 블록 해시 확인.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { generateKeyPairSigner, type Address, type KeyPairSigner } from '@solana/kit';
import { docHash, formatKst, newSalt, toHex } from '@ppr/core';
import { retryingRpc } from '@ppr/chain';
import { assertDeployedBuildMatches } from './lib/deployed-build';
import { getRpc, RATE_LIMIT_RETRY, RPC_URL } from './lib/env';
import { defaultKeysDir, loadOrCreateKeyFile } from './lib/keys';
import { clusterOf, type AddressesV2 } from './lib/setup';
import { loadAddresses, seedPath } from './lib/seed-files';
import { RelayHttpError, relayHttp } from './lib/relay-http';
import { buildCreateRecordIxV2, nextSeq } from './lib/records-v2';
import { mockDocFile, seedPlanV2 } from './lib/seed-plan-v2';
import { feePayerNoop, holderTx } from './lib/seed-v2';

const INSPECTION = 4;
const ROOT = join(import.meta.dirname, '..');

async function main() {
  const cluster = await clusterOf(RPC_URL);
  const rpc = retryingRpc(getRpc(), RATE_LIMIT_RETRY);
  await assertDeployedBuildMatches({ rpc });
  const a = loadAddresses(cluster) as AddressesV2;
  const seed = JSON.parse(readFileSync(seedPath(cluster), 'utf8')) as { version?: number; assets: { address: string; holder: string; name: string }[] };
  if (seed.version !== 2 || !seed.assets[0]) throw new Error(`seed.${cluster}.json이 2판 자료가 아님. 먼저 pnpm seed를 돌릴 것`);
  const plan = seedPlanV2();
  const keyDir = join(defaultKeysDir(), `seed-${cluster}`);
  const holder = await loadOrCreateKeyFile(join(keyDir, `${plan.holders[0]!.key}.json`));
  const asset = seed.assets.find((x) => x.holder === holder.address);
  if (!asset) throw new Error('seed 자료에 첫 고객사의 자산이 없음');
  const relay = relayHttp(process.env.RELAY_URL ?? 'http://127.0.0.1:8787');
  const p = feePayerNoop(a.feePayer);

  const send = async (key: KeyPairSigner, seq: number, period: string) => {
    const file = mockDocFile(asset.name, '점검·보관 보고서', period, seq);
    const salt = newSalt();
    const dh = docHash(salt, file);
    const r = await buildCreateRecordIxV2({ holder: key, payer: p, asset: asset.address as Address, credential: a.credential, schema: a.schema, docType: INSPECTION, seq, docHash: dh });
    return { r, salt, file, sig: await relay.relay(await holderTx(rpc, p, [r.ix], 'createRecord'), period) };
  };
  const period = formatKst(Math.floor(Date.now() / 1000)).slice(0, 7);
  const seq = await nextSeq(rpc, asset.address as Address, INSPECTION);

  if (!process.argv.includes('--scene2')) {
    const out = await send(holder, seq, period);
    writeFileSync(join(ROOT, 'seed-files', cluster, `${out.r.attestation}.json`), JSON.stringify({ salt: toHex(out.salt), fileName: `보관_보고서_${period}.pdf`, fileBase64: Buffer.from(out.file).toString('base64') }) + '\n');
    console.log(`올림: ${asset.name} 점검·보관 보고서 ${period}(이 문서의 ${seq + 1}번째) → 기록 ${out.r.attestation}`);
    return;
  }
  const tryLine = async (what: string, fn: () => Promise<unknown>) => {
    try {
      await fn();
      console.log(`시도: ${what} / 결과: 받아들여짐(예상과 다름)`);
    } catch (e) {
      const code = e instanceof RelayHttpError ? e.code : (e as Error).message;
      console.log(`시도: ${what} / 결과: 거부됨 / 까닭: ${code}`);
    }
  };
  if (seq === 0) await send(holder, 0, period);
  const last = Math.max(0, (await nextSeq(rpc, asset.address as Address, INSPECTION)) - 1);
  await tryLine(`같은 순번 ${last}을 다른 파일로 다시 올림`, () => send(holder, last, period));
  const stranger = await generateKeyPairSigner();
  await tryLine(`등록되지 않은 열쇠(${stranger.address.slice(0, 4)}…)로 이 자산에 올림`, () => send(stranger, last + 1, period));
  const other = await loadOrCreateKeyFile(join(keyDir, `${plan.holders[1]!.key}.json`));
  await tryLine('다른 고객사의 열쇠로 이 자산에 올림', () => send(other, last + 1, period));
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
