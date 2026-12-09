/**
 * pnpm live:approve [-- --yes]   라이브 데모(live-demo 브랜치, deploy/live/README.md) 심사 기간의 가입 승인 도움 스크립트.
 * - 중계 서버(RELAY_URL)의 가입 검토 대기 목록을 보이고, --yes면 모두 승인한다. 운영자 세션은 관리 열쇠 지갑으로 받음(seed와 같음).
 * - 증권사: 서버에서 승인만(체인 거래 없음).
 * - 고객사: 승인 → 관리 열쇠가 register_issuer(이름 지문 = issuerNameHash(소금, 회사명), 납부자 fee-payer) → 중계 서버에 {이름, 소금}. seed와 같은 길.
 *   개발망에 거래를 보내므로 사람이 직접 돌린다(AGENTS.md: AI는 개발망에 보내지 않음).
 * - 열쇠는 KEYS_DIR의 admin.json·fee-payer.json. 열쇠 바이트는 출력하지 않는다.
 */
import { fromHex, issuerNameHash } from '@ppr/core';
import { config2Pda, fetchMaybeIssuerV2, getRegisterIssuerInstruction, issuer2Pda } from '@ppr/registry-client';
import { retryingRpc } from '@ppr/chain';
import type { Address } from '@solana/kit';
import { COMMITMENT, getRpc, RATE_LIMIT_RETRY } from './lib/env';
import { loadFeePayer, loadSigner } from './lib/keys';
import { adminToken } from './lib/push-names';
import { relayHttp } from './lib/relay-http';
import { sendIx } from './lib/send';

const relayUrl = process.env.RELAY_URL;
if (!relayUrl) throw new Error('RELAY_URL(라이브 중계 서버 주소)이 필요합니다.');
const yes = process.argv.includes('--yes');
const admin = await loadSigner('admin');
const feePayer = await loadFeePayer();
const relay = relayHttp(relayUrl);
const wallet = await adminToken({ relayUrl, admin });
if ('skipped' in wallet) throw new Error(`관리 열쇠 본인 확인 실패: ${wallet.skipped}`);
const op = await relay.operatorByAdminWallet(wallet.token);
const pending = (await relay.adminKyc(op.token)).filter((r) => r.kyc === 'pending');
const label = (r: { role: string | null }) => (r.role === 'holder' ? '고객사' : r.role === 'firm' ? '증권사' : String(r.role));
console.log(`가입 검토 대기 ${pending.length}건`);
for (const r of pending) console.log(`  ${label(r)}\t${r.company ?? ''}\t${r.email}${r.role === 'holder' && !r.signer ? '\t(서명 열쇠 아직 없음: 건너뜀)' : ''}`);
if (!yes) {
  if (pending.length > 0) console.log('승인하려면: pnpm live:approve -- --yes');
  process.exit(0);
}
const rpc = retryingRpc(getRpc(), RATE_LIMIT_RETRY);
for (const r of pending) {
  if (r.role === 'holder' && !r.signer) continue;
  const res = await relay.approve(op.token, r.id);
  if (r.role !== 'holder') { console.log(`승인함: 증권사 ${r.company ?? ''} ${r.email}`); continue; }
  const reg = res.registration ?? (await relay.adminKyc(op.token)).find((x) => x.id === r.id)?.registration;
  if (!reg) throw new Error(`${r.email}: 승인 뒤 이름 소금이 없음`);
  const signer = reg.signer as Address;
  const issuer = await issuer2Pda(signer);
  if (!(await fetchMaybeIssuerV2(rpc, issuer, { commitment: COMMITMENT })).exists) {
    await sendIx({ rpc, feePayer }, [getRegisterIssuerInstruction({
      admin, payer: feePayer, config: await config2Pda(), issuer, signer, nameHash: issuerNameHash(fromHex(reg.salt), (r.company ?? '').trim()),
    })], [admin]);
  }
  await relay.putIssuer(wallet.token, { pubkey: signer, name: (r.company ?? '').trim(), salt: reg.salt });
  console.log(`승인·등록함: 고객사 ${r.company ?? ''} ${r.email} (${signer})`);
}
