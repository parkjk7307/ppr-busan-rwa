/** seed와 demo:upload가 같이 쓰는 거래 만들기와 실행 부품. 기록은 항상 등록부의 create_record로 올린다(ADR-0001) */
import { getAddressDecoder, getAddressEncoder, type Address, type Instruction, type KeyPairSigner } from '@solana/kit';
import { SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS, deriveAttestationPda, fetchMaybeAttestation } from 'sas-lib';
import { recordNonce } from '@ppr/core';
import { getCreateRecordInstruction, issuerPda, recordTimePda } from '@ppr/registry-client/v1';
import { COMMITMENT, getRpc, getRpcSubscriptions, RATE_LIMIT_RETRY, RPC_URL } from './env';
import { loadFeePayer, loadSigner } from './keys';
import { retryingRpc } from '@ppr/chain';
import { payerNoop, sendIx, sendPartiallySigned } from './send';
import { clusterOf, type Addresses } from './setup';
import type { W0Ctx } from '../w0/types';

const bytesOf = (a: Address) => new Uint8Array(getAddressEncoder().encode(a));

export type RecordParams = {
  holder: KeyPairSigner;
  asset: Address;
  addresses: Addresses;
  payer: ReturnType<typeof payerNoop>;
  item: 1 | 2 | 3;
  period: number;
  docHash: Uint8Array;
  /** 현재 판의 번호(currentCommitment). 기본값 없음 */
  version: number;
  correction?: number;
  reason?: number;
};

/** 기록의 계정 주소(attestation PDA). nonce는 @ppr/core의 recordNonce */
export async function recordAttestation(a: Addresses, asset: Address, holder: Address, item: 1 | 2 | 3, period: number, version: number, correction = 0): Promise<Address> {
  const nonce = recordNonce(bytesOf(asset), item, version, period, correction, bytesOf(holder));
  const [pda] = await deriveAttestationPda({ credential: a.credential, schema: a.schemas[item - 1], nonce: getAddressDecoder().decode(nonce) });
  return pda;
}

/** create_record 명령(보유자가 서명, 납부자 자리는 payer). 기록 계정 주소도 함께 돌려줌 */
export async function buildCreateRecordIx(p: RecordParams): Promise<{ ix: Instruction; attestation: Address }> {
  const version = p.version;
  const correction = p.correction ?? 0;
  const attestation = await recordAttestation(p.addresses, p.asset, p.holder.address, p.item, p.period, version, correction);
  // 정정(correction > 0)이면 바로 앞 순번(correction − 1)의 기록 주소를 넘김(ADR-0002 ⑧). 원래 기록(0)이면 넘기지 않음
  const previousAttestation = correction > 0
    ? await recordAttestation(p.addresses, p.asset, p.holder.address, p.item, p.period, version, correction - 1)
    : undefined;
  const ix = getCreateRecordInstruction({
    holder: p.holder,
    payer: p.payer,
    config: p.addresses.config,
    issuer: await issuerPda(p.holder.address),
    asset: p.asset,
    attester: p.addresses.attester,
    credential: p.addresses.credential,
    schema: p.addresses.schemas[p.item - 1],
    attestation,
    sasProgram: SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS,
    recordTime: await recordTimePda(attestation), // ADR-0003: 기록 시각 계정
    previousAttestation,
    item: p.item,
    version,
    period: p.period,
    correction,
    docHash: p.docHash,
    reason: p.reason ?? 0,
  });
  return { ix, attestation };
}

export async function attestationExists(rpc: ReturnType<typeof getRpc>, attestation: Address): Promise<boolean> {
  return (await fetchMaybeAttestation(rpc, attestation, { commitment: COMMITMENT })).exists;
}

/** 스크립트 공통 준비: 접속, 열쇠, 보내기 */
export async function scriptCtx() {
  const cluster = await clusterOf(RPC_URL);
  const base = {
    rpc: retryingRpc(getRpc(), RATE_LIMIT_RETRY),
    rpcSubscriptions: getRpcSubscriptions(),
    admin: await loadSigner('admin'),
    feePayer: await loadFeePayer(),
    holders: [await loadSigner('holder-1'), await loadSigner('holder-2'), await loadSigner('holder-3')],
    runId: 0,
    notes: [],
  } as W0Ctx;
  return {
    cluster,
    base,
    rpc: base.rpc,
    admin: base.admin,
    feePayer: base.feePayer,
    holders: base.holders,
    payer: payerNoop(base),
    sendIx: (ixs: Instruction[], signers: Parameters<typeof sendIx>[2] = []) => sendIx(base, ixs, signers),
    sendPartiallySigned: (ixs: Instruction[], authority: KeyPairSigner) => sendPartiallySigned(base, ixs, authority),
  };
}
export type ScriptCtx = Awaited<ReturnType<typeof scriptCtx>>;

/** 실패한 거래의 글자(메시지, 원인, 프로그램 기록)를 모음 */
export function failureTextOf(e: unknown): string {
  const parts: string[] = [];
  for (let cur: unknown = e, d = 0; cur && d < 6; d++) {
    const x = cur as { message?: string; context?: unknown; cause?: unknown };
    if (x.message) parts.push(x.message);
    if (x.context) parts.push(JSON.stringify(x.context, (_, v) => (typeof v === 'bigint' ? v.toString() : v)));
    cur = x.cause;
  }
  return parts.join('\n');
}

/** 거래 실패 글자에서 오류 번호를 뽑음(없으면 undefined) */
export function errorCodeOf(text: string): number | undefined {
  const hex = /custom program error: 0x([0-9a-f]+)/i.exec(text);
  if (hex) return parseInt(hex[1], 16);
  const j = /"Custom"\s*:\s*(\d+)/.exec(text);
  return j ? Number(j[1]) : undefined;
}

/**
 * demo:upload 되풀이 한 번: 주기 끝을 기다린 뒤 다시 읽은 현재 판(fresh)이 앞의 판(prev)과 같으면 주기 번호 k 그대로,
 * 판이 바뀌었으면(약속 변경) 새 판의 방금 끝난 주기(latest)부터 다시 셈. 옛 판 번호로 올리지 않게 함
 */
export async function followCommitment<A extends { version: number }>(
  prev: A, fresh: A, k: number, latest: (a: A) => Promise<number>,
): Promise<{ a: A; k: number; changed: boolean }> {
  if (fresh.version === prev.version) return { a: prev, k, changed: false };
  return { a: fresh, k: await latest(fresh), changed: true };
}

type AssetLike = {
  versionCount: number;
  versions: ReadonlyArray<{ startsAt: number | bigint; items: ReadonlyArray<{ code: number; periodSec: number | bigint }> }>;
};

/** 현재 판(versions[versionCount-1])의 번호, 시작 시각, 그 항목의 주기. 현재 판에 항목이 없으면 오류 */
export function currentCommitment(asset: AssetLike, item: number): { version: number; startsAt: number; periodSec: number } {
  const version = asset.versionCount - 1;
  const v = asset.versions[version];
  const it = v?.items.find((x) => x.code === item);
  if (!v || !it || Number(it.periodSec) === 0) throw new Error(`현재 판(${version})에 항목 ${item}이 없음`);
  return { version, startsAt: Number(v.startsAt), periodSec: Number(it.periodSec) };
}
