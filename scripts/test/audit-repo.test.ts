import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { base58Encode, DiffScanner, scanForKeys, scanPath, unquoteGitPath, UNKNOWN_PATH } from '../lib/audit-repo';

/** 실행할 때마다 만드는 가짜 api 키 값(글자 그대로 저장소에 남지 않게) */
const fakeKey = () => randomBytes(16).toString('hex');
const arr = (n: number) => JSON.stringify(Array.from({ length: n }, (_, i) => (i * 7) % 256));
/** 진짜 ed25519 비밀 키(씨앗 + 공개 키 64바이트)와 모양만 같은 64바이트(거래 서명 같은 것) */
function realKeyBytes(): Uint8Array {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const seed = Buffer.from(privateKey.export({ format: 'jwk' }).d as string, 'base64url');
  const pub = Buffer.from(publicKey.export({ format: 'jwk' }).x as string, 'base64url');
  return Uint8Array.from([...seed, ...pub]);
}
const randomBytes64 = () => Uint8Array.from({ length: 64 }, (_, i) => (i * 37 + 200) % 256);

describe('scanForKeys(TC-N-02)', () => {
  it('64개 숫자 배열은 keypair-array, 줄바꿈으로 나뉜 것도', () => {
    expect(scanForKeys(arr(64), 'a.json')).toEqual([{ where: 'a.json', kind: 'keypair-array' }]);
    expect(scanForKeys(arr(64).replaceAll(',', ',\n  '), 'a.json').map((f) => f.kind)).toEqual(['keypair-array']);
  });
  it('32개 배열, 65개 배열의 앞 64개 아님, 256 이상 숫자는 아님', () => {
    expect(scanForKeys(arr(32), 'a.json')).toEqual([]);
    expect(scanForKeys(`[${Array(64).fill(300).join(',')}]`, 'a.json')).toEqual([]);
  });
  it('경로 keys/admin.json, *-keypair.json은 key-path', () => {
    expect(scanForKeys('', 'keys/admin.json')).toEqual([{ where: 'keys/admin.json', kind: 'key-path' }]);
    expect(scanForKeys('', 'x/id-keypair.json')).toEqual([{ where: 'x/id-keypair.json', kind: 'key-path' }]);
  });
  it('.env는 env-file, .env.example은 아님', () => {
    expect(scanPath('.env')).toEqual([{ where: '.env', kind: 'env-file' }]);
    expect(scanPath('apps/x/.env.local')).toEqual([{ where: 'apps/x/.env.local', kind: 'env-file' }]);
    expect(scanPath('.env.example')).toEqual([]);
  });
  it('진짜 비밀 키의 base58은 base58-secret', () => {
    const k = base58Encode(realKeyBytes());
    expect([87, 88]).toContain(k.length);
    expect(scanForKeys(`PRIVATE=${k}`, 'a.ts').map((f) => f.kind)).toEqual(['base58-secret']);
  });
  it('같은 길이의 거래 서명(64바이트, 공개 키가 안 맞음)과 44자 주소는 아님', () => {
    const sig = base58Encode(randomBytes64());
    expect(sig.length).toBeGreaterThanOrEqual(86);
    expect(scanForKeys(`서명 ${sig}`, 'a.md')).toEqual([]);
    expect(scanForKeys(`K=${base58Encode(realKeyBytes().subarray(32))}`, 'a.ts')).toEqual([]);
  });
  it('api-key·?key= 주소는 rpc-api-key, 키 없는 주소는 아님', () => {
    expect(scanForKeys('https://x.example/rpc?api-key=' + fakeKey(), 'a.ts').map((f) => f.kind)).toEqual(['rpc-api-key']);
    expect(scanForKeys('https://x.example/?foo=1&key=' + fakeKey(), 'a.ts').map((f) => f.kind)).toEqual(['rpc-api-key']);
    expect(scanForKeys('https://api.devnet.solana.com', 'a.ts')).toEqual([]);
    expect(scanForKeys('?api-key=<값>', 'a.md')).toEqual([]);
    expect(scanForKeys('https://x.example/?api-key=abcd1234' + 'efgh5678wxyz', 'a.md')).toEqual([]); // 앞 커밋의 자리 표시 값
    expect(scanForKeys('https://x.example/v1/PATH?api-key=SECRET123', 'a.test.ts')).toEqual([]); // 자리 표시 값
  });
  it('보통 코드는 []', () => {
    expect(scanForKeys('export const x = [1, 2, 3];\nconst k = "keys";', 'src/a.ts')).toEqual([]);
  });
});

