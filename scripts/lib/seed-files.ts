/** seed.<cluster>.json(공개 모의 값)과 seed-files/(소금·원본 바이트: 나중에 시연에서 맞춰 볼 때만 씀). 둘 다 저장소에 올리지 않음 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { toHex } from '@ppr/core';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * 자산 줄. item·periodSec는 첫 항목의 것(demo:upload가 holder-1 가동 자산을 이것으로 찾음, PF-8). items는 지금 판의 항목 전체(P3-11).
 * items가 없는 옛 파일도 읽을 수 있게 선택으로 둠
 */
export type SeedAsset = {
  holder: string; address: string; rawId: string; item: 1 | 2 | 3; periodSec: number; startsAt: number; version: number; registeredAt?: number;
  items?: { code: 1 | 2 | 3; periodSec: number }[];
};
/** item: 기록의 항목(P3-11로 한 자산에 항목이 둘일 수 있음). 없으면(옛 파일) 자산의 item */
export type SeedRecord = { asset: string; period: number; attestation: string; item?: 1 | 2 | 3 };
export type SeedFile = { issuers: Record<string, string>; assets: SeedAsset[]; records: SeedRecord[] };

export const seedPath = (cluster: string) => join(ROOT, `seed.${cluster}.json`);

export function readSeed(cluster: string): SeedFile {
  const f = seedPath(cluster);
  if (!existsSync(f)) return { issuers: {}, assets: [], records: [] };
  return JSON.parse(readFileSync(f, 'utf8')) as SeedFile;
}

export function writeSeed(cluster: string, s: SeedFile): void {
  writeFileSync(seedPath(cluster), JSON.stringify(s, null, 2) + '\n');
}

/** 기록마다 소금과 원본 바이트를 따로 둠. 기록 주소가 파일 이름 */
export function saveOriginal(cluster: string, attestation: string, salt: Uint8Array, file: Uint8Array): void {
  const dir = join(ROOT, 'seed-files', cluster);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${attestation}.json`), JSON.stringify({ salt: toHex(salt), fileBase64: Buffer.from(file).toString('base64') }) + '\n');
}

export function loadAddresses(cluster: string) {
  const f = join(ROOT, `addresses.${cluster}.json`);
  if (!existsSync(f)) throw new Error(`${f}가 없음. 먼저 pnpm setup:chain을 돌릴 것`);
  return JSON.parse(readFileSync(f, 'utf8'));
}
