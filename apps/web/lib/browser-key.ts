/**
 * 브라우저 서명 열쇠(ADR-0005, 설계서 6.1). 이메일로 로그인한 증권사·보유자의 Ed25519 열쇠.
 * - 만들 때만 꺼낼 수 있는 열쇠로 한 번 만들어 PBKDF2(310000, SHA-256) + AES-GCM으로 잠근 백업 파일을 만들고,
 *   곧바로 꺼낼 수 없는(extractable false) 열쇠로 다시 들여와 IndexedDB에 둔다. 꺼낼 수 있는 쪽은 바로 버린다(바이트는 0으로 지움).
 * - 백업 파일은 암호 없이는 열리지 않는다. 암호와 열쇠 바이트는 기록(console)에 남기지 않고 서버로도 보내지 않는다(공개키만 서버로).
 * - 저장소는 `@ppr/crypto`의 방식(IndexedDB, CryptoKey를 그대로 저장)을 따르되 그 `ppr` 저장소와 겹치지 않게 DB 이름을 따로 씀(`ppr-browser-key`).
 * - 지갑이 하는 일은 서명뿐(WalletPort): 거래·글 서명. 거래 내용 확인은 lib/tx.ts.
 */
import { getAddressDecoder, partiallySignTransaction, type Address } from '@solana/kit';
import { fromBase64, toBase64 } from './base64';
import type { WalletPort } from './wallet';

export const BACKUP_PBKDF2_ITERATIONS = 310000;
const BACKUP_FORMAT = 'ppr-signing-key-backup';
const IDB_NAME = 'ppr-browser-key';
const IDB_STORE = 'keys';

/** 백업을 여는 암호가 틀림(또는 파일 내용이 바뀜) */
export class BackupPasswordError extends Error {
  constructor() {
    super('백업 파일을 열지 못함: 암호가 틀렸거나 파일이 바뀜');
    this.name = 'BackupPasswordError';
  }
}

/** 백업의 열쇠가 이 계정에 묶인 열쇠가 아님(저장하지 않음) */
export class BackupAccountError extends Error {
  constructor() {
    super('백업의 열쇠가 이 계정의 열쇠가 아님');
    this.name = 'BackupAccountError';
  }
}

/** 백업 파일이 이 서비스의 모양이 아님 */
export class BackupFormatError extends Error {
  constructor() {
    super('백업 파일의 모양이 맞지 않음');
    this.name = 'BackupFormatError';
  }
}

const subtle = () => globalThis.crypto.subtle;
/** BufferSource로 넘길 때 공유 버퍼 타입 문제를 피하려고 새 ArrayBuffer로 복사 */
const buf = (u: Uint8Array): ArrayBuffer => u.slice().buffer as ArrayBuffer;
const ED = { name: 'Ed25519' } as const;

type StoredKey = { privateKey: CryptoKey; publicKey: CryptoKey };

// ---- 보관(IndexedDB) ----

function openIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('이 환경에는 IndexedDB가 없음'));
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(IDB_STORE)) req.result.createObjectStore(IDB_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB를 열지 못함'));
    req.onblocked = () => reject(new Error('IndexedDB가 다른 탭에 막혀 있음'));
  });
}

async function idbPut(accountId: string, v: StoredKey): Promise<void> {
  const db = await openIdb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(v, accountId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('열쇠를 저장하지 못함'));
      tx.onabort = () => reject(tx.error ?? new Error('열쇠를 저장하지 못함'));
    });
  } finally {
    db.close();
  }
}

async function idbGet(accountId: string): Promise<StoredKey | null> {
  const db = await openIdb();
  try {
    const v = await new Promise<unknown>((resolve, reject) => {
      const req = db.transaction(IDB_STORE, 'readonly').objectStore(IDB_STORE).get(accountId);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('열쇠를 읽지 못함'));
    });
    const o = v as Partial<StoredKey> | undefined;
    return o && o.privateKey instanceof CryptoKey && o.publicKey instanceof CryptoKey ? { privateKey: o.privateKey, publicKey: o.publicKey } : null;
  } finally {
    db.close();
  }
}

// ---- 지갑 모양 ----

async function portOf(key: StoredKey): Promise<WalletPort> {
  const raw = new Uint8Array(await subtle().exportKey('raw', key.publicKey));
  const addr = getAddressDecoder().decode(raw) as Address;
  return {
    kind: 'browser',
    address: addr,
    async signTransaction(tx) {
      return partiallySignTransaction([{ privateKey: key.privateKey, publicKey: key.publicKey }], tx);
    },
    async signMessage(bytes) {
      return new Uint8Array(await subtle().sign(ED, key.privateKey, buf(bytes)));
    },
  };
}

// ---- 백업(암호로 잠금) ----

async function wrapKeyFromPassword(password: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const base = await subtle().importKey('raw', buf(new TextEncoder().encode(password.normalize('NFKC'))), 'PBKDF2', false, ['deriveKey']);
  return subtle().deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: buf(salt), iterations },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

