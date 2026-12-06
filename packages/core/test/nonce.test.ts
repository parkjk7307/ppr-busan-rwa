import { describe, it, expect } from 'vitest';
import { REC_PREFIX_V2, recordNonceV2, toHex } from '../src';

const fill = (v: number) => new Uint8Array(32).fill(v);

// 2판 고유 번호(ADR-0006): SHA-256("ppr:rec:v2" ‖ asset 32 ‖ docType u16 LE ‖ seq u32 LE ‖ correction 1 ‖ holder 32).
// programs/registry/src/record.rs의 nonce_vectors_v2와 같은 값이어야 한다.
describe('recordNonceV2 시험 값', () => {
  const asset = fill(0x11), holder = fill(0x22);
  it('접두어는 ppr:rec:v2(10바이트)', () => {
    expect(new TextDecoder().decode(REC_PREFIX_V2)).toBe('ppr:rec:v2');
  });
  it('고정 입력 → 고정 hex(Rust와 같은 값)', () => {
    expect(toHex(recordNonceV2(asset, 1, 5, 0, holder))).toBe('ea71646493b7b1c014d9953cd563aca40344a1c4489b715c488b97855832f1a1');
    expect(toHex(recordNonceV2(asset, 1, 5, 1, holder))).toBe('696208bc23e4feee031b3231c08b5e362d62a1be6aa0f6eebcf09bb83a9a6eaa');
    expect(toHex(recordNonceV2(asset, 0xabcd, 0x01020304, 2, holder))).toBe('29cb97f2435212cdf5ca38dca516adf54e45494275c7a22aa28bcdbbe8f4940f');
  });
  it('문서 종류·순번·정정 가운데 하나만 달라도 다름', () => {
    const base = toHex(recordNonceV2(asset, 1, 5, 0, holder));
    expect(toHex(recordNonceV2(asset, 2, 5, 0, holder))).not.toBe(base);
    expect(toHex(recordNonceV2(asset, 1, 6, 0, holder))).not.toBe(base);
    expect(toHex(recordNonceV2(asset, 1, 5, 0, fill(0x23)))).not.toBe(base);
  });
  it('범위 밖 값은 RangeError', () => {
    expect(() => recordNonceV2(asset, 0x10000, 0, 0, holder)).toThrow(/docType/);
    expect(() => recordNonceV2(asset, -1, 0, 0, holder)).toThrow(/docType/);
    expect(() => recordNonceV2(asset, 1, 2 ** 32, 0, holder)).toThrow(/seq/);
    expect(() => recordNonceV2(asset, 1, 0, 256, holder)).toThrow(/correction/);
    expect(() => recordNonceV2(new Uint8Array(31), 1, 0, 0, holder)).toThrow(/asset/);
    expect(() => recordNonceV2(asset, 1, 0, 0, new Uint8Array(33))).toThrow(/holder/);
  });
});
