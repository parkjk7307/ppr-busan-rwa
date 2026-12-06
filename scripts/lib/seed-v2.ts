/**
 * 2판 시연 자료 올리기의 부품(2판 M2). seed.ts·demo-upload.ts가 같이 씀.
 * - 보유자 거래(register_asset·create_record)는 화면과 같은 길: 보유자가 서명하고 납부자 자리는 비운 채 중계 서버 API-01로 보냄
 *   (서버의 B3 한도·기간 표시·새 문서 알림이 그대로 돎). 관리 열쇠 거래(register_issuer)는 관리 열쇠가 서명해 체인에 직접.
 * - 개발망: 첫 블록 해시로 확인(clusterOf), 잔액은 SOL로만 출력, airdrop·faucet 없음. 모자라면 아무것도 보내지 않고 멈춤.
 */
import {
  appendTransactionMessageInstructions, createNoopSigner, createTransactionMessage, getBase64EncodedWireTransaction, partiallySignTransactionMessageWithSigners,
  pipe, setTransactionMessageFeePayerSigner, setTransactionMessageLifetimeUsingBlockhash, type Address, type Instruction, type KeyPairSigner, type TransactionSigner,
} from '@solana/kit';
import { retryingRpc } from '@ppr/chain';
import { computeBudgetIxs, CU_LIMIT, type CuKind } from '../../apps/web/lib/compute-budget';
import { COMMITMENT, getRpc } from './env';

export type Rpc = ReturnType<typeof getRpc>;

/** 수수료 지갑 자리(noop). 명령의 payer와 거래의 납부자가 같은 객체여야 함(kit 규칙) */
export const feePayerNoop = (feePayer: Address): TransactionSigner => createNoopSigner(feePayer);

/** 보유자만 서명한 거래(base64). 맨 앞에 연산 설정 두 명령(화면 lib/tx.ts와 같은 한도) */
export async function holderTx(rpc: Rpc, payer: TransactionSigner, ixs: Instruction[], kind: CuKind): Promise<string> {
  const { value: bh } = await retryingRpc(rpc).getLatestBlockhash({ commitment: COMMITMENT }).send();
  const msg = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(payer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(bh, m),
    (m) => appendTransactionMessageInstructions([...computeBudgetIxs(CU_LIMIT[kind]), ...ixs], m),
  );
  return getBase64EncodedWireTransaction(await partiallySignTransactionMessageWithSigners(msg));
}

const SOL = 1_000_000_000;
export const sol = (lamports: bigint | number) => `${(Number(lamports) / SOL).toFixed(4)} SOL`;

/** 개발망 비용 어림(보증금 + 수수료, 넉넉하게): C4 측정값(첫 기록 1,511,525, 보유자 726,150, 자산 538,175)과 거래 수수료 10,000 */
export function estimateLamports(n: { issuers: number; assets: number; records: number }): bigint {
  return BigInt(n.issuers) * 736_150n + BigInt(n.assets) * 548_175n + BigInt(n.records) * 1_521_525n;
}

/** 중계 서버가 수수료 지갑 경고를 내는 잔액(apps/relay FEE_PAYER_LOW). 이 아래로 내려가게 하지 않음 */
export const FEE_PAYER_FLOOR = 500_000_000n;

/**
 * 잔액 확인(개발망·시험용 공통, airdrop 없음): 관리 열쇠·수수료 지갑 잔액을 SOL로 출력하고, 수수료 지갑이 어림 + 바닥보다 적거나
 * 관리 열쇠가 0.05 SOL(등록 거래 수수료 여유)보다 적으면 Error(아무것도 보내기 전)
 */
export async function checkBalances(rpc: Rpc, who: { admin: Address; feePayer: Address }, need: bigint, log: (s: string) => void): Promise<void> {
  const bal = async (a: Address) => (await retryingRpc(rpc).getBalance(a, { commitment: COMMITMENT }).send()).value;
  const [admin, fee] = await Promise.all([bal(who.admin), bal(who.feePayer)]);
  log(`잔액: 관리 열쇠 ${sol(admin)}, 수수료 지갑 ${sol(fee)}. 이번에 쓸 어림 ${sol(need)}`);
  const problems: string[] = [];
  if (fee < need + FEE_PAYER_FLOOR) problems.push(`수수료 지갑이 모자람(필요 ${sol(need + FEE_PAYER_FLOOR)}, 있음 ${sol(fee)})`);
  if (admin < 50_000_000n) problems.push(`관리 열쇠가 모자람(필요 0.0500 SOL, 있음 ${sol(admin)})`);
  if (problems.length) throw new Error(`잔액이 모자라 멈춤(아무것도 보내지 않음): ${problems.join('; ')}`);
}

export type Signer = KeyPairSigner;
