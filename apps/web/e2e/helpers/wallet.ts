/**
 * 시험용 지갑(P3-02, PF-12, 7-3번 T-02). 열쇠는 Node에서만 읽고, 페이지에는 addInitScript로 `window.__PPR_TEST_WALLET__`(64바이트 배열)를 넣는다.
 * 화면 묶음(빌드 결과)에는 열쇠가 들어가지 않는다. 화면은 NEXT_PUBLIC_TEST_WALLET=1이고 주소표가 localnet일 때만 이 값을 본다.
 */
import { generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { REPO_ROOT } from './stack';

export type TestKey = 'admin' | 'holder-1' | 'holder-2' | Uint8Array;

/** keys/<이름>.json(solana-keygen 형식, 64바이트 배열) 또는 주어진 바이트 */
export function readTestKey(key: TestKey): number[] {
  const bytes = typeof key === 'string'
    ? (JSON.parse(readFileSync(join(REPO_ROOT, 'keys', `${key}.json`), 'utf8')) as number[])
    : Array.from(key);
  if (bytes.length !== 64 || bytes.some((b) => !Number.isInteger(b) || b < 0 || b > 255)) {
    throw new Error(`시험용 지갑 열쇠는 64바이트여야 함(${typeof key === 'string' ? key : 'Uint8Array'})`);
  }
  return bytes;
}

export async function useTestWallet(page: Page, key: TestKey): Promise<void> {
  const bytes = readTestKey(key);
  await page.addInitScript((b: number[]) => {
    (window as unknown as { __PPR_TEST_WALLET__?: number[] }).__PPR_TEST_WALLET__ = b;
  }, bytes);
}

/** 체인에 아무 역할도 없는 새 열쇠(64바이트: 비밀 32 ‖ 공개 32). 보는 사람(열람자) 화면 시험용(P3-02) */
export function newTestKey(): Uint8Array {
  const { privateKey } = generateKeyPairSync('ed25519');
  const jwk = privateKey.export({ format: 'jwk' }) as { d?: string; x?: string };
  if (!jwk.d || !jwk.x) throw new Error('ed25519 열쇠를 내보내지 못함');
  const out = new Uint8Array(64);
  out.set(Buffer.from(jwk.d, 'base64url'), 0);
  out.set(Buffer.from(jwk.x, 'base64url'), 32);
  return out;
}
