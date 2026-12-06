/**
 * 체인에 쓰는 거래 만들기와 보내기(계획 "보유자 거래", 7-1번 9.2절, 8.3절 API-01, S-05).
 * - 보유자 거래: 납부자 = 주소표의 feePayer(createNoopSigner). 명령의 payer 자리에도 같은 noop 서명자 객체를 넣는다.
 *   보유자는 지갑의 signTransaction으로 서명하고, 돌려받은 거래는 메시지 바이트가 같고 보유자 서명만 채워져 있어야 한다(assertOnlyHolderSigned).
 *   아니면 보내지 않는다. 그다음 POST /api/relay(sendViaRelay). 서버는 납부자 서명만 더한다.
 * - 운영자 거래(register_issuer, revoke_issuer): 관리 열쇠 지갑이 납부자이자 유일한 서명자이고 체인에 직접 보낸다(sendDirect, P3-07).
 * - 연산 설정(ComputeBudget) 두 명령을 맨 앞에 넣는다(한도 = 측정 연산량 × 1.5 올림, 우선 수수료 상수, lib/compute-budget.ts, Task C3).
 *   거래 판은 0(주소 조회 표 없음).
 * - 직접 보내는 거래(sendDirect)는 확정 전 같은 바이트를 2초마다 다시 보낸다(다시 서명하지 않음, 설계서 5.6절).
 * - 블록해시가 만료되면(BLOCKHASH_EXPIRED) 거래를 새로 만들어 다시 서명받는다(PF-14): buildAndSendViaRelay는 부를 때마다 새로 만든다.
 *   같은 고유 번호라 같은 기록이 두 번 올라가지 않는다.
 * 계산식(고유 번호, 이름 지문)은 @ppr/core의 함수만 쓴다.
 */
import {
  appendTransactionMessageInstructions,
  compileTransaction,
  createNoopSigner,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  getPublicKeyFromAddress,
  getSignatureFromTransaction,
  isSolanaError,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  SOLANA_ERROR__INSTRUCTION_ERROR__CUSTOM,
  SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE,
  SOLANA_ERROR__TRANSACTION_ERROR__BLOCKHASH_NOT_FOUND,
  verifySignature,
  type Address,
  type Blockhash,
  type Instruction,
  type SignatureBytes,
  type Transaction,
  type TransactionSigner,
} from '@solana/kit';
import { SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS } from 'sas-lib';
import { MAX_CORRECTION, nameHash } from '@ppr/core';
import { BlockhashExpiredError, TransactionFailedError, waitForConfirmation, type WaitOpts, type WaitRpc } from '@ppr/chain';
import {
  getCreateRecordInstruction,
  getRegisterIssuerInstruction,
  getRevokeIssuerInstruction,
  issuerPda,
  recordTimePda,
} from '@ppr/registry-client/v1';
import {
  asset2Pda, attesterPda, config2Pda, docCounterPda, getCreateRecordInstruction as getCreateRecordV2Instruction,
  getRegisterAssetInstruction as getRegisterAssetV2Instruction, getRegisterIssuerInstruction as getRegisterIssuerV2Instruction, issuer2Pda,
  getRevokeIssuerInstruction as getRevokeIssuerV2Instruction,
} from '@ppr/registry-client';
import { ApiError, ServerUnreachableError, type RelayClient } from './api';
import { CU_LIMIT, RESEND_MS, computeBudgetIxs, type CuKind } from './compute-budget';
import type { WebAddresses } from './config';
import { COPY, t } from './copy';
import { chainErrorText } from './errors';
import { shortAddr } from './format';
import { attestationFromNonce, recordAddress, recordAddressV2, recordNonceOf, recordNonceOfV2 } from './record-address';
import type { WalletPort } from './wallet';
import { WalletChangedTxError, WalletRejectedError } from './wallet-errors';

export { WalletChangedTxError, WalletRejectedError };

const COMMITMENT = 'confirmed' as const;

