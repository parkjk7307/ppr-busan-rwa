/** 시연 자료 계획(7-1번 10절). 순수 함수: 체인에 닿지 않음. 이름·식별값·파일은 모두 모의 값 */
import { ASSET_TYPE, ITEM, MAX_VERSIONS } from '@ppr/core';

export type ItemCode = 1 | 2 | 3;
export type PlanItem = { code: ItemCode; periodSec: number };
/** item·periodSec는 첫 항목의 것(PF-8: 첫 항목으로 자산을 찾는 demo:upload와 옛 시험이 그대로 돌게). 약속 전체는 items */
export type PlanAsset = { rawId: string; assetType: number; item: ItemCode; periodSec: number; items: PlanItem[] };
export type PlanHolder = { key: 'holder-1' | 'holder-2' | 'holder-3'; name: string; assets: PlanAsset[] };

function planAsset(rawId: string, items: PlanItem[]): PlanAsset {
  return { rawId, assetType: ASSET_TYPE.SCRUBBER, item: items[0]!.code, periodSec: items[0]!.periodSec, items };
}

/**
 * periodSec를 주면(SEED_PERIOD_SEC) 모든 주기를 그 값으로 바꿈(7-3번 2절, T-04).
 * holder-1 자산은 가동·입금 두 항목(P3-11: 7-3번 1-4와 7번 B.3 장면 1이 "같은 자산의 입금 항목"에 올림)
 */
export function seedPlan(periodSec?: number): { holders: PlanHolder[] } {
  const p = (d: number) => periodSec ?? d;
  return {
    holders: [
      { key: 'holder-1', name: '모의 선사 A', assets: [planAsset('MOCK-SCR-0001', [{ code: ITEM.OPERATION, periodSec: p(60) }, { code: ITEM.PAYMENT, periodSec: p(60) }])] },
      { key: 'holder-2', name: '모의 선사 B', assets: [planAsset('MOCK-SCR-0002', [{ code: ITEM.PAYMENT, periodSec: p(60) }])] },
      { key: 'holder-3', name: '모의 선사 C', assets: [planAsset('MOCK-SCR-0003', [{ code: ITEM.VERIFICATION, periodSec: p(300) }])] },
    ],
  };
}

/** SEED_PERIOD_SEC 읽기. 없으면 undefined, 양의 정수가 아니면 오류 */
export function periodFromEnv(v: string | undefined): number | undefined {
  if (v === undefined || v === '') return undefined;
  if (!/^[1-9]\d*$/.test(v)) throw new Error(`SEED_PERIOD_SEC는 양의 정수여야 함: ${v}`);
  return Number(v);
}

const HEAD = { 1: 'period,run_minutes', 2: 'period,paid_flag', 3: 'period,checked_flag' } as const;
/** 모의 원본 파일 바이트: 회사 이름도 정확한 금액도 없는 어림값 몇 줄 */
export function mockCsv(item: 1 | 2 | 3, period: number): Uint8Array {
  const v = item === 1 ? 50 + ((period * 3) % 10) : 1;
  return new TextEncoder().encode(`${HEAD[item]}\n${period},${v}\n`);
}

/** 한 번에 채우는 끝난 주기 수의 기본값. 60초 주기는 하루 1,440건이고 기록마다 보증금이 돌려받을 수 없게 묶이므로 상한을 둠 */
export const DEFAULT_BACKFILL = 3;
/** 거래 하나의 수수료 어림(서명 둘 × 5,000 lamports). 보내기 전 잔액 확인에만 씀 */
export const FEE_PER_TX_LAMPORTS = 10_000n;

/** SEED_BACKFILL 또는 `--backfill N`(`--backfill=N`도 됨). 인자가 환경변수보다 앞. 양의 정수가 아니면 오류 */
export function backfillFromEnv(env: string | undefined, argv: string[]): number {
  const bad = (v: string | undefined) => new Error(`채우기 상한(SEED_BACKFILL, --backfill)은 양의 정수여야 함: ${v === undefined || v === '' ? '(값 없음)' : v}`);
  let v = env;
  const i = argv.findIndex((x) => x === '--backfill' || x.startsWith('--backfill='));
  if (i >= 0) {
    // 인자를 줬으면 값이 반드시 있어야 함: 값 없이 기본값으로 조용히 넘어가지 않음
    v = argv[i].includes('=') ? argv[i].slice(argv[i].indexOf('=') + 1) : argv[i + 1];
    if (v === undefined || v === '') throw bad(v);
  }
  if (v === undefined || v === '') return DEFAULT_BACKFILL;
  if (!/^[1-9]\d*$/.test(v)) throw bad(v);
  return Number(v);
}

/**
 * 끝난 주기 ended개 중 마지막 backfill개만 보고, 체인에 이미 있는지(exists)로만 나눔.
 * 파일에 적힌 기록은 판단에 쓰지 않음: 체인이 기준
 */
