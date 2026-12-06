/**
 * pnpm --filter scripts verify:build [--verifiable <arch>](build-program.sh가 빌드 뒤에 부름): 산출물/검증-빌드.md를 다시 씀(lib/verify-build.ts).
 * --verifiable이면 .so가 solana-verify build(도커 결정적 빌드)의 결과(D-C4-1). 이미지 판은 Cargo.toml [workspace.metadata.cli] solana.
 * 도구 판은 각 명령의 --version 첫 줄. 열쇠·접속 주소는 읽지 않음.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { REGISTRY_PROGRAM_ADDRESS } from '@ppr/registry-client';
import { verifyBuildDoc } from './lib/verify-build';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const run = (cmd: string, args: string[]) => {
  try {
    return execFileSync(cmd, args, { cwd: ROOT, encoding: 'utf8' }).split('\n')[0]!.trim();
  } catch {
    return `${cmd} (판을 읽지 못함)`;
  }
};

const so = new Uint8Array(readFileSync(join(ROOT, 'target', 'deploy', 'registry.so')));
const toolchain = /channel\s*=\s*"([^"]+)"/.exec(readFileSync(join(ROOT, 'rust-toolchain.toml'), 'utf8'))?.[1] ?? '(모름)';
const vi = process.argv.indexOf('--verifiable');
const verifiable = vi >= 0
  ? {
      arch: process.argv[vi + 1] ?? 'v3',
      solana: /\[workspace\.metadata\.cli\][^[]*?solana\s*=\s*"([^"]+)"/.exec(readFileSync(join(ROOT, 'Cargo.toml'), 'utf8'))?.[1] ?? '(모름)',
    }
  : undefined;
const doc = verifyBuildDoc({
  verifiable,
  program: REGISTRY_PROGRAM_ADDRESS,
  so,
  tools: { anchor: run('anchor', ['--version']), solana: run('solana', ['--version']), rust: toolchain, solanaVerify: run('solana-verify', ['--version']) },
  commit: run('git', ['rev-parse', '--short', 'HEAD']),
  dirty: run('git', ['status', '--porcelain', '--', 'programs', 'Cargo.toml', 'Cargo.lock', 'Anchor.toml', 'rust-toolchain.toml']) !== '',
});
mkdirSync(join(ROOT, '산출물'), { recursive: true });
writeFileSync(join(ROOT, '산출물', '검증-빌드.md'), doc);
console.log(`산출물/검증-빌드.md를 씀(sha256·실행 파일 해시, ${so.length}바이트${verifiable ? `, 도커 결정적 빌드 ${verifiable.solana} ${verifiable.arch}` : ''})`);
