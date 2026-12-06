import { it, expect } from 'vitest';
import { withRetry, mapLimit } from '../src/retry';
it('429면 다시 시도하고, 다른 오류는 바로 던짐', async () => {
  let n = 0;
  await expect(withRetry(async () => { if (n++ < 2) throw new Error('429 Too Many Requests'); return 'ok'; }, { baseMs: 1 })).resolves.toBe('ok');
  expect(n).toBe(3);
  let m = 0;
  await expect(withRetry(async () => { m++; throw new Error('boom'); }, { baseMs: 1 })).rejects.toThrow('boom');
  expect(m).toBe(1);
});
it('429가 길게 가도 지수로 늘려 약 1분 기다리고(실제 시간 없이), Retry-After가 있으면 따름', async () => {
  const waits: number[] = [];
  const sleep = async (ms: number) => { waits.push(ms); };
  const opts = { retries: 8, baseMs: 1000, maxDelayMs: 12_000, jitterMs: 0, sleep };
  let n = 0;
  await expect(withRetry(async () => { n++; throw new Error('HTTP error (429): Too Many Requests'); }, opts)).rejects.toThrow(/429/);
  expect(n).toBe(9);
  expect(waits).toEqual([1000, 2000, 4000, 8000, 12000, 12000, 12000, 12000]);
  expect(waits.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(60_000);
  const w2: number[] = [];
  let k = 0;
  const err = Object.assign(new Error('HTTP error (429)'), { context: { statusCode: 429, headers: new Headers({ 'retry-after': '30' }) } });
  await withRetry(async () => { if (k++ < 1) throw err; return 1; }, { baseMs: 1, jitterMs: 0, retryAfterCapMs: 60_000, sleep: async (ms) => { w2.push(ms); } });
  expect(w2).toEqual([30_000]);
});
it('Retry-After는 retryAfterCapMs를 준 쪽(스크립트의 RATE_LIMIT_RETRY)만 따르고, 기본(중계 서버·확정 대기·브라우저)은 지수 대기 그대로(코드 리뷰 CR-2)', async () => {
  const err = Object.assign(new Error('HTTP error (429)'), { context: { statusCode: 429, headers: new Headers({ 'retry-after': '3600' }) } });
  // 기본: 긴 Retry-After를 보지 않고 baseMs·2^n
  const w1: number[] = [];
  let a = 0;
  await withRetry(async () => { if (a++ < 2) throw err; return 1; }, { baseMs: 300, jitterMs: 0, sleep: async (ms) => { w1.push(ms); } });
  expect(w1).toEqual([300, 600]);
  // retryingRpc 기본값도 같음(300ms·2^n)
  const w2: number[] = [];
  let b = 0;
  const rpc = retryingRpc({ getSlot: () => ({ send: async () => { if (b++ < 1) throw err; return 1n; } }) }, { jitterMs: 0, sleep: async (ms) => { w2.push(ms); } });
  await expect(rpc.getSlot().send()).resolves.toBe(1n);
  expect(w2).toEqual([300]);
  // 한계를 주면 그 한계까지 따름
  const w3: number[] = [];
  let c = 0;
  await withRetry(async () => { if (c++ < 1) throw err; return 1; }, { baseMs: 300, jitterMs: 0, retryAfterCapMs: 60_000, sleep: async (ms) => { w3.push(ms); } });
  expect(w3).toEqual([60_000]);
});
it('mapLimit은 동시에 limit개를 넘지 않음', async () => {
  let live = 0, peak = 0;
  const out = await mapLimit([1, 2, 3, 4, 5, 6], 2, async (x) => { live++; peak = Math.max(peak, live); await new Promise((r) => setTimeout(r, 5)); live--; return x * 2; });
  expect(out).toEqual([2, 4, 6, 8, 10, 12]);
  expect(peak).toBeLessThanOrEqual(2);
});

import { retryingRpc } from '../src/retry';
it('retryingRpc: send가 429면 다시 시도해 성공하고, 429가 아닌 오류는 한 번만 던지며, 함수가 아닌 값과 send 없는 반환은 그대로', async () => {
  let calls = 0;
  const fake = {
    name: 'fake',
    getSlot: () => ({ send: async () => { if (calls++ < 2) throw new Error('HTTP error (429): '); return 7n; } }),
    plain: () => 5,
  };
  const rpc = retryingRpc(fake, { baseMs: 1, jitterMs: 1 });
  await expect(rpc.getSlot().send()).resolves.toBe(7n);
  expect(calls).toBe(3);
  expect(rpc.name).toBe('fake');
  expect(rpc.plain()).toBe(5);
  let bad = 0;
  const failing = retryingRpc({ getX: () => ({ send: async () => { bad++; throw new Error('boom'); } }) }, { baseMs: 1 });
  await expect(failing.getX().send()).rejects.toThrow('boom');
  expect(bad).toBe(1);
});
