/**
 * POST /api/relay를 가짜 rpc로 돌림(체인 없음): 비율 제한의 "건" 세기(보증금을 내는 명령 하나 = 1건), 틀린 서명은 한도를 쓰지 않음,
 * onRecorded 오류가 확정된 보내기를 500으로 만들지 않음, NOT_CONFIRMED는 거래 번호만 돌려줌.
 * P2 코드 리뷰: 한도는 시뮬레이션이 통과해 서버가 서명해 보낼 때만 셈(실패는 한도를 쓰지 않음), 잔액 하한은 이 거래의 비용 + 여유분,
 * ADR-0004: 등록되지 않았거나 해지된 보유자는 시뮬레이션 전에 NOT_REGISTERED.
 * P2 재검토(D-54): 접속지별 요청 시도 수 한도(성공·실패 모두 셈, 체인 읽기 전), 읽을 수 없는 서명자 정보는 미등록.
 * 2판(Task C3): 등록부 명령은 create_record·register_asset만, 서명자 정보는 IssuerV2, 보증금은 기록 + 문서 카운터(10분마다 다시 읽음),
 * "이미 기록됨"은 SAS 소유이고 자료가 있을 때만(B2), 확정 전 같은 바이트를 다시 보냄.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import {
  appendTransactionMessageInstructions,
  createNoopSigner,
  createTransactionMessage,
  generateKeyPairSigner,
  getTransactionEncoder,
  partiallySignTransactionMessageWithSigners,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  type Address,
  type Blockhash,
  type Instruction,
  type KeyPairSigner,
  type TransactionSigner,
} from '@solana/kit';
import { getSolanaErrorFromJsonRpcError, SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE } from '@solana/kit';
import {
  ASSET_V2_SIZE,
  DOC_COUNTER_SIZE,
  REGISTRY_PROGRAM_ADDRESS,
  getCreateRecordInstruction,
  getIssuerV2Encoder,
  getRegisterAssetInstruction,
  issuer2Pda,
} from '@ppr/registry-client';
import { ATTESTATION_ACCOUNT_SIZE_V2 } from '@ppr/core';
import { buildServer } from '../src/server';
import { openDb } from '../src/db';
import { fundsThreshold, txCost, RELAY_ATTEMPTS_PER_IP_PER_MIN, RENT_REFRESH_SEC, type RateLimits } from '../src/relay';

const SAS = '22zoJMtdu4tQc2PzL74ZUT7FrwgB1Udec8DdW4yw4BdG' as Address;
const BLOCKHASH = { blockhash: '11111111111111111111111111111111' as Blockhash, lastValidBlockHeight: 100n };
let server: KeyPairSigner;
let serverNoop: TransactionSigner;
const rnd = async () => (await generateKeyPairSigner()).address;
const t = 1_800_000_000;
const clock = { now: () => t };

beforeAll(async () => {
  server = await generateKeyPairSigner();
  serverNoop = createNoopSigner(server.address);
});

async function wire(ixs: Instruction[]): Promise<string> {
  const msg = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(serverNoop, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(BLOCKHASH, m),
    (m) => appendTransactionMessageInstructions(ixs, m),
  );
  return Buffer.from(getTransactionEncoder().encode(await partiallySignTransactionMessageWithSigners(msg))).toString('base64');
}
/** 거래 크기(1,232바이트)에 5개가 들어가도록 기록 주소만 새로 만들고 나머지 계정은 같이 씀 */
let shared: Record<'config' | 'issuer' | 'asset' | 'docCounter' | 'attester' | 'credential' | 'schema', Address>;
beforeAll(async () => {
  shared = { config: await rnd(), issuer: await rnd(), asset: await rnd(), docCounter: await rnd(), attester: await rnd(), credential: await rnd(), schema: await rnd() };
});
async function createRecordIx(holder: TransactionSigner): Promise<Instruction> {
  return getCreateRecordInstruction({
    holder, payer: serverNoop, ...shared, attestation: await rnd(), sasProgram: SAS,
    docType: 1, seq: 0, correction: 0, docHash: new Uint8Array(32), reason: 0,
  });
}
const registerAssetIx = async (holder: TransactionSigner) =>
  getRegisterAssetInstruction({ holder, payer: serverNoop, issuer: await rnd(), asset: await rnd(), assetType: 1, idHash: new Uint8Array(32).fill(1) });
const records = async (holder: TransactionSigner, n: number) => Promise.all(Array.from({ length: n }, () => createRecordIx(holder)));