type BlockhashRpc = {
  getLatestBlockhash(cfg: { commitment: typeof COMMITMENT }): {
    send(): Promise<{ value: { blockhash: Blockhash; lastValidBlockHeight: bigint } }>;
  };
};
export type TxCtx = { rpc: BlockhashRpc; addresses: WebAddresses };
export type BuiltTx = { transaction: Transaction; lastValidBlockHeight: bigint };
export type TxStage = 'awaitingSignature' | 'sent' | 'confirmed' | 'failed';
/** 단계가 바뀔 때. 실패면 text = 화면 글, signature = 이미 보냈을 수 있는 거래의 전체 번호(화면이 복사·탐색기로 보임, M-2) */
export type OnStage = (s: TxStage, text?: string, signature?: string) => void;

/** 서명이 하나도 채워지지 않은 거래(서명 자리는 모두 비어 있음). 블록해시는 confirmed로 새로 읽음. 맨 앞에 연산 설정 둘(cu = 명령 종류) */
async function compile(ctx: TxCtx, feePayer: TransactionSigner, ixs: Instruction[], cu: CuKind): Promise<BuiltTx> {
  const { value } = await ctx.rpc.getLatestBlockhash({ commitment: COMMITMENT }).send();
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(feePayer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(value, m),
    (m) => appendTransactionMessageInstructions([...computeBudgetIxs(CU_LIMIT[cu] * ixs.length), ...ixs], m),
  );
  return { transaction: compileTransaction(message), lastValidBlockHeight: value.lastValidBlockHeight };
}

// ---- 만들기 ----

/**
 * 2판 register_asset 하나(내 자산의 자산 등록, 2판 M1). 납부자·payer = 수수료 지갑(noop), 보유자가 서명.
 * issuer = ["issuer2", holder](등록된 보유자만, 6017), asset = ["asset2", holder, id_hash]. 식별값은 id_hash(32바이트)로만 들어감
 */
export async function buildRegisterAssetTxV2(
  ctx: TxCtx, p: { holder: Address; assetType: number; idHash: Uint8Array },
): Promise<BuiltTx & { asset: Address }> {
  const a = ctx.addresses;
  const feePayer = createNoopSigner(a.feePayer);
  const asset = await asset2Pda(p.holder, p.idHash, a.program);
  const ix = getRegisterAssetV2Instruction(
    { holder: createNoopSigner(p.holder), payer: feePayer, issuer: await issuer2Pda(p.holder, a.program), asset, assetType: p.assetType, idHash: p.idHash },
    { programAddress: a.program },
  );
  return { ...(await compile(ctx, feePayer, [ix], 'registerAsset')), asset };
}

/**
 * 2판 create_record 하나(문서 올리기, 2판 M1, ADR-0006). 기록 주소와 고유 번호를 함께 돌려줌.
 * - 원본: correction 0, reason 0, 양식 = 주소표 schema(config2.schema). seq는 문서 카운터의 next_seq(부르는 쪽이 읽음, 다르면 체인이 6016)
 * - 정정: correction 1~255, reason 1~3, 양식 = 그 원본 기록의 양식(p.schema), 앞 기록 = 같은 양식의 정정 순번 − 1(D-C1-5)
 * 짝이 맞지 않으면 만들지 않고 RangeError
 */
