// 7-1번 탭 7절과 14.3절: 암호화 열쇠쌍 만들기, 사본 내려받기, 보관, encKeyMessage.
// 암호화 열쇠는 전달함으로 받으려는 열람자의 브라우저만 만든다. 보유자와 플랫폼은 만들지 않는다(DEC-04).
// 브라우저의 기본 암호 기능(crypto.subtle)만 쓴다.
import { concat } from "@ppr/core";

/** 5번 탭 3.5절: RSA-OAEP, SHA-256 (wrap.ts와 같은 값) */
const RSA_OAEP = { name: "RSA-OAEP", hash: "SHA-256" } as const;

/** 7-1번 탭 13.1절 S-06: 지갑이 서명하는 글의 앞부분 */
const ENC_KEY_PREFIX = "ppr:enckey:v1";
/** 7-1번 탭 7절: IndexedDB `ppr`, 저장소 `keys`, 열쇠는 지갑 공개키 */
const DB_NAME = "ppr";
const DB_STORE = "keys";

const subtle = () => globalThis.crypto.subtle;
const buf = (b: Uint8Array): Uint8Array<ArrayBuffer> => new Uint8Array(b);

/**
 * CON-02: RSA-OAEP 2048비트, SHA-256 열쇠쌍. 사본을 한 번 내려받아야 하므로 개인키를 내보낼 수 있게 만든다.
 * 사본을 받은 뒤에는 storeEncKeyPair로 꺼낼 수 없는 형태로 바꿔 보관한다.
 */
export async function createEncKeyPair(): Promise<CryptoKeyPair> {
  return subtle().generateKey(
    { ...RSA_OAEP, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) },
    true,
    ["encrypt", "decrypt"],
  );
}

/**
 * 개인키를 pkcs8로 내보내 `ppr-enc-key-<지갑 앞 4자>.key`로 내려받게 한다.
 * 브라우저(document가 있을 때)에서는 내려받기를 띄우고, 어디서든 파일 이름과 바이트를 돌려준다.
 * 브라우저는 파일이 실제로 저장됐는지 알려 주지 않는다. "내려받기를 눌렀는가"는 화면이 판단한다.
 * @param wallet 열람자 지갑 주소(base58). 파일 이름에 앞 4자를 쓴다
 */
export async function exportKeyBackup(pair: CryptoKeyPair, wallet: string): Promise<{ fileName: string; bytes: Uint8Array<ArrayBuffer> }> {
  const bytes = new Uint8Array(await subtle().exportKey("pkcs8", pair.privateKey));
  const fileName = `ppr-enc-key-${wallet.slice(0, 4)}.key`;
  offerDownload(fileName, bytes);
  return { fileName, bytes };
}

/**
 * 개인키를 내보낼 수 없는 형태로 다시 들여와, 공개키와 함께 IndexedDB에 지갑 주소를 열쇠로 보관한다.
 * 같은 지갑에 이미 있으면 바꾼다.
 * @returns 보관한 열쇠쌍(개인키는 꺼낼 수 없음)
 */
export async function storeEncKeyPair(pair: CryptoKeyPair, wallet: string): Promise<CryptoKeyPair> {
  const pkcs8 = new Uint8Array(await subtle().exportKey("pkcs8", pair.privateKey));
  const stored: CryptoKeyPair = { publicKey: pair.publicKey, privateKey: await importPrivate(pkcs8) };
  await dbPut(wallet, stored);
  return stored;
}

/**
 * 열쇠를 잃었을 때(브라우저를 바꿨거나 저장 자료를 지웠을 때) 사본 파일에서 개인키를 들여와 같은 자리에 보관한다.
 * 공개키는 개인키에서 다시 만든다(다른 요청을 보낼 때 spki가 필요함).
 * @param file 사본 파일(File/Blob) 또는 그 바이트
 */
