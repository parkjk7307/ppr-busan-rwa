import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { redactUrl } from '../apps/relay/src/config';
import { getRpc, getRpcSubscriptions, RPC_URL } from './lib/env';
import { loadFeePayer, loadSigner } from './lib/keys';
import { ensureFunds, FundsError } from './w0/fund';
import { expandWithDeps, parseOnly } from './w0/select';
import type { Check, W0Ctx, W0Row } from './w0/types';

/** 확인 번호 → 파일. 뒤 작업은 w0/cN.ts를 만들고 여기에 한 줄만 더한다. */
const REGISTRY: Record<number, () => Promise<{ check: Check }>> = {
  1: () => import('./w0/c1'),
  2: () => import('./w0/c2'),
  3: () => import('./w0/c3'),
  4: () => import('./w0/c4'),
  5: () => import('./w0/c5'),
  6: () => import('./w0/c6'),
  7: () => import('./w0/c7'),
  8: () => import('./w0/c8'),
  9: () => import('./w0/c9'),
};

const LAMPORTS = 1_000_000_000n;
const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, '<br>');

/** 설치된 패키지의 버전을 node_modules의 package.json에서 읽음(패키지의 exports가 package.json을 막아도 읽힘) */
function pkgVersion(name: string): string {
  try {
    const file = join(dirname(fileURLToPath(import.meta.url)), 'node_modules', name, 'package.json');
    return (JSON.parse(readFileSync(file, 'utf8')) as { version: string }).version;
  } catch {
    return '확인 못 함';
  }
}

function ver(cmd: string): string {
  try {
    return execSync(cmd, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return '(없음)';
  }
}

async function main() {
  const idx = process.argv.indexOf('--only');
  const only = idx >= 0 ? process.argv[idx + 1] : undefined;
  const picked = parseOnly(only);
  const { order, auto } = expandWithDeps(picked);

  const rpc = getRpc();
  const ctx: W0Ctx = {
    rpc,
    rpcSubscriptions: getRpcSubscriptions(),
    admin: await loadSigner('admin'),
    feePayer: await loadFeePayer(),
    holders: [await loadSigner('holder-1'), await loadSigner('holder-2'), await loadSigner('holder-3')],
    runId: Math.floor(Date.now() / 1000),
    notes: [],
  };

  await ensureFunds(ctx, { admin: LAMPORTS / 5n, feePayer: LAMPORTS });

  const rows: W0Row[] = [];
  for (const n of order) {
    const suffix = auto.includes(n) ? ' (앞 확인으로 자동 실행)' : '';
    const load = REGISTRY[n];
    if (!load) {
      rows.push({ no: `${n}${suffix}`, what: '(아직 만들지 않음)', expected: '', actual: `확인 ${n}번은 구현되지 않음`, verdict: '사람 확인', chk: '' });
      continue;
    }
    try {
      const out = await (await load()).check(ctx);
      for (const row of Array.isArray(out) ? out : [out]) rows.push({ ...row, no: `${row.no}${suffix}` });
    } catch (e) {
      if (e instanceof FundsError) throw e;
      rows.push({ no: `${n}${suffix}`, what: '(실행 중 오류)', expected: '', actual: `오류: ${(e as Error).message}`, verdict: '다름', chk: '' });
    }
  }

  console.log(`# W0 확인 결과`);
  console.log(`- RPC_URL: ${redactUrl(RPC_URL)}`);
  console.log(`- 실행 시각: ${new Date(ctx.runId * 1000).toISOString()} (runId ${ctx.runId})`);
  console.log(`- 도구: solana ${ver('solana --version')} / node ${process.version} / sas-lib ${pkgVersion('sas-lib')} / @solana/kit ${pkgVersion('@solana/kit')}`);
  console.log(`- 고른 확인: ${picked.join(',')}${auto.length ? ` (자동 추가 ${auto.join(',')})` : ''}`);
  console.log('');
  console.log('| 순서 | 해 볼 것 | 기대 | 결과 | 판정 | 번호 |');
  console.log('|---|---|---|---|---|---|');
  for (const r of rows) console.log(`| ${cell(r.no)} | ${cell(r.what)} | ${cell(r.expected)} | ${cell(r.actual)} | ${r.verdict} | ${cell(r.chk)} |`);
  if (ctx.notes.length) {
    console.log('');
    console.log('메모');
    for (const n of ctx.notes) console.log(`- ${n}`);
  }
}

main().catch((e) => {
  if (e instanceof FundsError) {
    console.error(e.message);
    process.exit(2);
  }
  console.error(e);
  process.exit(1);
});
