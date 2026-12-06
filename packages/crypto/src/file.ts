/**
 * 증빙 묶음 잠그기·풀기(7-1번 7절 encryptBundle·decryptBundle, 5번 3.5절).
 * 암호문 파일 = 글자 `PPR1` 4바이트 ‖ 초기값 12바이트 ‖ AES-256-GCM 결과(암호문 ‖ 꼬리표 16바이트).
 * 파일 열쇠 32바이트와 초기값 12바이트는 잠글 때마다 crypto.getRandomValues로 새로 만든다. 계산은 crypto.subtle만 쓴다.
 */
import { asBuf, randomBytes, subtle } from './bytes';
import { BlobFormatError, DecryptError } from './errors';

export const BLOB_MAGIC = 'PPR1';
export const IV_SIZE = 12;
export const FILE_KEY_SIZE = 32;
/** AES-GCM 꼬리표 128비트 */
export const GCM_TAG_SIZE = 16;
/** 암호문 파일 길이 - 묶음 길이 = 4 + 12 + 16 */
export const BLOB_OVERHEAD = BLOB_MAGIC.length + IV_SIZE + GCM_TAG_SIZE;

const MAGIC = new TextEncoder().encode(BLOB_MAGIC);
const AES_GCM = (iv: Uint8Array<ArrayBuffer>): AesGcmParams => ({ name: 'AES-GCM', iv, tagLength: GCM_TAG_SIZE * 8 });

/** 묶음 n바이트를 잠근 암호문 파일의 길이(n + 32). 한도(HANDOFF_MAX_BYTES)를 잠그기 전에 견주는 데 씀(P4-19) */
export function encryptedSize(bundleLength: number): number {
  if (!Number.isSafeInteger(bundleLength) || bundleLength < 0) throw new RangeError('묶음 길이는 0 이상의 정수여야 합니다.');
  return bundleLength + BLOB_OVERHEAD;
}

/** ① 파일 열쇠 32·초기값 12를 새로 ② 묶음 바이트 전체를 AES-256-GCM으로 ③ PPR1 ‖ 초기값 ‖ 결과. 암호문과 파일 열쇠를 돌려줌 */
export async function encryptBundle(bytes: Uint8Array): Promise<{ blob: Uint8Array; fileKey: Uint8Array }> {
  const fileKey = randomBytes(FILE_KEY_SIZE);
  const iv = randomBytes(IV_SIZE);
  const key = await subtle().importKey('raw', fileKey, 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(await subtle().encrypt(AES_GCM(iv), key, asBuf(bytes)));
  const blob = new Uint8Array(MAGIC.length + IV_SIZE + ct.length);
  blob.set(MAGIC, 0);
  blob.set(iv, MAGIC.length);
  blob.set(ct, MAGIC.length + IV_SIZE);
  return { blob, fileKey };
}

/**
 * encryptBundle의 반대. 앞 4바이트가 PPR1이 아니거나 32바이트보다 짧으면 BlobFormatError(풀어 보지 않음).
 * 파일 열쇠가 32바이트가 아니거나 꼬리표가 맞지 않으면 DecryptError(부분 평문을 돌려주지 않음).
 */
export async function decryptBundle(blob: Uint8Array, fileKey: Uint8Array): Promise<Uint8Array> {
  if (blob.length < MAGIC.length || !MAGIC.every((b, i) => blob[i] === b)) throw new BlobFormatError();
  if (blob.length < BLOB_OVERHEAD) throw new BlobFormatError('전달함 파일이 너무 짧습니다.');
  if (fileKey.length !== FILE_KEY_SIZE) throw new DecryptError();
  const iv = blob.slice(MAGIC.length, MAGIC.length + IV_SIZE);
  const ct = blob.subarray(MAGIC.length + IV_SIZE);
  try {
    const key = await subtle().importKey('raw', asBuf(fileKey), 'AES-GCM', false, ['decrypt']);
    return new Uint8Array(await subtle().decrypt(AES_GCM(iv), key, asBuf(ct)));
  } catch {
    throw new DecryptError();
  }
}
