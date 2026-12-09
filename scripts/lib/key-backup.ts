/**
 * 솔라나 열쇠 파일(64바이트: 비밀 32 ‖ 공개 32)을 화면의 브라우저 열쇠 백업 파일 모양으로 잠금(라이브 데모, deploy/live/README.md).
 * 모양은 apps/web/lib/browser-key.ts의 makeBackup과 같음: PBKDF2-SHA256(310000) → AES-256-GCM(추가 자료 = 공개키 raw), PKCS#8 Ed25519.
 * 화면의 "백업 불러오기"(importBackup)가 이 파일을 연다. 열쇠 바이트와 암호는 출력하지 않는다.
 */
const ITERATIONS = 310000;
const PKCS8_ED25519_PREFIX = Uint8Array.from([0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20]);
const b64 = (u: Uint8Array) => Buffer.from(u).toString('base64');
const ab = (u: Uint8Array) => u.slice().buffer as ArrayBuffer;

export async function backupFromKeyBytes(keyBytes: Uint8Array, password: string): Promise<string> {
  if (keyBytes.length !== 64) throw new Error('열쇠 파일은 64바이트여야 함');
  const seed = keyBytes.slice(0, 32), publicRaw = keyBytes.slice(32);
  const pkcs8 = new Uint8Array(PKCS8_ED25519_PREFIX.length + 32);
  pkcs8.set(PKCS8_ED25519_PREFIX); pkcs8.set(seed, PKCS8_ED25519_PREFIX.length);
  const subtle = globalThis.crypto.subtle;
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const base = await subtle.importKey('raw', ab(new TextEncoder().encode(password.normalize('NFKC'))), 'PBKDF2', false, ['deriveKey']);
  const aes = await subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: ab(salt), iterations: ITERATIONS }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv: ab(iv), additionalData: ab(publicRaw) }, aes, ab(pkcs8)));
  pkcs8.fill(0); seed.fill(0);
  return JSON.stringify({
    format: 'ppr-signing-key-backup', version: 1, kdf: 'PBKDF2-SHA256', iterations: ITERATIONS, cipher: 'AES-256-GCM',
    salt: b64(salt), iv: b64(iv), publicKey: b64(publicRaw), ciphertext: b64(ct),
  });
}

/**
 * 백업 파일 → 솔라나 열쇠 64바이트(backupFromKeyBytes의 반대, 화면 importBackup과 같은 방식). 암호가 틀리면 던짐.
 * 라이브 데모 자동 준비(D-LIVE-16)가 공개 백업(apps/web/public/samples/judge-holder-key.json)을 공개 암호로 열 때 씀. 열쇠 바이트는 출력하지 않음
 */
export async function keyBytesFromBackup(backupJson: string, password: string): Promise<Uint8Array> {
  const b = JSON.parse(backupJson) as { format?: string; iterations?: number; salt: string; iv: string; publicKey: string; ciphertext: string };
  if (b.format !== 'ppr-signing-key-backup') throw new Error('백업 파일 모양이 아님');
  const u = (s: string) => new Uint8Array(Buffer.from(s, 'base64'));
  const publicRaw = u(b.publicKey);
  const subtle = globalThis.crypto.subtle;
  const base = await subtle.importKey('raw', ab(new TextEncoder().encode(password.normalize('NFKC'))), 'PBKDF2', false, ['deriveKey']);
  const aes = await subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: ab(u(b.salt)), iterations: b.iterations ?? ITERATIONS }, base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  const pkcs8 = new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: ab(u(b.iv)), additionalData: ab(publicRaw) }, aes, ab(u(b.ciphertext))));
  const out = new Uint8Array(64);
  out.set(pkcs8.slice(PKCS8_ED25519_PREFIX.length, PKCS8_ED25519_PREFIX.length + 32));
  out.set(publicRaw, 32);
  pkcs8.fill(0);
  return out;
}
