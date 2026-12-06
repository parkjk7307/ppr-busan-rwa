import { sha256 as nobleSha256 } from '@noble/hashes/sha2.js';
import { ASSET_PREFIX } from './constants';
import { checkU8 } from './check';

const utf8 = (s: string) => new TextEncoder().encode(s);

export function sha256(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const buf = new Uint8Array(total);
  let off = 0;
  for (const p of parts) { buf.set(p, off); off += p.length; }
  return nobleSha256(buf);
}

/** ① 앞뒤 공백 제거 ② 영문 대문자 ③ 모든 공백과 ASCII 붙임표(-) 제거 */
export function normalizeId(raw: string): string {
  return raw.trim().replace(/[a-z]/g, (c) => c.toUpperCase()).replace(/[\s-]/gu, '');
}

export function idHash(assetType: number, raw: string): Uint8Array {
  checkU8('assetType', assetType);
  return sha256(ASSET_PREFIX, Uint8Array.of(assetType), utf8(normalizeId(raw)));
}

export function nameHash(name: string): Uint8Array {
  return sha256(utf8(name.trim()));
}

export function newSalt(): Uint8Array {
  return globalThis.crypto.getRandomValues(new Uint8Array(32));
}

export function docHash(salt: Uint8Array, file: Uint8Array): Uint8Array {
  return sha256(salt, file);
}

export function toHex(b: Uint8Array): string {
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

const HEX_PAIRS = /^(?:[0-9a-fA-F]{2})*$/;

/** toHex의 거꾸로. 소문자·대문자 16진수의 짝수 길이만 받고, 아니면 RangeError(공백, 0x 머리도 받지 않음) */
export function fromHex(hex: string): Uint8Array {
  if (!HEX_PAIRS.test(hex)) throw new RangeError(`16진수가 아님(짝수 길이의 0-9a-f만): ${hex.slice(0, 16)}`);
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(2 * i, 2 * i + 2), 16);
  return out;
}
