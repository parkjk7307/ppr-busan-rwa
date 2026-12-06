import { REC_PREFIX, REC_PREFIX_V2 } from './constants';
import { sha256 } from './hash';
import { check32, checkU8, checkU16, checkU32 } from './check';

/** SHA-256( REC_PREFIX ‖ asset 32 ‖ item 1 ‖ version 1 ‖ period 4(LE) ‖ correction 1 ‖ signer 32 ) */
export function recordNonce(
  asset: Uint8Array, item: number, version: number, period: number, correction: number, signer: Uint8Array,
): Uint8Array {
  check32('asset', asset); checkU8('item', item); checkU8('version', version);
  checkU32('period', period); checkU8('correction', correction); check32('signer', signer);
  const mid = new Uint8Array(7);
  const dv = new DataView(mid.buffer);
  dv.setUint8(0, item); dv.setUint8(1, version); dv.setUint32(2, period, true); dv.setUint8(6, correction);
  return sha256(REC_PREFIX, asset, mid.subarray(0, 2), mid.subarray(2, 7), signer);
}

/** 2판(ADR-0006): SHA-256( "ppr:rec:v2" ‖ asset 32 ‖ docType u16 LE ‖ seq u32 LE ‖ correction 1 ‖ holder 32 ) */
export function recordNonceV2(asset: Uint8Array, docType: number, seq: number, correction: number, holder: Uint8Array): Uint8Array {
  check32('asset', asset); checkU16('docType', docType); checkU32('seq', seq); checkU8('correction', correction); check32('holder', holder);
  const mid = new Uint8Array(7);
  const dv = new DataView(mid.buffer);
  dv.setUint16(0, docType, true); dv.setUint32(2, seq, true); dv.setUint8(6, correction);
  return sha256(REC_PREFIX_V2, asset, mid, holder);
}