type Over = Partial<Record<string, (...a: unknown[]) => { send: () => Promise<unknown> }>>;
const okSim = { simulateTransaction: () => ({ send: async () => ({ context: { slot: 0n }, value: { err: null, logs: [] } }) }) };
const failSim = { simulateTransaction: () => ({ send: async () => ({ context: { slot: 0n }, value: { err: { InstructionError: [0, { Custom: 1 }] }, logs: ['x'] } }) }) };
/** 보증금: 크기 × 1,000 lamports(크기마다 달라 어느 계정의 보증금을 셌는지 보임) */
const rentOf = (size: number) => BigInt(size) * 1_000n;
const issuerWire = (revokedAt: bigint) => {
  const data = getIssuerV2Encoder().encode({
    signer: '11111111111111111111111111111111' as Address, kind: 6, nameHash: new Uint8Array(32), registeredAt: 1n, revokedAt, revokeReason: revokedAt ? 1 : 0, reserved: new Uint8Array(64),
  });
  return { data: [Buffer.from(data).toString('base64'), 'base64'], executable: false, lamports: 1n, owner: REGISTRY_PROGRAM_ADDRESS, space: BigInt(data.length), rentEpoch: 0n };
};
/** 남이 돈만 보낸 서명자 정보 주소(시스템 소유, 자료 0바이트)와, 등록부 소유지만 읽을 수 없는(짧은) 자료 */
const systemOwnedWire = { data: ['', 'base64'], executable: false, lamports: 1n, owner: '11111111111111111111111111111111', space: 0n, rentEpoch: 0n };
const shortWire = { data: [Buffer.from([1, 2, 3]).toString('base64'), 'base64'], executable: false, lamports: 1n, owner: REGISTRY_PROGRAM_ADDRESS, space: 3n, rentEpoch: 0n };
type IssuerState = 'none' | 'revoked' | 'systemOwned' | 'short';
/**
 * 기본: 모든 보유자가 등록되어 있고(Issuer 있음, 해지 안 됨), 시뮬레이션·보내기·확정이 성공함.
 * issuers: 보유자 주소 → 'none'(서명자 정보 없음) | 'revoked' | 'systemOwned'(돈만 들어옴) | 'short'(읽을 수 없음).
 * 기록 주소 읽기(dataSlice)는 늘 "없음". clock을 주면 그 시계를 씀(없으면 고정 시각).
 */
function harness(opts: { rate?: RateLimits; rpc?: Over; onRecorded?: (a: Address) => void; issuers?: Map<Address, IssuerState>; clock?: { now: () => number }; waitOpts?: { pollMs?: number; maxMs?: number }; resendMs?: number } = {}) {
  const ok = (v: unknown) => () => ({ send: async () => v });
  const calls: string[] = [];
  const issuerState = new Map<string, IssuerState>();
  const ready = (async () => { for (const [holder, st] of opts.issuers ?? []) issuerState.set(await issuer2Pda(holder), st); })();
  const issuerValue = (st: IssuerState | undefined) =>
    st === 'none' ? null : st === 'systemOwned' ? systemOwnedWire : st === 'short' ? shortWire : issuerWire(st === 'revoked' ? 5n : 0n);
  const base: Record<string, unknown> = {
    getAccountInfo: (a: Address, cfg?: { dataSlice?: unknown }) => ({
      send: async () => {
        if (cfg?.dataSlice) return { context: { slot: 0n }, value: null };
        return { context: { slot: 0n }, value: issuerValue(issuerState.get(a)) };
      },
    }),
    getBalance: ok({ context: { slot: 0n }, value: 10n ** 12n }),
    getMinimumBalanceForRentExemption: (size: bigint) => ({ send: async () => rentOf(Number(size)) }),
    ...okSim,
    getLatestBlockhash: ok({ context: { slot: 0n }, value: BLOCKHASH }),
    sendTransaction: ok('sig'),
    getSignatureStatuses: ok({ context: { slot: 0n }, value: [{ err: null, confirmationStatus: 'confirmed' }] }),
    getBlockHeight: ok(10n),
    ...opts.rpc,
  };
  const rpc = new Proxy(base, { get: (tg, p) => { calls.push(String(p)); return tg[p as string]; } });
  const logs: string[] = [];
  const app = buildServer({
    db: openDb(':memory:'), rpc: rpc as never, feePayer: server, addresses: null, clock: opts.clock ?? clock, siteOrigin: 'http://localhost',
    relayRateLimits: opts.rate, relayWaitOpts: opts.waitOpts, relayResendMs: opts.resendMs, onRecorded: opts.onRecorded, log: (m) => logs.push(m),
  });
  /** ip를 주면 그 접속지에서 보낸 것으로 함(없으면 inject의 기본 127.0.0.1) */
  const send = async (tx: string, ip?: string) => {
    await ready;
    const res = await app.inject({ method: 'POST', url: '/api/relay', payload: { tx }, ...(ip ? { remoteAddress: ip } : {}) });
    return { status: res.statusCode, ...(res.json() as { code?: string; message?: string; signature?: string; detail?: unknown }) };
  };
  return { app, send, logs, calls };
}
const isSent = (r: { signature?: string }) => typeof r.signature === 'string';

