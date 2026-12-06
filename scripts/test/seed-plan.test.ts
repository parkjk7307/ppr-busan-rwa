import { it, expect } from 'vitest';
import { seedPlan, mockCsv } from '../lib/seed-plan';

it('보유자 이름 셋이 모두 "모의"로 시작', () => {
  const p = seedPlan();
  expect(p.holders.map((h) => h.name)).toEqual(['모의 선사 A', '모의 선사 B', '모의 선사 C']);
  for (const h of p.holders) expect(h.name.startsWith('모의')).toBe(true);
});

it('주기가 60·60·300, 항목은 가동·입금·검증', () => {
  const a = seedPlan().holders.flatMap((h) => h.assets);
  expect(a.map((x) => x.periodSec)).toEqual([60, 60, 300]);
  expect(a.map((x) => x.item)).toEqual([1, 2, 3]);
});

it('SEED_PERIOD_SEC(인자)가 있으면 모두 그 값', () => {
  expect(seedPlan(5).holders.flatMap((h) => h.assets).map((x) => x.periodSec)).toEqual([5, 5, 5]);
});

it('P3-11: holder-1 자산은 가동·입금 두 항목(각 60초), 나머지 둘은 한 항목 그대로. item은 첫 항목', () => {
  const [h1, h2, h3] = seedPlan().holders;
  expect(h1!.assets[0]!.items).toEqual([{ code: 1, periodSec: 60 }, { code: 2, periodSec: 60 }]);
  expect(h1!.assets[0]!.item).toBe(1);
  expect(h2!.assets[0]!.items).toEqual([{ code: 2, periodSec: 60 }]);
  expect(h3!.assets[0]!.items).toEqual([{ code: 3, periodSec: 300 }]);
  expect(h1!.assets).toHaveLength(1);
});

it('P3-11: SEED_PERIOD_SEC를 주면 holder-1의 두 항목도 그 값', () => {
  const p = seedPlan(5).holders;
  expect(p[0]!.assets[0]!.items).toEqual([{ code: 1, periodSec: 5 }, { code: 2, periodSec: 5 }]);
  expect(p[1]!.assets[0]!.items).toEqual([{ code: 2, periodSec: 5 }]);
  expect(p[2]!.assets[0]!.items).toEqual([{ code: 3, periodSec: 5 }]);
});

it('식별값은 모의 값이고 실제 일련번호 모양이 아님', () => {
  for (const h of seedPlan().holders) for (const x of h.assets) {
    expect(x.rawId).toMatch(/^MOCK-/);
    expect(x.rawId).not.toMatch(/[A-Z]+-\d{4}-\d{4}/);
  }
});

it('모의 CSV는 작고 회사 이름·정확한 금액이 없음', () => {
  for (const item of [1, 2, 3] as const) {
    const t = new TextDecoder().decode(mockCsv(item, 3));
    expect(t.length).toBeLessThan(100);
    expect(t).not.toMatch(/모의 선사|SCR-/);
  }
});

import { backfillFromEnv, checkBudget, issuerState, planUploads, reconcileRecords } from '../lib/seed-plan';

it('backfillFromEnv: 기본 3, 환경변수, 인자(인자가 앞), 잘못된 값은 오류', () => {
  expect(backfillFromEnv(undefined, [])).toBe(3);
  expect(backfillFromEnv('5', [])).toBe(5);
  expect(backfillFromEnv('5', ['--backfill', '7'])).toBe(7);
  expect(backfillFromEnv(undefined, ['--backfill=9'])).toBe(9);
  expect(() => backfillFromEnv('0', [])).toThrow(/양의 정수/);
  expect(() => backfillFromEnv(undefined, ['--backfill', 'x'])).toThrow(/양의 정수/);
});

it('backfillFromEnv: --backfill에 값이 없거나 비어 있으면 조용히 넘어가지 않고 오류', () => {
  expect(() => backfillFromEnv(undefined, ['--backfill'])).toThrow(/양의 정수/);
  expect(() => backfillFromEnv('5', ['--backfill'])).toThrow(/양의 정수/);
  expect(() => backfillFromEnv(undefined, ['--backfill='])).toThrow(/양의 정수/);
  expect(() => backfillFromEnv(undefined, ['--backfill', ''])).toThrow(/양의 정수/);
  expect(() => backfillFromEnv(undefined, ['--backfill', '--other'])).toThrow(/양의 정수/);
});

