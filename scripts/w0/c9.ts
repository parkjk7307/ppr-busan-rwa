import { getAddressDecoder, getBase58Decoder, getAddressEncoder, type Address, type Signature } from '@solana/kit';
import { SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS, deriveAttestationPda } from 'sas-lib';
import { recordNonce } from '@ppr/core';
import { COMMITMENT, RPC_URL } from '../lib/env';
import { mapLimit, withRetry } from '@ppr/chain';
import { createRecord, createRecordWithExpiryFallback, describeError, w0Asset } from './fixture';
import { formatClock, assembleRow9, type Row9Input } from './c9-row';
import type { Check, W0Ctx } from './types';

const COUNT = 30;
const RUNS = 3;
const SLOW_MS = 3000;
/** 기록 만들기 동시 수. 공개 개발망은 429가 잦아 W0_C9_CONCURRENCY=1로 낮출 수 있음(읽기 속도 측정에는 영향 없음) */
const CREATE_CONCURRENCY = Math.max(1, Number(process.env.W0_C9_CONCURRENCY ?? 4) || 4);

type Stat = { calls: number; retries: number; failures: number };
const newStat = (): Stat => ({ calls: 0, retries: 0, failures: 0 });
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

/** 호출 하나: 다시 시도 횟수를 세고, 끝내 실패하면 failures를 올린 뒤 null */
async function call<T>(st: Stat, fn: () => Promise<T>): Promise<T | null> {
  st.calls++;
  try {
    return await withRetry(fn, { onRetry: () => { st.retries++; } });
  } catch {
    st.failures++;
    return null;
  }
}

type Sig = { signature: Signature; err: unknown; blockTime: bigint | null };

/** 주소의 거래 목록을 모두 모아 오래된 것이 앞에 오게 함(1000건씩 before로 이어 받음) */
async function allSigs(ctx: W0Ctx, st: Stat, addr: Address): Promise<Sig[] | null> {
  const all: Sig[] = [];
  let before: Signature | undefined;
  for (;;) {
    const page = await call(st, () => ctx.rpc.getSignaturesForAddress(addr, { commitment: COMMITMENT, limit: 1000, ...(before ? { before } : {}) }).send());
    if (!page) return null;
    all.push(...(page as unknown as Sig[]));
    if (page.length < 1000) break;
    before = page[page.length - 1].signature;
  }
  return all.reverse();
}

type RunResult = { ms: number; found: number; timed: number; raw?: number; st: Stat; verified?: number; verifyMs?: number; verifyCalls?: number };

/** 가장 오래된 성공(err === null) 거래의 blockTime이 읽힌 기록인가 */
const hasTime = (s: Sig[] | null | undefined) => { const o = s?.find((x) => x.err === null); return !!o && o.blockTime !== null; };

async function timeOf(ctx: W0Ctx, st: Stat, addrs: Address[]): Promise<number> {
  // 시각: 기록마다 가장 오래된 성공 거래의 blockTime을 얻음(동시 4개)
  const t = await mapLimit(addrs, 4, (a) => allSigs(ctx, st, a));
  return t.filter(hasTime).length;
}

async function methodA(ctx: W0Ctx, expected: Set<string>, asset: Uint8Array, verify: boolean): Promise<RunResult> {
  const st = newStat();
  const o = ctx.offsets!;
  const t0 = performance.now();
  const b58 = getBase58Decoder();
  const accts = await call(st, () => ctx.rpc.getProgramAccounts(SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS, {
    commitment: COMMITMENT, encoding: 'base64', dataSlice: { offset: 0, length: 0 },
    filters: [
      { dataSize: BigInt(o.size) },
      { memcmp: { offset: BigInt(o.credential), bytes: ctx.credential!.address as never, encoding: 'base58' } },
      { memcmp: { offset: BigInt(o.data), bytes: b58.decode(asset) as never, encoding: 'base58' } },
    ],
  }).send());
  const addrs = (accts ?? []).map((a) => a.pubkey).filter((a) => expected.has(a));
  const sigsList = await mapLimit(addrs, 4, (a) => allSigs(ctx, st, a));
  const res: RunResult = { ms: performance.now() - t0, found: addrs.length, timed: sigsList.filter(hasTime).length, raw: accts?.length ?? 0, st };
  if (verify) {
    const vst = newStat();
    const v0 = performance.now();
    const oks = await mapLimit(addrs.map((a, i) => ({ a, s: sigsList[i] })), 4, async ({ a, s }) => {
      const oldest = s?.find((x) => x.err === null);
      if (!oldest) return false;
      const tx = await call(vst, () => ctx.rpc.getTransaction(oldest.signature, { commitment: COMMITMENT, maxSupportedTransactionVersion: 0, encoding: 'json' }).send());
      if (!tx) return false;
      const msg = tx.transaction.message as unknown as { accountKeys: string[]; instructions: { programIdIndex: number; accounts: number[] }[] };
      const loaded = (tx.meta as unknown as { loadedAddresses?: { writable: string[]; readonly: string[] } } | null)?.loadedAddresses;
      // v0 거래는 주소 목록 표에서 불러온 주소가 뒤에 이어 붙음(쓰기 가능, 읽기 전용 순)
      const keys = [...msg.accountKeys, ...(loaded?.writable ?? []), ...(loaded?.readonly ?? [])];
      const pi = keys.indexOf(SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS);
      const ai = keys.indexOf(a);
      return pi >= 0 && ai >= 0 && msg.instructions.some((ix) => ix.programIdIndex === pi && ix.accounts.includes(ai));
    });
    res.verified = oks.filter(Boolean).length;
    res.verifyMs = performance.now() - v0;
    res.verifyCalls = vst.calls;
    st.calls += vst.calls; st.retries += vst.retries; st.failures += vst.failures;
    res.ms = performance.now() - t0;
  }
  return res;
}

