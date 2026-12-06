/** 내부 도우미. 암호 계산은 하지 않는다 */

/** WebCrypto가 받는 꼴(ArrayBuffer 위의 Uint8Array). 이미 그 꼴이면 그대로, 아니면(SharedArrayBuffer 등) 복사 */
export function asBuf(u: Uint8Array): Uint8Array<ArrayBuffer> {
  return u.buffer instanceof ArrayBuffer ? (u as Uint8Array<ArrayBuffer>) : new Uint8Array(u);
}

export function subtle(): SubtleCrypto {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new Error('이 환경에는 crypto.subtle이 없습니다(https 또는 localhost에서 여세요).');
  return s;
}

export function randomBytes(n: number): Uint8Array<ArrayBuffer> {
  return globalThis.crypto.getRandomValues(new Uint8Array(n));
}

/** RSA-OAEP 2048, SHA-256(7-1번 7절). keys.ts·wrap.ts가 함께 씀 */
export const RSA_BITS = 2048;
export const RSA_OAEP: RsaHashedImportParams = { name: 'RSA-OAEP', hash: 'SHA-256' };
