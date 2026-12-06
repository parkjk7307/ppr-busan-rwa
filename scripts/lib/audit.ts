/**
 * audit:chain(TC-N-01)과 audit:server(TC-ENC-05, 7-3번 5-7)가 같이 쓰는 검색 부품. 순수 함수와 파일 읽기만 있고 체인에 닿지 않음.
 * 검색은 글을 UTF-8 바이트로 바꿔 계정 자료(또는 파일) 바이트 안에서 그대로 찾음.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { Address } from '@solana/kit';
import { normalizeId } from '@ppr/core';

export type Hit = { account: string; needle: string; offset: number };

/** bytes 안에서 pat가 나오는 모든 자리 */
function indexesOf(bytes: Uint8Array, pat: Uint8Array): number[] {
  const out: number[] = [];
  if (pat.length === 0 || pat.length > bytes.length) return out;
  const first = pat[0]!;
  outer: for (let i = bytes.indexOf(first); i >= 0 && i <= bytes.length - pat.length; i = bytes.indexOf(first, i + 1)) {
    for (let j = 1; j < pat.length; j++) if (bytes[i + j] !== pat[j]) continue outer;
    out.push(i);
  }
  return out;
}

/** 계정마다 글마다 UTF-8 바이트가 나오는 자리. 빈 글은 찾지 않음 */
export function findNeedles(accounts: { address: string; data: Uint8Array }[], needles: string[]): Hit[] {
  const enc = new TextEncoder();
  const pats = needles.filter((n) => n !== '').map((n) => ({ needle: n, bytes: enc.encode(n) }));
  const hits: Hit[] = [];
  for (const a of accounts) {
    for (const p of pats) for (const offset of indexesOf(a.data, p.bytes)) hits.push({ account: a.address, needle: p.needle, offset });
  }
  return hits;
}

/** 시연 자료에서 체인에 있으면 안 되는 글: 보유자 이름, 식별값, 다듬은 식별값(normalizeId), 더한 글. 빈 글은 빼고 겹치면 한 번 */
export function auditNeedles(seed: { issuers: Record<string, string>; assets: { rawId: string }[] }, extra: string[]): string[] {
  const all = [
    ...Object.values(seed.issuers),
    ...seed.assets.flatMap((a) => [a.rawId, normalizeId(a.rawId)]),
    ...extra,
  ];
  return [...new Set(all.filter((x) => x !== ''))];
}

/**
 * 2판 시연 자료(2판 M3)에서 체인에 있으면 안 되는 글: 회사 이름, 이메일, 자산 이름(서버에만 두는 소개 칸), 식별값, 다듬은 식별값.
 * seed 파일(2판 모양, 없거나 1판 모양이면 빈 것으로)을 먼저, 그다음 계획(seedPlanV2). 빈 글은 빼고 겹치면 한 번
 */
export function auditNeedlesV2(
  seed: { holders?: { company: string; email: string }[]; assets?: { name?: string; rawId: string }[] },
  plan: { holders: { company: string; email: string; assets: { name: string; rawId: string }[] }[] },
): string[] {
  const asset = (a: { name?: string; rawId: string }) => [a.name ?? '', a.rawId, normalizeId(a.rawId)];
  const all = [
    ...(seed.holders ?? []).flatMap((h) => [h.company, h.email]),
    ...(seed.assets ?? []).flatMap(asset),
    ...plan.holders.flatMap((h) => [h.company, h.email, ...h.assets.flatMap(asset)]),
  ];
  return [...new Set(all.filter((x) => x !== ''))];
}

/** `--needle 글`(여러 번)과 `--needle=글`. 값이 없으면 오류 */
export function needlesFromArgs(argv: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    let v: string | undefined;
    if (a === '--needle') v = argv[++i];
    else if (a.startsWith('--needle=')) v = a.slice('--needle='.length);
    else continue;
    if (v === undefined || v === '') throw new Error('--needle 뒤에 찾을 글이 있어야 함');
    out.push(v);
  }
  return out;
}

/** 시험용 원본 deposit.csv의 금액 칸 값(머리 줄에서 이름에 amount가 든 칸, 둘째 줄의 값) */
export function depositAmountOf(csv: string): string {
  const [head, row] = csv.split(/\r?\n/);
  const col = (head ?? '').split(',').findIndex((h) => /amount/i.test(h));
  const v = col >= 0 ? (row ?? '').split(',')[col] : undefined;
  if (!v) throw new Error('deposit.csv에서 금액 칸(amount)을 찾지 못함');
  return v;
}

const memcmp = (offset: number, bytes: Address) => ({ memcmp: { offset: BigInt(offset), bytes, encoding: 'base58' as const } });
/**
 * 증명 규격 프로그램의 계정 가운데 우리 발급 권한(credential) 칸을 가진 것을 고르는 조건 둘(getProgramAccounts 한 번에 하나).
 * 양식(Schema): 구분값 1 + credential(1바이트 자리). 기록(Attestation): 구분값 1 + nonce 32 + credential(33바이트 자리)(sas-lib 계정 형식)
 */
export function sasCredentialFilters(credential: Address) {
  return [[memcmp(1, credential)], [memcmp(33, credential)]];
}

/** 디렉터리 아래 모든 파일(하위 폴더까지, 이름 순) */
function filesUnder(dir: string): string[] {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return [];
  return readdirSync(dir, { withFileTypes: true })
    .sort((x, y) => x.name.localeCompare(y.name))
    .flatMap((e) => (e.isDirectory() ? filesUnder(join(dir, e.name)) : e.isFile() ? [join(dir, e.name)] : []));
}

/**
 * 중계 서버의 전달함 폴더(P4-17): HANDOFF_DIR이 있으면 그 값, 없으면 DB 파일 폴더 아래 handoffs.
 * apps/relay/src/config.ts loadConfig의 handoffDir과 같은 규칙(scripts는 @ppr/relay에 기대지 않으므로 여기에 둠)
 */
export function handoffDirFrom(env: NodeJS.ProcessEnv, dbPath: string): string {
  return env.HANDOFF_DIR ? env.HANDOFF_DIR : join(dirname(dbPath), 'handoffs');
}

/**
 * audit:server가 읽을 파일: 서버 DB와 그 -wal·-shm(있는 것만), 자료 폴더 아래 모든 파일, 더 읽을 폴더(전달함 폴더 등) 아래 모든 파일.
 * 같은 파일은 한 번
 */
export function serverFiles(dbPath: string, dataDir: string, extraDirs: string[] = []): string[] {
  const db = [dbPath, `${dbPath}-wal`, `${dbPath}-shm`].map((p) => resolve(p)).filter((p) => existsSync(p) && statSync(p).isFile());
  return [...new Set([...db, ...filesUnder(resolve(dataDir)), ...extraDirs.flatMap((d) => filesUnder(resolve(d)))])];
}

/** 파일마다 글을 찾음(Hit.account = 파일 경로) */
export function searchFiles(paths: string[], needles: string[]): Hit[] {
  return findNeedles(paths.map((p) => ({ address: p, data: new Uint8Array(readFileSync(p)) })), needles);
}