describe('비율 제한: 보증금을 내는 명령 하나가 1건(fix)', () => {
  it('create_record 5개짜리 거래는 5건: 같은 서명자가 5건 × 5번 + 3건이면 28건, 그다음 5개짜리는 한도(30)를 넘어 RATE_LIMITED, 1건짜리는 받음', async () => {
    const h = harness();
    const holder = await generateKeyPairSigner();
    const five = await wire(await records(holder, 5));
    for (let i = 0; i < 5; i++) expect(isSent(await h.send(five))).toBe(true);
    for (let i = 0; i < 3; i++) expect(isSent(await h.send(await wire([await createRecordIx(holder)])))).toBe(true);
    expect((await h.send(five)).code).toBe('RATE_LIMITED');
    expect(isSent(await h.send(await wire([await createRecordIx(holder)])))).toBe(true); // 29
    expect(isSent(await h.send(await wire([await createRecordIx(holder)])))).toBe(true); // 30
    expect((await h.send(await wire([await createRecordIx(holder)]))).code).toBe('RATE_LIMITED');
  });
  it('서버 전체 한도도 명령 수로 셈(전체 10건): 두 서명자의 5개짜리 거래 뒤 세 번째 서명자는 RATE_LIMITED', async () => {
    const h = harness({ rate: { perSignerPerMin: 30, globalPerMin: 10 } });
    for (let i = 0; i < 2; i++) {
      const s = await generateKeyPairSigner();
      expect(isSent(await h.send(await wire(await records(s, 5))))).toBe(true);
    }
    const third = await generateKeyPairSigner();
    expect((await h.send(await wire([await createRecordIx(third)]))).code).toBe('RATE_LIMITED');
  });
  it('틀린 보유자 서명은 BAD_TX이고 한도를 쓰지 않음(서명자당 1건으로 낮춰 확인)', async () => {
    const h = harness({ rate: { perSignerPerMin: 1, globalPerMin: 120 } });
    const holder = await generateKeyPairSigner();
    const good = await wire([await createRecordIx(holder)]);
    const bytes = Buffer.from(good, 'base64');
    bytes[70] ^= 1; // 보유자 서명(두 번째 서명) 안
    expect((await h.send(bytes.toString('base64'))).code).toBe('BAD_TX');
    expect(isSent(await h.send(good))).toBe(true);
    expect((await h.send(good)).code).toBe('RATE_LIMITED');
  });
});

describe('한도는 서버가 서명해 보낼 때만 셈(P2 코드 리뷰 2)', () => {
  it('CHAIN_REJECTED는 한도를 쓰지 않음: 서명자당 1건에서 시뮬레이션 실패 3번 뒤에도 성공 1번, 그다음은 RATE_LIMITED', async () => {
    let fail = true;
    const h = harness({
      rate: { perSignerPerMin: 1, globalPerMin: 120 },
      rpc: { simulateTransaction: (...a: unknown[]) => (fail ? failSim : okSim).simulateTransaction(...(a as [])) },
    });
    const holder = await generateKeyPairSigner();
    const tx = await wire([await createRecordIx(holder)]);
    for (let i = 0; i < 3; i++) expect((await h.send(tx)).code).toBe('CHAIN_REJECTED');
    fail = false;
    expect(isSent(await h.send(tx))).toBe(true);
    h.calls.length = 0;
    expect((await h.send(tx)).code).toBe('RATE_LIMITED');
    expect(h.calls).toEqual([]); // 한도를 넘긴 요청은 체인에 닿지 않음
  });
  it('SERVER_FUNDS_LOW는 한도를 쓰지 않음(서버 전체 1건): 잔액 낮음 2번 뒤 잔액이 차면 성공, 그다음은 RATE_LIMITED', async () => {
    let bal = 0n;
    const h = harness({ rate: { perSignerPerMin: 30, globalPerMin: 1 }, rpc: { getBalance: () => ({ send: async () => ({ context: { slot: 0n }, value: bal }) }) } });
    const holder = await generateKeyPairSigner();
    const tx = await wire([await createRecordIx(holder)]);
    for (let i = 0; i < 2; i++) expect((await h.send(tx)).code).toBe('SERVER_FUNDS_LOW');
    bal = 10n ** 12n;
    expect(isSent(await h.send(tx))).toBe(true);
    expect((await h.send(await wire([await createRecordIx(await generateKeyPairSigner())]))).code).toBe('RATE_LIMITED');
  });
  it('NOT_REGISTERED·ALREADY_RECORDED·BLOCKHASH_EXPIRED도 한도를 쓰지 않음', async () => {
    const stranger = await generateKeyPairSigner();
    let recorded = true;
    let expired = true;
    const h = harness({
      rate: { perSignerPerMin: 30, globalPerMin: 1 },
      issuers: new Map([[stranger.address, 'none']]),
      rpc: {
        getAccountInfo: (a: unknown, cfg?: unknown) => ({
          send: async () => {
            if ((cfg as { dataSlice?: unknown } | undefined)?.dataSlice) return { context: { slot: 0n }, value: recorded ? { owner: SAS, space: 253n } : null };
            return { context: { slot: 0n }, value: a === (await issuer2Pda(stranger.address)) ? null : issuerWire(0n) };
          },
        }),
        simulateTransaction: () => ({ send: async () => ({ context: { slot: 0n }, value: { err: expired ? 'BlockhashNotFound' : null, logs: [] } }) }),
      },
    });
    expect((await h.send(await wire([await createRecordIx(stranger)]))).code).toBe('NOT_REGISTERED');
    const holder = await generateKeyPairSigner();
    expect((await h.send(await wire([await createRecordIx(holder)]))).code).toBe('ALREADY_RECORDED');
    recorded = false;
    expect((await h.send(await wire([await createRecordIx(holder)]))).code).toBe('BLOCKHASH_EXPIRED');
    expired = false;
    expect(isSent(await h.send(await wire([await createRecordIx(holder)])))).toBe(true);
    expect((await h.send(await wire([await createRecordIx(holder)]))).code).toBe('RATE_LIMITED');
  });
});

