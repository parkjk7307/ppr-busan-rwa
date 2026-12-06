import { getAddressDecoder, getAddressEncoder, type Address, type Signature } from '@solana/kit';
import { SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS, deriveAttestationPda, fetchCredential, getChangeAuthorizedSignersInstruction, getCreateAttestationInstruction } from 'sas-lib';
import { EMPTY_HASH, EXPIRY_NONE, FAR_EXPIRY, encodeRecordData, recordNonce, sha256 } from '@ppr/core';
import { COMMITMENT } from '../lib/env';
import { withRetry } from '@ppr/chain';
import { payerNoop, sendPartiallySigned } from '../lib/send';
import type { W0Ctx } from './types';

/** 실행마다 다른 가짜 자산 주소(32바이트) */
export function w0Asset(runId: number, tag: string): Uint8Array {
  return sha256(new TextEncoder().encode(`ppr:w0:${tag}:${runId}`));
}

export type RecordInput = {
  asset: Uint8Array; item: number; version: number; period: number; correction: number;
  /** 서명자 겸 보유자(32바이트 주소) */
  holder: Uint8Array;
  /** 직접 넘기면 recordNonce 대신 이것을 씀(확인 7c의 임의 번호용) */
  nonce?: Uint8Array;
};

/** 고유 번호와 71바이트 자료를 core로 만듦(체인 없이 시험 가능) */
export function buildRecord(i: RecordInput): { nonce: Uint8Array; data: Uint8Array } {
  const nonce = i.nonce ?? recordNonce(i.asset, i.item, i.version, i.period, i.correction, i.holder);
  if (nonce.length !== 32) throw new RangeError(`nonce는 32바이트여야 함 (받은 길이 ${nonce.length})`);
  const data = encodeRecordData({ asset: i.asset, version: i.version, period: i.period, correction: i.correction, docHash: EMPTY_HASH, reason: 0 });
  return { nonce, data };
}

export type CreateRecordInput = Omit<RecordInput, 'holder'> & { holder: import('@solana/kit').KeyPairSigner; expiry: number | bigint };

/** 보유자가 authority로 부분 서명 → base64 → 납부자(feePayer)가 서명해 보냄 */
export async function createRecord(
  ctx: W0Ctx, i: CreateRecordInput,
): Promise<{ attestation: Address; nonce: Uint8Array; signature: Signature }> {
  if (!ctx.credential || !ctx.schema) throw new Error('앞 확인(2번) 결과 없음');
  const enc = getAddressEncoder();
  const { nonce, data } = buildRecord({ ...i, holder: new Uint8Array(enc.encode(i.holder.address)) });
  const nonceAddr = getAddressDecoder().decode(nonce);
  const [attestation] = await deriveAttestationPda({ credential: ctx.credential.address, schema: ctx.schema.address, nonce: nonceAddr });
  const ix = getCreateAttestationInstruction({
    payer: payerNoop(ctx), authority: i.holder, credential: ctx.credential.address, schema: ctx.schema.address,
    attestation, nonce: nonceAddr, data, expiry: i.expiry,
  });
  const signature = await sendPartiallySigned(ctx, [ix], i.holder);
  return { attestation, nonce, signature };
}

/** 발급 권한의 서명자 목록에 더함. 이미 있으면 건너뜀. 현재 목록 + 새 주소 전체를 넣음 */
export async function addSigner(ctx: W0Ctx, holder: Address): Promise<void> {
  if (!ctx.credential) throw new Error('앞 확인(2번) 결과 없음');
  const cred = await fetchCredential(ctx.rpc, ctx.credential.address, { commitment: COMMITMENT });
  const cur = [...cred.data.authorizedSigners];
  if (cur.includes(holder)) {
    ctx.notes.push(`서명자 목록 바꾸기: ${holder}는 이미 목록에 있어 건너뜀(현재 ${cur.length}명)`);
    return;
  }
  const signers = [...cur, holder];
  const ix = getChangeAuthorizedSignersInstruction({ payer: payerNoop(ctx), authority: ctx.admin, credential: ctx.credential.address, signers });
  await sendPartiallySigned(ctx, [ix], ctx.admin);
  ctx.notes.push(`서명자 목록 바꾸기 명령: sas-lib getChangeAuthorizedSignersInstruction({payer, authority(발급 권한 주인=admin), credential, signers: Address[] 목록 전체}) — 지금 ${cur.length}명 + ${holder} → ${signers.length}명, sendPartiallySigned(authority=admin)`);
}

/** 오류와 원인 사슬, 로그, 프로그램 오류 번호를 한 줄로 */
export function describeError(e: unknown): string {
  const parts: string[] = [];
  let cur: unknown = e;
  for (let d = 0; cur && d < 5; d++) {
    const x = cur as { message?: string; context?: Record<string, unknown>; cause?: unknown };
    if (x.message) parts.push(x.message);
    const logs = x.context?.logs;
    if (Array.isArray(logs)) parts.push(`logs: ${logs.slice(-4).join(' | ')}`);
    cur = x.cause;
  }
  return [...new Set(parts)].join(' / ').replace(/\n/g, ' ');
}

