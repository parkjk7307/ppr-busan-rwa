/**
 * @ppr/crypto 단위 시험(7-1번 7절·11절: TC-ENC-07의 열쇠 부분). P4 Task 7(W7-1).
 * Node의 globalThis.crypto(WebCrypto)로 돈다. 열쇠 보관은 memoryKeyStore(P4-15). IndexedDB 보관은 화면 e2e(Task 9)가 확인한다.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { constants, createPrivateKey, generateKeyPairSync, privateDecrypt, publicEncrypt } from 'node:crypto';
import { generateKeyPair, getAddressFromPublicKey, signBytes, verifySignature, type SignatureBytes } from '@solana/kit';
import { HANDOFF_MAX_BYTES } from '@ppr/core';
import {
  BLOB_MAGIC, ENC_KEY_MESSAGE_PREFIX, FILE_KEY_SIZE, IV_SIZE, WRAPPED_KEY_SIZE, GCM_TAG_SIZE, BLOB_OVERHEAD,
  BlobFormatError, DecryptError, KeyBackupError,
  createEncKeyPair, exportPublicSpki, exportKeyBackup, importKeyBackup, storeEncKeyPair, loadEncKey, memoryKeyStore,
  encryptBundle, decryptBundle, encryptedSize, wrapKey, unwrapKey, encKeyMessage, isRsa2048Spki,
} from '../src/index';

const hex = (s: string) => Uint8Array.from(s.match(/../g) ?? [], (h) => parseInt(h, 16));
const ascii = (s: string) => new TextEncoder().encode(s);
const cat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};
const WALLET = 'EhZLerfNeMqj4f6D47i28ajabeaunsgYU9MfDUcYTkey';
const OTHER_WALLET = 'GxLf1111111111111111111111111111111111buYb';
const BUNDLE = ascii('PK\u0003\u0004 모의 증빙 묶음 PPR-PLAINTEXT-CHECK deposit-secret.csv');

let pair: CryptoKeyPair;
let other: CryptoKeyPair;
beforeAll(async () => {
  [pair, other] = await Promise.all([createEncKeyPair(), createEncKeyPair()]);
});

describe('상수(7-1번 7절, 5번 3.5절)', () => {
  it('이름과 값', () => {
    expect(ENC_KEY_MESSAGE_PREFIX).toBe('ppr:enckey:v1');
    expect(BLOB_MAGIC).toBe('PPR1');
    expect(IV_SIZE).toBe(12);
    expect(FILE_KEY_SIZE).toBe(32);
    expect(WRAPPED_KEY_SIZE).toBe(256);
    expect(GCM_TAG_SIZE).toBe(16);
    expect(BLOB_OVERHEAD).toBe(4 + 12 + 16);
  });
});

describe('createEncKeyPair', () => {
  it('RSA-OAEP 2048, 지수 65537, SHA-256, 내보낼 수 있음', () => {
    const alg = pair.publicKey.algorithm as RsaHashedKeyAlgorithm;
    expect(alg.name).toBe('RSA-OAEP');
    expect(alg.modulusLength).toBe(2048);
    expect(Array.from(alg.publicExponent)).toEqual([1, 0, 1]);
    expect(alg.hash.name).toBe('SHA-256');
    expect(pair.privateKey.extractable).toBe(true);
  });

  it('exportPublicSpki가 isRsa2048Spki를 통과(서버 API-06 검사와 맞물림)', async () => {
    const spki = await exportPublicSpki(pair.publicKey);
    expect(spki).toBeInstanceOf(Uint8Array);
    expect(await isRsa2048Spki(spki)).toBe(true);
    // Node가 만든 RSA 2048 spki(Buffer)도 통과
    const n = generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ format: 'der', type: 'spki' });
    expect(await isRsa2048Spki(n)).toBe(true);
  });
});

describe('isRsa2048Spki(Uint8Array) — RSA 2048 spki가 아니면 false', () => {
  it('RSA 1024, RSA 4096, RSA-PSS, EC, 아무 바이트, 빈 바이트, 개인키(pkcs8)', async () => {
    const rsa4096 = generateKeyPairSync('rsa', { modulusLength: 4096 }).publicKey.export({ format: 'der', type: 'spki' });
    const rsa1024 = generateKeyPairSync('rsa', { modulusLength: 1024 }).publicKey.export({ format: 'der', type: 'spki' });
    const pss = generateKeyPairSync('rsa-pss', { modulusLength: 2048 }).publicKey.export({ format: 'der', type: 'spki' });
    const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey.export({ format: 'der', type: 'spki' });
    const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
    for (const b of [rsa1024, rsa4096, pss, ec, crypto.getRandomValues(new Uint8Array(294)), new Uint8Array(0), pkcs8]) {
      expect(await isRsa2048Spki(new Uint8Array(b))).toBe(false);
    }
  });
});

describe('encryptBundle / decryptBundle (AES-256-GCM, PPR1 ‖ 초기값 12 ‖ 결과)', () => {
  it('되돌리면 같은 바이트. 앞 4바이트 PPR1, 길이 = 4 + 12 + n + 16, 파일 열쇠 32바이트', async () => {
    const { blob, fileKey } = await encryptBundle(BUNDLE);
    expect(Array.from(blob.subarray(0, 4))).toEqual(Array.from(ascii('PPR1')));
    expect(blob.length).toBe(4 + 12 + BUNDLE.length + 16);
    expect(blob.length).toBe(encryptedSize(BUNDLE.length));
    expect(fileKey.length).toBe(32);
    expect(await decryptBundle(blob, fileKey)).toEqual(BUNDLE);
  });

  it('잠근 결과에 평문이 보이지 않음', async () => {
    const { blob } = await encryptBundle(BUNDLE);
    const text = new TextDecoder('latin1').decode(blob);
    expect(text).not.toContain('PPR-PLAINTEXT-CHECK');
    expect(text).not.toContain('deposit-secret.csv');
  });

  it('같은 입력을 두 번 잠그면 blob·fileKey·초기값이 다름', async () => {
    const a = await encryptBundle(BUNDLE);
    const b = await encryptBundle(BUNDLE);
    expect(a.blob).not.toEqual(b.blob);
    expect(a.fileKey).not.toEqual(b.fileKey);
    expect(a.blob.subarray(4, 16)).not.toEqual(b.blob.subarray(4, 16));
  });

  it('초기값은 잠글 때마다 새로: 200번 잠가 초기값과 파일 열쇠가 모두 다름', async () => {
    const ivs = new Set<string>();
    const keys = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const { blob, fileKey } = await encryptBundle(new Uint8Array(1));
      ivs.add(Buffer.from(blob.subarray(4, 16)).toString('hex'));
      keys.add(Buffer.from(fileKey).toString('hex'));
    }
    expect(ivs.size).toBe(200);
    expect(keys.size).toBe(200);
  });

  it('빈 바이트도 되돌림(길이 32)', async () => {
    const { blob, fileKey } = await encryptBundle(new Uint8Array(0));
    expect(blob.length).toBe(32);
    expect(await decryptBundle(blob, fileKey)).toEqual(new Uint8Array(0));
  });

  it('입력 배열을 바꾸지 않고, 돌려준 값이 입력과 버퍼를 나누지 않음', async () => {
    const input = new Uint8Array(BUNDLE);
    const { blob, fileKey } = await encryptBundle(input);
    expect(input).toEqual(BUNDLE);
    const out = await decryptBundle(blob, fileKey);
    out.fill(0);
    expect(await decryptBundle(blob, fileKey)).toEqual(BUNDLE);
  });

  // 알려진 값: 7-1번에는 암호화의 맞춰 볼 값이 없어, GCM 명세(McGrew·Viega, "The Galois/Counter Mode of Operation")의
  // AES-256 시험 사례 13·14를 PPR1 꼴로 싸서 decryptBundle로 품. 형식(머리·초기값·결과·꼬리표의 순서)과 AES-256-GCM을 함께 확인
  it('알려진 값: GCM 명세 시험 사례 13(빈 평문)과 14(0 16바이트)', async () => {
    const K = new Uint8Array(32);
    const IV = new Uint8Array(12);
    const case13 = cat(ascii('PPR1'), IV, hex('530f8afbc74536b9a963b4f1c4cb738b'));
    expect(await decryptBundle(case13, K)).toEqual(new Uint8Array(0));
    const case14 = cat(ascii('PPR1'), IV, hex('cea7403d4d606b6e074ec5d3baf39d18'), hex('d0d1c8a799996bf0265b98b5d48ab919'));
    expect(await decryptBundle(case14, K)).toEqual(new Uint8Array(16));
  });
});

describe('TC-ENC-07 열쇠 부분: 다른 열쇠·바뀐 암호문은 열리지 않음(쓰레기 값이 아니라 오류)', () => {
  it('틀린 파일 열쇠 → DecryptError', async () => {
    const { blob } = await encryptBundle(BUNDLE);
    await expect(decryptBundle(blob, crypto.getRandomValues(new Uint8Array(32)))).rejects.toBeInstanceOf(DecryptError);
  });

  it('파일 열쇠가 32바이트가 아님(16바이트 = AES-128로 풀리면 안 됨) → DecryptError', async () => {
    const { blob, fileKey } = await encryptBundle(BUNDLE);
    await expect(decryptBundle(blob, fileKey.subarray(0, 16))).rejects.toBeInstanceOf(DecryptError);
    await expect(decryptBundle(blob, new Uint8Array(0))).rejects.toBeInstanceOf(DecryptError);
  });

  it('blob 한 바이트를 바꾸면(초기값, 결과의 처음·중간, 꼬리표의 끝) → DecryptError', async () => {
    const { blob, fileKey } = await encryptBundle(BUNDLE);
    for (const at of [4, 15, 16, 16 + Math.floor(BUNDLE.length / 2), blob.length - 1]) {
      const t = new Uint8Array(blob);
      t[at] ^= 0x01;
      await expect(decryptBundle(t, fileKey)).rejects.toBeInstanceOf(DecryptError);
    }
  });

  it('꼬리표를 잘라 내거나 바이트를 덧붙이면 → DecryptError', async () => {
    const { blob, fileKey } = await encryptBundle(BUNDLE);
    await expect(decryptBundle(blob.subarray(0, blob.length - 1), fileKey)).rejects.toBeInstanceOf(DecryptError);
    await expect(decryptBundle(cat(blob, new Uint8Array(1)), fileKey)).rejects.toBeInstanceOf(DecryptError);
  });

  it('앞 4바이트가 PPR1이 아니면 BlobFormatError(풀어 보지 않음)', async () => {
    const { blob, fileKey } = await encryptBundle(BUNDLE);
    const t = new Uint8Array(blob);
    t.set(ascii('PPR2'), 0);
    await expect(decryptBundle(t, fileKey)).rejects.toBeInstanceOf(BlobFormatError);
    await expect(decryptBundle(blob.subarray(4), fileKey)).rejects.toBeInstanceOf(BlobFormatError);
  });

  it('너무 짧음(머리 + 초기값 + 꼬리표 32바이트보다 짧음) → BlobFormatError', async () => {
    const K = new Uint8Array(32);
    for (const b of [new Uint8Array(0), ascii('PPR'), ascii('PPR1'), cat(ascii('PPR1'), new Uint8Array(27))]) {
      await expect(decryptBundle(b, K)).rejects.toBeInstanceOf(BlobFormatError);
    }
  });

  it('다른 열쇠쌍의 개인키로 unwrapKey → DecryptError', async () => {
    const spki = await exportPublicSpki(pair.publicKey);
    const wrapped = await wrapKey(crypto.getRandomValues(new Uint8Array(32)), spki);
    await expect(unwrapKey(wrapped, other.privateKey)).rejects.toBeInstanceOf(DecryptError);
  });

  it('감싼 열쇠 한 바이트를 바꾸거나 길이가 256이 아니면 → DecryptError', async () => {
    const spki = await exportPublicSpki(pair.publicKey);
    const wrapped = await wrapKey(crypto.getRandomValues(new Uint8Array(32)), spki);
    const t = new Uint8Array(wrapped);
    t[100] ^= 0x01;
    await expect(unwrapKey(t, pair.privateKey)).rejects.toBeInstanceOf(DecryptError);
    await expect(unwrapKey(wrapped.subarray(0, 255), pair.privateKey)).rejects.toBeInstanceOf(DecryptError);
    await expect(unwrapKey(new Uint8Array(0), pair.privateKey)).rejects.toBeInstanceOf(DecryptError);
  });

  it('잠그기부터 풀기까지: 다른 사람의 개인키로는 열 수 없음', async () => {
    const { blob, fileKey } = await encryptBundle(BUNDLE);
    const wrapped = await wrapKey(fileKey, await exportPublicSpki(pair.publicKey));
    await expect(unwrapKey(wrapped, other.privateKey)).rejects.toBeInstanceOf(DecryptError);
    expect(await decryptBundle(blob, await unwrapKey(wrapped, pair.privateKey))).toEqual(BUNDLE);
  });
});

describe('wrapKey / unwrapKey (RSA-OAEP 2048, SHA-256)', () => {
  it('결과는 256바이트, 맞는 개인키로 풀면 같은 파일 열쇠, 감쌀 때마다 다름', async () => {
    const spki = await exportPublicSpki(pair.publicKey);
    const fileKey = crypto.getRandomValues(new Uint8Array(32));
    const w1 = await wrapKey(fileKey, spki);
    const w2 = await wrapKey(fileKey, spki);
    expect(w1.length).toBe(256);
    expect(w1).not.toEqual(w2);
    expect(await unwrapKey(w1, pair.privateKey)).toEqual(fileKey);
    expect(await unwrapKey(w2, pair.privateKey)).toEqual(fileKey);
  });

  it('다른 구현과 맞물림: Node OpenSSL의 OAEP(SHA-256)로 풀고, 그쪽이 감싼 것을 unwrapKey로 풂', async () => {
    const pkcs8 = Buffer.from(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
    const nodeKey = createPrivateKey({ key: pkcs8, format: 'der', type: 'pkcs8' });
    const opts = { key: nodeKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' };
    const fileKey = crypto.getRandomValues(new Uint8Array(32));
    const wrapped = await wrapKey(fileKey, await exportPublicSpki(pair.publicKey));
    expect(new Uint8Array(privateDecrypt(opts, wrapped))).toEqual(fileKey);
    const byNode = publicEncrypt(opts, fileKey);
    expect(await unwrapKey(new Uint8Array(byNode), pair.privateKey)).toEqual(fileKey);
  });

  it('파일 열쇠가 32바이트가 아니면 감싸지 않음(RangeError)', async () => {
    const spki = await exportPublicSpki(pair.publicKey);
    await expect(wrapKey(new Uint8Array(16), spki)).rejects.toBeInstanceOf(RangeError);
  });

  it('RSA 2048 spki가 아니면 감싸지 않음', async () => {
    const rsa1024 = generateKeyPairSync('rsa', { modulusLength: 1024 }).publicKey.export({ format: 'der', type: 'spki' });
    await expect(wrapKey(new Uint8Array(32), new Uint8Array(rsa1024))).rejects.toThrow();
    await expect(wrapKey(new Uint8Array(32), crypto.getRandomValues(new Uint8Array(294)))).rejects.toThrow();
  });
});

describe('encKeyMessage', () => {
  it("ASCII 'ppr:enckey:v1' ‖ spki (구분 바이트 없음)", async () => {
    const spki = await exportPublicSpki(pair.publicKey);
    const m = encKeyMessage(spki);
    expect(m).toEqual(cat(ascii('ppr:enckey:v1'), spki));
    expect(m.length).toBe(13 + spki.length);
  });

  // 사람 확인: Phantom이 이 이진 글에 서명하는지는 Task 9 화면에서 사람이 봄. 여기서는 시험용 지갑(apps/web/lib/test-wallet.ts)과
  // 같은 길(@solana/kit signBytes, 받은 바이트에 그대로 서명)로 서명·검증이 되는지 봄
  it('시험용 지갑과 같은 방식(ed25519, 바이트 그대로)으로 서명하면 검증되고, spki를 바꾸면 검증되지 않음', async () => {
    const wallet = await generateKeyPair();
    expect(typeof (await getAddressFromPublicKey(wallet.publicKey))).toBe('string');
    const spki = await exportPublicSpki(pair.publicKey);
    const sig = await signBytes(wallet.privateKey, encKeyMessage(spki));
    expect(sig.length).toBe(64);
    expect(await verifySignature(wallet.publicKey, sig, encKeyMessage(spki))).toBe(true);
    const swapped = await exportPublicSpki(other.publicKey);
    expect(await verifySignature(wallet.publicKey, sig as SignatureBytes, encKeyMessage(swapped))).toBe(false);
  });
});

describe('열쇠 사본(exportKeyBackup / importKeyBackup)', () => {
  it('파일 이름 ppr-enc-key-<지갑 앞 4자>.key, 내용은 pkcs8', async () => {
    const b = await exportKeyBackup(pair, WALLET);
    expect(b.fileName).toBe('ppr-enc-key-EhZL.key');
    expect(b.bytes).toEqual(new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey)));
  });

  it('들여온 개인키로 unwrapKey가 되고 publicSpki가 원래 공개키와 같음. 보관된 개인키는 꺼낼 수 없음', async () => {
    const store = memoryKeyStore();
    const { bytes } = await exportKeyBackup(pair, WALLET);
    const got = await importKeyBackup(bytes, WALLET, store);
    expect(got.publicSpki).toEqual(await exportPublicSpki(pair.publicKey));
    expect(got.privateKey.extractable).toBe(false);
    await expect(crypto.subtle.exportKey('pkcs8', got.privateKey)).rejects.toThrow();
    const fileKey = crypto.getRandomValues(new Uint8Array(32));
    expect(await unwrapKey(await wrapKey(fileKey, got.publicSpki), got.privateKey)).toEqual(fileKey);
    // 같은 자리(지갑)에 보관됨
    const loaded = await loadEncKey(WALLET, store);
    expect(loaded?.publicSpki).toEqual(got.publicSpki);
    expect(loaded?.privateKey.extractable).toBe(false);
  });

  it('아무 바이트, 빈 바이트, RSA 1024 pkcs8, RSA 4096 pkcs8, EC pkcs8, 공개키(spki) → KeyBackupError, 보관하지 않음', async () => {
    const store = memoryKeyStore();
    const rsa1024 = generateKeyPairSync('rsa', { modulusLength: 1024 }).privateKey.export({ format: 'der', type: 'pkcs8' });
    const rsa4096 = generateKeyPairSync('rsa', { modulusLength: 4096 }).privateKey.export({ format: 'der', type: 'pkcs8' });
    const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'der', type: 'pkcs8' });
    const spki = await exportPublicSpki(pair.publicKey);
    for (const b of [crypto.getRandomValues(new Uint8Array(1218)), new Uint8Array(0), new Uint8Array(rsa1024), new Uint8Array(rsa4096), new Uint8Array(ec), spki]) {
      await expect(importKeyBackup(b, WALLET, store)).rejects.toBeInstanceOf(KeyBackupError);
    }
    expect(await loadEncKey(WALLET, store)).toBeNull();
  });
});

describe('보관(storeEncKeyPair / loadEncKey, KeyStore)', () => {
  it('보관 뒤 같은 지갑은 값을 받고 다른 지갑은 null. 개인키는 꺼낼 수 없고 풀기에 쓸 수 있음', async () => {
    const store = memoryKeyStore();
    const stored = await storeEncKeyPair(pair, WALLET, store);
    expect(stored.privateKey.extractable).toBe(false);
    expect(stored.publicSpki).toEqual(await exportPublicSpki(pair.publicKey));
    const loaded = await loadEncKey(WALLET, store);
    expect(loaded).not.toBeNull();
    expect(loaded!.publicSpki).toEqual(stored.publicSpki);
    expect(loaded!.privateKey.extractable).toBe(false);
    await expect(crypto.subtle.exportKey('pkcs8', loaded!.privateKey)).rejects.toThrow();
    expect(await loadEncKey(OTHER_WALLET, store)).toBeNull();
    const fileKey = crypto.getRandomValues(new Uint8Array(32));
    expect(await unwrapKey(await wrapKey(fileKey, loaded!.publicSpki), loaded!.privateKey)).toEqual(fileKey);
  });

  it('memoryKeyStore는 넣은 배열과 버퍼를 나누지 않음(밖에서 바꿔도 보관한 공개키는 그대로)', async () => {
    const store = memoryKeyStore();
    const stored = await storeEncKeyPair(pair, WALLET, store);
    const want = new Uint8Array(stored.publicSpki);
    stored.publicSpki.fill(0);
    (await loadEncKey(WALLET, store))!.publicSpki.fill(0);
    expect((await loadEncKey(WALLET, store))!.publicSpki).toEqual(want);
  });
});

describe('크기 한도(20MiB, 5번 2.3절, P4-18·P4-19)', () => {
  it('encryptedSize(n) = n + 32. 한도에 꼭 맞는 묶음(20,971,488바이트)을 잠그면 암호문이 꼭 20,971,520바이트', async () => {
    expect(encryptedSize(0)).toBe(32);
    expect(encryptedSize(HANDOFF_MAX_BYTES - BLOB_OVERHEAD)).toBe(HANDOFF_MAX_BYTES);
    expect(encryptedSize(HANDOFF_MAX_BYTES - BLOB_OVERHEAD + 1)).toBeGreaterThan(HANDOFF_MAX_BYTES);
    const big = new Uint8Array(HANDOFF_MAX_BYTES - BLOB_OVERHEAD);
    big[big.length - 1] = 7;
    const { blob, fileKey } = await encryptBundle(big);
    expect(blob.length).toBe(HANDOFF_MAX_BYTES);
    const back = await decryptBundle(blob, fileKey);
    expect(back.length).toBe(big.length);
    expect(back[back.length - 1]).toBe(7);
  });

  it('encryptedSize는 음수·정수 아님을 받지 않음', () => {
    expect(() => encryptedSize(-1)).toThrow(RangeError);
    expect(() => encryptedSize(1.5)).toThrow(RangeError);
  });
});

describe('기록에 남기지 않음', () => {
  const spies: ReturnType<typeof vi.spyOn>[] = [];
  afterEach(() => { spies.splice(0).forEach((s) => s.mockRestore()); });

  it('만들기·사본·보관·잠그기·감싸기·실패하는 풀기 어디서도 console을 부르지 않음', async () => {
    for (const m of ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const) spies.push(vi.spyOn(console, m).mockImplementation(() => {}));
    const store = memoryKeyStore();
    const p = await createEncKeyPair();
    const b = await exportKeyBackup(p, WALLET);
    await storeEncKeyPair(p, WALLET, store);
    await importKeyBackup(b.bytes, WALLET, store);
    await importKeyBackup(new Uint8Array(10), WALLET, store).catch(() => {});
    const { blob, fileKey } = await encryptBundle(BUNDLE);
    const wrapped = await wrapKey(fileKey, await exportPublicSpki(p.publicKey));
    await unwrapKey(wrapped, other.privateKey).catch(() => {});
    await decryptBundle(blob, new Uint8Array(32)).catch(() => {});
    for (const s of spies) expect(s).not.toHaveBeenCalled();
  });

  it('오류 글에 열쇠·평문 바이트가 들어가지 않음', async () => {
    const { blob } = await encryptBundle(BUNDLE);
    const e1 = await decryptBundle(blob, new Uint8Array(32)).catch((e: unknown) => e as Error);
    const e2 = await importKeyBackup((await exportKeyBackup(pair, WALLET)).bytes.subarray(0, 100), WALLET, memoryKeyStore()).catch((e: unknown) => e as Error);
    for (const e of [e1, e2]) {
      expect(e).toBeInstanceOf(Error);
      expect(String((e as Error).message).length).toBeLessThan(200);
      expect((e as Error).message).not.toMatch(/[0-9a-f]{32}/i);
      expect(String((e as Error).stack)).not.toMatch(/[0-9a-f]{32}/i);
      expect((e as Error & { cause?: unknown }).cause).toBeUndefined();
    }
  });
});