it('planUploads: 파일에 있다고 해도 체인에 없으면 올림(체인이 기준), 마지막 N개만 봄', async () => {
  const onChain = new Set([8]);
  const r = await planUploads({ ended: 10, backfill: 3, exists: async (p) => onChain.has(p) });
  expect(r).toEqual({ existing: [8], toUpload: [7, 9] });
  expect(await planUploads({ ended: 2, backfill: 3, exists: async () => false })).toEqual({ existing: [], toUpload: [0, 1] });
  expect(await planUploads({ ended: 0, backfill: 3, exists: async () => false })).toEqual({ existing: [], toUpload: [] });
});

it('checkBudget: 보증금×건수+수수료가 잔액을 넘으면 한국어 안내와 함께 거부', () => {
  expect(checkBudget({ rent: 957_900n, count: 3, balance: 10_000_000n }).ok).toBe(true);
  const r = checkBudget({ rent: 957_900n, count: 3, balance: 2_000_000n });
  expect(r.ok).toBe(false);
  expect(r.needed).toBe(3n * (957_900n + 10_000n));
  expect(r.message).toMatch(/잔액/);
  expect(checkBudget({ rent: 1n, count: 0, balance: 0n }).ok).toBe(true);
  // 시각 계정 보증금도 건마다 셈
  expect(checkBudget({ rent: 100n, rentExtra: 50n, count: 2, feePerTx: 5n, balance: 0n }).needed).toBe(310n);
  expect(checkBudget({ rent: 100n, rentExtra: 50n, count: 2, feePerTx: 5n, balance: 309n }).ok).toBe(false);
  expect(checkBudget({ rent: 100n, rentExtra: 50n, count: 2, feePerTx: 5n, balance: 310n }).ok).toBe(true);
});

it('reconcileRecords: 등록 시각이 다르면 낡은 기록을 버리고, 같으면 체인에 있는 것만 남김', async () => {
  const prev = [{ asset: 'A', attestation: 'x' }, { asset: 'A', attestation: 'y' }, { asset: 'B', attestation: 'z' }];
  const exists = async (t: string) => t === 'x';
  expect(await reconcileRecords({ prev, asset: 'A', registeredAt: 5, prevRegisteredAt: 4, exists: async () => true })).toEqual([]);
  expect(await reconcileRecords({ prev, asset: 'A', registeredAt: 5, prevRegisteredAt: 5, exists })).toEqual([{ asset: 'A', attestation: 'x' }]);
});

it('reconcileRecords: 파일에 등록 시각이 없으면(옛 파일) 버리지 않고 체인에 있는 것만 남김', async () => {
  const prev = [{ asset: 'A', attestation: 'x' }, { asset: 'A', attestation: 'y' }, { asset: 'B', attestation: 'z' }];
  expect(await reconcileRecords({ prev, asset: 'A', registeredAt: 5, prevRegisteredAt: undefined, exists: async (t) => t === 'y' })).toEqual([{ asset: 'A', attestation: 'y' }]);
});

it('issuerState: 없음·쓸 수 있음·해지됨', () => {
  expect(issuerState({ exists: false })).toBe('none');
  expect(issuerState({ exists: true, data: { revokedAt: 0n } })).toBe('active');
  expect(issuerState({ exists: true, data: { revokedAt: 1700000000n } })).toBe('revoked');
});

import { changeCommitmentGate, changeCommitmentPreview, commitmentChange, commitmentMismatch, findCommitmentMismatch, MAX_VERSIONS_REFUSAL } from '../lib/seed-plan';

it('commitmentMismatch: 시험용 체인이면 체인을 새로 시작하라고, 개발망이면 체인을 새로 시작하라고 하지 않고 사람이 정할 길을 알림', () => {
  const local = commitmentMismatch({ cluster: 'localnet', asset: 'A1', item: 2, planned: 5, actual: null });
  expect(local).toMatch(/항목 2이 없음/);
  expect(local).toMatch(/체인을 새로 시작할 것/);
  const localPeriod = commitmentMismatch({ cluster: 'localnet', asset: 'A1', item: 1, planned: 5, actual: 60 });
  expect(localPeriod).toMatch(/주기가 계획\(5초\)과 다름: 60/);
  expect(localPeriod).toMatch(/같은 SEED_PERIOD_SEC/);
  for (const actual of [null, 300]) {
    const dev = commitmentMismatch({ cluster: 'devnet', asset: 'A1', item: 2, planned: 60, actual });
    expect(dev).not.toMatch(/체인을 새로 시작/);
    expect(dev).toMatch(/약속 변경/);
    expect(dev).toMatch(/W9/);
    expect(dev).toMatch(/새 seed 열쇠|식별값/);
    expect(dev).toMatch(/사람이 정해야 함/);
  }
});