export async function buildRecordTxV2(
  ctx: TxCtx,
  p: {
    holder: Address; asset: Address; docType: number; seq: number; docHash: Uint8Array;
    correction?: number; reason?: 0 | 1 | 2 | 3; schema?: Address;
  },
): Promise<BuiltTx & { attestation: Address; nonce: Uint8Array; schema: Address }> {
  const a = ctx.addresses;
  const correction = p.correction ?? 0;
  const reason = p.reason ?? 0;
  if (!Number.isInteger(correction) || correction < 0 || correction > MAX_CORRECTION) throw new RangeError(`정정 순번 ${correction}은 0~${MAX_CORRECTION}가 아님`);
  if (!Number.isInteger(reason) || reason < 0 || reason > 3 || (correction === 0) !== (reason === 0)) {
    throw new RangeError(`정정 순번 ${correction}과 사유 ${reason}의 짝이 맞지 않음`);
  }
  if (!Number.isInteger(p.docType) || p.docType < 0 || p.docType > 0xffff) throw new RangeError(`문서 종류 ${p.docType}이 0~65535가 아님`);
  if (!Number.isInteger(p.seq) || p.seq < 0 || p.seq > 0xffffffff) throw new RangeError(`순번 ${p.seq}이 u32가 아님`);
  const schema = correction > 0 ? p.schema ?? a.schema : a.schema;
  const at = { asset: p.asset, holder: p.holder, docType: p.docType, seq: p.seq, schema };
  const nonce = recordNonceOfV2({ ...at, correction });
  const attestation = await recordAddressV2(a, { ...at, correction });
  const previousAttestation = correction > 0 ? await recordAddressV2(a, { ...at, correction: correction - 1 }) : undefined;
  const feePayer = createNoopSigner(a.feePayer);
  const ix = getCreateRecordV2Instruction(
    {
      holder: createNoopSigner(p.holder),
      payer: feePayer,
      config: await config2Pda(a.program),
      issuer: await issuer2Pda(p.holder, a.program),
      asset: p.asset,
      docCounter: await docCounterPda(p.asset, p.docType, a.program),
      attester: await attesterPda(a.program),
      credential: a.credential,
      schema,
      attestation,
      sasProgram: SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS,
      previousAttestation,
      docType: p.docType,
      seq: p.seq,
      correction,
      docHash: p.docHash,
      reason,
    },
    { programAddress: a.program },
  );
  return { ...(await compile(ctx, feePayer, [ix], 'createRecord')), attestation, nonce, schema };
}

/**
 * @deprecated 1판 create_record. 화면은 쓰지 않음(tx.test의 거래 검사 시험만 씀, 최종 검토 Minor 10: test/v1-guard.test.ts가 막음). 2판은 buildRecordTxV2.
 * create_record 하나(SCR-05). 기록 주소와 고유 번호를 함께 돌려줌.
 * - 원래 기록: correction 0(기본), reason 0(기본). 앞 기록 자리는 비움(생성된 클라이언트가 프로그램 주소로 채움)
 * - 정정 기록(ADR-0002): correction 1~255, reason 1~3. 앞 기록 자리 = recordAddress(…, correction − 1)(검사 ⑧)
 * 정정 순번과 사유의 짝이 맞지 않으면(등록부 check_record_args, 6011) 만들지 않고 RangeError
 */
export async function buildRecordTx(
  ctx: TxCtx,
  p: {
    holder: Address; asset: Address; item: 1 | 2 | 3; version: number; period: number; docHash: Uint8Array;
    correction?: number; reason?: 0 | 1 | 2 | 3;
  },
): Promise<BuiltTx & { attestation: Address; nonce: Uint8Array }> {
  const a = ctx.addresses;
  const correction = p.correction ?? 0;
  const reason = p.reason ?? 0;
  if (!Number.isInteger(correction) || correction < 0 || correction > MAX_CORRECTION) throw new RangeError(`정정 순번 ${correction}은 0~${MAX_CORRECTION}가 아님`);
  if (!Number.isInteger(reason) || reason < 0 || reason > 3 || (correction === 0) !== (reason === 0)) {
    throw new RangeError(`정정 순번 ${correction}과 사유 ${reason}의 짝이 맞지 않음`);
  }
  const feePayer = createNoopSigner(a.feePayer);
  const at = { asset: p.asset, holder: p.holder, item: p.item, version: p.version, period: p.period };
  const nonce = recordNonceOf({ ...at, correction });
  const schema = a.schemas[p.item - 1]!;
  const attestation = await attestationFromNonce(a, p.item, nonce);
  const previousAttestation = correction > 0 ? await recordAddress(a, { ...at, correction: correction - 1 }) : undefined;
  const ix = getCreateRecordInstruction(
    {
      holder: createNoopSigner(p.holder),
      payer: feePayer,
      config: a.config,
      issuer: await issuerPda(p.holder, a.program),
      asset: p.asset,
      attester: a.attester,
      credential: a.credential,
      schema,
      attestation,
      sasProgram: SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS,
      recordTime: await recordTimePda(attestation, a.program),
      previousAttestation,
      item: p.item,
      version: p.version,
      period: p.period,
      correction,
      docHash: p.docHash,
      reason,
    },
    { programAddress: a.program },
  );
  return { ...(await compile(ctx, feePayer, [ix], 'createRecord')), attestation, nonce };
}

