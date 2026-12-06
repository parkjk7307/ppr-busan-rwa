import { sha256 } from './hash';
import { check32 } from './check';

const utf8 = (s: string) => new TextEncoder().encode(s);

/** 발행자 이름 지문 = sha256(소금 32바이트 ‖ utf8(이름.trim())) */
export function issuerNameHash(salt: Uint8Array, name: string): Uint8Array {
  check32('salt', salt);
  return sha256(salt, utf8(name.trim()));
}

export function verifyIssuerName(name: string, salt: Uint8Array, onChainHash: Uint8Array): boolean {
  const h = issuerNameHash(salt, name);
  if (onChainHash.length !== h.length) return false;
  let diff = 0;
  for (let i = 0; i < h.length; i++) diff |= h[i] ^ onChainHash[i];
  return diff === 0;
}
