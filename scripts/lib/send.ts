import {
  appendTransactionMessageInstructions,
  createTransactionMessage,
  createNoopSigner,
  getBase64EncodedWireTransaction,
  getBase64Encoder,
  getSignatureFromTransaction,
  getTransactionDecoder,
  partiallySignTransactionMessageWithSigners,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
  signTransaction,
  type Instruction,
  type KeyPairSigner,
  type Signature,
  type TransactionSigner,
} from '@solana/kit';
import { COMMITMENT, retryingRpc, waitForConfirmation, type WaitOpts, type WaitRpc } from '@ppr/chain';
import type { W0Ctx } from '../w0/types';

type Ctx = Pick<W0Ctx, 'rpc' | 'feePayer'> & Partial<Pick<W0Ctx, 'rpcSubscriptions'>>;

async function buildMessage(ctx: Ctx, ixs: Instruction[], feePayer: TransactionSigner) {
  const { value: latestBlockhash } = await retryingRpc(ctx.rpc).getLatestBlockhash({ commitment: COMMITMENT }).send();
  return pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(feePayer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(latestBlockhash, m),
    (m) => appendTransactionMessageInstructions(ixs, m),
  );
}

/** signers의 모든 주소는 명령 안에 서명자로 들어 있어야 함(서명은 명령 안의 서명자 객체가 함). 아니면 조용히 버리지 않고 오류 */
export function assertSignersInIxs(ixs: Instruction[], signers: TransactionSigner[]): void {
  const inIxs = new Set<string>();
  for (const ix of ixs) for (const a of ix.accounts ?? []) if ((a as { signer?: unknown }).signer) inIxs.add(a.address);
  const missing = signers.filter((s) => !inIxs.has(s.address)).map((s) => s.address);
  if (missing.length) throw new Error(`signers에 있는 주소가 명령 안에 서명자로 없음: ${missing.join(', ')}`);
}

/**
 * 수수료 납부자는 ctx.feePayer. 명령 안의 서명자와 signers가 함께 서명. confirmed까지 기다림.
 * 읽기·보내기의 429 다시 시도는 retryingRpc 한 겹(이미 감싼 rpc면 그대로), 확정 대기는 waitForConfirmation(블록해시 수명이 지나면 "거래 만료")
 */
export async function sendIx(ctx: Ctx, ixs: Instruction[], signers: TransactionSigner[] = [], opts: WaitOpts = {}): Promise<Signature> {
  assertSignersInIxs(ixs, signers);
  const msg = await buildMessage(ctx, ixs, ctx.feePayer);
  const tx = await signTransactionMessageWithSigners(msg);
  const signature = getSignatureFromTransaction(tx);
  const lastValid = (msg as unknown as { lifetimeConstraint: { lastValidBlockHeight: bigint } }).lifetimeConstraint.lastValidBlockHeight;
  const wire = getBase64EncodedWireTransaction(tx);
  await retryingRpc(ctx.rpc).sendTransaction(wire, { encoding: 'base64', preflightCommitment: COMMITMENT }).send();
  await waitForConfirmation(ctx.rpc as unknown as WaitRpc, signature, lastValid, opts);
  return signature;
}

const noops = new WeakMap<object, TransactionSigner>();
/** 서명 없이 주소만 가진 납부자. kit은 같은 주소에 같은 서명자 객체를 요구하므로 ctx마다 하나만 만들어 명령과 거래가 함께 씀 */
export function payerNoop(ctx: Pick<W0Ctx, 'feePayer'>): TransactionSigner {
  let s = noops.get(ctx);
  if (!s) noops.set(ctx, (s = createNoopSigner(ctx.feePayer.address)));
  return s;
}

/**
 * 중계 서버(API-01)의 흐름을 흉내 냄. 명령 안의 payer 자리에는 payerNoop(ctx)를 넣어 둘 것.
 * 1) 납부자=ctx.feePayer 주소로 메시지를 만들고 authority만 서명 2) base64로 바꿈 3) 다시 풀어 납부자 서명을 더함
 * 4) 보냄, confirmed까지 기다림
 */
export async function sendPartiallySigned(ctx: Ctx, ixs: Instruction[], authority: KeyPairSigner): Promise<Signature> {
  const msg = await buildMessage(ctx, ixs, payerNoop(ctx));
  const partial = await partiallySignTransactionMessageWithSigners(msg);
  const sigs = Object.entries(partial.signatures).filter(([, s]) => s !== null).map(([a]) => a);
  if (sigs.length !== 1 || sigs[0] !== authority.address) {
    throw new Error(`부분 서명에 authority만 있어야 함: ${sigs.join(',')}`);
  }
  const b64 = getBase64EncodedWireTransaction(partial);
  // --- 여기서부터 서버 쪽 ---
  const decoded = getTransactionDecoder().decode(getBase64Encoder().encode(b64));
  const full = await signTransaction([ctx.feePayer.keyPair], decoded);
  const wire = getBase64EncodedWireTransaction(full);
  const signature = getSignatureFromTransaction(full);
  const lastValid = (msg as unknown as { lifetimeConstraint: { lastValidBlockHeight: bigint } }).lifetimeConstraint.lastValidBlockHeight;
  await retryingRpc(ctx.rpc).sendTransaction(wire, { encoding: 'base64', preflightCommitment: COMMITMENT }).send();
  await waitForConfirmation(ctx.rpc as unknown as WaitRpc, signature, lastValid);
  return signature;
}