async function methodB(ctx: W0Ctx, derived: Address[]): Promise<RunResult> {
  const st = newStat();
  const t0 = performance.now();
  const r = await call(st, () => ctx.rpc.getMultipleAccounts(derived, { commitment: COMMITMENT, encoding: 'base64' }).send());
  const present = r ? derived.filter((_, i) => r.value[i] !== null) : [];
  const timed = await timeOf(ctx, st, present);
  return { ms: performance.now() - t0, found: present.length, timed, st };
}

const summarize = (rs: RunResult[]) => ({
  ms: Math.round(median(rs.map((r) => r.ms))),
  found: rs.map((r) => r.found).join('/'),
  timed: rs.map((r) => r.timed).join('/'),
  retries: rs.reduce((s, r) => s + r.st.retries, 0),
  failures: rs.reduce((s, r) => s + r.st.failures, 0),
  calls: rs[0].st.calls,
});

async function chainClock(ctx: W0Ctx): Promise<string> {
  const drifts: number[] = [];
  const ks: number[] = [];
  for (let i = 0; i < 5; i++) {
    const slot = await withRetry(() => ctx.rpc.getSlot({ commitment: COMMITMENT }).send());
    let bt: bigint | null = null;
    let k = 0;
    for (; k < 8 && bt === null; k++) {
      try { bt = await withRetry(() => ctx.rpc.getBlockTime(slot - BigInt(k)).send()); } catch { bt = null; }
      if (bt === null) await new Promise((r) => setTimeout(r, 200));
    }
    if (bt === null) throw new Error(`getBlockTime이 슬롯 ${slot}부터 8개 앞 슬롯까지 모두 비어 있음`);
    ks.push(k - 1);
    drifts.push(Number(bt) - Date.now() / 1000);
    await new Promise((r) => setTimeout(r, 300));
  }
  return formatClock(drifts, ks);
}

export const check: Check = async (ctx) => {
  const base = {
    no: '9',
    what: '기록 30건을 만든 뒤 읽기 속도 비교: 방법 A(걸러 읽기), 방법 A+검증(첫 거래 풀어 확인), 방법 B(계산해서 묶어 읽기). 체인 시계 5회',
    expected: '방법 A가 30건을 모두 찾고 30건 모두 시각(blockTime)이 읽히며 끝내 실패한 호출이 없음, 계산한 주소가 만든 주소와 같음 (3초를 넘으면 판정은 그대로이고 "느림"을 덧붙임)',
    chk: 'R3',
  };
  const fail = (m: string) => ({ ...base, actual: `확인 못 함: ${m}`, verdict: '다름' as const });
  if (!ctx.offsets?.size || !ctx.credential || !ctx.schema) return fail('앞 확인(2번 또는 5번) 결과 없음');
  try {
    const holder = ctx.holders[0];
    const asset = w0Asset(ctx.runId, 'c9');
    const hb = new Uint8Array(getAddressEncoder().encode(holder.address));
    const periods = Array.from({ length: COUNT }, (_, i) => i);
    const mk = { asset, item: 1, version: 0, period: 0, correction: 0, holder };
    // 첫 건으로 만료 0이 받아들여지는지 보고(거부되면 FAR_EXPIRY), 나머지는 같은 만료로 만듦
    const first = await createRecordWithExpiryFallback(ctx, mk);
    const rest = await mapLimit(periods.slice(1), CREATE_CONCURRENCY, (period) => createRecord(ctx, { ...mk, period, expiry: first.expiry }));
    const created = [first, ...rest];
    const expected = new Set<string>(created.map((c) => c.attestation));
    const derived = await Promise.all(periods.map(async (p) => {
      const nonce = getAddressDecoder().decode(recordNonce(asset, 1, 0, p, 0, hb));
      return (await deriveAttestationPda({ credential: ctx.credential!.address, schema: ctx.schema!.address, nonce }))[0];
    }));
    const derivedOk = derived.every((a) => expected.has(a));

    const A: RunResult[] = [], AV: RunResult[] = [], B: RunResult[] = [];
    for (let i = 0; i < RUNS; i++) A.push(await methodA(ctx, expected, asset, false));
    for (let i = 0; i < RUNS; i++) AV.push(await methodA(ctx, expected, asset, true));
    for (let i = 0; i < RUNS; i++) B.push(await methodB(ctx, derived));
    const a = summarize(A), av = summarize(AV), b = summarize(B);
    const vMs = Math.round(median(AV.map((r) => r.verifyMs ?? 0)));
    const verified = AV.map((r) => r.verified).join('/');
    let clock: string;
    try { clock = await chainClock(ctx); } catch (e) { clock = `체인 시계: 확인 못 함 — ${describeError(e)}`; }
    const input: Row9Input = {
      host: new URL(RPC_URL).host, count: COUNT, slowMs: SLOW_MS, derivedOk,
      a, av, b, rawA: A.map((r) => r.raw).join('/'), verified, verifyMs: vMs, verifyCalls: AV[0].verifyCalls ?? 0, clock,
    };
    const row = assembleRow9(input);
    return { ...base, ...row };
  } catch (e) {
    return fail(describeError(e));
  }
};
