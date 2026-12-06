/**
 * pnpm read:speed [--asset <주소>] — 2판 판정기 읽기 속도(2판 M2, 설계서 5.8절 "읽기 속도 다시 잼"). 체인에 쓰지 않음.
 * 판정기 2판 load(자산 → 시계·설정·보유자·카운터·잇기·중복 → 기록·투명성(ProgramData 머리 45바이트, D-M0-4))를 세 번 돌려
 * 가운데 값·다시 시도 수·실패 수를 냄(--runs N으로 횟수, 다시 시도 없이 끝난 판의 가운데 값도 따로). --asset이 없으면 seed.<cluster>.json의 자산 가운데 문서가 가장 많은 것.
 * 시험용 체인과 개발망만 허용(첫 블록 해시로 확인). RPC 주소는 출력하지 않음.
 */
import { readFileSync } from 'node:fs';
import type { Address } from '@solana/kit';
import { judge, load, type JudgeRpcV2 } from '@ppr/judge';
import { retryingRpc } from '@ppr/chain';
import { getRpc, RATE_LIMIT_RETRY, RPC_URL } from './lib/env';
import { median } from './lib/read-speed';
import { clusterOf } from './lib/setup';
import { seedPath } from './lib/seed-files';

const RUNS = Number(process.argv[process.argv.indexOf('--runs') + 1]) > 0 && process.argv.includes('--runs') ? Number(process.argv[process.argv.indexOf('--runs') + 1]) : 3;

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const cluster = await clusterOf(RPC_URL);
  let asset = arg('--asset') as Address | undefined;
  if (!asset) {
    const seed = JSON.parse(readFileSync(seedPath(cluster), 'utf8')) as { version?: number; records?: { asset: string }[] };
    if (seed.version !== 2 || !seed.records?.length) throw new Error(`--asset이 없고 seed.${cluster}.json에 2판 자료도 없음`);
    const counts = new Map<string, number>();
    for (const r of seed.records) counts.set(r.asset, (counts.get(r.asset) ?? 0) + 1);
    asset = [...counts.entries()].sort((x, y) => y[1] - x[1])[0]![0] as Address;
  }
  let retries = 0;
  let calls = 0;
  const base = retryingRpc(getRpc(), { ...RATE_LIMIT_RETRY, onRetry: () => { retries++; } });
  // 부른 수만 셈(값은 그대로)
  const rpc = new Proxy(base, { get: (t, k) => { const v = (t as never)[k]; return typeof v === 'function' ? (...xs: unknown[]) => { calls++; return (v as (...a: unknown[]) => unknown).apply(t, xs); } : v; } }) as unknown as JudgeRpcV2;
  const times: number[] = [];
  /** 다시 시도 없이 끝난 판만(공개 개발망의 429 기다림이 섞이지 않은 값) */
  const clean: number[] = [];
  let failures = 0;
  let last: ReturnType<typeof judge> | null = null;
  let callsPerRun = 0;
  for (let i = 0; i < RUNS; i++) {
    const before = calls;
    const retriesBefore = retries;
    const t0 = performance.now();
    try {
      last = judge(await load(rpc, asset));
      times.push(performance.now() - t0);
      if (retries === retriesBefore) clean.push(performance.now() - t0);
      callsPerRun = calls - before;
    } catch (e) {
      failures++;
      console.error(`읽기 ${i + 1} 실패: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  if (!last) throw new Error(`읽기 ${RUNS}번이 모두 실패`);
  console.log(`체인 ${cluster}, 자산 ${asset}`);
  console.log(`기록 ${last.records.length}건(문서 종류 ${last.docs.length}가지), 지워진 흔적 ${last.gaps.length}건, 투명성 ok ${last.trust.ok}`);
  console.log(`판정기 2판 load ${RUNS}번: 가운데 값 ${median(times).toFixed(0)}ms [${times.map((t) => t.toFixed(0)).join(', ')}], 한 번에 부른 rpc ${callsPerRun}개, 다시 시도 ${retries}번, 실패 ${failures}번`);
  if (clean.length) console.log(`다시 시도 없이 끝난 판 ${clean.length}번: 가운데 값 ${median(clean).toFixed(0)}ms [${clean.map((t) => t.toFixed(0)).join(', ')}]`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
