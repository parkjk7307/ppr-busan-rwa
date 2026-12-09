/**
 * 라이브 데모(live-demo 브랜치, deploy/live/README.md) 고객사 열쇠 도움 스크립트. 열쇠 바이트와 암호는 출력하지 않는다.
 *
 * pnpm live:holder -- backup <seed 열쇠 이름> <암호>
 *   seed가 만든 고객사 열쇠(KEYS_DIR/seed-<cluster>/<이름>.json, 예: seed-holder-01)를 화면의 백업 파일로 잠가 KEYS_DIR/backup/에 씀.
 *   그 고객사 이메일(seed-holder-01@demo.ppr.test)로 로그인 → "이 기기에는 열쇠가 없어요" → 백업 불러오기. 체인·서버에 아무것도 보내지 않음.
 *
 * pnpm live:holder -- shared <암호>
 *   심사위원용 공용 고객사 계정(judge-holder@demo.ppr.test, "모의 심사 고객사")을 만듦: 열쇠(KEYS_DIR/shared-holder.json) → 로그인·가입 검토·열쇠 묶기
 *   → 관리 열쇠로 승인 → register_issuer(개발망 거래, 수수료 fee-payer) → 이름·소금. 그 열쇠의 백업 파일을 apps/web/public/samples/judge-holder-key.json에 씀.
 *   여러 번 돌려도 이미 된 것은 건너뜀. 개발망에 보내므로 사람이 직접 돌린다(AGENTS.md).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Address } from '@solana/kit';
import { fromHex, issuerNameHash } from '@ppr/core';
import { config2Pda, fetchMaybeIssuerV2, getRegisterIssuerInstruction, issuer2Pda } from '@ppr/registry-client';
import { retryingRpc } from '@ppr/chain';
import { COMMITMENT, getRpc, RATE_LIMIT_RETRY, RPC_URL } from './lib/env';
import { defaultKeysDir, loadFeePayer, loadOrCreateKeyFile, loadSigner } from './lib/keys';
import { adminToken } from './lib/push-names';
import { relayHttp } from './lib/relay-http';
import { sendIx } from './lib/send';
import { clusterOf } from './lib/setup';
import { backupFromKeyBytes } from './lib/key-backup';

const ROOT = join(import.meta.dirname, '..');
const SHARED = { email: 'judge-holder@demo.ppr.test', company: '모의 심사 고객사' };
const [mode, a1, a2] = process.argv.slice(2).filter((x) => x !== '--');
const keyBytesOf = (file: string) => Uint8Array.from(JSON.parse(readFileSync(file, 'utf8')) as number[]);
const writeBackup = async (keyFile: string, password: string, out: string) => {
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, await backupFromKeyBytes(keyBytesOf(keyFile), password) + '\n');
  console.log(`백업 파일: ${out}`);
};

if (mode === 'backup') {
  if (!a1 || !a2) throw new Error('사용: pnpm live:holder -- backup <seed 열쇠 이름(예: seed-holder-01)> <암호>');
  const cluster = await clusterOf(RPC_URL);
  const keyFile = join(defaultKeysDir(), `seed-${cluster}`, `${a1}.json`);
  if (!existsSync(keyFile)) throw new Error(`열쇠 파일이 없음: ${keyFile}`);
  const signer = await loadOrCreateKeyFile(keyFile);
  console.log(`고객사 열쇠 ${a1}: ${signer.address} (이메일 ${a1}@demo.ppr.test)`);
  await writeBackup(keyFile, a2, join(defaultKeysDir(), 'backup', `${a1}-${signer.address.slice(0, 4)}.json`));
} else if (mode === 'shared') {
  if (!a1) throw new Error('사용: pnpm live:holder -- shared <암호>');
  const relayUrl = process.env.RELAY_URL;
  if (!relayUrl) throw new Error('RELAY_URL(라이브 중계 서버 주소)이 필요합니다.');
  const keyFile = join(defaultKeysDir(), 'shared-holder.json');
  const key = await loadOrCreateKeyFile(keyFile);
  const relay = relayHttp(relayUrl);
  const admin = await loadSigner('admin');
  const feePayer = await loadFeePayer();
  const wallet = await adminToken({ relayUrl, admin });
  if ('skipped' in wallet) throw new Error(`관리 열쇠 본인 확인 실패: ${wallet.skipped}`);
  const op = await relay.operatorByAdminWallet(wallet.token);
  const { token, account } = await relay.login(SHARED.email);
  let acc = account;
  if (acc.kyc === 'none') acc = await relay.kyc(token, { role: 'holder', company: SHARED.company, bizNo: '0000000000', contact: '모의 담당자', title: '모의 팀장' });
  if (acc.kyc !== 'approved' && acc.signer !== key.address) acc = await relay.bindKey(token, acc.id, key);
  if (acc.kyc !== 'approved') { await relay.approve(op.token, acc.id); acc = await relay.me(token); }
  if (acc.signer !== key.address) throw new Error(`공용 고객사 계정의 열쇠(${acc.signer})가 ${keyFile}의 열쇠(${key.address})와 다름`);
  const reg = (await relay.adminKyc(op.token)).find((r) => r.id === acc.id)?.registration;
  if (!reg) throw new Error('승인 뒤 이름 소금이 없음');
  const rpc = retryingRpc(getRpc(), RATE_LIMIT_RETRY);
  const issuer = await issuer2Pda(key.address);
  if (!(await fetchMaybeIssuerV2(rpc, issuer, { commitment: COMMITMENT })).exists) {
    await sendIx({ rpc, feePayer }, [getRegisterIssuerInstruction({
      admin, payer: feePayer, config: await config2Pda(), issuer, signer: key.address as Address, nameHash: issuerNameHash(fromHex(reg.salt), SHARED.company),
    })], [admin]);
    console.log(`공용 고객사 등록함: ${key.address}`);
  } else console.log(`공용 고객사 이미 등록됨: ${key.address}`);
  await relay.putIssuer(wallet.token, { pubkey: key.address, name: SHARED.company, salt: reg.salt });
  await writeBackup(keyFile, a1, join(ROOT, 'apps', 'web', 'public', 'samples', 'judge-holder-key.json'));
  console.log(`심사위원 안내: ${SHARED.email}로 로그인 → 백업 불러오기(/samples/judge-holder-key.json, 암호)`);
} else {
  throw new Error('사용: pnpm live:holder -- backup <seed 열쇠 이름> <암호>  |  pnpm live:holder -- shared <암호>');
}