describe('접속지별 요청 시도 수 한도(P2 재검토, D-54)', () => {
  const RATE_MSG = '요청이 너무 많아 잠시 멈췄어요. 1분 뒤에 다시 시도해 주세요.';
  it('기본값은 접속지 1분 60번', () => {
    expect(RELAY_ATTEMPTS_PER_IP_PER_MIN).toBe(60);
  });
  it('실패하는 요청(NOT_REGISTERED)도 셈: 기본 한도 60번 뒤 61번째는 429 RATE_LIMITED, 체인을 읽지 않음', async () => {
    const stranger = await generateKeyPairSigner();
    const h = harness({ issuers: new Map([[stranger.address, 'none']]) });
    const tx = await wire([await createRecordIx(stranger)]);
    await h.app.ready();
    for (let i = 0; i < RELAY_ATTEMPTS_PER_IP_PER_MIN; i++) expect((await h.send(tx)).code, `${i + 1}번째`).toBe('NOT_REGISTERED');
    h.calls.length = 0;
    const over = await h.send(tx);
    expect(over).toMatchObject({ status: 429, code: 'RATE_LIMITED', message: RATE_MSG });
    expect(h.calls).toEqual([]);
  });
  it('CHAIN_REJECTED·BLOCKHASH_EXPIRED·BAD_TX도 셈(한도 3으로 낮춤): 4번째는 429, 체인을 읽지 않음', async () => {
    let sim: 'fail' | 'expired' = 'fail';
    const h = harness({
      rate: { perSignerPerMin: 30, globalPerMin: 120, attemptsPerIpPerMin: 3 },
      rpc: { simulateTransaction: () => ({ send: async () => ({ context: { slot: 0n }, value: { err: sim === 'fail' ? { InstructionError: [0, { Custom: 1 }] } : 'BlockhashNotFound', logs: [] } }) }) },
    });
    const holder = await generateKeyPairSigner();
    const tx = await wire([await createRecordIx(holder)]);
    await h.app.ready();
    expect((await h.send(tx)).code).toBe('CHAIN_REJECTED');
    sim = 'expired';
    expect((await h.send(tx)).code).toBe('BLOCKHASH_EXPIRED');
    expect((await h.send('not-base64')).code).toBe('BAD_TX');
    h.calls.length = 0;
    expect(await h.send(tx)).toMatchObject({ status: 429, code: 'RATE_LIMITED' });
    expect(h.calls).toEqual([]);
  });
  it('성공한 요청도 셈(한도 2): 서명자 한도(30)가 남아도 세 번째는 429', async () => {
    const h = harness({ rate: { perSignerPerMin: 30, globalPerMin: 120, attemptsPerIpPerMin: 2 } });
    const holder = await generateKeyPairSigner();
    for (let i = 0; i < 2; i++) expect(isSent(await h.send(await wire([await createRecordIx(holder)])))).toBe(true);
    expect((await h.send(await wire([await createRecordIx(holder)]))).code).toBe('RATE_LIMITED');
  });
  it('접속지마다 따로 셈: 1.1.1.1이 한도를 다 써도 2.2.2.2는 받음. 1분이 지나면 1.1.1.1도 다시 받음', async () => {
    let now = 1_900_000_000;
    const stranger = await generateKeyPairSigner();
    const h = harness({ rate: { perSignerPerMin: 30, globalPerMin: 120, attemptsPerIpPerMin: 2 }, issuers: new Map([[stranger.address, 'none']]), clock: { now: () => now } });
    const tx = await wire([await createRecordIx(stranger)]);
    for (let i = 0; i < 2; i++) expect((await h.send(tx, '1.1.1.1')).code).toBe('NOT_REGISTERED');
    expect((await h.send(tx, '1.1.1.1')).code).toBe('RATE_LIMITED');
    expect((await h.send(tx, '2.2.2.2')).code).toBe('NOT_REGISTERED');
    now += 61;
    expect((await h.send(tx, '1.1.1.1')).code).toBe('NOT_REGISTERED');
  });
  it('보낸 거래의 한도(서명자 1분 30건)는 그대로: 시도 한도가 넉넉해도 31건째는 RATE_LIMITED, 실패한 요청은 그 한도를 쓰지 않음', async () => {
    let fail = true;
    const h = harness({
      rate: { perSignerPerMin: 30, globalPerMin: 120, attemptsPerIpPerMin: 1000 },
      rpc: { simulateTransaction: (...a: unknown[]) => (fail ? failSim : okSim).simulateTransaction(...(a as [])) },
    });
    const holder = await generateKeyPairSigner();
    for (let i = 0; i < 40; i++) expect((await h.send(await wire([await createRecordIx(holder)]))).code).toBe('CHAIN_REJECTED');
    fail = false;
    for (let i = 0; i < 30; i++) expect(isSent(await h.send(await wire([await createRecordIx(holder)]))), `${i + 1}건째`).toBe(true);
    expect((await h.send(await wire([await createRecordIx(holder)]))).code).toBe('RATE_LIMITED');
  });
});

