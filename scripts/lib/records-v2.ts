/** 2판 기록 거래 만들기(ADR-0006). 시험·시연 자료가 같이 쓴다. 기록은 항상 등록부의 create_record로 올린다(ADR-0001) */
import { getAddressDecoder, getAddressEncoder, type Address, type Instruction, type TransactionSigner } from '@solana/kit';
import { SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS, deriveAttestationPda } from 'sas-lib';
import { recordNonceV2 } from '@ppr/core';
import { originalRecordSchema, type JudgeRpcV2 } from '@ppr/judge';
import { attesterPda, config2Pda, docCounterPda, fetchMaybeDocCounter, getCreateRecordInstruction, issuer2Pda } from '@ppr/registry-client';
import type { getRpc } from './env';

const bytesOf = (a: Address) => new Uint8Array(getAddressEncoder().encode(a));

/** 기록 계정 주소(SAS attestation PDA). nonce는 @ppr/core recordNonceV2 */
export async function recordAttestationV2(
  at: { credential: Address; schema: Address },
  asset: Address, holder: Address, docType: number, seq: number, correction = 0,
): Promise<{ attestation: Address; nonce: Uint8Array }> {
  const nonce = recordNonceV2(bytesOf(asset), docType, seq, correction, bytesOf(holder));
  const [attestation] = await deriveAttestationPda({ credential: at.credential, schema: at.schema, nonce: getAddressDecoder().decode(nonce) });
  return { attestation, nonce };
}

/** 문서 카운터의 다음 순번(카운터가 없으면 0) */
export async function nextSeq(rpc: ReturnType<typeof getRpc>, asset: Address, docType: number, commitment: 'confirmed' | 'finalized' | 'processed' = 'confirmed'): Promise<number> {
  const c = await fetchMaybeDocCounter(rpc, await docCounterPda(asset, docType), { commitment });
  return c.exists ? c.data.nextSeq : 0;
}

export type RecordV2Params = {
  holder: TransactionSigner;
  payer: TransactionSigner;
  asset: Address;
  credential: Address;
  /** 원본이면 config2.schema, 정정이면 앞 기록의 양식 */
  schema: Address;
  docType: number;
  seq: number;
  docHash: Uint8Array;
  correction?: number;
  reason?: number;
};

/** create_record 명령(보유자가 서명, 납부자 자리는 payer)과 기록 계정·문서 카운터 주소. 정정이면 바로 앞 순번의 기록 주소를 함께 넘김 */
export async function buildCreateRecordIxV2(p: RecordV2Params): Promise<{ ix: Instruction; attestation: Address; docCounter: Address; nonce: Uint8Array }> {
  const correction = p.correction ?? 0;
  const at = { credential: p.credential, schema: p.schema };
  const { attestation, nonce } = await recordAttestationV2(at, p.asset, p.holder.address, p.docType, p.seq, correction);
  const previousAttestation = correction > 0 ? (await recordAttestationV2(at, p.asset, p.holder.address, p.docType, p.seq, correction - 1)).attestation : undefined;
  const docCounter = await docCounterPda(p.asset, p.docType);
  const ix = getCreateRecordInstruction({
    holder: p.holder,
    payer: p.payer,
    config: await config2Pda(),
    issuer: await issuer2Pda(p.holder.address),
    asset: p.asset,
    docCounter,
    attester: await attesterPda(),
    credential: p.credential,
    schema: p.schema,
    attestation,
    sasProgram: SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS,
    previousAttestation,
    docType: p.docType,
    seq: p.seq,
    correction,
    docHash: p.docHash,
    reason: p.reason ?? 0,
  });
  return { ix, attestation, docCounter, nonce };
}

/**
 * 정정 기록 명령. 양식은 카운터(DocCounter.schema, 마지막 원본의 것)가 아니라 **그 원본 기록 계정의 양식**(65번째 바이트)을 읽어 씀.
 * 양식이 바뀐 뒤(set_schema)에도 옛 순번의 정정이 원본과 같은 양식으로 이어진다(D-C1-5, C2 걱정 5, @ppr/judge originalRecordSchema).
 * original = 그 순번의 원본(정정 0) 기록 주소(판정기 records의 address)
 */
export async function buildCorrectionIxV2(
  rpc: ReturnType<typeof getRpc>,
  p: Omit<RecordV2Params, 'schema' | 'correction'> & { original: Address; correction: number },
): Promise<{ ix: Instruction; attestation: Address; docCounter: Address; nonce: Uint8Array; schema: Address }> {
  if (!Number.isInteger(p.correction) || p.correction < 1) throw new RangeError(`정정 순번은 1 이상: ${p.correction}`);
  const schema = await originalRecordSchema(rpc as unknown as JudgeRpcV2, p.original);
  return { ...(await buildCreateRecordIxV2({ ...p, schema })), schema };
}