/**
 * @deprecated 1판 register_issuer(소금 없는 이름 지문). 화면은 쓰지 않음(tx.test만 씀, 최종 검토 Minor 10: test/v1-guard.test.ts가 막음). 2판은 buildRegisterIssuerV2Tx.
 * register_issuer 하나(SCR-07, P3-07). 납부자·payer·admin = 관리 열쇠 지갑
 */
export async function buildRegisterIssuerTx(ctx: TxCtx, p: { admin: Address; signer: Address; name: string }): Promise<BuiltTx> {
  const a = ctx.addresses;
  const admin = createNoopSigner(p.admin);
  const ix = getRegisterIssuerInstruction(
    { admin, payer: admin, config: a.config, issuer: await issuerPda(p.signer, a.program), signer: p.signer, nameHash: nameHash(p.name) },
    { programAddress: a.program },
  );
  return compile(ctx, admin, [ix], 'registerIssuer');
}

/**
 * 2판 register_issuer 하나(가입 검토 승인 뒤 보유자 등록, 2판 M0, ADR-0007). 납부자·payer·admin = 관리 열쇠 지갑.
 * config = config2, issuer = issuer2(signer), name_hash = 부르는 쪽이 issuerNameHash(소금, 회사명)로 계산한 값
 */
export async function buildRegisterIssuerV2Tx(ctx: TxCtx, p: { admin: Address; signer: Address; nameHash: Uint8Array }): Promise<BuiltTx> {
  const a = ctx.addresses;
  const admin = createNoopSigner(p.admin);
  const ix = getRegisterIssuerV2Instruction(
    { admin, payer: admin, config: await config2Pda(a.program), issuer: await issuer2Pda(p.signer, a.program), signer: p.signer, nameHash: p.nameHash },
    { programAddress: a.program },
  );
  return compile(ctx, admin, [ix], 'registerIssuer');
}

/**
 * @deprecated 1판 revoke_issuer. 화면은 쓰지 않음(tx.test만 씀, 최종 검토 Minor 10: test/v1-guard.test.ts가 막음). 2판은 buildRevokeIssuerV2Tx.
 * revoke_issuer 하나(SCR-07, P3-07). 사유 1 계약 끝남, 2 열쇠 유출, 3 그 밖
 */
export async function buildRevokeIssuerTx(ctx: TxCtx, p: { admin: Address; signer: Address; reason: 1 | 2 | 3 }): Promise<BuiltTx> {
  const a = ctx.addresses;
  const admin = createNoopSigner(p.admin);
  const ix = getRevokeIssuerInstruction(
    { admin, config: a.config, issuer: await issuerPda(p.signer, a.program), reason: p.reason },
    { programAddress: a.program },
  );
  return compile(ctx, admin, [ix], 'revokeIssuer');
}

/** 2판 revoke_issuer 하나(SCR-07 2판 M2). config = config2, issuer = issuer2(signer). 사유 1 계약 끝남, 2 열쇠 유출, 3 그 밖 */
export async function buildRevokeIssuerV2Tx(ctx: TxCtx, p: { admin: Address; signer: Address; reason: 1 | 2 | 3 }): Promise<BuiltTx> {
  const a = ctx.addresses;
  const admin = createNoopSigner(p.admin);
  const ix = getRevokeIssuerV2Instruction(
    { admin, config: await config2Pda(a.program), issuer: await issuer2Pda(p.signer, a.program), reason: p.reason },
    { programAddress: a.program },
  );
  return compile(ctx, admin, [ix], 'revokeIssuer');
}

