/**
 * 암호화 열쇠쌍 만들기, 사본, 보관(7-1번 7절·14.3절, 5번 3.5절, P4-15). 전달함으로 받으려는 열람자만 쓴다.
 * - 개인키는 열쇠 사본 파일(pkcs8) 한 번 말고는 밖으로 나가지 않는다. 보관할 때는 꺼낼 수 없는(extractable false) 형태로 다시 들여온다.
 * - 보관은 KeyStore 인터페이스 뒤에 둔다. 기본은 IndexedDB(DB `ppr`, 저장소 `keys`, 열쇠 = 지갑 주소), 단위 시험은 memoryKeyStore.
 * - 열쇠·사본 바이트를 기록(console)에 남기지 않는다. 다 쓴 사본 복사본은 0으로 지운다(JWK 글자는 지울 수 없어 참조만 놓음).
 */
import { asBuf, RSA_BITS, RSA_OAEP, randomBytes, subtle } from './bytes';
import { KeyBackupError } from './errors';

export const ENC_KEY_MESSAGE_PREFIX = 'ppr:enckey:v1';

/** RSA-OAEP 2048비트, 지수 65537, SHA-256 열쇠쌍. 사본을 만들 수 있게 내보낼 수 있음(보관 전에 storeEncKeyPair가 꺼낼 수 없게 바꿈) */
export async function createEncKeyPair(): Promise<CryptoKeyPair> {
  return subtle().generateKey(
    { name: 'RSA-OAEP', modulusLength: RSA_BITS, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['encrypt', 'decrypt'],
  );
}

/** 공개키를 spki(DER) 바이트로 */
export async function exportPublicSpki(key: CryptoKey): Promise<Uint8Array> {
  return new Uint8Array(await subtle().exportKey('spki', key));
}

/**
 * RSA 2048비트 RSA-OAEP 공개키(spki DER)인가. 중계 서버 API-06의 `BAD_KEY` 검사(7-1번 14.2절 ③)가 이것을 쓴다(PF4-10).
 * 서명이 맞는지는 보지 않는다(보유자 브라우저가 봄). 지수는 보지 않는다(P3-17과 같음).
 */
export async function isRsa2048Spki(der: Uint8Array): Promise<boolean> {
  try {
    const k = await subtle().importKey('spki', asBuf(der), RSA_OAEP, false, ['encrypt']);
    const alg = k.algorithm as RsaHashedKeyAlgorithm;
    return k.type === 'public' && alg.name === 'RSA-OAEP' && alg.modulusLength === RSA_BITS;
  } catch {
    return false;
  }
}

/** 지갑이 이 바이트에 서명해 암호화 공개키가 그 지갑의 것임을 보임: ASCII `ppr:enckey:v1` ‖ spki(구분 바이트 없음) */
export function encKeyMessage(spki: Uint8Array): Uint8Array {
  const prefix = new TextEncoder().encode(ENC_KEY_MESSAGE_PREFIX);
  const out = new Uint8Array(prefix.length + spki.length);
  out.set(prefix, 0);
  out.set(spki, prefix.length);
  return out;
}

/** 열쇠 사본: 개인키 pkcs8 바이트 그대로, 파일 이름 `ppr-enc-key-<지갑 앞 4자>.key`. 내려받게 하는 것은 화면이 함 */
export async function exportKeyBackup(pair: CryptoKeyPair, wallet: string): Promise<{ bytes: Uint8Array; fileName: string }> {
  return {
    bytes: new Uint8Array(await subtle().exportKey('pkcs8', pair.privateKey)),
    fileName: `ppr-enc-key-${wallet.slice(0, 4)}.key`,
  };
}

// ── 보관 ──

export type StoredEncKey = { privateKey: CryptoKey; publicSpki: Uint8Array };

export interface KeyStore {
  get(wallet: string): Promise<StoredEncKey | null>;
  put(wallet: string, v: StoredEncKey): Promise<void>;
}

/** 메모리 보관(단위 시험용). 공개키 배열은 넣을 때와 꺼낼 때 복사해 밖과 버퍼를 나누지 않음 */
export function memoryKeyStore(): KeyStore {
  const m = new Map<string, StoredEncKey>();
  return {
    async get(wallet) {
      const v = m.get(wallet);
      return v ? { privateKey: v.privateKey, publicSpki: new Uint8Array(v.publicSpki) } : null;
    },
    async put(wallet, v) {
      m.set(wallet, { privateKey: v.privateKey, publicSpki: new Uint8Array(v.publicSpki) });
    },
  };
}

const IDB_NAME = 'ppr';
const IDB_STORE = 'keys';
const IDB_VERSION = 1;

function openIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('이 환경에는 IndexedDB가 없습니다.'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(IDB_STORE)) req.result.createObjectStore(IDB_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB를 열지 못했습니다.'));
    req.onblocked = () => {
      reject(new Error('IndexedDB가 다른 탭에 막혀 있습니다.'));
      // 나중에 열기가 성공해도 아무도 받지 않으므로 바로 닫는다(다른 탭의 업그레이드를 계속 막지 않게)
      req.addEventListener('success', () => req.result.close());
    };
  });
}

