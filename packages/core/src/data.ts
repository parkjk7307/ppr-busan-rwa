import { RECORD_DATA_LEN_V2, RECORD_DATA_SIZE } from './constants';
import { check32, checkSafeInt, checkU8, checkU16, checkU32 } from './check';

export type RecordData = {
  asset: Uint8Array; version: number; period: number; correction: number; docHash: Uint8Array; reason: number;
};

/** asset 32 ‖ version 1 ‖ period 4(LE) ‖ correction 1 ‖ docHash 32 ‖ reason 1 = 71 (5번 탭 1.2절) */
export function encodeRecordData(d: RecordData): Uint8Array {
  check32('asset', d.asset); checkU8('version', d.version); checkU32('period', d.period);
  checkU8('correction', d.correction); check32('docHash', d.docHash); checkU8('reason', d.reason);
  const out = new Uint8Array(RECORD_DATA_SIZE);
  const dv = new DataView(out.buffer);
  out.set(d.asset, 0);
  dv.setUint8(32, d.version);
  dv.setUint32(33, d.period, true);
  dv.setUint8(37, d.correction);
  out.set(d.docHash, 38);
  dv.setUint8(70, d.reason);
  return out;
}

export function decodeRecordData(bytes: Uint8Array): RecordData {
  if (bytes.length !== RECORD_DATA_SIZE) {
    throw new RangeError(`data: ${RECORD_DATA_SIZE}바이트여야 합니다 (받은 길이 ${bytes.length})`);
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    asset: bytes.slice(0, 32),
    version: dv.getUint8(32),
    period: dv.getUint32(33, true),
    correction: dv.getUint8(37),
    docHash: bytes.slice(38, 70),
    reason: dv.getUint8(70),
  };
}

export type RecordDataV2 = {
  asset: Uint8Array; docType: number; seq: number; correction: number; docHash: Uint8Array; reason: number; createdAt: number;
};

/**
 * 2판 자료 80바이트(ADR-0006): asset 0..32 ‖ docType u16 LE 32..34 ‖ seq u32 LE 34..38 ‖ correction 38 ‖
 * docHash 39..71 ‖ reason 71 ‖ createdAt i64 LE 72..80. createdAt은 체인 시계(프로그램이 넣음)
 */
export function encodeRecordDataV2(
  asset: Uint8Array, docType: number, seq: number, correction: number, docHash: Uint8Array, reason: number, createdAt: number,
): Uint8Array {
  check32('asset', asset); checkU16('docType', docType); checkU32('seq', seq); checkU8('correction', correction);
  check32('docHash', docHash); checkU8('reason', reason); checkSafeInt('createdAt', createdAt);
  const out = new Uint8Array(RECORD_DATA_LEN_V2);
  const dv = new DataView(out.buffer);
  out.set(asset, 0);
  dv.setUint16(32, docType, true);
  dv.setUint32(34, seq, true);
  dv.setUint8(38, correction);
  out.set(docHash, 39);
  dv.setUint8(71, reason);
  dv.setBigInt64(72, BigInt(createdAt), true);
  return out;
}

export function decodeRecordDataV2(d: Uint8Array): RecordDataV2 {
  if (d.length !== RECORD_DATA_LEN_V2) {
    throw new RangeError(`data: ${RECORD_DATA_LEN_V2}바이트여야 합니다 (받은 길이 ${d.length})`);
  }
  const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
  return {
    asset: d.slice(0, 32),
    docType: dv.getUint16(32, true),
    seq: dv.getUint32(34, true),
    correction: dv.getUint8(38),
    docHash: d.slice(39, 71),
    reason: dv.getUint8(71),
    createdAt: Number(dv.getBigInt64(72, true)),
  };
}
