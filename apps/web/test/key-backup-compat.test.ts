/** 라이브 데모(live-demo 브랜치): 솔라나 열쇠 파일 → 화면 백업 파일(apps/web/lib/browser-key.ts importBackup이 여는 모양) */
import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import { createKeyPairSignerFromBytes, generateKeyPair, getAddressDecoder } from '@solana/kit';
import { backupFromKeyBytes } from '../../../scripts/lib/key-backup';
import { importBackup, BackupPasswordError } from '../lib/browser-key';

async function keyBytes(): Promise<Uint8Array> {
  const kp = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']) as CryptoKeyPair;
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', kp.privateKey));
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
  const out = new Uint8Array(64); out.set(pkcs8.slice(-32)); out.set(pub, 32); return out;
}

describe('backupFromKeyBytes', () => {
  it('화면의 importBackup이 열고, 주소가 열쇠 파일의 주소와 같고, 서명이 그 공개키로 맞음', async () => {
    const bytes = await keyBytes();
    const signer = await createKeyPairSignerFromBytes(bytes.slice());
    const json = await backupFromKeyBytes(bytes.slice(), 'demo-pass-1234');
    expect(json).not.toContain('demo-pass-1234');
    const port = await importBackup(new Blob([json]), 'demo-pass-1234', 'acc-1', signer.address);
    expect(port.address).toBe(signer.address);
    const msg = new TextEncoder().encode('hello');
    const sig = await port.signMessage(msg);
    const pub = await crypto.subtle.importKey('raw', bytes.slice(32), { name: 'Ed25519' }, false, ['verify']);
    expect(await crypto.subtle.verify({ name: 'Ed25519' }, pub, sig, msg)).toBe(true);
  });
  it('암호가 틀리면 열리지 않음', async () => {
    const json = await backupFromKeyBytes(await keyBytes(), 'right');
    await expect(importBackup(new Blob([json]), 'wrong', 'acc-2')).rejects.toBeInstanceOf(BackupPasswordError);
  });
});
void generateKeyPair; void getAddressDecoder;