function isStored(v: unknown): v is StoredEncKey {
  const o = v as Partial<StoredEncKey> | undefined;
  return !!o && typeof CryptoKey !== 'undefined' && o.privateKey instanceof CryptoKey && o.publicSpki instanceof Uint8Array;
}

/** 브라우저 IndexedDB 보관(DB `ppr`, 저장소 `keys`, 열쇠 = 지갑 주소). CryptoKey는 꺼낼 수 없는 그대로 저장됨(구조화 복제) */
export function indexedDbKeyStore(): KeyStore {
  return {
    async get(wallet) {
      const db = await openIdb();
      try {
        const v = await new Promise<unknown>((resolve, reject) => {
          const req = db.transaction(IDB_STORE, 'readonly').objectStore(IDB_STORE).get(wallet);
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error ?? new Error('열쇠를 읽지 못했습니다.'));
        });
        return isStored(v) ? { privateKey: v.privateKey, publicSpki: new Uint8Array(v.publicSpki) } : null;
      } finally {
        db.close();
      }
    },
    async put(wallet, v) {
      const db = await openIdb();
      try {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(IDB_STORE, 'readwrite');
          tx.objectStore(IDB_STORE).put({ privateKey: v.privateKey, publicSpki: new Uint8Array(v.publicSpki) }, wallet);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error ?? new Error('열쇠를 보관하지 못했습니다.'));
          tx.onabort = () => reject(tx.error ?? new Error('열쇠 보관이 취소됐습니다.'));
        });
      } finally {
        db.close();
      }
    },
  };
}

/** pkcs8 바이트를 꺼낼 수 없는 RSA-OAEP 개인키로 들여옴 */
function importPrivate(pkcs8: Uint8Array<ArrayBuffer>, extractable: boolean): Promise<CryptoKey> {
  return subtle().importKey('pkcs8', pkcs8, RSA_OAEP, extractable, ['decrypt']);
}

/** 개인키를 꺼낼 수 없는 형태로 다시 들여와 공개키(spki)와 함께 지갑 자리에 보관 */
export async function storeEncKeyPair(pair: CryptoKeyPair, wallet: string, store: KeyStore = indexedDbKeyStore()): Promise<StoredEncKey> {
  const pkcs8 = new Uint8Array(await subtle().exportKey('pkcs8', pair.privateKey));
  let privateKey: CryptoKey;
  try {
    privateKey = await importPrivate(pkcs8, false);
  } finally {
    pkcs8.fill(0);
  }
  const v: StoredEncKey = { privateKey, publicSpki: await exportPublicSpki(pair.publicKey) };
  await store.put(wallet, v);
  return v;
}

/**
 * 열쇠 사본(pkcs8)을 들여와 같은 자리에 보관. 공개키는 개인키의 JWK(n, e)로 되살림(P4-15).
 * RSA 2048 RSA-OAEP 개인키가 아니거나, 되살린 공개키로 감싼 값을 그 개인키로 풀지 못하면 KeyBackupError이고 보관하지 않음.
 */
export async function importKeyBackup(bytes: Uint8Array, wallet: string, store: KeyStore = indexedDbKeyStore()): Promise<StoredEncKey> {
  const copy = new Uint8Array(bytes);
  try {
    let publicSpki: Uint8Array;
    let privateKey: CryptoKey;
    try {
      let jwk: JsonWebKey | undefined = await subtle().exportKey('jwk', await importPrivate(copy, true));
      const pubJwk: JsonWebKey = { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RSA-OAEP-256', ext: true };
      jwk = undefined;
      const pub = await subtle().importKey('jwk', pubJwk, RSA_OAEP, true, ['encrypt']);
      if ((pub.algorithm as RsaHashedKeyAlgorithm).modulusLength !== RSA_BITS) throw new KeyBackupError();
      publicSpki = await exportPublicSpki(pub);
      privateKey = await importPrivate(copy, false);
      // 짝 확인: 되살린 공개키로 감싼 무작위 값을 들여온 개인키가 풀어야 함
      const probe = randomBytes(32);
      const wrapped = await subtle().encrypt({ name: 'RSA-OAEP' }, pub, probe);
      const back = new Uint8Array(await subtle().decrypt({ name: 'RSA-OAEP' }, privateKey, wrapped));
      if (back.length !== probe.length || !back.every((b, i) => b === probe[i])) throw new KeyBackupError();
    } catch {
      throw new KeyBackupError();
    }
    const v: StoredEncKey = { privateKey, publicSpki };
    await store.put(wallet, v);
    return v;
  } finally {
    copy.fill(0);
  }
}

/** 이 브라우저에 보관된 그 지갑의 열쇠. 없으면 null */
export async function loadEncKey(wallet: string, store: KeyStore = indexedDbKeyStore()): Promise<StoredEncKey | null> {
  return store.get(wallet);
}
