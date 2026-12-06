import { describe, it, expect } from 'vitest';
import { ATTESTATION_ACCOUNT_SIZE_V2, ATTESTATION_OFFSETS_V2, RECORD_DATA_LEN_V2, SCHEMA_FIELD_NAMES_V2, SCHEMA_LAYOUT_V2, decodeRecordDataV2, encodeRecordDataV2, toHex } from '../src';

const fill = (v: number) => new Uint8Array(32).fill(v);

// 2판 기록 자료(ADR-0006): asset 0..32 ‖ docType u16 LE 32..34 ‖ seq u32 LE 34..38 ‖ correction 38 ‖ docHash 39..71 ‖ reason 71 ‖ createdAt i64 LE 72..80
describe('encodeRecordDataV2 자리', () => {
  it('길이 80, 각 칸이 제자리', () => {
    const d = encodeRecordDataV2(fill(0xaa), 0xabcd, 0x01020304, 7, fill(0xbb), 2, -1);
    expect(d.length).toBe(80);
    expect(RECORD_DATA_LEN_V2).toBe(80);
    expect(Array.from(d.subarray(0, 32))).toEqual(Array.from(fill(0xaa)));
    expect(Array.from(d.subarray(32, 34))).toEqual([0xcd, 0xab]);
    expect(Array.from(d.subarray(34, 38))).toEqual([0x04, 0x03, 0x02, 0x01]);
    expect(d[38]).toBe(7);
    expect(Array.from(d.subarray(39, 71))).toEqual(Array.from(fill(0xbb)));
    expect(d[71]).toBe(2);
    expect(Array.from(d.subarray(72, 80))).toEqual(new Array(8).fill(0xff));
  });
  it('Rust data_layout_v2와 같은 hex', () => {
    const d = encodeRecordDataV2(fill(0x11), 1, 5, 0, fill(0x33), 0, 1_765_000_000);
    expect(toHex(d)).toBe('11'.repeat(32) + '0100' + '05000000' + '00' + '33'.repeat(32) + '00' + '40c3336900000000');
  });
  it('decode(encode(x)) == x', () => {
    const x = { asset: fill(0x01), docType: 0x8001, seq: 4294967295, correction: 255, docHash: fill(0x02), reason: 3, createdAt: 1_765_000_123 };
    expect(decodeRecordDataV2(encodeRecordDataV2(x.asset, x.docType, x.seq, x.correction, x.docHash, x.reason, x.createdAt))).toEqual(x);
    const y = { ...x, createdAt: -5 };
    expect(decodeRecordDataV2(encodeRecordDataV2(y.asset, y.docType, y.seq, y.correction, y.docHash, y.reason, y.createdAt))).toEqual(y);
  });
  it('길이가 80이 아니면 오류', () => {
    expect(() => decodeRecordDataV2(new Uint8Array(79))).toThrow(RangeError);
    expect(() => decodeRecordDataV2(new Uint8Array(81))).toThrow(RangeError);
  });
  it('범위 밖 값은 RangeError', () => {
    expect(() => encodeRecordDataV2(fill(1), 0x10000, 0, 0, fill(2), 0, 0)).toThrow(/docType/);
    expect(() => encodeRecordDataV2(fill(1), 1, -1, 0, fill(2), 0, 0)).toThrow(/seq/);
    expect(() => encodeRecordDataV2(fill(1), 1, 0, 0, fill(2), 256, 0)).toThrow(/reason/);
    expect(() => encodeRecordDataV2(fill(1), 1, 0, 0, fill(2), 0, 1.5)).toThrow(/createdAt/);
    expect(() => encodeRecordDataV2(fill(1), 1, 0, 0, new Uint8Array(31), 0, 0)).toThrow(/docHash/);
  });
});

describe('2판 양식의 칸', () => {
  it('칸 이름 9개와 layout(SAS 형식 번호), 크기 합 80', () => {
    expect(SCHEMA_FIELD_NAMES_V2).toEqual(['assetA', 'assetB', 'docType', 'seq', 'correction', 'docHashA', 'docHashB', 'reason', 'createdAt']);
    expect(SCHEMA_LAYOUT_V2).toEqual([4, 4, 1, 2, 0, 4, 4, 0, 8]);
    // SAS 형식 번호: 0 u8(1), 1 u16(2), 2 u32(4), 4 u128(16), 8 i64(8)
    const size: Record<number, number> = { 0: 1, 1: 2, 2: 4, 4: 16, 8: 8 };
    expect(SCHEMA_LAYOUT_V2.reduce((a, t) => a + size[t]!, 0)).toBe(80);
  });
});

describe('2판 기록 계정(SAS Attestation, 자료 80바이트)의 자리', () => {
  it('자료 뒤 칸은 1판보다 9바이트 뒤, 크기 253(체인 시험 tests/record.ts가 실제 계정으로 확인)', () => {
    expect(ATTESTATION_OFFSETS_V2.data + RECORD_DATA_LEN_V2).toBe(ATTESTATION_OFFSETS_V2.signer);
    expect(ATTESTATION_OFFSETS_V2).toEqual({ discriminator: 0, nonce: 1, credential: 33, schema: 65, dataLen: 97, data: 101, signer: 181, expiry: 213, tokenAccount: 221 });
    expect(ATTESTATION_ACCOUNT_SIZE_V2).toBe(253);
  });
});
