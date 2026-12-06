/**
 * B3 보유자별 보증금 한도와 정정 상한(2판 M1, 설계서 6.4절):
 * - 하루 0.05 SOL, 한 달 0.5 SOL(보유자마다, 한국 날짜 기준). 서버 DB(holder_limits)에 남아 다시 시작해도 그대로.
 *   셈은 서버가 서명해 보낼 때 이 거래의 비용(txCost, 넉넉하게 잡은 값)으로. 넘으면 체인에 닿기 전에 LIMIT_REACHED(한 달은 MONTH_LIMIT_REACHED).
 * - 정정은 한 기록에 3건까지(정정 순번 4 이상은 CORRECTION_LIMIT, 체인을 읽지 않음).
 * - 수수료 지갑이 0.5 SOL 아래면 서버 기록에 경고.
 * - 확정된 create_record마다 recordUploaded(asset, docType, at)를 부름(새 문서 알림, S3). 함께 보낸 기간 표시(period)는 기록마다 남음.
 * 가짜 rpc(체인 없음). 한도 값은 시험에서만 작게 줌(운영 값은 상수 시험).
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  appendTransactionMessageInstructions, createNoopSigner, createTransactionMessage, generateKeyPairSigner, getTransactionEncoder,
  partiallySignTransactionMessageWithSigners, pipe, setTransactionMessageFeePayerSigner, setTransactionMessageLifetimeUsingBlockhash,
  type Address, type Blockhash, type Instruction, type KeyPairSigner, type TransactionSigner,
} from '@solana/kit';
import { REGISTRY_PROGRAM_ADDRESS, getCreateRecordInstruction, getIssuerV2Encoder } from '@ppr/registry-client';
import { buildServer } from '../src/server';
import { openDb, type Db } from '../src/db';
import {
  FEE_PAYER_WARN_LAMPORTS, HOLDER_DAY_LAMPORTS, HOLDER_MONTH_LAMPORTS, MAX_CORRECTIONS_PER_RECORD, holderLimitsFromEnv, kstKeys,
  type HolderLimits,
} from '../src/limits';

const SAS = '22zoJMtdu4tQc2PzL74ZUT7FrwgB1Udec8DdW4yw4BdG' as Address;
const BLOCKHASH = { blockhash: '11111111111111111111111111111111' as Blockhash, lastValidBlockHeight: 100n };
let server: KeyPairSigner;
let serverNoop: TransactionSigner;
let holder: KeyPairSigner;
const rnd = async () => (await generateKeyPairSigner()).address;
let shared: Record<'config' | 'issuer' | 'asset' | 'docCounter' | 'attester' | 'credential' | 'schema', Address>;

beforeAll(async () => {
  server = await generateKeyPairSigner();
  serverNoop = createNoopSigner(server.address);
  holder = await generateKeyPairSigner();
  shared = { config: await rnd(), issuer: await rnd(), asset: await rnd(), docCounter: await rnd(), attester: await rnd(), credential: await rnd(), schema: await rnd() };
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
const recordIx = async (p: { docType?: number; seq?: number; correction?: number } = {}) => getCreateRecordInstruction({
  holder, payer: serverNoop, ...shared, attestation: await rnd(), sasProgram: SAS,
  docType: p.docType ?? 1, seq: p.seq ?? 0, correction: p.correction ?? 0, docHash: new Uint8Array(32).fill(7), reason: (p.correction ?? 0) > 0 ? 1 : 0,
});

/** 보증금: 크기 × 1,000 lamports → 기록 1건 = (253 + 78) × 1,000 + 서명 2 × 5,000 = 341,000 */
const PER_RECORD = 341_000;
const issuerWire = () => {
  const data = getIssuerV2Encoder().encode({
    signer: '11111111111111111111111111111111' as Address, kind: 6, nameHash: new Uint8Array(32), registeredAt: 1n, revokedAt: 0n, revokeReason: 0, reserved: new Uint8Array(64),
  });
  return { data: [Buffer.from(data).toString('base64'), 'base64'], executable: false, lamports: 1n, owner: REGISTRY_PROGRAM_ADDRESS, space: BigInt(data.length), rentEpoch: 0n };
};

