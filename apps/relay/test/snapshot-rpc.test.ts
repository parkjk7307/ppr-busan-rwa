/**
 * 통째로 읽어 두고 그 안에서 찾는 읽기(live-demo 브랜치, DECISIONS D-LIVE-35).
 * 판정기는 자산마다 걸러 읽기 넷과 계정 읽기 여럿을 부름(자산 31건이면 한 번 새로 읽는 데 370번쯤).
 * 공개 개발망 RPC는 10초에 100번까지만 받으므로, 등록부 계정 전체와 우리 발급 권한의 기록 전체를 한 번씩만 읽어 두고
 * 판정기의 물음에는 그 안에서 걸러 답한다. 가짜 rpc로만 본다(체인 없음).
 */
import { describe, it, expect } from 'vitest';
import { getAddressDecoder, getBase58Decoder, type Address } from '@solana/kit';
import { ATTESTATION_OFFSETS_V2, SAS_PROGRAM_ADDRESS } from '@ppr/core';
import { snapshotRpc } from '../src/snapshot-rpc';

const addr = (n: number): Address => getAddressDecoder().decode(new Uint8Array(32).fill(n));
const b58 = (b: Uint8Array) => getBase58Decoder().decode(b);
const PROGRAM = addr(200);
const SAS = SAS_PROGRAM_ADDRESS as Address;
const CRED = addr(9);
type Acct = { address: Address; owner: Address; data: Uint8Array };
const wire = (a: Acct) => ({ lamports: 1n, owner: a.owner, executable: false, space: BigInt(a.data.length), rentEpoch: 0n, data: [Buffer.from(a.data).toString('base64'), 'base64'] as const });
const bytesOf = (w: { data: readonly [string, string] }) => new Uint8Array(Buffer.from(w.data[0], 'base64'));

/** 등록부 계정: 첫 바이트가 종류, 둘째 바이트부터 자산 표시 */
const reg = (n: number, kind: number, tag: number, size = 10): Acct => ({ address: addr(n), owner: PROGRAM, data: Uint8Array.from({ length: size }, (_, i) => (i === 0 ? kind : i === 1 ? tag : 0)) });
/** SAS 기록: 발급 권한 자리(33)에 발급 권한, 내용 자리(101)에 자산 주소 */
const att = (n: number, credential: Address, asset: Address): Acct => {
  const data = new Uint8Array(253);
  data[0] = 2;
  data.set(getAddressDecoderBytes(credential), ATTESTATION_OFFSETS_V2.credential);
  data.set(getAddressDecoderBytes(asset), ATTESTATION_OFFSETS_V2.data);
  return { address: addr(n), owner: SAS, data };
};
import { getAddressEncoder } from '@solana/kit';
const getAddressDecoderBytes = (a: Address) => new Uint8Array(getAddressEncoder().encode(a));

type F = { dataSize?: bigint; memcmp?: { offset: bigint; bytes: string; encoding: 'base58' } };
const size = (n: number): F => ({ dataSize: BigInt(n) });
const mem = (offset: number, bytes: Uint8Array): F => ({ memcmp: { offset: BigInt(offset), bytes: b58(bytes), encoding: 'base58' } });

function chain(all: Acct[]) {
  const calls: string[] = [];
  const state = { all, slot: 500n, gpaShort: 0 };
  const match = (a: Acct, fs: F[]) => fs.every((f) => (f.dataSize !== undefined ? BigInt(a.data.length) === f.dataSize : [...new Uint8Array(Buffer.from(require_b58(f.memcmp!.bytes)))].every((v, i) => a.data[Number(f.memcmp!.offset) + i] === v)));
  const rpc = {
    getAccountInfo: (address: Address, cfg: { minContextSlot?: bigint; dataSlice?: { offset: number; length: number } }) => ({
      send: async () => {
        calls.push(`info:${address}${cfg.minContextSlot !== undefined ? ':min' : ''}`);
        const a = state.all.find((x) => x.address === address);
        return { context: { slot: state.slot }, value: a ? wire(a) : null };
      },
    }),
    getProgramAccounts: (program: Address, cfg: { filters?: F[]; withContext?: boolean }) => ({
      send: async () => {
        calls.push(`gpa:${program === PROGRAM ? 'registry' : program === SAS ? 'sas' : 'other'}:${(cfg.filters ?? []).length}`);
        let value = state.all.filter((a) => a.owner === program && match(a, cfg.filters ?? [])).map((a) => ({ pubkey: a.address, account: wire(a) }));
        if (state.gpaShort > 0) { state.gpaShort--; value = value.slice(0, 1); }
        return cfg.withContext ? { context: { slot: state.slot }, value } : value;
      },
    }),
    getBlockTime: (slot: bigint) => ({ send: async () => { calls.push(`time:${slot}`); return 1234n; } }),
  };
  return { rpc, calls, state };
}
import { getBase58Encoder } from '@solana/kit';
const require_b58 = (s: string) => getBase58Encoder().encode(s);

