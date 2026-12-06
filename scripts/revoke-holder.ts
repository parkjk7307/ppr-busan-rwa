/**
 * pnpm holder:revoke -- <보유자 서명 열쇠 주소> [사유 1|2|3]   (2판 M2)
 * 관리 열쇠(keys/admin.json)로 2판 revoke_issuer 하나를 보냄(납부자 fee-payer). 해지한 보유자의 자산은 둘러보기 목록에서 빠지고(listedInMarket),
 * 주소로 연 자산 화면에는 해지 사실이 남음. 기록은 지워지지 않음.
 * - 체인은 첫 블록 해시로 확인(clusterOf: localnet 또는 devnet만). 잔액은 SOL로만 출력, airdrop 없음.
 * - 이미 해지됐으면 보내지 않고 그 사실만 출력. IssuerV2가 없으면 멈춤.
 */
import { isAddress, type Address } from '@solana/kit';
import { retryingRpc } from '@ppr/chain';
import { config2Pda, fetchMaybeIssuerV2, getRevokeIssuerInstruction, issuer2Pda } from '@ppr/registry-client';
import { COMMITMENT, RATE_LIMIT_RETRY, RPC_URL, getRpc } from './lib/env';
import { loadFeePayer, loadSigner } from './lib/keys';
import { sendIx } from './lib/send';
import { clusterOf } from './lib/setup';
import { sol } from './lib/seed-v2';

async function main() {
  const [signer, reasonArg] = process.argv.slice(2).filter((x) => x !== '--');
  if (!signer || !isAddress(signer)) throw new Error('사용법: pnpm holder:revoke -- <보유자 서명 열쇠 주소> [사유 1|2|3]');
  const reason = Number(reasonArg ?? '3');
  if (![1, 2, 3].includes(reason)) throw new Error('사유는 1(계약 끝남), 2(열쇠 유출), 3(그 밖) 가운데 하나');
  const cluster = await clusterOf(RPC_URL);
  const rpc = retryingRpc(getRpc(), RATE_LIMIT_RETRY);
  const admin = await loadSigner('admin');
  const feePayer = await loadFeePayer();
  const bal = async (a: Address) => (await rpc.getBalance(a, { commitment: COMMITMENT }).send()).value;
  console.log(`체인 ${cluster}. 잔액: 관리 열쇠 ${sol(await bal(admin.address))}, 수수료 지갑 ${sol(await bal(feePayer.address))}`);
  const issuer = await issuer2Pda(signer as Address);
  const acc = await fetchMaybeIssuerV2(rpc, issuer, { commitment: COMMITMENT });
  if (!acc.exists) throw new Error(`2판 보유자 계정이 없음(${signer})`);
  if (acc.data.revokedAt !== 0n) {
    console.log(`이미 해지됨(${signer}, 사유 ${acc.data.revokeReason}). 보내지 않음`);
    return;
  }
  const sig = await sendIx({ rpc, feePayer }, [getRevokeIssuerInstruction({ admin, config: await config2Pda(), issuer, reason })], [admin]);
  const after = await fetchMaybeIssuerV2(rpc, issuer, { commitment: COMMITMENT });
  console.log(`해지함: ${signer} 사유 ${reason}, 처리 번호 ${sig}, 해지 시각(체인) ${after.exists ? after.data.revokedAt : '?'}`);
  console.log(`끝 잔액: 관리 열쇠 ${sol(await bal(admin.address))}, 수수료 지갑 ${sol(await bal(feePayer.address))}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
