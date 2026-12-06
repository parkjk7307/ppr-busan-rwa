import { it, expect } from 'vitest';
import { getAddressDecoder, getAddressEncoder, getBase58Encoder, getBase64Decoder, type Address } from '@solana/kit';
import { ATTESTATION_ACCOUNT_SIZE, ATTESTATION_OFFSETS } from '@ppr/core';
import { RECORD_TIME_ASSET_OFFSET, RECORD_TIME_DISCRIMINATOR, RECORD_TIME_SIZE, REGISTRY_PROGRAM_ADDRESS } from '@ppr/registry-client/v1';
import { SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS } from 'sas-lib';
import { MAKE_MAX, matchTimes, median, planMake, readAssetRecords, type GpaRpc } from '../lib/read-speed';

const addr = (n: number) => getAddressDecoder().decode(new Uint8Array(32).fill(n));

const CRED = addr(1), ASSET_A = addr(2), ASSET_B = addr(3);
const b64 = (b: Uint8Array) => getBase64Decoder().decode(b);
const addrBytes = (a: Address) => new Uint8Array(getAddressEncoder().encode(a));

function sasAcct(pubkey: Address, asset: Address) {
  const d = new Uint8Array(ATTESTATION_ACCOUNT_SIZE);
  d.set(addrBytes(CRED), ATTESTATION_OFFSETS.credential);
  d.set(addrBytes(asset), ATTESTATION_OFFSETS.data);
  return { program: SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS, pubkey, data: d };
}
function timeAcct(pubkey: Address, asset: Address, attestation: Address, createdAt: number) {
  const d = new Uint8Array(RECORD_TIME_SIZE);
  d.set(RECORD_TIME_DISCRIMINATOR, 0);
  d.set(addrBytes(asset), RECORD_TIME_ASSET_OFFSET);
  d.set(addrBytes(attestation), 40);
  new DataView(d.buffer).setBigInt64(79, BigInt(createdAt), true);
  return { program: REGISTRY_PROGRAM_ADDRESS, pubkey, data: d };
}

/** 걸러 읽기 조건(크기, 바이트 비교)을 실제로 적용하는 가짜 rpc. 부른 조건도 적어 둠 */
function fakeRpc(all: { program: Address; pubkey: Address; data: Uint8Array }[]) {
  const calls: { program: Address; filters: any[] }[] = [];
  const rpc: GpaRpc = {
    getProgramAccounts: (program, config) => {
      const filters = (config as { filters: any[] }).filters;
      calls.push({ program, filters });
      return {
        send: async () => all.filter((a) => a.program === program && filters.every((f) => {
          if (f.dataSize !== undefined) return a.data.length === Number(f.dataSize);
          const want = new Uint8Array(getBase58Encoder().encode(f.memcmp.bytes));
          const at = Number(f.memcmp.offset);
          return want.every((v, i) => a.data[at + i] === v);
        })).map((a) => ({ pubkey: a.pubkey, account: { lamports: 1000n, data: [b64(a.data), 'base64'] } })),
      };
    },
  };
  return { rpc, calls };
}

it('기록 3건, 시각 계정 2건이면 시각 읽힘 2/3. 다른 자산의 시각 계정은 세지 않음', async () => {
  const [r1, r2, r3, rb] = [addr(10), addr(11), addr(12), addr(13)];
  const { rpc, calls } = fakeRpc([
    sasAcct(r1, ASSET_A), sasAcct(r2, ASSET_A), sasAcct(r3, ASSET_A), sasAcct(rb, ASSET_B),
    timeAcct(addr(20), ASSET_A, r1, 100), timeAcct(addr(21), ASSET_A, r2, 101),
    timeAcct(addr(22), ASSET_B, rb, 102), // 다른 자산
  ]);
  const r = await readAssetRecords(rpc, CRED, ASSET_A);
  expect([r.matched, r.total, r.orphanTimes]).toEqual([2, 3, 0]);
  expect(r.times.map((t) => t.createdAt).sort()).toEqual([100, 101]);
  // 시각 계정 읽기에 구분값 조건(offset 0)이 있음
  const tf = calls.find((c) => c.program === REGISTRY_PROGRAM_ADDRESS)!.filters;
  expect(tf.some((f) => f.memcmp?.offset === 0n)).toBe(true);
  expect(calls).toHaveLength(2);
});

it('구분값이 다른 87바이트 계정은 시각 계정으로 읽지 않음', async () => {
  const r1 = addr(10);
  const bad = timeAcct(addr(30), ASSET_A, r1, 5);
  bad.data[0] ^= 0xff;
  const { rpc } = fakeRpc([sasAcct(r1, ASSET_A), bad]);
  const r = await readAssetRecords(rpc, CRED, ASSET_A);
  expect([r.matched, r.total]).toEqual([0, 1]);
});

it('matchTimes: 기록에 없는 주소의 시각 계정은 orphan으로만 셈', () => {
  expect(matchTimes([{ address: addr(1) }, { address: addr(2) }], [{ attestation: addr(1) }, { attestation: addr(9) }])).toEqual({ matched: 1, total: 2, orphanTimes: 1 });
});

it('median', () => {
  expect(median([3, 1, 2])).toBe(2);
  expect(median([4, 1, 2, 3])).toBe(2.5);
});

const base = { n: 30, periodSec: 2, yes: false, rentSas: 1_889_760n, rentRt: 1_092_200n, rentAsset: 2_000_000n, feePerTx: 5000n, balance: 10_000_000_000n };
it('planMake: 예상 비용 = N × (보증금 둘 + 수수료) + 모의 자산 보증금 + 등록 수수료', () => {
  const p = planMake(base);
  expect(p.ok).toBe(true);
  expect(p.needed).toBe(30n * (1_889_760n + 1_092_200n + 5000n) + 2_000_000n + 5000n);
});
it('planMake: 잔액이 모자라면 거부하고 한국어로 말함', () => {
  const p = planMake({ ...base, balance: p0() });
  expect(p.ok).toBe(false);
  expect(p.message).toMatch(/잔액이 모자람/);
});
function p0() { return 30n * (1_889_760n + 1_092_200n + 5000n) + 2_000_000n + 5000n - 1n; }
it('planMake: 건수가 상한을 넘으면 --yes 없이는 거부, --yes면 통과', () => {
  expect(planMake({ ...base, n: MAKE_MAX + 1 }).ok).toBe(false);
  expect(planMake({ ...base, n: MAKE_MAX + 1, yes: true }).ok).toBe(true);
  expect(planMake({ ...base, n: MAKE_MAX }).ok).toBe(true);
});
it('planMake: 기다림 N×S가 30분을 넘으면 --yes 없이는 거부', () => {
  expect(planMake({ ...base, n: 50, periodSec: 40 }).ok).toBe(false);
  expect(planMake({ ...base, n: 50, periodSec: 40, yes: true }).ok).toBe(true);
});

it('timeRuns: 모두 실패하면 마지막 오류를 돌려줌', async () => {
  const { timeRuns } = await import('../lib/read-speed');
  const r = await timeRuns(2, async () => { throw new Error('boom'); });
  expect(r.last).toBeUndefined();
  expect(r.failures).toBe(2);
  expect((r.lastError as Error).message).toBe('boom');
});