async function makeBackup(pkcs8: Uint8Array, publicRaw: Uint8Array, password: string): Promise<Blob> {
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const aes = await wrapKeyFromPassword(password, salt, BACKUP_PBKDF2_ITERATIONS);
  const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv: buf(iv), additionalData: buf(publicRaw) }, aes, buf(pkcs8)));
  const body = {
    format: BACKUP_FORMAT, version: 1, kdf: 'PBKDF2-SHA256', iterations: BACKUP_PBKDF2_ITERATIONS, cipher: 'AES-256-GCM',
    salt: toBase64(salt), iv: toBase64(iv), publicKey: toBase64(publicRaw), ciphertext: toBase64(ct),
  };
  return new Blob([JSON.stringify(body)], { type: 'application/json' });
}

/** 백업 파일 이름: 열쇠 주소 앞 4자 */
export const backupFileName = (address: string): string => `ppr-signing-key-${address.slice(0, 4)}.json`;

/** 꺼낼 수 없는 열쇠로 다시 들여옴. 공개키는 raw에서 */
async function importNonExtractable(pkcs8: Uint8Array, publicRaw: Uint8Array): Promise<StoredKey> {
  const [privateKey, publicKey] = await Promise.all([
    subtle().importKey('pkcs8', buf(pkcs8), ED, false, ['sign']),
    subtle().importKey('raw', buf(publicRaw), ED, true, ['verify']),
  ]);
  return { privateKey, publicKey };
}

/**
 * 열쇠를 만들고 이 브라우저(이 계정 번호)에 꺼낼 수 없게 저장하고, 암호로 잠근 백업 파일을 돌려줌.
 * accountId를 받는 것은 저장 자리를 정하기 위해(brief의 모양에 더함, DECISIONS)
 */
export async function createBrowserKey(password: string, accountId: string): Promise<{ signer: WalletPort; backup: Blob }> {
  if (password.length === 0) throw new Error('백업 암호가 비어 있음');
  const pair = (await subtle().generateKey(ED, true, ['sign', 'verify'])) as CryptoKeyPair;
  const pkcs8 = new Uint8Array(await subtle().exportKey('pkcs8', pair.privateKey));
  const publicRaw = new Uint8Array(await subtle().exportKey('raw', pair.publicKey));
  try {
    const backup = await makeBackup(pkcs8, publicRaw, password);
    const stored = await importNonExtractable(pkcs8, publicRaw);
    await idbPut(accountId, stored);
    return { signer: await portOf(stored), backup };
  } finally {
    pkcs8.fill(0); // 꺼낼 수 있던 쪽(pair.privateKey)은 이 함수 밖으로 나가지 않아 곧 버려짐
  }
}

/** 이 브라우저에 저장된 열쇠. 없으면 null(열쇠 없는 기기) */
export async function loadBrowserKey(accountId: string): Promise<WalletPort | null> {
  const k = await idbGet(accountId);
  return k ? portOf(k) : null;
}

/**
 * 백업 파일을 암호로 열어 이 브라우저에 꺼낼 수 없게 저장함. 암호가 틀리면 BackupPasswordError, 모양이 다르면 BackupFormatError,
 * expectedAddress가 있는데 열쇠 주소가 다르면 BackupAccountError(모두 아무것도 저장하지 않음)
 */
export async function importBackup(file: Blob, password: string, accountId: string, expectedAddress?: string): Promise<WalletPort> {
  let body: { format?: unknown; iterations?: unknown; salt?: unknown; iv?: unknown; publicKey?: unknown; ciphertext?: unknown };
  try {
    body = JSON.parse(await file.text());
  } catch {
    throw new BackupFormatError();
  }
  if (body.format !== BACKUP_FORMAT || typeof body.salt !== 'string' || typeof body.iv !== 'string' || typeof body.publicKey !== 'string'
    || typeof body.ciphertext !== 'string' || typeof body.iterations !== 'number' || !Number.isInteger(body.iterations)
    || body.iterations < 100_000 || body.iterations > 5_000_000) throw new BackupFormatError();
  const salt = fromBase64(body.salt), iv = fromBase64(body.iv), publicRaw = fromBase64(body.publicKey), ct = fromBase64(body.ciphertext);
  if (!salt || !iv || !publicRaw || !ct || publicRaw.length !== 32 || iv.length !== 12 || salt.length < 8) throw new BackupFormatError();
  const aes = await wrapKeyFromPassword(password, salt, body.iterations);
  let pkcs8: Uint8Array;
  try {
    pkcs8 = new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: buf(iv), additionalData: buf(publicRaw) }, aes, buf(ct)));
  } catch {
    throw new BackupPasswordError();
  }
  try {
    const stored = await importNonExtractable(pkcs8, publicRaw);
    const port = await portOf(stored);
    if (expectedAddress !== undefined && port.address !== expectedAddress) throw new BackupAccountError();
    await idbPut(accountId, stored);
    return port;
  } finally {
    pkcs8.fill(0);
  }
}
