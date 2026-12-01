// 7-1번 탭 7절 wrapKey, unwrapKey. 5번 탭 3.5절: 받는 사람의 RSA-OAEP 공개키(2048비트, SHA-256)로
// 파일 열쇠를 암호화한다. 결과는 256바이트. 받는 사람의 개인키로만 풀린다.
// 플랫폼(서버)은 공개키와 감싼 열쇠만 다루고, 풀 수 있는 개인키는 갖지 않는다(DEC-04, REQ-N-01).

const RSA_OAEP = { name: "RSA-OAEP", hash: "SHA-256" } as const;
const WRAPPED_LEN = 256;
const FILE_KEY_LEN = 32;

const subtle = () => globalThis.crypto.subtle;
const buf = (b: Uint8Array): Uint8Array<ArrayBuffer> => new Uint8Array(b);

/**
 * ENC-04의 ④: 파일 열쇠를 받는 사람의 공개키로 감싼다.
 * @param publicKey 요청에 든 공개키. spki 바이트(API-07의 encPubkey를 base64에서 푼 것) 또는 CryptoKey
 */
export async function wrapKey(fileKey: Uint8Array, publicKey: Uint8Array | CryptoKey): Promise<Uint8Array<ArrayBuffer>> {
  if (fileKey.length !== FILE_KEY_LEN) throw new Error("파일 열쇠는 32바이트여야 함");
  const key = publicKey instanceof Uint8Array
    ? await subtle().importKey("spki", buf(publicKey), RSA_OAEP, false, ["encrypt"])
    : publicKey;
  const wrapped = new Uint8Array(await subtle().encrypt({ name: "RSA-OAEP" }, key, buf(fileKey)));
  if (wrapped.length !== WRAPPED_LEN) throw new Error("감싼 열쇠가 256바이트가 아님: 공개키가 RSA 2048비트가 아님");
  return wrapped;
}

/**
 * ENC-05의 ②: wrapKey의 반대. 다른 사람의 개인키나 바뀐 감싼 열쇠는 오류.
 * @param privateKey 브라우저에 보관한 개인키(loadEncKeyPair 또는 importKeyBackup의 결과)
 * @returns 파일 열쇠 32바이트
 */
export async function unwrapKey(wrapped: Uint8Array, privateKey: CryptoKey): Promise<Uint8Array<ArrayBuffer>> {
  if (wrapped.length !== WRAPPED_LEN) throw new Error("감싼 열쇠는 256바이트여야 함");
  let fileKey: Uint8Array<ArrayBuffer>;
  try {
    fileKey = new Uint8Array(await subtle().decrypt({ name: "RSA-OAEP" }, privateKey, buf(wrapped)));
  } catch {
    throw new Error("감싼 열쇠를 풀 수 없음: 이 열쇠로 감싼 것이 아님");
  }
  if (fileKey.length !== FILE_KEY_LEN) throw new Error("풀어 낸 파일 열쇠가 32바이트가 아님");
  return fileKey;
}
