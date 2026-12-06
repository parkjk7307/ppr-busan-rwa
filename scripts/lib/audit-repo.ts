/**
 * 저장소 열쇠 검사 부품(TC-N-02, REQ-N-03). 열쇠 모양의 글과 열쇠 경로를 찾는다.
 * 찾은 것의 내용은 어디에도 돌려주지 않는다: 위치(`where`)와 종류(`kind`)만.
 */
import { execFileSync, spawn } from 'node:child_process';
import { createPrivateKey, createPublicKey } from 'node:crypto';
import { closeSync, existsSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import { join } from 'node:path';

export type KeyKind = 'keypair-array' | 'base58-secret' | 'rpc-api-key' | 'key-path' | 'env-file';
export type KeyFinding = { where: string; kind: KeyKind };

const BASE58 = '[1-9A-HJ-NP-Za-km-z]';
/** 0~255 숫자 64개를 쉼표로 이은 대괄호 배열(공백·줄바꿈 허용). Solana 열쇠 파일 모양 */
const ARRAY64 = /\[\s*(?:(?:25[0-5]|2[0-4]\d|1\d\d|\d{1,2})\s*,\s*){63}(?:25[0-5]|2[0-4]\d|1\d\d|\d{1,2})\s*\]/g;
/**
 * 앞뒤가 base58 글자가 아닌 87~88자 덩어리 후보. 거래 서명도 같은 길이(64바이트)라서 모양만으로는 가를 수 없음:
 * 후보를 풀어 64바이트가 되고 뒤 32바이트가 앞 32바이트(씨앗)에서 나온 공개 키와 같을 때만 비밀 키로 셈(isSecretKeyBytes)
 */
const BASE58_CANDIDATE = new RegExp(`(?<!${BASE58})${BASE58}{87,88}(?!${BASE58})`, 'g');
/** URL의 api-key / ?key= 질의(값 16자 이상. 아래 PLACEHOLDER로 시작하는 자리 표시 값은 제외) */
const RPC_KEY = /https?:\/\/[^\s"'`]*[?&](?:api-key|api_key|apikey|key)=([A-Za-z0-9_-]{16,})/gi;
const PLACEHOLDER = /^(secret|token|pathkey|xxxx|example|dummy|fake|test|your|redacted|changeme|abcd1234)/i;

const B58_CHARS = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
export function base58Encode(bytes: Uint8Array): string {
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  let out = '';
  while (n > 0n) { out = B58_CHARS[Number(n % 58n)] + out; n /= 58n; }
  for (const b of bytes) { if (b !== 0) break; out = '1' + out; }
  return out;
}
export function base58Decode(s: string): Uint8Array | null {
  let n = 0n;
  for (const c of s) { const i = B58_CHARS.indexOf(c); if (i < 0) return null; n = n * 58n + BigInt(i); }
  const hex = n.toString(16);
  const body = Buffer.from(hex.length % 2 ? '0' + hex : hex, 'hex');
  let zeros = 0;
  while (zeros < s.length && s[zeros] === '1') zeros++;
  return Uint8Array.from([...new Uint8Array(zeros), ...(n === 0n ? [] : body)]);
}
/** ed25519 비밀 키(64바이트 = 씨앗 32 + 공개 키 32)인가: 공개 키가 씨앗에서 나온 것과 같은지 */
export function isSecretKeyBytes(b: Uint8Array): boolean {
  if (b.length !== 64) return false;
  try {
    const pkcs8 = Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.from(b.subarray(0, 32))]);
    const x = createPublicKey(createPrivateKey({ key: pkcs8, format: 'der', type: 'pkcs8' })).export({ format: 'jwk' }).x as string;
    return Buffer.from(x, 'base64url').equals(Buffer.from(b.subarray(32)));
  } catch { return false; }
}

