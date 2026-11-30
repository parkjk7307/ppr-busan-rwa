// 7-1번 탭 10절 `pnpm keys:init`: keys/에 시험용 열쇠를 만듦. 이미 있으면 건드리지 않음.
// viewer-1, viewer-2는 7-3번 탭 E2E-05(열람자 지갑, 셋째 지갑)에 필요해 더함 (DECISIONS.md D-05)
// 파일 형식은 솔라나 명령줄 도구와 같은 64바이트 배열(비밀 32 ‖ 공개 32)
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { webcrypto } from "node:crypto";

export const KEY_NAMES = ["admin", "fee-payer", "holder-1", "holder-2", "holder-3", "viewer-1", "viewer-2"] as const;
const DIR = join(import.meta.dirname, "..", "keys");

async function newKeyBytes(): Promise<number[]> {
  const kp = (await webcrypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const pkcs8 = new Uint8Array(await webcrypto.subtle.exportKey("pkcs8", kp.privateKey));
  const pub = new Uint8Array(await webcrypto.subtle.exportKey("raw", kp.publicKey));
  return [...pkcs8.slice(-32), ...pub];
}

mkdirSync(DIR, { recursive: true });
for (const name of KEY_NAMES) {
  const file = join(DIR, `${name}.json`);
  if (existsSync(file)) { console.log(`그대로 둠  ${name}`); continue; }
  writeFileSync(file, JSON.stringify(await newKeyBytes()), { mode: 0o600 });
  console.log(`만듦      ${name}`);
}
