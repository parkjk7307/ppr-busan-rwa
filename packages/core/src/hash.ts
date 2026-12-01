// 7-1번 탭 3.2절, 5번 탭 3.2절
import { sha256 as nobleSha256 } from "@noble/hashes/sha2.js";
import { ASSET_PREFIX } from "./constants";

const enc = new TextEncoder();

export function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

export function toHex(b: Uint8Array): string {
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

export function fromHex(h: string): Uint8Array {
  if (h.length % 2 !== 0 || /[^0-9a-f]/i.test(h)) throw new Error("16진수가 아님");
  return Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16));
}

export function sha256(data: Uint8Array): Uint8Array {
  return nobleSha256(data);
}

/** ① 앞뒤 공백을 뗀다 ② 영문(a~z)만 대문자로 ③ 공백과 붙임표(-)를 모두 지운다.
 *  ②에 toUpperCase()를 쓰지 않는다. 영문 밖의 글자까지 바꿔(ß→SS, ﬁ→FI 등) 5번 탭 3.2절 "영문은 대문자로"보다 넓기 때문이다 */
export function normalizeId(raw: string): string {
  return raw.trim().replace(/[a-z]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 32)).replace(/[\s-]/g, "");
}

/** SHA-256( ASSET_PREFIX ‖ 종류 1바이트 ‖ normalizeId(raw)의 UTF-8 ) */
export function idHash(assetType: number, raw: string): Uint8Array {
  return sha256(concat(enc.encode(ASSET_PREFIX), Uint8Array.of(assetType), enc.encode(normalizeId(raw))));
}

/** SHA-256( 앞뒤 공백을 떼낸 이름의 UTF-8 ) */
export function nameHash(name: string): Uint8Array {
  return sha256(enc.encode(name.trim()));
}

/** 안전한 난수로 32바이트 */
export function newSalt(): Uint8Array {
  return globalThis.crypto.getRandomValues(new Uint8Array(32));
}

/** SHA-256( salt ‖ file ) */
export function docHash(salt: Uint8Array, file: Uint8Array): Uint8Array {
  if (salt.length !== 32) throw new Error("소금은 32바이트여야 함");
  return sha256(concat(salt, file));
}