describe('등록된 보유자만(ADR-0004)', () => {
  const MSG = '등록된 보유자만 쓸 수 있어요. 운영자에게 등록을 요청해 주세요.';
  it('서명자 정보(IssuerV2)가 없는 지갑의 register_asset·create_record → 403 NOT_REGISTERED, 시뮬레이션·보내기 없음', async () => {
    const stranger = await generateKeyPairSigner();
    const h = harness({ issuers: new Map([[stranger.address, 'none']]) });
    const reg = await registerAssetIx(stranger);
    await h.app.ready(); // 시작할 때의 잔액 확인(getBalance)은 빼고 봄
    for (const ixs of [[reg], [await createRecordIx(stranger)]]) {
      h.calls.length = 0;
      const res = await h.app.inject({ method: 'POST', url: '/api/relay', payload: { tx: await wire(ixs) } });
      expect(res.statusCode).toBe(403);
      expect(res.json()).toMatchObject({ code: 'NOT_REGISTERED', message: MSG });
      expect(h.calls).toContain('getAccountInfo');
      for (const m of ['getBalance', 'simulateTransaction', 'sendTransaction']) expect(h.calls).not.toContain(m);
    }
  });
  it('해지된 보유자 → NOT_REGISTERED, 등록된 보유자 → 보냄', async () => {
    const revoked = await generateKeyPairSigner();
    const live = await generateKeyPairSigner();
    const h = harness({ issuers: new Map([[revoked.address, 'revoked']]) });
    expect(await h.send(await wire([await createRecordIx(revoked)]))).toMatchObject({ code: 'NOT_REGISTERED', message: MSG });
    expect(isSent(await h.send(await wire([await createRecordIx(live)])))).toBe(true);
  });
  it('서명자 정보 주소에 남이 돈만 보내 둔 경우(시스템 소유)·읽을 수 없는 자료 → 500이 아니라 403 NOT_REGISTERED(D-54)', async () => {
    const prefunded = await generateKeyPairSigner();
    const garbled = await generateKeyPairSigner();
    const h = harness({ issuers: new Map<Address, IssuerState>([[prefunded.address, 'systemOwned'], [garbled.address, 'short']]) });
    await h.app.ready();
    for (const who of [prefunded, garbled]) {
      h.calls.length = 0;
      const res = await h.send(await wire([await createRecordIx(who)]));
      expect(res).toMatchObject({ status: 403, code: 'NOT_REGISTERED', message: MSG, detail: { signer: who.address } });
      for (const m of ['getBalance', 'simulateTransaction', 'sendTransaction']) expect(h.calls).not.toContain(m);
    }
  });
  it('서명자(보유자)가 둘인 거래는 둘 다 등록되어 있어야 함', async () => {
    const live = await generateKeyPairSigner();
    const stranger = await generateKeyPairSigner();
    const h = harness({ issuers: new Map([[stranger.address, 'none']]) });
    expect((await h.send(await wire([await createRecordIx(live), await createRecordIx(stranger)]))).code).toBe('NOT_REGISTERED');
  });
});