// ---- 지갑이 돌려준 거래 확인(Review Focus 1) ----

const sameBytes = (x: Uint8Array, y: Uint8Array) => x.length === y.length && x.every((b, i) => b === y[i]);
const empty = (s: Uint8Array | null | undefined) => !s || s.every((b) => b === 0);

/**
 * 지갑이 돌려준 거래(after)가 보낸 거래(before)와 같은 메시지 바이트이고, 서명 자리가 같고, holder의 서명만 채워졌는가.
 * 어기면 WalletChangedTxError(명령을 더함, 납부자 자리를 채움, 보유자 서명을 뺌, 서명자를 더함).
 */
export function assertOnlyHolderSigned(before: Transaction, after: Transaction, holder: Address): void {
  if (!sameBytes(new Uint8Array(before.messageBytes), new Uint8Array(after.messageBytes))) throw new WalletChangedTxError('메시지 바이트가 다름');
  const bk = Object.keys(before.signatures).sort();
  const ak = Object.keys(after.signatures).sort();
  if (bk.length !== ak.length || bk.some((k, i) => k !== ak[i])) throw new WalletChangedTxError('서명 자리가 다름');
  if (!bk.includes(holder)) throw new WalletChangedTxError('보유자가 이 거래의 서명자가 아님');
  for (const k of ak) {
    const s = after.signatures[k as Address];
    if (k === holder) {
      if (empty(s) || s!.length !== 64) throw new WalletChangedTxError('보유자 서명이 없음');
    } else if (!empty(s)) {
      throw new WalletChangedTxError(`다른 서명이 채워짐: ${k}`);
    }
  }
}

/** 보유자 서명이 메시지에 맞는가(ed25519). 지갑이 엉뚱한 서명을 넣으면 보내기 전에 멈춤 */
async function assertHolderSignatureValid(tx: Transaction, holder: Address): Promise<void> {
  const sig = tx.signatures[holder];
  const ok = !!sig && (await verifySignature(await getPublicKeyFromAddress(holder), sig as SignatureBytes, tx.messageBytes));
  if (!ok) throw new WalletChangedTxError('보유자 서명이 메시지와 맞지 않음');
}

/** 서명 기다림 → 지갑 서명 → 돌려받은 거래 확인. 실패하면 failed + 그 글을 알리고 던짐(아무것도 보내지 않음) */
async function signChecked(wallet: WalletPort, built: BuiltTx, onStage: OnStage): Promise<Transaction> {
  onStage('awaitingSignature');
  let signed: Transaction;
  try {
    signed = await wallet.signTransaction(built.transaction);
  } catch (e) {
    if (e instanceof WalletChangedTxError) {
      onStage('failed', COPY.errors.walletChangedTx);
      throw e;
    }
    onStage('failed', COPY.errors.walletRejected);
    throw e instanceof WalletRejectedError ? e : new WalletRejectedError(e);
  }
  try {
    assertOnlyHolderSigned(built.transaction, signed, wallet.address);
    await assertHolderSignatureValid(signed, wallet.address);
  } catch (e) {
    onStage('failed', COPY.errors.walletChangedTx);
    throw e;
  }
  return signed;
}

// ---- 보내기 ----

/**
 * 운영자 거래를 직접 보낼 때의 실패. userText는 화면 글.
 * signature는 notConfirmed일 때만: 거래가 나갔을 수 있어 사용자가 찾아볼 전체 거래 번호(M-2)
 */
export class DirectSendError extends Error {
  constructor(
    public readonly reason: 'blockhashExpired' | 'chainRejected' | 'notConfirmed',
    public readonly userText: string,
    cause?: unknown,
    public readonly signature?: string,
  ) {
    super(`거래를 보내지 못함: ${reason}`, { cause });
    this.name = 'DirectSendError';
  }
}

