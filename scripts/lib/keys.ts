import { generateKeyPairSync } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createKeyPairSignerFromBytes, getAddressDecoder, type KeyPairSigner } from '@solana/kit';

/** registry-program: 등록부 프로그램의 배포 열쇠(주소 = 프로그램 주소). build:program이 target/deploy/registry-keypair.json으로 복사함 */
export const KEY_NAMES = ['admin', 'fee-payer', 'holder-1', 'holder-2', 'holder-3', 'registry-program'] as const;
export type KeyName = (typeof KEY_NAMES)[number];

const SCRIPTS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export function defaultKeysDir(): string {
  return process.env.KEYS_DIR ?? resolve(SCRIPTS_DIR, '..', 'keys');
}

/** solana-keygen 형식: 비밀 32바이트 ‖ 공개 32바이트 */
function generateKeyBytes(): Uint8Array {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const seed = Buffer.from(privateKey.export({ format: 'jwk' }).d!, 'base64url');
  const pub = Buffer.from(publicKey.export({ format: 'jwk' }).x!, 'base64url');
  if (seed.length !== 32 || pub.length !== 32) throw new Error('열쇠 길이가 32바이트가 아님');
  return new Uint8Array(Buffer.concat([seed, pub]));
}

/** 열쇠 파일을 읽어 64바이트로 돌려줌. 모양이 틀리면 `<이름>: 열쇠 파일이 올바르지 않음` */
async function readKeyBytes(name: KeyName, file: string): Promise<Uint8Array> {
  const bad = () => new Error(`${name}: 열쇠 파일이 올바르지 않음`);
  let arr: unknown;
  try {
    arr = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    throw bad();
  }
  if (!Array.isArray(arr) || arr.length !== 64 || !arr.every((v) => Number.isInteger(v) && v >= 0 && v <= 255)) throw bad();
  const bytes = Uint8Array.from(arr as number[]);
  try {
    await createKeyPairSignerFromBytes(bytes);
  } catch {
    throw bad();
  }
  return bytes;
}

export async function initKeys(dir: string): Promise<{ created: KeyName[]; kept: KeyName[] }> {
  mkdirSync(dir, { recursive: true });
  const created: KeyName[] = [];
  const kept: KeyName[] = [];
  for (const name of KEY_NAMES) {
    const file = join(dir, `${name}.json`);
    if (existsSync(file)) {
      await readKeyBytes(name, file);
      kept.push(name);
      continue;
    }
    const bytes = generateKeyBytes();
    const signer = await createKeyPairSignerFromBytes(bytes);
    // 다시 읽은 주소가 저장할 공개 값(뒤 32바이트)과 같은지 확인
    if (signer.address !== getAddressDecoder().decode(bytes.slice(32))) throw new Error(`${name}: 열쇠 확인 실패`);
    writeFileSync(file, JSON.stringify(Array.from(bytes)), { mode: 0o600 });
    chmodSync(file, 0o600);
    created.push(name);
  }
  return { created, kept };
}

export async function loadSigner(name: KeyName, dir: string = defaultKeysDir()): Promise<KeyPairSigner> {
  return createKeyPairSignerFromBytes(await readKeyBytes(name, join(dir, `${name}.json`)));
}

/** 수수료 지갑 열쇠: FEE_PAYER_KEY_FILE이 있으면 그 파일(중계 서버와 같은 설정), 없으면 열쇠 폴더의 fee-payer.json(D-51) */
export async function loadFeePayer(env: NodeJS.ProcessEnv = process.env, dir: string = defaultKeysDir()): Promise<KeyPairSigner> {
  const file = env.FEE_PAYER_KEY_FILE;
  return createKeyPairSignerFromBytes(await readKeyBytes('fee-payer', file ? resolve(file) : join(dir, 'fee-payer.json')));
}

/**
 * 시연 자료용 열쇠 파일(2판 M2 seed의 고객사 서명 열쇠): 있으면 읽고, 없으면 만들어 0600으로 둠. 열쇠 내용은 출력하지 않음.
 * 파일은 keys/ 아래(저장소에 올리지 않음)
 */
export async function loadOrCreateKeyFile(file: string): Promise<KeyPairSigner> {
  if (!existsSync(file)) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(Array.from(generateKeyBytes())), { mode: 0o600 });
    chmodSync(file, 0o600);
  }
  return createKeyPairSignerFromBytes(await readKeyBytes('holder-1', file));
}