it('P4-07 commitmentMismatch: 개발망 글은 사람이 정해야 함(D-100)이 앞에 오고 --change-commitment 명령을 알림', () => {
  const dev = commitmentMismatch({ cluster: 'devnet', asset: 'A1', item: 2, planned: 60, actual: null });
  expect(dev.startsWith('사람이 정해야 함(D-100)')).toBe(true);
  expect(dev).toMatch(/--change-commitment/);
  expect(dev).toMatch(/--i-confirm-devnet/);
  expect(dev).toMatch(/D-100/);
  expect(dev).toMatch(/사람이 정해야 함/);
  // 시험용 체인 글은 그대로
  expect(commitmentMismatch({ cluster: 'localnet', asset: 'A1', item: 2, planned: 60, actual: null })).toMatch(/체인을 새로 시작할 것/);
});

const v = (...items: [number, number][]) => ({ versionCount: 1, versions: [{ items: [...items, ...Array(4 - items.length).fill([0, 0])].map(([code, periodSec]) => ({ code, periodSec: BigInt(periodSec) })) }] });

it('P4-07 commitmentChange: 지금 판이 계획과 같으면 null, 항목이 모자라거나 주기가 다르면 계획의 항목', () => {
  const plan = [{ code: 1, periodSec: 60 }, { code: 2, periodSec: 60 }];
  expect(commitmentChange(v([1, 60]), plan)).toEqual(plan);
  expect(commitmentChange(v([1, 60], [2, 60]), plan)).toBeNull();
  expect(commitmentChange(v([2, 60], [1, 60]), plan)).toBeNull(); // 순서는 상관없음
  expect(commitmentChange(v([1, 60], [2, 30]), plan)).toEqual(plan);
  // 계획의 상위 집합(계획에 없는 항목이 더 있음)은 같은 것으로 봄: findCommitmentMismatch와 같은 판단. 항목을 빼지 않음
  expect(commitmentChange(v([1, 60], [2, 60], [3, 300]), plan)).toBeNull();
  // 바꿀 때도 계획에 없는 지금 항목은 그대로 둠(뺌 없음)
  expect(commitmentChange(v([1, 30], [3, 300]), plan)).toEqual([...plan, { code: 3, periodSec: 300 }]);
  for (const cur of [v([1, 60]), v([1, 60], [2, 60]), v([1, 60], [2, 60], [3, 300]), v([1, 30], [3, 300])]) {
    expect(commitmentChange(cur, plan) === null).toBe(findCommitmentMismatch(cur, plan) === null);
  }
  // 판이 여럿이면 마지막 판만 봄
  const two = { versionCount: 2, versions: [{ items: [{ code: 1, periodSec: 5 }] }, { items: [{ code: 1, periodSec: 60 }, { code: 2, periodSec: 60 }] }] };
  expect(commitmentChange(two, plan)).toBeNull();
});

it('P4-07 changeCommitmentGate: 시험용 체인은 바로, 그 밖의 체인은 --i-confirm-devnet이 있어야만', () => {
  expect(changeCommitmentGate({ cluster: 'localnet', confirmDevnet: false })).toBe('go');
  expect(changeCommitmentGate({ cluster: 'devnet', confirmDevnet: false })).toBe('needConfirm');
  expect(changeCommitmentGate({ cluster: 'devnet', confirmDevnet: true })).toBe('go');
  expect(changeCommitmentGate({ cluster: 'mainnet-beta', confirmDevnet: true })).toBe('refuse');
});

it('P4-07 changeCommitmentPreview: 보내기 전에 어느 자산의 어떤 항목이 어떻게 바뀌는지, 되돌릴 수 없음을 알림', () => {
  const t = changeCommitmentPreview({ cluster: 'devnet', asset: 'A1', versionCount: 1, current: [{ code: 1, periodSec: 60 }], planned: [{ code: 1, periodSec: 60 }, { code: 2, periodSec: 60 }] });
  expect(t).toMatch(/A1/);
  expect(t).toMatch(/판 1 → 판 2/);
  expect(t).toMatch(/항목 1 주기 60초 \(그대로\)/);
  expect(t).toMatch(/항목 2 주기 60초 \(더함\)/);
  expect(t).toMatch(/되돌릴 수 없음/);
  expect(t).toMatch(/새 판의 시작 시각은 .*체인 시각/);
  expect(t).toMatch(/이 명령은 약속 변경 하나만 보내고 기록 올리기·등록은 하지 않음/);
  expect(MAX_VERSIONS_REFUSAL).toMatch(/6008/);
});