const PATH_RULES: Array<[RegExp, KeyKind]> = [
  [/(^|\/)keys\//, 'key-path'],
  [/-keypair\.json$/, 'key-path'],
  [/\.key$/, 'key-path'],
  [/(^|\/)\.env(\.(?!example$|sample$|template$)[^/]+)?$/, 'env-file'],
];

/** 경로가 열쇠·.env 경로인가. 내용은 보지 않음 */
export function scanPath(path: string, where = path): KeyFinding[] {
  const p = path.replaceAll('\\', '/');
  for (const [re, kind] of PATH_RULES) if (re.test(p)) return [{ where, kind }];
  return [];
}

/** 글 안의 열쇠 모양과(where를 경로로 보고) 경로 모양을 찾음. 같은 종류는 where당 하나만 */
export function scanForKeys(text: string, where: string): KeyFinding[] {
  const out: KeyFinding[] = [...scanPath(where)];
  const has = (re: RegExp) => { re.lastIndex = 0; return re.test(text); };
  if (has(ARRAY64)) out.push({ where, kind: 'keypair-array' });
  BASE58_CANDIDATE.lastIndex = 0;
  for (const m of text.matchAll(BASE58_CANDIDATE)) {
    const b = base58Decode(m[0]);
    if (b && isSecretKeyBytes(b)) { out.push({ where, kind: 'base58-secret' }); break; }
  }
  for (const m of text.matchAll(RPC_KEY)) {
    if (!PLACEHOLDER.test(m[1])) { out.push({ where, kind: 'rpc-api-key' }); break; }
  }
  return out;
}

export type HistoryHit = { commit: string; path: string; line: number; kind: KeyKind };

/** git이 따옴표로 감싼 경로("b/\355\225\234.json")를 풀어 줌. 풀 수 없으면 null */
export function unquoteGitPath(q: string): string | null {
  if (!(q.startsWith('"') && q.endsWith('"') && q.length >= 2)) return q;
  const bytes: number[] = [];
  const body = q.slice(1, -1);
  const enc = new TextEncoder();
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c !== '\\') { bytes.push(...enc.encode(c)); continue; }
    const n = body[++i];
    const oct = /^[0-7]{3}/.exec(body.slice(i, i + 3));
    if (oct) { bytes.push(parseInt(oct[0], 8)); i += 2; continue; }
    const map: Record<string, number> = { n: 10, t: 9, r: 13, '"': 34, '\\': 92, a: 7, b: 8, f: 12, v: 11 };
    if (n === undefined || !(n in map)) return null;
    bytes.push(map[n]);
  }
  return new TextDecoder().decode(Uint8Array.from(bytes));
}

export const UNKNOWN_PATH = '(경로를 알 수 없음)';

/**
 * `git log --all -p` 의 한 줄씩 먹이는 파서: 더해진 줄만 검사하고 위치(커밋, 경로, 줄)만 모음.
 * 경로를 못 읽어도 줄을 버리지 않고 경로 모름으로 보고함. 여러 줄에 걸친 배열을 잡으려고 한 덩어리(hunk)에서 이어서 더해진 줄은 이어 붙여서도 봄.
 */
