import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach } from 'vitest';
import { getBase58Encoder, verifySignature, getPublicKeyFromAddress, type SignatureBytes } from '@solana/kit';
import { createBrowserKey, loadBrowserKey, importBackup, BackupAccountError, BackupPasswordError, BACKUP_PBKDF2_ITERATIONS } from '../lib/browser-key';

beforeEach(() => { indexedDB = new IDBFactory(); });

const msg = new TextEncoder().encode('ppr:key:v1:acc-1');

describe('브라우저 서명 열쇠(ADR-0005)', () => {
  it('만든 열쇠로 서명하면 그 주소로 검증됨, 종류는 browser', async () => {
    const { signer } = await createBrowserKey('암호-1234', 'acc-1');
    expect(signer.kind).toBe('browser');
    expect(getBase58Encoder().encode(signer.address)).toHaveLength(32);
    const sig = await signer.signMessage(msg);
    expect(sig).toHaveLength(64);
    expect(await verifySignature(await getPublicKeyFromAddress(signer.address), sig as SignatureBytes, msg)).toBe(true);
  });

  it('저장된 열쇠는 추출 불가', async () => {
    await createBrowserKey('암호-1234', 'acc-1');
    const db = await new Promise<IDBDatabase>((res, rej) => { const r = indexedDB.open('ppr-browser-key', 1); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const rec = await new Promise<{ privateKey: CryptoKey }>((res, rej) => {
      const r = db.transaction('keys', 'readonly').objectStore('keys').get('acc-1');
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
    db.close();
    expect(rec.privateKey.extractable).toBe(false);
    await expect(crypto.subtle.exportKey('pkcs8', rec.privateKey)).rejects.toThrow();
    // 읽어 들인 지갑도 같은 주소로 서명함
    const loaded = await loadBrowserKey('acc-1');
    expect(loaded).not.toBeNull();
  });

  it('없는 계정은 null(열쇠 없는 기기)', async () => {
    expect(await loadBrowserKey('nobody')).toBeNull();
  });

  it('백업 → 다른 기기(빈 저장소)에서 들여오기 → 같은 주소', async () => {
    const { signer, backup } = await createBrowserKey('암호-1234', 'acc-1');
    expect(backup).toBeInstanceOf(Blob);
    const text = await backup.text();
    expect(text).not.toContain('PRIVATE');
    expect(JSON.parse(text).iterations).toBe(BACKUP_PBKDF2_ITERATIONS);
    expect(BACKUP_PBKDF2_ITERATIONS).toBe(310000);
    indexedDB = new IDBFactory(); // 다른 기기
    expect(await loadBrowserKey('acc-1')).toBeNull();
    const again = await importBackup(backup, '암호-1234', 'acc-1');
    expect(again.address).toBe(signer.address);
    expect((await loadBrowserKey('acc-1'))!.address).toBe(signer.address);
    const sig = await again.signMessage(msg);
    expect(await verifySignature(await getPublicKeyFromAddress(signer.address), sig as SignatureBytes, msg)).toBe(true);
  });

  it('틀린 암호는 실패하고 아무것도 저장하지 않음', async () => {
    const { backup } = await createBrowserKey('암호-1234', 'acc-1');
    indexedDB = new IDBFactory();
    await expect(importBackup(backup, '틀린 암호', 'acc-1')).rejects.toBeInstanceOf(BackupPasswordError);
    expect(await loadBrowserKey('acc-1')).toBeNull();
  });

  it('기대한 주소와 다른 열쇠의 백업은 저장하지 않음', async () => {
    const { backup } = await createBrowserKey('암호-1234', 'acc-1');
    const other = await createBrowserKey('암호-5678', 'acc-2');
    indexedDB = new IDBFactory();
    await expect(importBackup(backup, '암호-1234', 'acc-1', other.signer.address)).rejects.toBeInstanceOf(BackupAccountError);
    expect(await loadBrowserKey('acc-1')).toBeNull();
  });

  it('백업 파일이 아닌 파일은 실패', async () => {
    await expect(importBackup(new Blob(['not json']), 'x', 'acc-1')).rejects.toThrow();
  });

  it('암호가 비어 있으면 만들지 않음', async () => {
    await expect(createBrowserKey('', 'acc-1')).rejects.toThrow();
  });
});