export async function planUploads(a: { ended: number; backfill: number; exists: (period: number) => Promise<boolean> }): Promise<{ existing: number[]; toUpload: number[] }> {
  const existing: number[] = [];
  const toUpload: number[] = [];
  for (let p = Math.max(0, a.ended - a.backfill); p < a.ended; p++) (await a.exists(p) ? existing : toUpload).push(p);
  return { existing, toUpload };
}

/** 올릴 건수만큼 보증금과 수수료를 낼 수 있는지. 모자라면 모자란 만큼과 한국어 안내를 돌려줌 */
/** rentExtra: 건마다 더 드는 보증금(기록 시각 계정, ADR-0003) */
export function checkBudget(a: { rent: bigint; rentExtra?: bigint; count: number; balance: bigint; feePerTx?: bigint }): { ok: boolean; needed: bigint; message?: string } {
  const needed = BigInt(a.count) * (a.rent + (a.rentExtra ?? 0n) + (a.feePerTx ?? FEE_PER_TX_LAMPORTS));
  if (a.balance >= needed) return { ok: true, needed };
  return {
    ok: false,
    needed,
    message: `수수료 열쇠의 잔액 ${a.balance} lamports로는 기록 ${a.count}건(보증금 ${a.rent + (a.rentExtra ?? 0n)} × ${a.count} + 수수료)에 필요한 ${needed} lamports를 낼 수 없음. 보증금은 개발망에서 돌려받을 수 없으니 잔액을 채우거나 --backfill 값을 줄일 것`,
  };
}

/**
 * 파일(seed.<cluster>.json)에 적힌 기록 중 믿을 만한 것만 남김. 체인이 기준:
 * 자산의 등록 시각이 파일과 다르면(체인을 새로 시작해 같은 주소로 다시 만들어진 것) 그 자산의 기록은 모두 낡은 것으로 버리고,
 * 같거나 파일에 등록 시각이 없으면(등록 시각을 적기 전의 옛 파일) 체인에 실제로 있는 것만 남김
 */
export async function reconcileRecords<R extends { asset: string; attestation: string }>(a: {
  prev: R[]; asset: string; registeredAt: number; prevRegisteredAt: number | undefined; exists: (attestation: string) => Promise<boolean>;
}): Promise<R[]> {
  const mine = a.prev.filter((r) => r.asset === a.asset);
  if (a.prevRegisteredAt !== undefined && a.prevRegisteredAt !== a.registeredAt) return [];
  const kept: R[] = [];
  for (const r of mine) if (await a.exists(r.attestation)) kept.push(r);
  return kept;
}

/** 보유자 계정의 상태. 해지된 보유자는 기록을 올릴 수 없으므로(IssuerRevoked 6009) seed가 그 보유자의 자산을 건너뜀 */
export function issuerState(acc: { exists: false } | { exists: true; data: { revokedAt: bigint | number } }): 'none' | 'active' | 'revoked' {
  if (!acc.exists) return 'none';
  return BigInt(acc.data.revokedAt) === 0n ? 'active' : 'revoked';
}

/**
 * 이미 있는 자산의 지금 약속이 계획과 다를 때 seed가 멈추며 내는 글(actual = 그 항목의 지금 주기, 항목이 없으면 null).
 * 자산 주소는 보유자 + 식별값 지문으로 정해지므로 같은 열쇠·식별값으로는 다시 등록할 수 없음.
 * 시험용 체인은 새로 띄우면 되지만, 개발망은 약속 변경(change_commitment, W9·P4), 새 seed 열쇠, 새 식별값 가운데 하나를 사람이 정해야 함(D-100)
 */
export function commitmentMismatch(p: { cluster: string; asset: string; item: number; planned: number; actual: number | null }): string {
  const what = p.actual === null
    ? `이미 있는 자산 ${p.asset}의 지금 약속에 항목 ${p.item}이 없음(계획과 다름)`
    : `이미 있는 자산 ${p.asset}의 항목 ${p.item} 주기가 계획(${p.planned}초)과 다름: ${p.actual}초`;
  if (p.cluster === 'localnet') {
    return `${what}. ${p.actual === null ? '' : '같은 SEED_PERIOD_SEC로 다시 하거나 '}체인을 새로 시작할 것`;
  }
  return `사람이 정해야 함(D-100): ${what}. 이 체인(${p.cluster})에서는 자산을 지우거나 같은 열쇠·식별값으로 다시 등록할 수 없음. `
    + '길은 셋: ① 약속 변경(change_commitment, W9·P4)으로 항목을 더함(`pnpm seed --change-commitment --i-confirm-devnet`: 보내기 전에 바뀔 내용을 보이고, 올라간 약속 판은 되돌릴 수 없으며 4판 한도를 한 판 씀) '
    + '② 새 seed 열쇠로 자산을 새로 만듦 ③ 새 식별값으로 자산을 새로 만듦. '
    + '어느 쪽으로 할지 정해지기 전에는 이 체인에서 seed를 다시 돌리지 말 것(DECISIONS.md D-100)';
}