describe('잔액 하한 = 이 거래의 비용 + 여유분(P2 코드 리뷰 3)', () => {
  const rentA = rentOf(ATTESTATION_ACCOUNT_SIZE_V2), rentR = rentOf(DOC_COUNTER_SIZE), rentAsset = rentOf(ASSET_V2_SIZE);
  const reserve = 10n * (rentA + rentR + 10_000n);
  it('txCost: 기록 수 × (기록 + 문서 카운터 보증금) + 자산 등록 수 × 자산 보증금 + 서명 수 × 5,000 + 우선 수수료', () => {
    const rents = { attestation: rentA, docCounter: rentR, asset: rentAsset };
    expect(txCost({ createRecords: 2, registerAssets: 1, signatures: 2, cuLimit: null, cuPrice: null, ixCount: 3 }, rents)).toBe(2n * (rentA + rentR) + rentAsset + 10_000n);
    // 우선 수수료 = ceil(한도 × 가격 / 1,000,000). 한도가 없으면 명령마다 200,000(1,400,000까지)
    expect(txCost({ createRecords: 0, registerAssets: 0, signatures: 2, cuLimit: 200_000, cuPrice: 1_000n, ixCount: 3 }, rents)).toBe(10_000n + 200n);
    expect(txCost({ createRecords: 0, registerAssets: 0, signatures: 2, cuLimit: null, cuPrice: 3n, ixCount: 2 }, rents)).toBe(10_000n + 2n);
    expect(fundsThreshold(rentA, rentR)).toBe(reserve);
  });
  const withBalance = (bal: bigint) => harness({ rpc: { getBalance: () => ({ send: async () => ({ context: { slot: 0n }, value: bal }) }) } });
  it('register_asset: 잔액이 여유분 + 자산 보증금 + 수수료보다 1 적으면 SERVER_FUNDS_LOW(detail.min에 그 합), 같으면 보냄', async () => {
    const holder = await generateKeyPairSigner();
    const reg = async () => wire([await registerAssetIx(holder)]);
    const need = reserve + rentAsset + 10_000n;
    const low = await withBalance(need - 1n).send(await reg());
    expect(low.code).toBe('SERVER_FUNDS_LOW');
    expect(low.detail).toEqual({ balance: (need - 1n).toString(), min: need.toString() });
    expect(isSent(await withBalance(need).send(await reg()))).toBe(true);
  });
  it('create_record 2개: 여유분 + 2 × (기록 + 문서 카운터 보증금) + 수수료', async () => {
    const holder = await generateKeyPairSigner();
    const need = reserve + 2n * (rentA + rentR) + 10_000n;
    expect((await withBalance(need - 1n).send(await wire(await records(holder, 2)))).code).toBe('SERVER_FUNDS_LOW');
    expect(isSent(await withBalance(need).send(await wire(await records(holder, 2))))).toBe(true);
  });
});

describe('보낸 뒤(fix)', () => {
  it('onRecorded가 던져도 확정된 보내기는 서명 번호를 돌려주고 서버 기록에 남김', async () => {
    const h = harness({ rpc: okSim, onRecorded: () => { throw new Error('임시 저장 지우기 실패'); } });
    const holder = await generateKeyPairSigner();
    const res = await h.send(await wire([await createRecordIx(holder)]));
    expect(typeof res.signature).toBe('string');
    expect(h.logs.some((l) => l.includes('onRecorded') && l.includes('임시 저장 지우기 실패'))).toBe(true);
  });
  it('NOT_CONFIRMED는 거래 번호만 돌려주고 내부 오류 글은 서버 기록에만', async () => {
    const h = harness({ rpc: { ...okSim, sendTransaction: () => ({ send: async () => { throw new Error('fetch failed: 내부 접속 주소'); } }) } });
    const holder = await generateKeyPairSigner();
    const res = await h.send(await wire([await createRecordIx(holder)]));
    expect(res.code).toBe('NOT_CONFIRMED');
    expect(Object.keys(res.detail as object)).toEqual(['signature']);
    expect(JSON.stringify(res)).not.toContain('내부 접속 주소');
    expect(h.logs.some((l) => l.includes('내부 접속 주소'))).toBe(true);
  });
});