/** 실패에 실린 전체 거래 번호(확정을 확인하지 못한 것만: 중계 서버 NOT_CONFIRMED의 detail.signature, 직접 보내기 notConfirmed). 없으면 undefined */
export function failedSignatureOf(e: unknown): string | undefined {
  if (e instanceof DirectSendError) return e.reason === 'notConfirmed' ? e.signature : undefined;
  if (e instanceof ApiError && e.code === 'NOT_CONFIRMED') {
    const d = e.detail as { signature?: unknown } | null | undefined;
    return d && typeof d === 'object' && typeof d.signature === 'string' && d.signature.length > 0 ? d.signature : undefined;
  }
  return undefined;
}

/** 이 실패면 거래를 새로 만들어(새 블록해시) 다시 서명받아야 함(PF-14). 화면은 서명 단추를 다시 누르게 한다 */
export function needsNewTransaction(e: unknown): boolean {
  return (e instanceof ApiError && e.code === 'BLOCKHASH_EXPIRED') || (e instanceof DirectSendError && e.reason === 'blockhashExpired');
}

/** 실패의 화면 글 */
export function txErrorText(e: unknown): string {
  if (e instanceof ApiError || e instanceof DirectSendError) return e.userText;
  if (e instanceof ServerUnreachableError) return COPY.errors.serverUnreachable;
  if (e instanceof WalletChangedTxError) return COPY.errors.walletChangedTx;
  if (e instanceof WalletRejectedError) return COPY.errors.walletRejected;
  return COPY.errors.unknown;
}

/**
 * 보유자 거래: 서명 기다림 → (확인) → 전송함(POST /api/relay, 서버가 confirmed까지 기다림) → 확정됨.
 * 지갑이 거절하거나 거래를 바꾸면 서버를 부르지 않는다.
 */
export async function sendViaRelay(
  client: Pick<RelayClient, 'relay'>, wallet: WalletPort, built: BuiltTx, onStage: OnStage, textOf: (e: unknown) => string = txErrorText,
): Promise<{ signature: string }> {
  const signed = await signChecked(wallet, built, onStage);
  onStage('sent');
  try {
    const r = await client.relay(signed);
    onStage('confirmed');
    return r;
  } catch (e) {
    onStage('failed', textOf(e), failedSignatureOf(e));
    throw e;
  }
}

/**
 * 누를 때마다 거래를 새로 만들어(새 블록해시) sendViaRelay로 보냄(PF-14). 서명 단추가 이것을 부르면
 * BLOCKHASH_EXPIRED 뒤 다시 누름이 새 거래가 된다. 만든 결과(기록 주소 등)도 돌려줌.
 * textOf: 서버가 거부했을 때의 화면 글(기본 txErrorText). 정정은 ALREADY_RECORDED를 "그사이 정정됨"으로 바꿔 씀(Review Focus 3)
 */
export async function buildAndSendViaRelay<B extends BuiltTx>(
  client: Pick<RelayClient, 'relay'>, wallet: WalletPort, build: () => Promise<B>, onStage: OnStage, textOf: (e: unknown) => string = txErrorText,
): Promise<{ signature: string; built: B }> {
  let built: B;
  try {
    built = await build();
  } catch (e) {
    onStage('failed', COPY.errors.CHAIN_UNAVAILABLE);
    throw e;
  }
  const { signature } = await sendViaRelay(client, wallet, built, onStage, textOf);
  return { signature, built };
}

type SendRpc = WaitRpc & {
  sendTransaction(wire: string, cfg: { encoding: 'base64'; preflightCommitment: typeof COMMITMENT }): { send(): Promise<unknown> };
};

/** 오류 객체(원인 사슬)에서 찾음 */
function findInChain(e: unknown, pick: (x: unknown) => boolean): unknown {
  for (let cur: unknown = e, d = 0; cur && d < 8; d++) {
    if (pick(cur)) return cur;
    cur = (cur as { cause?: unknown }).cause;
  }
  return null;
}

function customCodeOf(e: unknown): number | null {
  const hit = findInChain(e, (x) => isSolanaError(x, SOLANA_ERROR__INSTRUCTION_ERROR__CUSTOM));
  if (hit) return Number((hit as { context: { code: number | bigint } }).context.code);
  return null;
}

