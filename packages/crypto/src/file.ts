// 7-1번 탭 7절 encryptBundle, decryptBundle (깨진 백틱 `encrypt``Bundle(``bytes)`을 바로잡은 이름, 점검 보고서 B-22)
// 5번 탭 3.5절: AES-256-GCM, 파일 열쇠 32바이트와 초기값 12바이트를 올릴 때마다 새로 만듦.
// 암호문 파일 = 글자 `PPR1` 4바이트 ‖ 초기값 12바이트 ‖ 암호화 결과(GCM 인증값 16바이트 포함).
// 브라우저의 기본 암호 기능(crypto.subtle)만 쓴다. Node 22에서도 같은 코드가 돈다.
import { CIPHER_MAGIC } from "@ppr/core";

/** 암호문 파일의 머리 글자 (5번 탭 3.5절). 값은 core의 CIPHER_MAGIC 하나만 씀 (중계 서버의 API-04 검사와 같은 값) */
const MAGIC = new TextEncoder().encode(CIPHER_MAGIC);
const KEY_LEN = 32;
const IV_LEN = 12;
const TAG_LEN = 16;

const subtle = () => globalThis.crypto.subtle;

/** WebCrypto에 넘길 때 ArrayBuffer에 놓인 사본으로 맞춘다 */
function buf(b: Uint8Array): Uint8Array<ArrayBuffer> {
  return new Uint8Array(b);
}

async function aesKey(fileKey: Uint8Array, usage: "encrypt" | "decrypt"): Promise<CryptoKey> {
  if (fileKey.length !== KEY_LEN) throw new Error("파일 열쇠는 32바이트여야 함");
  return subtle().importKey("raw", buf(fileKey), { name: "AES-GCM" }, false, [usage]);
}

/**
 * ENC-04의 ②③: 증빙 묶음 파일(ZIP)의 바이트 전체를 잠근다.
 * 소금과 파일 이름은 묶음 안에 있어 따로 넣지 않는다.
 * @returns blob: 암호문 파일(`PPR1` ‖ 초기값 ‖ 결과), fileKey: 파일 열쇠 32바이트(wrapKey로 감싸 보냄)
 */
export async function encryptBundle(bytes: Uint8Array): Promise<{ blob: Uint8Array<ArrayBuffer>; fileKey: Uint8Array<ArrayBuffer> }> {
  const fileKey = globalThis.crypto.getRandomValues(new Uint8Array(KEY_LEN));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(IV_LEN));
  const key = await aesKey(fileKey, "encrypt");
  const ct = new Uint8Array(await subtle().encrypt({ name: "AES-GCM", iv }, key, buf(bytes)));
  const blob = new Uint8Array(MAGIC.length + IV_LEN + ct.length);
  blob.set(MAGIC, 0);
  blob.set(iv, MAGIC.length);
  blob.set(ct, MAGIC.length + IV_LEN);
  return { blob, fileKey };
}

/**
 * ENC-05의 ②: encryptBundle의 반대. 앞 4바이트가 `PPR1`이 아니면 오류.
 * 파일 열쇠가 다르거나 암호문이 한 바이트라도 바뀌면 GCM 인증이 깨져 오류가 난다.
 * @returns 증빙 묶음 파일의 바이트
 */
export async function decryptBundle(blob: Uint8Array, fileKey: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  if (blob.length < MAGIC.length || MAGIC.some((b, i) => blob[i] !== b)) {
    throw new Error(`암호문 파일이 아님: 앞 ${MAGIC.length}바이트가 ${CIPHER_MAGIC}이 아님`);
  }
  if (blob.length < MAGIC.length + IV_LEN + TAG_LEN) throw new Error("암호문 파일이 너무 짧음");
  const iv = buf(blob.subarray(MAGIC.length, MAGIC.length + IV_LEN));
  const key = await aesKey(fileKey, "decrypt");
  try {
    return new Uint8Array(await subtle().decrypt({ name: "AES-GCM", iv }, key, buf(blob.subarray(MAGIC.length + IV_LEN))));
  } catch {
    throw new Error("풀 수 없음: 파일 열쇠가 다르거나 암호문이 바뀜");
  }
}
