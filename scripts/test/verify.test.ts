import { describe, it, expect } from 'vitest';
import { SCHEMA_FIELD_NAMES, SCHEMA_LAYOUT } from '@ppr/core';
import { decodeFieldNames, verifyExisting } from '../w0/verify';

const enc = (names: string[]) => {
  const parts = names.map((n) => {
    const b = new TextEncoder().encode(n);
    const h = new Uint8Array(4);
    new DataView(h.buffer).setUint32(0, b.length, true);
    return [...h, ...b];
  });
  return Uint8Array.from(parts.flat());
};
const good = () => ({ layout: Uint8Array.from(SCHEMA_LAYOUT), fieldNames: enc(SCHEMA_FIELD_NAMES), isPaused: false });

describe('다시 쓰는 계정 점검', () => {
  it('같으면 문제 없음', () => {
    expect(decodeFieldNames(enc(SCHEMA_FIELD_NAMES))).toEqual(SCHEMA_FIELD_NAMES);
    expect(verifyExisting({ authority: 'A' }, good(), 'A')).toEqual([]);
  });
  it('fieldNames가 다르면 잡음', () => {
    const p = verifyExisting({ authority: 'A' }, { ...good(), fieldNames: enc(['x', ...SCHEMA_FIELD_NAMES.slice(1)]) }, 'A');
    expect(p.join()).toContain('fieldNames 다름');
  });
  it('멈춘 양식과 다른 authority를 잡음', () => {
    expect(verifyExisting({ authority: 'A' }, { ...good(), isPaused: true }, 'A').join()).toContain('isPaused');
    expect(verifyExisting({ authority: 'B' }, good(), 'A').join()).toContain('authority');
  });
  it('layout이 다르면 잡음', () => {
    expect(verifyExisting({ authority: 'A' }, { ...good(), layout: Uint8Array.from([0]) }, 'A').join()).toContain('layout');
  });
});
