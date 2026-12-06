import { describe, it, expect } from 'vitest';
import { issuerNameHash, verifyIssuerName, sha256 } from '../src';

const salt = new Uint8Array(32).fill(1);
const utf8 = (s: string) => new TextEncoder().encode(s);

describe('issuerNameHash', () => {
  it('고정 값: sha256(소금 32바이트 ‖ utf8(이름.trim()))', () => {
    const h = issuerNameHash(salt, '  모의 해운 ');
    expect(h).toEqual(sha256(salt, utf8('모의 해운')));
    expect(h.length).toBe(32);
  });
  it('소금 길이가 32가 아니면 던짐', () => {
    expect(() => issuerNameHash(new Uint8Array(31), '모의 해운')).toThrow(RangeError);
  });
  it('verifyIssuerName: 맞으면 true, 이름·소금이 다르면 false', () => {
    const h = issuerNameHash(salt, '모의 해운');
    expect(verifyIssuerName(' 모의 해운', salt, h)).toBe(true);
    expect(verifyIssuerName('모의 항공', salt, h)).toBe(false);
    expect(verifyIssuerName('모의 해운', new Uint8Array(32).fill(2), h)).toBe(false);
  });
});