describe('블록해시 만료와 서버 기록 가리기(P2 최종 검토, D-51)', () => {
  it('시뮬레이션 오류 BlockhashNotFound → BLOCKHASH_EXPIRED(다시 서명 안내)', async () => {
    const h = harness({ rpc: { simulateTransaction: () => ({ send: async () => ({ context: { slot: 0n }, value: { err: 'BlockhashNotFound', logs: [] } }) }) } });
    const holder = await generateKeyPairSigner();
    const res = await h.send(await wire([await createRecordIx(holder)]));
    expect(res).toMatchObject({ code: 'BLOCKHASH_EXPIRED', message: '요청 시간이 지났어요. 다시 서명해 주세요.' });
  });
  it('보내기의 사전 시뮬레이션이 BlockhashNotFound → BLOCKHASH_EXPIRED', async () => {
    const pre = getSolanaErrorFromJsonRpcError({
      code: SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE, message: 'Transaction simulation failed',
      data: { err: 'BlockhashNotFound', logs: [], accounts: null, unitsConsumed: 0n },
    });
    const h = harness({ rpc: { ...okSim, sendTransaction: () => ({ send: async () => { throw pre; } }) } });
    const holder = await generateKeyPairSigner();
    expect((await h.send(await wire([await createRecordIx(holder)]))).code).toBe('BLOCKHASH_EXPIRED');
  });
  it('확정 대기 중 블록 높이가 lastValidBlockHeight를 넘고 상태가 없으면 422 BLOCKHASH_EXPIRED(P4-08, D-108(4))', async () => {
    const h = harness({ rpc: { getSignatureStatuses: () => ({ send: async () => ({ context: { slot: 0n }, value: [null] }) }), getBlockHeight: () => ({ send: async () => 10n ** 9n }) }, waitOpts: { pollMs: 1 } });
    const holder = await generateKeyPairSigner();
    const res = await h.send(await wire([await createRecordIx(holder)]));
    expect(res).toMatchObject({ status: 422, code: 'BLOCKHASH_EXPIRED' });
    expect(res.signature).toBeUndefined();
  });
  it('블록 높이가 한도를 넘었지만 상태가 maxMs까지 processed면 BLOCKHASH_EXPIRED가 아니라 504 NOT_CONFIRMED와 detail.signature(늦게 확정될 수 있음, Task 4 리뷰·최종 검토 CR-2)', async () => {
    const h = harness({ rpc: { getSignatureStatuses: () => ({ send: async () => ({ context: { slot: 0n }, value: [{ err: null, confirmationStatus: 'processed' }] }) }), getBlockHeight: () => ({ send: async () => 10n ** 9n }) }, waitOpts: { pollMs: 1, maxMs: 20 } });
    const holder = await generateKeyPairSigner();
    const res = await h.send(await wire([await createRecordIx(holder)]));
    expect(res).toMatchObject({ status: 504, code: 'NOT_CONFIRMED' });
    expect(Object.keys(res.detail as object)).toEqual(['signature']);
  });
  it('최종 검토 CR-2: 블록 높이가 한도를 넘은 뒤 processed였다가 maxMs 안에 confirmed가 되면 200과 거래 번호', async () => {
    let n = 0;
    const h = harness({ rpc: { getSignatureStatuses: () => ({ send: async () => ({ context: { slot: 0n }, value: [{ err: null, confirmationStatus: ++n < 4 ? 'processed' : 'confirmed' }] }) }), getBlockHeight: () => ({ send: async () => 10n ** 9n }) }, waitOpts: { pollMs: 1, maxMs: 5_000 } });
    const holder = await generateKeyPairSigner();
    const res = await h.send(await wire([await createRecordIx(holder)]));
    expect(res.status).toBe(200);
    expect(typeof res.signature).toBe('string');
  });
  it('확정 대기가 시간만 넘고 블록 높이는 그대로면 504 NOT_CONFIRMED와 detail.signature(지금 동작 유지)', async () => {
    const h = harness({ rpc: { getSignatureStatuses: () => ({ send: async () => ({ context: { slot: 0n }, value: [null] }) }), getBlockHeight: () => ({ send: async () => 10n }) }, waitOpts: { pollMs: 1, maxMs: 20 } });
    const holder = await generateKeyPairSigner();
    const res = await h.send(await wire([await createRecordIx(holder)]));
    expect(res).toMatchObject({ status: 504, code: 'NOT_CONFIRMED' });
    expect(Object.keys(res.detail as object)).toEqual(['signature']);
  });
  it('서버 기록(log)에 체인 접속 주소(API 키가 든 물음표 뒤)가 남지 않음', async () => {
    const h = harness({ rpc: { ...okSim, sendTransaction: () => ({ send: async () => { throw new Error('fetch failed: https://rpc.example.com/v2/PATHKEY?api-key=SECRET123'); } }) } });
    const holder = await generateKeyPairSigner();
    expect((await h.send(await wire([await createRecordIx(holder)]))).code).toBe('NOT_CONFIRMED');
    expect(h.logs.length).toBeGreaterThan(0);
    expect(h.logs.join('\n')).not.toMatch(/SECRET123|api-key|PATHKEY/);
    expect(h.logs.join('\n')).toContain('rpc.example.com');
  });
});