export async function importKeyBackup(file: Blob | Uint8Array, wallet: string): Promise<CryptoKeyPair> {
  const pkcs8 = file instanceof Uint8Array ? file : new Uint8Array(await file.arrayBuffer());
  let publicKey: CryptoKey;
  let privateKey: CryptoKey;
  try {
    // 공개키를 얻으려고 잠깐만 꺼낼 수 있게 들여오고, 보관하는 것은 꺼낼 수 없는 개인키다.
    const tmp = await subtle().importKey("pkcs8", buf(pkcs8), RSA_OAEP, true, ["decrypt"]);
    const jwk = await subtle().exportKey("jwk", tmp);
    publicKey = await subtle().importKey(
      "jwk", { kty: "RSA", n: jwk.n, e: jwk.e, alg: "RSA-OAEP-256", ext: true }, RSA_OAEP, true, ["encrypt"],
    );
    privateKey = await importPrivate(pkcs8);
  } catch {
    throw new Error("열쇠 사본 파일이 아님");
  }
  const alg = publicKey.algorithm as RsaHashedKeyAlgorithm;
  if (alg.modulusLength !== 2048) throw new Error("열쇠 사본이 RSA 2048비트가 아님");
  const stored: CryptoKeyPair = { publicKey, privateKey };
  await dbPut(wallet, stored);
  return stored;
}

/**
 * 이 브라우저에 보관한 지갑의 열쇠쌍. 없으면 null.
 * 7-1번 탭 7절 표에 없는 함수다. 14.3절 "보관해 둔 개인키로 unwrapKey"와 14.4절 SCR-08
 * "이 브라우저에 개인키가 없으면"을 하려면 보관한 것을 읽는 함수가 있어야 해서 더했다.
 */
export async function loadEncKeyPair(wallet: string): Promise<CryptoKeyPair | null> {
  const v = await dbGet(wallet);
  return v ?? null;
}

/**
 * S-06: 글자 `ppr:enckey:v1` ‖ 공개키(spki). 열람자는 지갑으로 이 바이트에 서명해 암호화 공개키가
 * 그 지갑의 것임을 보이고, 보유자의 브라우저는 올리기 전에 이 바이트로 서명을 검사한다(ed25519).
 */
export function encKeyMessage(spki: Uint8Array): Uint8Array<ArrayBuffer> {
  // 지갑과 WebCrypto(ed25519 검사)에 바로 넘길 수 있게 ArrayBuffer에 놓인 바이트로 돌려준다
  return buf(concat(new TextEncoder().encode(ENC_KEY_PREFIX), spki));
}

function importPrivate(pkcs8: Uint8Array): Promise<CryptoKey> {
  return subtle().importKey("pkcs8", buf(pkcs8), RSA_OAEP, false, ["decrypt"]);
}

function offerDownload(fileName: string, bytes: Uint8Array): void {
  if (typeof document === "undefined") return;
  const url = URL.createObjectURL(new Blob([buf(bytes)], { type: "application/octet-stream" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

function idb(): IDBFactory {
  const f = (globalThis as { indexedDB?: IDBFactory }).indexedDB;
  if (!f) throw new Error("이 환경에는 IndexedDB가 없어 열쇠를 보관할 수 없음");
  return f;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = idb().open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(DB_STORE)) req.result.createObjectStore(DB_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function dbPut(wallet: string, pair: CryptoKeyPair): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(DB_STORE, "readwrite");
      tx.objectStore(DB_STORE).put({ publicKey: pair.publicKey, privateKey: pair.privateKey }, wallet);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

async function dbGet(wallet: string): Promise<CryptoKeyPair | undefined> {
  const db = await openDb();
  try {
    return await new Promise<CryptoKeyPair | undefined>((resolve, reject) => {
      const req = db.transaction(DB_STORE, "readonly").objectStore(DB_STORE).get(wallet);
      req.onsuccess = () => resolve(req.result as CryptoKeyPair | undefined);
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}