function harness(db: Db, opts: { limits?: HolderLimits; now?: () => number; balance?: bigint } = {}) {
  const ok = (v: unknown) => () => ({ send: async () => v });
  const calls: string[] = [];
  const base: Record<string, unknown> = {
    getAccountInfo: (_a: Address, cfg?: { dataSlice?: unknown }) => ({ send: async () => ({ context: { slot: 0n }, value: cfg?.dataSlice ? null : issuerWire() }) }),
    getBalance: ok({ context: { slot: 0n }, value: opts.balance ?? 10n ** 12n }),
    getMinimumBalanceForRentExemption: (size: bigint) => ({ send: async () => BigInt(size) * 1_000n }),
    simulateTransaction: ok({ context: { slot: 0n }, value: { err: null, logs: [] } }),
    getLatestBlockhash: ok({ context: { slot: 0n }, value: BLOCKHASH }),
    sendTransaction: ok('sig'),
    getSignatureStatuses: ok({ context: { slot: 0n }, value: [{ err: null, confirmationStatus: 'confirmed' }] }),
    getBlockHeight: ok(10n),
  };
  const rpc = new Proxy(base, { get: (tg, p) => { calls.push(String(p)); return tg[p as string]; } });
  const logs: string[] = [];
  const app = buildServer({
    db, rpc: rpc as never, feePayer: server, addresses: null, clock: { now: opts.now ?? (() => 1_800_000_000) }, siteOrigin: 'http://localhost',
    holderLimits: opts.limits, log: (m) => logs.push(m),
  });
  const send = async (tx: string, extra: Record<string, unknown> = {}) => {
    const res = await app.inject({ method: 'POST', url: '/api/relay', payload: { tx, ...extra } });
    return { status: res.statusCode, ...(res.json() as { code?: string; signature?: string; message?: string }) };
  };
  return { app, send, logs, calls };
}

describe('B3 한도 상수와 환경 변수', () => {
  it('하루 0.05 SOL, 한 달 0.5 SOL, 정정 3건, 수수료 지갑 경고 0.5 SOL', () => {
    expect(HOLDER_DAY_LAMPORTS).toBe(50_000_000);
    expect(HOLDER_MONTH_LAMPORTS).toBe(500_000_000);
    expect(MAX_CORRECTIONS_PER_RECORD).toBe(3);
    expect(FEE_PAYER_WARN_LAMPORTS).toBe(500_000_000n);
  });
  it('시험 모드(PPR_TEST=1)에서만 환경 변수로 바꿈', () => {
    expect(holderLimitsFromEnv({ PPR_TEST_HOLDER_DAY_LAMPORTS: '1000' })).toBeUndefined();
    expect(holderLimitsFromEnv({ PPR_TEST: '1', PPR_TEST_HOLDER_DAY_LAMPORTS: '1000' })).toEqual({ dayLamports: 1000, monthLamports: HOLDER_MONTH_LAMPORTS });
    expect(holderLimitsFromEnv({ PPR_TEST: '1', PPR_TEST_HOLDER_MONTH_LAMPORTS: '9000' })).toEqual({ dayLamports: HOLDER_DAY_LAMPORTS, monthLamports: 9000 });
    expect(() => holderLimitsFromEnv({ PPR_TEST: '1', PPR_TEST_HOLDER_DAY_LAMPORTS: '-1' })).toThrow();
  });
  it('날짜는 한국 날짜: UTC 15:00이 다음 날', () => {
    expect(kstKeys(Date.UTC(2026, 11, 6, 14, 59, 59) / 1000)).toEqual({ day: '2026-12-06', month: '2026-12' });
    expect(kstKeys(Date.UTC(2026, 11, 6, 15, 0, 0) / 1000)).toEqual({ day: '2026-12-07', month: '2026-12' });
  });
});