describe('2판 보완(Task C3)', () => {
  const recordedAs = (value: unknown) => ({
    getAccountInfo: (_a: unknown, cfg?: unknown) => ({
      send: async () => ((cfg as { dataSlice?: unknown } | undefined)?.dataSlice ? { context: { slot: 0n }, value } : { context: { slot: 0n }, value: issuerWire(0n) }),
    }),
  });
  it('"이미 기록됨"은 SAS 소유이고 자료가 있을 때만(B2): 시스템 소유·SAS 소유 빈 자료·등록부 소유는 시뮬레이션으로 넘김', async () => {
    const holder = await generateKeyPairSigner();
    expect((await harness({ rpc: recordedAs({ owner: SAS, space: 253n }) }).send(await wire([await createRecordIx(holder)]))).code).toBe('ALREADY_RECORDED');
    for (const v of [{ owner: '11111111111111111111111111111111', space: 0n }, { owner: SAS, space: 0n }, { owner: REGISTRY_PROGRAM_ADDRESS, space: 81n }]) {
      const h = harness({ rpc: recordedAs(v) });
      const r = await h.send(await wire([await createRecordIx(holder)]));
      expect(isSent(r), `${v.owner} ${v.space}`).toBe(true);
      expect(h.calls).toContain('simulateTransaction');
    }
  });

  it('보증금 값은 10분(RENT_REFRESH_SEC)마다 다시 읽음(B7): 10분 안에는 다시 읽지 않고, 지나면 새 값으로 하한을 잡음', async () => {
    expect(RENT_REFRESH_SEC).toBe(600);
    let now = 1_950_000_000;
    let factor = 1_000n;
    const rentCalls: bigint[] = [];
    const h = harness({
      clock: { now: () => now },
      rpc: {
        getMinimumBalanceForRentExemption: (size: unknown) => ({ send: async () => { rentCalls.push(size as bigint); return (size as bigint) * factor; } }),
        getBalance: () => ({ send: async () => ({ context: { slot: 0n }, value: 10n ** 12n }) }),
      },
    });
    const holder = await generateKeyPairSigner();
    await h.app.ready();
    const first = rentCalls.length;
    expect(first).toBe(3); // 기록 253, 문서 카운터 78, 자산 81
    expect([...rentCalls].sort((a, b) => Number(a - b))).toEqual([78n, 81n, 253n]);
    expect(isSent(await h.send(await wire([await createRecordIx(holder)])))).toBe(true);
    now += RENT_REFRESH_SEC - 1;
    expect(isSent(await h.send(await wire([await createRecordIx(holder)])))).toBe(true);
    expect(rentCalls.length).toBe(first);
    // 10분이 지나면 다시 읽음: 보증금이 크게 올랐으면 그 값으로 SERVER_FUNDS_LOW
    now += 1;
    factor = 10n ** 9n;
    expect((await h.send(await wire([await createRecordIx(holder)]))).code).toBe('SERVER_FUNDS_LOW');
    expect(rentCalls.length).toBe(first + 3);
  });

  it('확정 전에는 같은 바이트를 다시 보냄(다시 서명하지 않음): 확정이 늦으면 sendTransaction이 여러 번, 모두 같은 글자', async () => {
    const sent: string[] = [];
    let polls = 0;
    const h = harness({
      resendMs: 5,
      waitOpts: { pollMs: 10, maxMs: 5_000 },
      rpc: {
        sendTransaction: (w: unknown) => ({ send: async () => { sent.push(w as string); return 'sig'; } }),
        getSignatureStatuses: () => ({ send: async () => ({ context: { slot: 0n }, value: [++polls < 6 ? null : { err: null, confirmationStatus: 'confirmed' }] }) }),
      },
    });
    const holder = await generateKeyPairSigner();
    const r = await h.send(await wire([await createRecordIx(holder)]));
    expect(isSent(r)).toBe(true);
    expect(sent.length).toBeGreaterThan(1);
    expect(new Set(sent).size).toBe(1);
    // 확정 뒤에는 더 보내지 않음
    const after = sent.length;
    await new Promise((res) => setTimeout(res, 30));
    expect(sent.length).toBe(after);
  });
});
