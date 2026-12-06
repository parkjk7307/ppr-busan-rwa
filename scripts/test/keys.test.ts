import { describe, it, expect } from 'vitest';
import { mkdtempSync, readFileSync, statSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { initKeys, loadSigner, loadFeePayer, KEY_NAMES } from '../lib/keys';

describe('keys:init', () => {
  it('빈 폴더에 열쇠 여섯 개(registry-program 포함)를 만들고, 다시 돌리면 아무것도 바꾸지 않음', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'keys-'));
    const first = await initKeys(dir);
    expect(KEY_NAMES).toContain('registry-program');
    expect(first.created).toEqual([...KEY_NAMES]);
    const before = KEY_NAMES.map((n) => readFileSync(join(dir, `${n}.json`), 'utf8'));
    const second = await initKeys(dir);
    expect(second.created).toEqual([]);
    expect(KEY_NAMES.map((n) => readFileSync(join(dir, `${n}.json`), 'utf8'))).toEqual(before);
    for (const n of KEY_NAMES) {
      const arr = JSON.parse(before[KEY_NAMES.indexOf(n)]);
      expect(arr).toHaveLength(64);
      expect(statSync(join(dir, `${n}.json`)).mode & 0o777).toBe(0o600);
    }
    const s = await loadSigner('holder-1', dir);
    expect(typeof s.address).toBe('string');
  });
  it('Review Focus 3: 일부만 있으면 없는 것만 만들고 있는 것은 그대로', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'keys-'));
    await initKeys(dir);
    const kept = readFileSync(join(dir, 'admin.json'), 'utf8');
    for (const f of readdirSync(dir)) if (f !== 'admin.json') unlinkSync(join(dir, f));
    const r = await initKeys(dir);
    expect(r.kept).toEqual(['admin']);
    expect(r.created).toEqual(KEY_NAMES.filter((n) => n !== 'admin'));
    expect(readFileSync(join(dir, 'admin.json'), 'utf8')).toBe(kept);
  });
});

describe('열쇠 파일 점검 (R5)', () => {
  const bad = [
    ['짧은 배열', JSON.stringify([1, 2, 3])],
    ['JSON이 아님', 'not json'],
    ['범위 밖 값', JSON.stringify(Array(64).fill(300))],
    ['정수가 아님', JSON.stringify(Array(64).fill(1.5))],
  ] as const;
  for (const [label, content] of bad) {
    it(`loadSigner: ${label}이면 오류`, async () => {
      const dir = mkdtempSync(join(tmpdir(), 'keys-'));
      writeFileSync(join(dir, 'admin.json'), content);
      await expect(loadSigner('admin', dir)).rejects.toThrow('admin: 열쇠 파일이 올바르지 않음');
    });
    it(`initKeys: ${label}이면 그대로 두지 않고 오류`, async () => {
      const dir = mkdtempSync(join(tmpdir(), 'keys-'));
      writeFileSync(join(dir, 'admin.json'), content);
      await expect(initKeys(dir)).rejects.toThrow('admin: 열쇠 파일이 올바르지 않음');
    });
  }
});

describe('수수료 지갑 열쇠 위치(P2 최종 검토, D-51)', () => {
  it('FEE_PAYER_KEY_FILE이 있으면 그 파일, 없으면 열쇠 폴더의 fee-payer.json', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'keys-'));
    await initKeys(dir);
    const other = mkdtempSync(join(tmpdir(), 'keys-'));
    await initKeys(other);
    const fromDir = await loadFeePayer({}, dir);
    expect(fromDir.address).toBe((await loadSigner('fee-payer', dir)).address);
    const fromFile = await loadFeePayer({ FEE_PAYER_KEY_FILE: join(other, 'fee-payer.json') }, dir);
    expect(fromFile.address).toBe((await loadSigner('fee-payer', other)).address);
    expect(fromFile.address).not.toBe(fromDir.address);
  });
});