type CommitLike = {
  versionCount: number;
  versions: ReadonlyArray<{ items: ReadonlyArray<{ code: number; periodSec: number | bigint }> }>;
};

/** 지금 판(마지막 판)의 항목(코드가 0이거나 주기가 0인 빈 칸은 뺌) */
export function currentItems(asset: CommitLike): { code: number; periodSec: number }[] {
  const v = asset.versions[asset.versionCount - 1];
  return (v?.items ?? []).filter((i) => i.code !== 0 && Number(i.periodSec) !== 0).map((i) => ({ code: i.code, periodSec: Number(i.periodSec) }));
}

/**
 * 지금 판의 항목이 계획을 모두 담고 있으면(주기까지 같음, 계획에 없는 항목이 더 있어도 같은 것. findCommitmentMismatch와 같은 판단) null.
 * 다르면 보낼 항목: 계획의 항목 + 계획에 없는 지금 항목(항목을 빼지 않음). 순서는 계획 먼저
 */
export function commitmentChange(asset: CommitLike, planned: { code: number; periodSec: number }[]): { code: number; periodSec: number }[] | null {
  const cur = currentItems(asset);
  if (planned.every((p) => cur.some((c) => c.code === p.code && c.periodSec === p.periodSec))) return null;
  return [...planned.map((p) => ({ code: p.code, periodSec: p.periodSec })), ...cur.filter((c) => !planned.some((p) => p.code === c.code))];
}

/** 이미 4판인 자산(등록부 MAX_VERSIONS)은 약속을 더 바꿀 수 없음(6008). 보내지 않고 멈출 때의 글 */
export const MAX_VERSIONS_REFUSAL = `이 자산은 이미 ${MAX_VERSIONS}판이라 약속을 더 바꿀 수 없음(TooManyVersions 6008). 아무것도 보내지 않음`;

/**
 * 약속 변경을 보내도 되는지. 시험용 체인(localnet)은 바로, 개발망은 --i-confirm-devnet이 있을 때만(D-100은 사람이 정해야 함),
 * 그 밖의 체인(mainnet-beta 등)은 플래그가 있어도 거절
 */
export function changeCommitmentGate(p: { cluster: string; confirmDevnet: boolean }): 'go' | 'needConfirm' | 'refuse' {
  if (p.cluster === 'localnet') return 'go';
  if (p.cluster !== 'devnet') return 'refuse';
  return p.confirmDevnet ? 'go' : 'needConfirm';
}

/** 보내기 전에 보이는 글: 어느 자산의 약속이 어떻게 바뀌는지(체인에 올라가면 되돌릴 수 없음) */
export function changeCommitmentPreview(p: {
  cluster: string; asset: string; versionCount: number; current: { code: number; periodSec: number }[]; planned: { code: number; periodSec: number }[];
}): string {
  const lines = p.planned.map((i) => {
    const c = p.current.find((x) => x.code === i.code);
    return `    항목 ${i.code} 주기 ${i.periodSec}초 (${!c ? '더함' : c.periodSec === i.periodSec ? '그대로' : `바꿈: ${c.periodSec}초 → ${i.periodSec}초`})`;
  });
  return [
    `약속 변경(${p.cluster}) 자산 ${p.asset}: 판 ${p.versionCount} → 판 ${p.versionCount + 1}. 지금 판은 닫히고 새 판이 이어지며, 옛 판의 기록은 그대로임`,
    ...lines,
    '  새 판의 시작 시각은 이 변경이 체인에 올라가는 때의 체인 시각임(지금 시각이 아님)',
    '  이 명령은 약속 변경 하나만 보내고 기록 올리기·등록은 하지 않음(기록은 끝난 뒤 pnpm seed를 따로 돌릴 때 올라감)',
    `  올라간 약속 판은 되돌릴 수 없음(${MAX_VERSIONS}판 한도 중 한 판을 씀)`,
  ].join('\n');
}

/** seed가 멈추는 조건: 계획의 항목마다 지금 판의 주기가 같아야 함. 처음으로 다른 항목(actual null = 지금 판에 그 항목이 없음)을 돌려주고, 모두 같으면 null */
export function findCommitmentMismatch(asset: CommitLike, planned: { code: number; periodSec: number }[]): { item: number; planned: number; actual: number | null } | null {
  const cur = currentItems(asset);
  for (const i of planned) {
    const c = cur.find((x) => x.code === i.code);
    if (!c) return { item: i.code, planned: i.periodSec, actual: null };
    if (c.periodSec !== i.periodSec) return { item: i.code, planned: i.periodSec, actual: c.periodSec };
  }
  return null;
}