describe('DiffScanner(기록 속 경로와 여러 줄)', () => {
  const feedAll = (lines: string[]) => { const d = new DiffScanner(); lines.forEach((l) => d.feed(l)); d.end(); return d.hits; };
  it('git이 따옴표로 감싼 한글 경로를 풂', () => {
    expect(unquoteGitPath('"b/\\355\\225\\234\\352\\270\\200.json"')).toBe('b/한글.json');
    expect(unquoteGitPath('b/a.json')).toBe('b/a.json');
  });
  it('따옴표 경로(+++ "b/…")의 줄도 버리지 않고 위치를 냄', () => {
    const hits = feedAll(['commit ' + 'a'.repeat(40), 'diff --git "a/\\355\\225\\234.json" "b/\\355\\225\\234.json"', '--- /dev/null', '+++ "b/\\355\\225\\234.json"', '@@ -0,0 +1 @@', '+' + arr(64)]);
    expect(hits).toEqual([{ commit: 'a'.repeat(40), path: '한.json', line: 1, kind: 'keypair-array' }]);
  });
  it('경로를 못 읽어도 줄을 버리지 않고 경로 모름으로 보고', () => {
    const hits = feedAll(['commit ' + 'b'.repeat(40), '+++ "b/\\999bad"', '@@ -0,0 +1 @@', '+https://x.example/?api-key=' + fakeKey()]);
    expect(hits).toEqual([{ commit: 'b'.repeat(40), path: UNKNOWN_PATH, line: 1, kind: 'rpc-api-key' }]);
  });
  it('여러 줄에 걸친 배열도 찾고 시작 줄을 냄', () => {
    const body = arr(64).replaceAll(',', ',\n').split('\n');
    const hits = feedAll(['commit ' + 'c'.repeat(40), '+++ b/k.json', '@@ -0,0 +1,64 @@', ...body.map((x) => '+' + x)]);
    expect(hits).toEqual([{ commit: 'c'.repeat(40), path: 'k.json', line: 1, kind: 'keypair-array' }]);
  });
});

describe('pnpm audit:repo 끝 값(양성 대조)', () => {
  const dirs: string[] = [];
  afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
  const git = (d: string, ...a: string[]) => execFileSync('git', ['-C', d, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { stdio: 'ignore' });
  const run = (d: string) => spawnSync(join(import.meta.dirname, '..', 'node_modules', '.bin', 'tsx'), [join(import.meta.dirname, '..', 'audit-repo.ts'), '--root', d], { encoding: 'utf8' });
  const repo = () => {
    const d = mkdtempSync(join(tmpdir(), 'audit-repo-'));
    dirs.push(d);
    git(d, 'init', '-q');
    writeFileSync(join(d, '.gitignore'), 'keys/\n');
    writeFileSync(join(d, 'a.ts'), 'export const a = 1;\n');
    git(d, 'add', '.');
    git(d, 'commit', '-qm', 'base');
    return d;
  };

  it('깨끗한 저장소는 0', () => {
    expect(run(repo()).status).toBe(0);
  });
  it('열쇠 배열을 커밋했다가 지워도 기록에서 찾아 1, 위치만 출력하고 내용은 출력하지 않음', () => {
    const d = repo();
    const secret = arr(64);
    writeFileSync(join(d, 'leak.json'), secret + '\n');
    git(d, 'add', '.'); git(d, 'commit', '-qm', 'leak');
    git(d, 'rm', '-q', 'leak.json'); git(d, 'commit', '-qm', 'remove');
    const r = run(d);
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('leak.json:1 [keypair-array]');
    expect(r.stdout + r.stderr).not.toContain(secret.slice(1, 30));
  });
  it('한글 이름 파일의 열쇠 배열(커밋했다가 지움)도 기록에서 찾아 1', () => {
    const d = repo();
    const secret = arr(64);
    writeFileSync(join(d, '한글.json'), secret + '\n');
    git(d, 'add', '.'); git(d, 'commit', '-qm', 'leak');
    git(d, 'rm', '-q', '한글.json'); git(d, 'commit', '-qm', 'remove');
    const r = run(d);
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('한글.json:1 [keypair-array]');
    expect(r.stdout + r.stderr).not.toContain(secret.slice(1, 30));
  });
  it('한글 이름 파일의 api-key 주소(커밋했다가 지움)도 기록에서 찾아 1, 값은 출력하지 않음', () => {
    const d = repo();
    const key = fakeKey();
    writeFileSync(join(d, '한글.env.txt'), `RPC=https://x.helius-rpc.com/?api-key=${key}\n`);
    git(d, 'add', '.'); git(d, 'commit', '-qm', 'url');
    git(d, 'rm', '-q', '한글.env.txt'); git(d, 'commit', '-qm', 'remove');
    const r = run(d);
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('한글.env.txt:1 [rpc-api-key]');
    expect(r.stdout + r.stderr).not.toContain(key);
  });
  it('여러 줄로 나뉜 배열을 커밋했다가 지워도 기록에서 찾아 1', () => {
    const d = repo();
    writeFileSync(join(d, 'multi.json'), arr(64).replaceAll(',', ',\n  ') + '\n');
    git(d, 'add', '.'); git(d, 'commit', '-qm', 'leak');
    git(d, 'rm', '-q', 'multi.json'); git(d, 'commit', '-qm', 'remove');
    const r = run(d);
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('multi.json:1 [keypair-array]');
  });
  it('추적 중인 keys/ 파일은 1(내용은 읽지 않음)', () => {
    const d = repo();
    mkdirSync(join(d, 'keys'));
    writeFileSync(join(d, 'keys', 'admin.json'), 'not a key');
    git(d, 'add', '-f', '.'); git(d, 'commit', '-qm', 'k');
    const r = run(d);
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('keys/admin.json [key-path]');
  });
  it('.gitignore에 keys/ 줄이 없으면 1', () => {
    const d = repo();
    writeFileSync(join(d, '.gitignore'), 'node_modules/\n');
    expect(run(d).status).toBe(1);
  });
  it('git 저장소가 아니면 2', () => {
    const d = mkdtempSync(join(tmpdir(), 'audit-repo-nogit-'));
    dirs.push(d);
    expect(run(d).status).toBe(2);
  });
});
