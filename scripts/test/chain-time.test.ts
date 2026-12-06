import { it, expect } from 'vitest';
import { chainNow, waitUntilChainTime } from '../lib/chain-time';

/** 가짜 rpc: 슬롯 목록과 슬롯별 blockTime(null 가능). getBlockTime이 429를 한 번 낼 수 있음 */
function fakeRpc(times: Record<number, number | null>, slot: number, opts: { fail429?: number } = {}) {
  let fails = opts.fail429 ?? 0;
  const asked: number[] = [];
  return {
    asked,
    getSlot: () => ({ send: async () => BigInt(slot) }),
    getBlockTime: (s: bigint) => ({
      send: async () => {
        if (fails-- > 0) throw new Error('429 Too Many Requests');
        asked.push(Number(s));
        const t = times[Number(s)];
        return t == null ? null : BigInt(t);
      },
    }),
  } as never;
}

it('chainNow: 최근 슬롯의 blockTime을 돌려줌', async () => {
  expect(await chainNow(fakeRpc({ 10: 1000 }, 10))).toBe(1000);
});

it('chainNow: blockTime이 null이면 이전 슬롯을 씀', async () => {
  const rpc = fakeRpc({ 10: null, 9: null, 8: 990 }, 10);
  expect(await chainNow(rpc)).toBe(990);
  expect((rpc as unknown as { asked: number[] }).asked).toEqual([10, 9, 8]);
});

it('chainNow: 429면 다시 시도함', async () => {
  expect(await chainNow(fakeRpc({ 5: 77 }, 5, { fail429: 2 }), { baseMs: 1 })).toBe(77);
});

it('chainNow: 끝내 못 찾으면 오류', async () => {
  await expect(chainNow(fakeRpc({}, 3), { maxBack: 3 })).rejects.toThrow(/blockTime/);
});

it('waitUntilChainTime: 체인 시계가 t를 지나면 돌아옴', async () => {
  let now = 100;
  const rpc = { getSlot: () => ({ send: async () => BigInt(now) }), getBlockTime: (s: bigint) => ({ send: async () => BigInt(s) }) } as never;
  const tick = setInterval(() => { now += 5; }, 5);
  const got = await waitUntilChainTime(rpc, 120, { pollMs: 2 });
  clearInterval(tick);
  expect(got).toBeGreaterThanOrEqual(120);
});

it('waitUntilChainTime: 이미 지났으면 바로 돌아옴', async () => {
  const rpc = fakeRpc({ 1: 500 }, 1);
  expect(await waitUntilChainTime(rpc, 400)).toBe(500);
});

import { latestEnded } from '../lib/chain-time';

it('latestEnded: 끝난 주기가 있으면 그 직전 번호, 끝 + 3초 전이면 기다림', async () => {
  let now = 1000;
  const rpc = { getSlot: () => ({ send: async () => BigInt(now) }), getBlockTime: (s: bigint) => ({ send: async () => BigInt(s) }) } as never;
  const tick = setInterval(() => { now += 1; }, 2);
  // startsAt 970, 주기 10: now=1000이면 3개 끝남 → k=2, 끝 = 1000, +3 = 1003까지 기다림
  const k = await latestEnded(rpc, 970, 10, 3, { pollMs: 1 });
  clearInterval(tick);
  expect(k).toBe(2);
  expect(now).toBeGreaterThanOrEqual(1003);
});

it('latestEnded: 아직 끝난 주기가 없으면 0번을 기다림', async () => {
  let now = 100;
  const rpc = { getSlot: () => ({ send: async () => BigInt(now) }), getBlockTime: (s: bigint) => ({ send: async () => BigInt(s) }) } as never;
  const tick = setInterval(() => { now += 5; }, 2);
  expect(await latestEnded(rpc, 100, 10, 3, { pollMs: 1 })).toBe(0);
  clearInterval(tick);
  expect(now).toBeGreaterThanOrEqual(113);
});

it('chainNow: 건너뛴 슬롯(-32007, "was skipped") 오류도 이전 슬롯으로 넘어감', async () => {
  let n = 0;
  const rpc = {
    getSlot: () => ({ send: async () => 10n }),
    getBlockTime: (s: bigint) => ({
      send: async () => {
        n++;
        if (s === 10n) throw new Error('Slot 10 was skipped, or missing due to ledger jump to recent snapshot');
        if (s === 9n) throw Object.assign(new Error('x'), { context: { __code: -32007 } });
        return 555n;
      },
    }),
  } as never;
  expect(await chainNow(rpc)).toBe(555);
  expect(n).toBe(3);
});