const A1 = addr(51), A2 = addr(52);
const world = () => [
  reg(51, 1, 51), reg(52, 1, 52), reg(60, 7, 51), reg(61, 7, 52), reg(62, 7, 51),
  att(70, CRED, A1), att(71, CRED, A1), att(72, CRED, A2), att(73, addr(10), A1),
  { address: addr(99), owner: addr(98), data: new Uint8Array(40) } as Acct, // 등록부 것이 아닌 계정(체인 시계처럼)
];
const make = (all = world(), now = { t: 1000 }) => {
  const c = chain(all);
  const logs: string[] = [];
  const rpc = snapshotRpc(c.rpc as never, { program: async () => PROGRAM, clock: { now: () => now.t }, log: (m) => logs.push(m) });
  return { ...c, snap: rpc, now, logs };
};
const sasFilters = (asset: Address): F[] => [size(253), mem(0, Uint8Array.of(2)), mem(ATTESTATION_OFFSETS_V2.credential, getAddressDecoderBytes(CRED)), mem(ATTESTATION_OFFSETS_V2.data, getAddressDecoderBytes(asset))];

describe('snapshotRpc', () => {
  it('등록부 걸러 읽기: 전체를 한 번만 읽고, 물음마다 그 안에서 걸러 답함(크기·바이트 비교·잘라 읽기)', async () => {
    const { snap, calls } = make();
    const q = (tag: number) => snap.getProgramAccounts(PROGRAM, { commitment: 'confirmed', encoding: 'base64', filters: [size(10), mem(0, Uint8Array.of(7)), mem(1, Uint8Array.of(tag))] }).send();
    expect((await q(51)).map((x) => x.pubkey)).toEqual([addr(60), addr(62)]);
    expect((await q(52)).map((x) => x.pubkey)).toEqual([addr(61)]);
    expect(calls.filter((c) => c.startsWith('gpa:registry'))).toEqual(['gpa:registry:0']);
    const sliced = await snap.getProgramAccounts(PROGRAM, { commitment: 'confirmed', encoding: 'base64', dataSlice: { offset: 0, length: 0 }, filters: [size(10), mem(0, Uint8Array.of(1))] }).send();
    expect(sliced.map((x) => x.pubkey)).toEqual([A1, A2]);
    expect(bytesOf(sliced[0]!.account).length).toBe(0);
    expect(calls.filter((c) => c.startsWith('gpa:'))).toHaveLength(1);
  });

  it('기록 걸러 읽기: 자산 주소 조건만 빼고(발급 권한까지) 한 번 읽어 두고, 자산마다 그 안에서 걸러 답함', async () => {
    const { snap, calls } = make();
    const q = (asset: Address) => snap.getProgramAccounts(SAS, { commitment: 'confirmed', encoding: 'base64', filters: sasFilters(asset) }).send();
    expect((await q(A1)).map((x) => x.pubkey)).toEqual([addr(70), addr(71)]);
    expect((await q(A2)).map((x) => x.pubkey)).toEqual([addr(72)]);
    // 다른 발급 권한의 기록(73)은 읽어 오지도 않음: 체인에는 발급 권한 조건까지 보냄(셋), 자산 조건은 보내지 않음
    expect(calls.filter((c) => c.startsWith('gpa:sas'))).toEqual(['gpa:sas:3']);
  });

  it('계정 읽기: 등록부 계정은 읽어 둔 것으로 답하고(체인을 다시 읽지 않음), 나머지는 주소마다 한 번만 읽음(하한 슬롯은 보내지 않음)', async () => {
    const { snap, calls, state } = make();
    const one = await snap.getAccountInfo(A1, { commitment: 'confirmed', encoding: 'base64' }).send();
    expect(one.value?.owner).toBe(PROGRAM);
    expect(one.context.slot).toBe(state.slot);
    expect(calls.filter((c) => c.startsWith('info:'))).toEqual([]);
    const other = () => snap.getAccountInfo(addr(99), { commitment: 'confirmed', encoding: 'base64', minContextSlot: 500n }).send();
    expect((await other()).value?.owner).toBe(addr(98));
    await other();
    expect(calls.filter((c) => c.startsWith('info:'))).toEqual([`info:${addr(99)}`]);
    // 없는 주소는 체인에 물어봄(없음도 기억)
    expect((await snap.getAccountInfo(addr(123), { commitment: 'confirmed', encoding: 'base64' }).send()).value).toBeNull();
    // 잘라 읽기
    const head = await snap.getAccountInfo(A1, { commitment: 'confirmed', encoding: 'base64', dataSlice: { offset: 0, length: 2 } }).send();
    expect([...bytesOf(head.value!)]).toEqual([1, 51]);
  });

  it('10초가 지나면 다시 읽음. invalidate()를 부르면 바로 다시 읽음(기록을 올린 직후)', async () => {
    const { snap, calls, state, now } = make();
    const q = () => snap.getProgramAccounts(PROGRAM, { commitment: 'confirmed', encoding: 'base64', filters: [size(10), mem(0, Uint8Array.of(1))] }).send();
    expect(await q()).toHaveLength(2);
    state.all.push(reg(53, 1, 53));
    now.t = 1009;
    expect(await q()).toHaveLength(2);
    now.t = 1010;
    expect(await q()).toHaveLength(3);
    state.all.push(reg(54, 1, 54));
    expect(await q()).toHaveLength(3);
    snap.invalidate();
    expect(await q()).toHaveLength(4);
    expect(calls.filter((c) => c.startsWith('gpa:registry'))).toHaveLength(3);
  });

  it('한꺼번에 여러 물음이 와도 전체 읽기는 한 번', async () => {
    const { snap, calls } = make();
    const q = (tag: number) => snap.getProgramAccounts(PROGRAM, { commitment: 'confirmed', encoding: 'base64', filters: [size(10), mem(1, Uint8Array.of(tag))] }).send();
    await Promise.all([q(51), q(52), q(51), snap.getAccountInfo(A1, { commitment: 'confirmed', encoding: 'base64' }).send()]);
    expect(calls.filter((c) => c.startsWith('gpa:registry'))).toHaveLength(1);
  });

  it('다시 읽었는데 앞서보다 적게 오면(계정은 없어지지 않음) 앞서 읽은 것을 그대로 쓰고 서버 기록에 남김', async () => {
    const { snap, state, now, logs } = make();
    const q = () => snap.getProgramAccounts(PROGRAM, { commitment: 'confirmed', encoding: 'base64', filters: [size(10)] }).send();
    expect(await q()).toHaveLength(5);
    now.t = 1020;
    state.gpaShort = 1;
    expect(await q()).toHaveLength(5);
    expect(logs.some((l) => l.includes('[snapshot]'))).toBe(true);
    now.t = 1040;
    expect(await q()).toHaveLength(5);
  });

  it('체인 시각 읽기는 슬롯마다 한 번', async () => {
    const { snap, calls } = make();
    expect(await snap.getBlockTime(7n).send()).toBe(1234n);
    await snap.getBlockTime(7n).send();
    expect(calls.filter((c) => c.startsWith('time:'))).toEqual(['time:7']);
  });

  it('다른 프로그램의 걸러 읽기는 그대로 넘김', async () => {
    const { snap, calls } = make();
    await snap.getProgramAccounts(addr(98), { commitment: 'confirmed', encoding: 'base64', filters: [size(40)] }).send();
    expect(calls).toEqual(['gpa:other:1']);
  });
});
