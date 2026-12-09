/**
 * pnpm live:wind — 부산 앞바다 해상풍력 모의 자산을 공용 고객사(judge-holder@demo.ppr.test)의 자산으로 심음
 * (live-demo 브랜치, DECISIONS D-LIVE-15, 사용자 결정 2026-12-08). 몇 번을 돌려도 같은 결과(이미 있는 등록·문서는 건너뜀).
 * - 먼저 `pnpm live:holder -- shared <암호>`로 공용 고객사가 만들어져 있어야 함(열쇠 KEYS_DIR/shared-holder.json, 승인·등록됨). 이 스크립트는 열쇠를 만들지 않음
 * - 자산 등록·문서 12건은 화면과 같은 길(보유자 서명 → 중계 서버 API-01, 수수료는 서버의 수수료 지갑). 관리 열쇠는 쓰지 않음
 * - 체인에 가는 것: 자산 종류(6)·식별값 해시·문서 해시·문서 종류·순번뿐. 이름·지역·소개·기간 표시는 중계 서버에만
 * - 끝나면 증빙 꾸러미를 deploy/live/bundles/<자산>.zip에, 자산 주소를 deploy/live/wind-asset.json에 씀(모의 자동 응답이 이 자산 요청만 수락, lib/mock-reply.ts)
 * 필요: RPC_URL, RELAY_URL(시연 모드 중계 서버), KEYS_DIR(shared-holder.json이 있는 곳). 개발망에 보내므로 사람이 직접 돌린다(AGENTS.md)
 */
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { retryingRpc } from '@ppr/chain';
import { getRpc, RATE_LIMIT_RETRY, RPC_URL } from './lib/env';
import { defaultKeysDir, loadOrCreateKeyFile } from './lib/keys';
import { relayHttp } from './lib/relay-http';
import { clusterOf, type AddressesV2 } from './lib/setup';
import { loadAddresses } from './lib/seed-files';
import { seedAsset, type SeedOut } from './lib/seed-asset';
import { SHARED_HOLDER, WIND_ASSET } from './lib/seed-plan-v2';
import { estimateLamports, feePayerNoop, sol } from './lib/seed-v2';

const ROOT = join(import.meta.dirname, '..');
const log = (s: string) => console.log(s);

async function main() {
  const relayUrl = process.env.RELAY_URL;
  if (!relayUrl) throw new Error('RELAY_URL(시연 모드 중계 서버 주소)이 필요합니다.');
  const keyFile = join(defaultKeysDir(), 'shared-holder.json');
  if (!existsSync(keyFile)) throw new Error(`공용 고객사 열쇠가 없음: ${keyFile}. 먼저 pnpm live:holder -- shared <암호>`);
  const cluster = await clusterOf(RPC_URL);
  const rpc = retryingRpc(getRpc(), RATE_LIMIT_RETRY);
  const a = loadAddresses(cluster) as AddressesV2;
  if (!('schema' in a)) throw new Error(`addresses.${cluster}.json이 2판 모양이 아님. pnpm setup:chain을 먼저 돌릴 것`);
  const key = await loadOrCreateKeyFile(keyFile); // 있는 열쇠만 읽음(위에서 확인)
  const relay = relayHttp(relayUrl);
  const { token, account } = await relay.login(SHARED_HOLDER.email);
  if (account.role !== 'holder' || account.kyc !== 'approved' || account.signer !== key.address) {
    throw new Error(`${SHARED_HOLDER.email}: 승인되고 이 열쇠(${key.address})가 묶인 고객사 계정이 아님. pnpm live:holder -- shared를 먼저`);
  }
  log(`체인: ${cluster}. 공용 고객사 ${key.address}. 자산 1건·문서 ${WIND_ASSET.docs.length}건, 수수료 지갑 어림 ${sol(estimateLamports({ issuers: 0, assets: 1, records: WIND_ASSET.docs.length }))}(이미 있는 것은 건너뜀)`);
  const filesDir = join(ROOT, 'seed-files', cluster);
  mkdirSync(join(filesDir, 'bundles'), { recursive: true });
  const out: SeedOut = { version: 2, cluster, holders: [{ company: SHARED_HOLDER.company, email: SHARED_HOLDER.email, signer: key.address }], assets: [], records: [] };
  await seedAsset({ rpc, relay, token, key, payer: feePayerNoop(a.feePayer), a, p: WIND_ASSET, filesDir, out });
  const asset = out.assets[0]!.address;
  writeFileSync(join(filesDir, 'wind.json'), JSON.stringify(out, null, 2) + '\n');
  if (cluster === 'devnet') {
    mkdirSync(join(ROOT, 'deploy', 'live', 'bundles'), { recursive: true });
    copyFileSync(join(filesDir, 'bundles', `${asset}.zip`), join(ROOT, 'deploy', 'live', 'bundles', `${asset}.zip`));
    writeFileSync(join(ROOT, 'deploy', 'live', 'wind-asset.json'), JSON.stringify({ asset, name: WIND_ASSET.name }, null, 2) + '\n');
    log('deploy/live/bundles/와 deploy/live/wind-asset.json을 씀(커밋해서 Railway mock-holders가 읽게)');
  }
  log(`끝. ${WIND_ASSET.name}: ${asset}, 문서 ${out.records.length}건`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