/** 체인 상태의 err({InstructionError: [i, {Custom: n}]})에서 오류 번호 */
function statusCustomCode(err: unknown): number | null {
  const inner = (err as { InstructionError?: [unknown, { Custom?: number | bigint }] } | null)?.InstructionError?.[1];
  return inner && inner.Custom !== undefined ? Number(inner.Custom) : null;
}

const rejectedText = (code: number | null) => (code !== null ? chainErrorText(code) : null) ?? COPY.errors.CHAIN_REJECTED;

/**
 * 운영자 거래(S-05): 관리 열쇠 지갑이 서명 → 체인에 직접 보냄 → confirmed까지(waitForConfirmation).
 * - 블록해시 만료(보내기의 BlockhashNotFound, 확정 대기 중 BlockhashExpiredError): 새 거래로 다시 서명 안내(PF-14, M-5)
 * - 체인이 거부(사전 시뮬레이션 실패, 확정된 거래의 오류): 등록부 오류 번호의 글(P3-28). "아무것도 올라가지 않음"은 이때만
 * - 그 밖의 보내기 실패(429, 시간 초과, 접속 끊김)와 확정을 확인하지 못함: 거래가 나갔을 수 있으므로 notConfirmed + 전체 거래 번호
 *   (relay preflightFailure와 같은 판단, M-5). 수명이 지났어도 상태가 processed면 maxMs까지 더 봄(최종 검토 CR-2)
 * - waitOpts는 시험에서만 줌(확정 대기의 간격·상한). 없으면 waitForConfirmation의 기본값
 * - 확정을 기다리는 동안 같은 바이트를 resendMs(기본 2초)마다 다시 보냄. 다시 서명하지 않음(Task C3). 다시 보내기의 실패는 무시(확정 대기가 결과를 정함)
 */
export async function sendDirect(
  rpc: SendRpc, wallet: WalletPort, built: BuiltTx, onStage: OnStage, waitOpts?: WaitOpts, resendMs: number = RESEND_MS,
): Promise<{ signature: string }> {
  const signed = await signChecked(wallet, built, onStage);
  const wire = getBase64EncodedWireTransaction(signed);
  const signature = getSignatureFromTransaction(signed);
  const fail = (err: DirectSendError): never => {
    onStage('failed', err.userText, err.signature);
    throw err;
  };
  const notConfirmed = (e: unknown) =>
    new DirectSendError('notConfirmed', t(COPY.errors.notConfirmedWithSignature, { signature: shortAddr(signature) }), e, signature);
  onStage('sent');
  try {
    await rpc.sendTransaction(wire, { encoding: 'base64', preflightCommitment: COMMITMENT }).send();
  } catch (e) {
    if (findInChain(e, (x) => isSolanaError(x, SOLANA_ERROR__TRANSACTION_ERROR__BLOCKHASH_NOT_FOUND))) {
      fail(new DirectSendError('blockhashExpired', COPY.errors.BLOCKHASH_EXPIRED, e));
    }
    if (findInChain(e, (x) => isSolanaError(x, SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE))) {
      fail(new DirectSendError('chainRejected', rejectedText(customCodeOf(e)), e));
    }
    fail(notConfirmed(e));
  }
  const resend = setInterval(() => {
    rpc.sendTransaction(wire, { encoding: 'base64', preflightCommitment: COMMITMENT }).send().catch(() => {});
  }, resendMs);
  try {
    await waitForConfirmation(rpc, signature, built.lastValidBlockHeight, waitOpts);
  } catch (e) {
    if (e instanceof TransactionFailedError) fail(new DirectSendError('chainRejected', rejectedText(statusCustomCode(e.err)), e));
    if (e instanceof BlockhashExpiredError) fail(new DirectSendError('blockhashExpired', COPY.errors.BLOCKHASH_EXPIRED, e));
    fail(notConfirmed(e));
  } finally {
    clearInterval(resend);
  }
  onStage('confirmed');
  return { signature };
}
