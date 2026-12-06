/**
 * 파일 열쇠 감싸기·풀기(7-1번 7절 wrapKey·unwrapKey, 5번 3.5절).
 * 받는 사람의 RSA-OAEP 공개키(2048비트, SHA-256, MGF1도 SHA-256)로 파일 열쇠 32바이트를 암호화. 결과 256바이트.
 */
import { asBuf, RSA_BITS, RSA_OAEP, subtle } from './bytes';
import { DecryptError } from './errors';
import { FILE_KEY_SIZE } from './file';

export const WRAPPED_KEY_SIZE = 256;

/** 파일 열쇠(32바이트)를 spki 공개키로 감쌈. 파일 열쇠 길이가 틀리거나 RSA 2048 공개키가 아니면 던짐(감싸지 않음) */
export async function wrapKey(fileKey: Uint8Array, publicSpki: Uint8Array): Promise<Uint8Array> {
  if (fileKey.length !== FILE_KEY_SIZE) throw new RangeError('파일 열쇠는 32바이트여야 합니다.');
  const pub = await subtle().importKey('spki', asBuf(publicSpki), RSA_OAEP, false, ['encrypt']);
  if ((pub.algorithm as RsaHashedKeyAlgorithm).modulusLength !== RSA_BITS) throw new RangeError('받는 사람의 공개키가 RSA 2048비트가 아닙니다.');
  return new Uint8Array(await subtle().encrypt({ name: 'RSA-OAEP' }, pub, asBuf(fileKey)));
}

/** wrapKey의 반대. 길이가 256이 아니거나, 다른 개인키·바뀐 값이라 풀리지 않거나, 푼 값이 32바이트가 아니면 DecryptError */
export async function unwrapKey(wrapped: Uint8Array, privateKey: CryptoKey): Promise<Uint8Array> {
  if (wrapped.length !== WRAPPED_KEY_SIZE) throw new DecryptError();
  let out: Uint8Array;
  try {
    out = new Uint8Array(await subtle().decrypt({ name: 'RSA-OAEP' }, privateKey, asBuf(wrapped)));
  } catch {
    throw new DecryptError();
  }
  if (out.length !== FILE_KEY_SIZE) {
    out.fill(0);
    throw new DecryptError();
  }
  return out;
}