/** 계정 충돌(같은 PDA에 Allocate)로 거부된 오류인지. 연결 오류, 잔액 부족, 사전 오류는 false */
export function isDuplicateAccountError(e: unknown): boolean {
  if (!(e instanceof Error)) return false;
  // describeError는 로그 끝 4줄만 보임. 등록부 → SAS → System 으로 겹친 호출(create_record)은 Allocate 줄이 그보다 앞이므로 전체 로그를 봄
  const logs: string[] = [];
  for (let cur: unknown = e, d = 0; cur && d < 5; d++) {
    const x = cur as { context?: Record<string, unknown>; cause?: unknown };
    if (Array.isArray(x.context?.logs)) logs.push(...(x.context!.logs as string[]));
    cur = x.cause;
  }
  return /already in use/.test(describeError(e)) || logs.some((l) => /already in use/.test(l));
}

/**
 * 닫은 뒤 다시 만들기가 실패했을 때의 분류. 정당하게 막는 것은 "그 PDA 계정이 아직 있음"(System 프로그램의 already in use)뿐.
 * 그 오류이면서 계정이 실제로 있을 때만 'rejected', 그 밖은 모두 'unknown'(확인 못 함)
 */
export function classifyRecreateFailure(e: unknown, accountExists: boolean): 'rejected' | 'unknown' {
  return isDuplicateAccountError(e) && accountExists ? 'rejected' : 'unknown';
}

/**
 * 만료 0(EXPIRY_NONE)으로 만들어 보고, 프로그램이 거부하면 FAR_EXPIRY(core)로 다시 만듦. 프로그램 거부가 아닌 오류(연결, 잔액 등)는
 * 만료 탓이 아니므로 그대로 던짐. create는 시험용으로 바꿔 끼울 수 있음
 */
export async function createRecordWithExpiryFallback(
  ctx: W0Ctx, input: Omit<CreateRecordInput, 'expiry'>, create: typeof createRecord = createRecord,
): Promise<Awaited<ReturnType<typeof createRecord>> & { expiry: number; rejectedZero?: string }> {
  try {
    return { ...(await create(ctx, { ...input, expiry: EXPIRY_NONE })), expiry: EXPIRY_NONE };
  } catch (e) {
    if (!isProgramRejection(e)) throw e;
    return { ...(await create(ctx, { ...input, expiry: FAR_EXPIRY })), expiry: FAR_EXPIRY, rejectedZero: describeError(e) };
  }
}

/** 거래를 읽음. 아직 안 보이면(null) 몇 번 더 기다려 읽고, 429는 withRetry가 다시 시도. 끝내 못 읽으면 오류 */
export async function getTransactionWithRetry(
  ctx: Pick<W0Ctx, 'rpc'>, sig: Signature, opts: { tries?: number; delayMs?: number } = {},
) {
  const tries = opts.tries ?? 10;
  for (let i = 0; i < tries; i++) {
    const tx = await withRetry(() => ctx.rpc.getTransaction(sig, { commitment: COMMITMENT, maxSupportedTransactionVersion: 0, encoding: 'json' }).send());
    if (tx?.meta) return tx as typeof tx & { meta: NonNullable<typeof tx['meta']> };
    if (i < tries - 1) await new Promise((r) => setTimeout(r, opts.delayMs ?? 300));
  }
  throw new Error(`거래 ${sig}를 ${tries}번 시도해도 못 읽음`);
}

/** 확인 3번의 기록 입력. 4·7·7c·8번이 같은 값을 다시 만드는 데 씀(문자열을 따로 적지 않음) */
export const C3_RECORD = { tag: 'c3', item: 1, version: 0, period: 0, correction: 0 } as const;

/**
 * 프로그램이 검사하고 거부한 오류인지. 로그에 프로그램 실패(Program … failed, custom program error, 계정 충돌)가 있어야 함.
 * 연결 오류, 잔액 부족, 블록해시, 시간 초과, 지역 버그는 false
 */
export function isProgramRejection(e: unknown): boolean {
  if (!(e instanceof Error)) return false;
  const t = describeError(e);
  if (/insufficient (lamports|funds)|ECONNREFUSED|fetch failed|Blockhash not found|시간 초과|signers에 있는 주소/i.test(t)) return false;
  return /Program \S+ failed|custom program error|already in use|Instruction #\d+ Failed/.test(t);
}

/** hay 안에서 needle이 처음 나오는 자리. 없으면 -1 */
export function findBytes(hay: Uint8Array, needle: Uint8Array): number {
  if (needle.length === 0) return -1;
  outer: for (let i = 0; i + needle.length <= hay.length; i++) {
    for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}

const SAS_PROGRAM = SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS;

/**
 * SAS가 "허락되지 않은 서명자"로 거부한 것만 true. sas-lib에는 오류 목록이 없어, 서명자 목록에 없는 holder-3으로 닫기를 보냈을 때
 * 나온 값(SAS 프로그램의 custom program error 0x5)을 관찰해 기준으로 삼음. 잘못 만든 명령(invalid account data, NotEnoughAccountKeys 등)은 false
 */
export function isAuthorizationRejection(e: unknown): boolean {
  if (!(e instanceof Error)) return false;
  return new RegExp(`Program ${SAS_PROGRAM} failed: custom program error: 0x5(?![0-9a-fA-F])`).test(describeError(e));
}