export class DiffScanner {
  hits: HistoryHit[] = [];
  private commit = '';
  private path = '';
  private line = 0;
  private inHunk = false;
  private run: string[] = [];
  private runStart = 0;
  private flush(): void {
    if (this.run.length > 0) {
      const where = this.path || UNKNOWN_PATH;
      for (const f of scanForKeys(this.run.join('\n'), where)) {
        if (f.kind === 'keypair-array') this.hits.push({ commit: this.commit, path: where, line: this.runStart, kind: f.kind });
      }
    }
    this.run = [];
  }
  feed(l: string): void {
    if (l.startsWith('commit ')) { this.flush(); this.commit = l.slice(7, 47); this.path = ''; this.inHunk = false; return; }
    if (!this.inHunk) {
      if (l.startsWith('+++ ')) {
        const raw = l.slice(4);
        const un = raw === '/dev/null' ? '' : unquoteGitPath(raw);
        this.path = un && un.startsWith('b/') ? un.slice(2) : '';
        return;
      }
      if (l.startsWith('diff --git')) { this.path = ''; return; }
    }
    const m = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(l);
    if (m) { this.flush(); this.inHunk = true; this.line = Number(m[1]); return; }
    if (l.startsWith('diff --git')) { this.flush(); this.inHunk = false; this.path = ''; return; }
    if (!this.inHunk) return;
    if (l.startsWith('+')) {
      const where = this.path || UNKNOWN_PATH;
      for (const f of scanForKeys(l.slice(1), where)) {
        if (f.kind === 'key-path' || f.kind === 'env-file' || f.kind === 'keypair-array') continue; // 경로는 이름 목록 검사가, 배열은 flush가 봄
        this.hits.push({ commit: this.commit, path: where, line: this.line, kind: f.kind });
      }
      if (this.run.length === 0) this.runStart = this.line;
      this.run.push(l.slice(1));
      this.line++;
    } else {
      this.flush();
      if (l.startsWith(' ')) this.line++;
    }
  }
  end(): void { this.flush(); }
}

function git(root: string, args: string[]): string {
  return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
}

export type RepoReport = { gitignoreOk: boolean; tracked: KeyFinding[]; trackedFilesRead: number; historyPaths: KeyFinding[]; history: HistoryHit[]; commits: number };

const MAX_FILE = 5 * 1024 * 1024;
const isBinary = (path: string): boolean => {
  const fd = openSync(path, 'r');
  try {
    const buf = Buffer.alloc(4096);
    const n = readSync(fd, buf, 0, buf.length, 0);
    return buf.subarray(0, n).includes(0);
  } finally { closeSync(fd); }
};

/** 저장소 전체 검사. git이 안 되면 던짐(호출자가 종료 값 2로 바꿈) */
export async function auditRepo(root: string): Promise<RepoReport> {
  git(root, ['rev-parse', '--git-dir']);
  const gi = join(root, '.gitignore');
  const gitignoreOk = existsSync(gi) && readFileSync(gi, 'utf8').split(/\r?\n/).some((l) => l.trim() === 'keys/');

  const files = git(root, ['ls-files', '-z']).split('\0').filter(Boolean);
  const tracked: KeyFinding[] = [];
  let read = 0;
  for (const f of files) {
    const pf = scanPath(f);
    if (pf.length) { tracked.push(...pf); continue; } // 열쇠·.env 경로는 내용을 읽지 않음
    const full = join(root, f);
    let st;
    try { st = statSync(full); } catch { continue; } // 지워진(추적만 남은) 파일
    if (!st.isFile() || st.size > MAX_FILE || isBinary(full)) continue;
    read++;
    tracked.push(...scanForKeys(readFileSync(full, 'utf8'), f).filter((x) => x.kind !== 'key-path' && x.kind !== 'env-file'));
  }

  const names = git(root, ['log', '--all', '--name-only', '--format=', '-z']).split(/[\0\n]/).filter(Boolean);
  const historyPaths = [...new Set(names)].flatMap((n) => scanPath(n));

  const scanner = new DiffScanner();
  let commits = 0;
  await new Promise<void>((resolve, reject) => {
    const p = spawn('git', ['-C', root, '-c', 'core.quotepath=off', 'log', '--all', '-p', '--no-color', '--no-ext-diff', '--format=commit %H'], { stdio: ['ignore', 'pipe', 'ignore'] });
    let buf = '';
    p.stdout.setEncoding('utf8');
    p.stdout.on('data', (c: string) => {
      buf += c;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); if (l.startsWith('commit ')) commits++; scanner.feed(l); }
    });
    p.on('error', reject);
    p.on('close', (code) => { if (buf) scanner.feed(buf); scanner.end(); code === 0 ? resolve() : reject(new Error(`git log가 ${code}로 끝남`)); });
  });
  return { gitignoreOk, tracked, trackedFilesRead: read, historyPaths, history: scanner.hits, commits };
}