describe('B3 보유자별 한도', () => {
  it('하루 한도 넘으면 LIMIT_REACHED', async () => {
    const h = harness(openDb(':memory:'), { limits: { dayLamports: PER_RECORD * 2, monthLamports: PER_RECORD * 10 } });
    expect((await h.send(await wire([await recordIx()]))).signature).toBeTypeOf('string');
    expect((await h.send(await wire([await recordIx()]))).signature).toBeTypeOf('string');
    const sends = h.calls.filter((c) => c === 'sendTransaction').length;
    const r = await h.send(await wire([await recordIx()]));
    expect(r.status).toBe(429);
    expect(r.code).toBe('LIMIT_REACHED');
    expect(r.message).toBe('오늘 올릴 수 있는 양을 다 썼어요. 내일 다시 올려 주세요.');
    // 체인에 보내지 않음(시뮬레이션도 하지 않음)
    expect(h.calls.filter((c) => c === 'sendTransaction').length).toBe(sends);
  });

  it('다음 날(한국 날짜)이면 다시 올림, 한 달 한도는 MONTH_LIMIT_REACHED', async () => {
    let now = Date.UTC(2026, 11, 6, 3) / 1000;
    const h = harness(openDb(':memory:'), { limits: { dayLamports: PER_RECORD, monthLamports: PER_RECORD * 2 }, now: () => now });
    expect((await h.send(await wire([await recordIx()]))).signature).toBeTypeOf('string');
    expect((await h.send(await wire([await recordIx()]))).code).toBe('LIMIT_REACHED');
    now += 86_400;
    expect((await h.send(await wire([await recordIx()]))).signature).toBeTypeOf('string');
    now += 86_400;
    const r = await h.send(await wire([await recordIx()]));
    expect(r.code).toBe('MONTH_LIMIT_REACHED');
    expect(r.status).toBe(429);
  });

  it('서버 다시 시작해도 한도 유지', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ppr-limits-'));
    try {
      const file = join(dir, 'relay.sqlite');
      const limits = { dayLamports: PER_RECORD, monthLamports: PER_RECORD * 10 };
      const db1 = openDb(file);
      const h1 = harness(db1, { limits });
      expect((await h1.send(await wire([await recordIx()]))).signature).toBeTypeOf('string');
      await h1.app.close();
      db1.close();
      const h2 = harness(openDb(file), { limits });
      expect((await h2.send(await wire([await recordIx()]))).code).toBe('LIMIT_REACHED');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('정정 4번째 거부', async () => {
    const h = harness(openDb(':memory:'));
    expect((await h.send(await wire([await recordIx({ seq: 0, correction: 3 })]))).signature).toBeTypeOf('string');
    const before = h.calls.length;
    const r = await h.send(await wire([await recordIx({ seq: 0, correction: 4 })]));
    expect(r.status).toBe(409);
    expect(r.code).toBe('CORRECTION_LIMIT');
    // 체인을 읽지 않고 거부
    expect(h.calls.slice(before)).toEqual([]);
  });

  it('수수료 지갑이 0.5 SOL 아래면 서버 기록에 경고(보내기는 그대로)', async () => {
    const h = harness(openDb(':memory:'), { balance: 400_000_000n });
    expect((await h.send(await wire([await recordIx()]))).signature).toBeTypeOf('string');
    expect(h.logs.some((l) => l.includes('FEE_PAYER_LOW'))).toBe(true);
  });
});

describe('확정 뒤 새 문서 알림 줄과 기간 표시(S3 recordUploaded)', () => {
  it('확정된 create_record마다 doc_uploads 한 줄(문서 종류 그대로), 기간 표시는 GET /api/doc-labels/:asset의 periods', async () => {
    const db = openDb(':memory:');
    const h = harness(db, { now: () => 1_800_000_123 });
    const ix = await recordIx({ docType: 0x8001 });
    const attestation = ix.accounts![9]!.address;
    expect((await h.send(await wire([ix]), { period: '2026-11' })).signature).toBeTypeOf('string');
    expect(db.prepare('SELECT asset, doc_type AS docType, at FROM doc_uploads').all()).toEqual([{ asset: shared.asset, docType: 0x8001, at: 1_800_000_123 }]);
    const periods = (await h.app.inject({ method: 'GET', url: `/api/doc-labels/${shared.asset}` })).json().periods;
    expect(periods).toEqual({ [attestation]: '2026-11' });
  });
  it('기간 표시 모양이 틀리면 BAD_TX(보내지 않음)', async () => {
    const h = harness(openDb(':memory:'));
    const r = await h.send(await wire([await recordIx()]), { period: '11월분' });
    expect(r.code).toBe('BAD_TX');
    expect(h.calls).not.toContain('sendTransaction');
  });
});
