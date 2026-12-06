/**
 * 기록 주소(SAS attestation PDA) 계산 한 곳(P4-11 M-4, PF4-3).
 * - 다른 lib 파일을 가져오지 않는 잎 모듈이다(upload.ts가 tx.ts를 가져오므로 여기에 두어 순환을 막음). upload.ts가 다시 내보낸다.
 * - 쓰는 곳: 거래 만들기(tx.ts), recordExists·nextCorrection(upload.ts), pickFromBundle·readRecord(record.ts), e2e 도우미(helpers/records.ts).
 * - 고유 번호는 @ppr/core recordNonce, 주소는 sas-lib deriveAttestationPda(credential, 항목의 양식, 고유 번호)만 쓴다.
 */
import { getAddressDecoder, getAddressEncoder, type Address } from '@solana/kit';
import { deriveAttestationPda } from 'sas-lib';
import { recordNonce, recordNonceV2 } from '@ppr/core';
import type { WebAddresses } from './config';

export type RecordAddressConfig = Pick<WebAddresses, 'credential' | 'schemas'>;

const bytesOf = (a: Address) => new Uint8Array(getAddressEncoder().encode(a));

/** 항목의 양식 주소. 주소표에 없는 항목(0, 4 이상)이면 RangeError */
function schemaOf(a: RecordAddressConfig, item: number): Address {
  const schema = a.schemas[item - 1];
  if (!schema) throw new RangeError(`항목 ${item}의 기록 양식이 주소표에 없음`);
  return schema;
}

/** 고유 번호(32바이트)로 기록 주소: deriveAttestationPda(credential, schemas[item-1], nonce) */
export async function attestationFromNonce(a: RecordAddressConfig, item: number, nonce: Uint8Array): Promise<Address> {
  const [pda] = await deriveAttestationPda({ credential: a.credential, schema: schemaOf(a, item), nonce: getAddressDecoder().decode(nonce) });
  return pda;
}

/** 기록의 고유 번호: recordNonce(asset, item, version, period, correction, holder). correction 기본 0 */
export function recordNonceOf(p: { asset: Address; holder: Address; item: number; version: number; period: number; correction?: number }): Uint8Array {
  return recordNonce(bytesOf(p.asset), p.item, p.version, p.period, p.correction ?? 0, bytesOf(p.holder));
}

/** 기록 주소: attestationFromNonce(item, recordNonce(asset, item, version, period, correction, holder)). correction 기본 0 */
export async function recordAddress(
  a: RecordAddressConfig, p: { asset: Address; holder: Address; item: number; version: number; period: number; correction?: number },
): Promise<Address> {
  return attestationFromNonce(a, p.item, recordNonceOf(p));
}

// ── 2판(ADR-0006 문서 모델, 2판 M1) ─────────────────────────────────────────
// 위의 1판 함수는 1판 화면(공개 대조·기록 보기·받은 꾸러미, M2가 옮김)과 옛 e2e 도우미만 씀

/** 2판 기록의 고유 번호: recordNonceV2(asset, docType, seq, correction, holder) */
export function recordNonceOfV2(p: { asset: Address; holder: Address; docType: number; seq: number; correction?: number }): Uint8Array {
  return recordNonceV2(bytesOf(p.asset), p.docType, p.seq, p.correction ?? 0, bytesOf(p.holder));
}

/**
 * 2판 기록 주소: deriveAttestationPda(credential, 양식, recordNonceV2(…)). 양식은 원본이면 config2.schema(주소표 schema),
 * 정정이면 그 원본 기록의 양식(기록 계정 65번째 바이트, 판정 결과 records[].schema. D-C1-5)
 */
export async function recordAddressV2(
  a: Pick<WebAddresses, 'credential'>, p: { asset: Address; holder: Address; docType: number; seq: number; correction?: number; schema: Address },
): Promise<Address> {
  const [pda] = await deriveAttestationPda({ credential: a.credential, schema: p.schema, nonce: getAddressDecoder().decode(recordNonceOfV2(p)) });
  return pda;
}
