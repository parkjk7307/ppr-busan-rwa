/**
 * 중계 서버 API-01(W5-2)을 시험용 체인에 붙여 돌림: buildServer + inject. 2판(Task C3): 받는 명령은 create_record·register_asset,
 * 서명자 정보는 IssuerV2, 보증금은 기록 + 문서 카운터. TC-REC-01~04(서버를 거치는 흐름), Review Focus 4(같은 순번 두 번째),
 * 비율 제한, 잔액 낮음, 남이 돈만 미리 넣은 기록 주소, 연산 설정(화면이 넣는 ComputeBudget)과 잰 연산량.
 * ADR-0004: 등록되지 않았거나 해지된 보유자는 시뮬레이션 전에 NOT_REGISTERED. P2 코드 리뷰: 한도는 보낸 거래만 셈, 잔액 하한은 이 거래의 비용 + 여유분.
 * P2 재검토(D-54): 접속지별 요청 시도 수는 실패한 요청도 셈, 돈만 들어온 서명자 정보 주소는 미등록(403).
 * 새 열쇠만 쓴다(record.ts가 holder-2를 해지한 채 끝남, D-29). 서버의 열쇠는 keys/fee-payer.json(c.feePayer), 시계는 시험이 주입한 것.
 * 보유자 등록은 관리 열쇠가 직접 보낸다(서버는 관리 명령을 받지 않음, S-05). 자산 등록과 기록은 서버를 거친다.
 */
import { writeFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import {
  appendTransactionMessageInstructions,
  createTransactionMessage,
  generateKeyPairSigner,
  getBase64EncodedWireTransaction,
  getBase64Encoder,
  getTransactionDecoder,
  partiallySignTransactionMessageWithSigners,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  type Address,
  type Instruction,
  type KeyPairSigner,
  type Signature,
  type TransactionSigner,
} from '@solana/kit';
import { SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS } from 'sas-lib';
import { ATTESTATION_ACCOUNT_SIZE_V2, idHash, issuerNameHash, sha256 } from '@ppr/core';
import {
  ASSET_V2_SIZE,
  DOC_COUNTER_SIZE,
  REGISTRY_PROGRAM_ADDRESS,
  asset2Pda,
  fetchAssetV2,
  fetchDocCounter,
  getRegisterAssetInstruction,
  getRegisterIssuerInstruction,
  getRevokeIssuerInstruction,
  issuer2Pda,
} from '@ppr/registry-client';
import { buildServer, type ServerDeps } from '../apps/relay/src/server';
import { openDb } from '../apps/relay/src/db';
import { CU_LIMIT, MEASURED_CU, computeBudgetIxs } from '../apps/web/lib/compute-budget';
import { buildCreateRecordIxV2, nextSeq } from '../scripts/lib/records-v2';
import { COMMITMENT, ctx, newHolderV2, setupLocal, type TestCtx } from './helpers';

const cfg = { commitment: COMMITMENT };
const SAS = SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS;
const SYSTEM = '11111111111111111111111111111111' as Address;
const utf8 = (s: string) => new TextEncoder().encode(s);

let t = 1_800_000_000;
const clock = { now: () => t };

type Harness = { app: ReturnType<typeof buildServer>; logs: string[]; recorded: Address[]; calls: string[] };
/** 새 서버(비율 계수기도 새것). calls는 서버가 부른 rpc 메서드 이름(시뮬레이션 전에 거부했는지 보려고) */
function server(c: TestCtx, over: Partial<ServerDeps> & { rpcOverride?: Record<string, unknown> } = {}): Harness {
  const logs: string[] = [];
  const recorded: Address[] = [];
  const calls: string[] = [];
  const { rpcOverride, ...rest } = over;
  const rpc = new Proxy(c.rpc, {
    get(target, prop, receiver) {
      if (typeof prop === 'string' && rpcOverride && prop in rpcOverride) { calls.push(prop); return rpcOverride[prop]; }
      const v = Reflect.get(target, prop, receiver);
      if (typeof v !== 'function') return v;
      return (...args: unknown[]) => { calls.push(String(prop)); return (v as (...a: unknown[]) => unknown).apply(target, args); };
    },
  });
  t += 3600; // 시험마다 비율 창이 겹치지 않게
  const app = buildServer({
    db: openDb(':memory:'), rpc, feePayer: c.feePayer, addresses: { program: c.programId }, clock, siteOrigin: 'http://localhost:3000',
    onRecorded: (a) => recorded.push(a), log: (m) => logs.push(m), ...rest,
  });
  return { app, logs, recorded, calls };
}

/** 보유자만 서명한 거래의 base64(납부자 = 서버 주소, 서버 서명 자리는 비움). payer 자리에는 c.payerNoop을 넣을 것 */
async function holderTx(c: TestCtx, ixs: Instruction[]): Promise<string> {
  const { value: bh } = await c.rpc.getLatestBlockhash(cfg).send();
  const msg = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(c.payerNoop, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(bh, m),
    (m) => appendTransactionMessageInstructions(ixs, m),
  );
  return getBase64EncodedWireTransaction(await partiallySignTransactionMessageWithSigners(msg));
}
const relay = (h: Harness, tx: string) => h.app.inject({ method: 'POST', url: '/api/relay', payload: { tx } });

/** 자산 등록 명령(payer = 서버 주소) */
async function registerAssetIx(c: TestCtx, holder: KeyPairSigner, tag: string): Promise<{ ix: Instruction; asset: Address }> {
  const hash = idHash(1, `RELAY-${tag}-${Date.now()}-${Math.random()}`);
  const asset = await asset2Pda(holder.address, hash);
  return { ix: getRegisterAssetInstruction({ holder, payer: c.payerNoop, issuer: await issuer2Pda(holder.address), asset, assetType: 1, idHash: hash }), asset };
}
/** 서버를 거쳐 자산 등록 */
async function relayAsset(c: TestCtx, h: Harness, holder: KeyPairSigner, tag: string): Promise<Address> {
  const { ix, asset } = await registerAssetIx(c, holder, tag);
  const res = await relay(h, await holderTx(c, [ix]));
  expect(res.statusCode, res.body).toBe(200);
  return asset;
}
const NOT_REGISTERED = { code: 'NOT_REGISTERED', message: '등록된 보유자만 쓸 수 있어요. 운영자에게 등록을 요청해 주세요.' };

/** 문서 종류 1의 create_record(payer = 서버 주소). seq를 주지 않으면 카운터의 다음 순번 */
async function recordIx(c: TestCtx, holder: KeyPairSigner, asset: Address, o: { seq?: number; docTag?: string; payer?: TransactionSigner } = {}) {
  const s = await setupLocal();
  const seq = o.seq ?? (await nextSeq(c.rpc, asset, 1));
  return buildCreateRecordIxV2({
    holder, payer: o.payer ?? c.payerNoop, asset, credential: s.credential, schema: s.schema, docType: 1, seq,
    docHash: sha256(utf8(`중계 시험 ${asset}-${seq}-${o.docTag ?? 'a'}`)),
  });
}

async function accountBytes(c: TestCtx, a: Address): Promise<Uint8Array | null> {
  const info = await c.rpc.getAccountInfo(a, { encoding: 'base64', commitment: COMMITMENT }).send();
  return info.value ? new Uint8Array(Buffer.from(info.value.data[0], 'base64')) : null;
}
const balance = async (c: TestCtx, a: Address) => (await c.rpc.getBalance(a, cfg).send()).value;

describe('API-01 거래 중계(시험용 체인, 2판)', () => {
  it('TC-REC-01: 보유자가 부분 서명한 기록 거래 → 서명 번호를 돌려받고, 기록(253바이트)과 문서 카운터가 생기며, 서버는 메시지를 바꾸지 않음', async () => {
    const c = await ctx();
    const h = server(c);
    const holder = await newHolderV2(c);
    const asset = await relayAsset(c, h, holder, 'rec01');
    const r = await recordIx(c, holder, asset);
    const tx = await holderTx(c, [r.ix]);
    const res = await relay(h, tx);
    expect(res.statusCode, res.body).toBe(200);
    const { signature } = res.json() as { signature: string };
    expect(typeof signature).toBe('string');

    const att = await c.rpc.getAccountInfo(r.attestation, { encoding: 'base64', commitment: COMMITMENT }).send();
    expect(att.value?.owner).toBe(SAS);
    expect(Buffer.from(att.value!.data[0], 'base64').length).toBe(ATTESTATION_ACCOUNT_SIZE_V2);
    expect((await fetchDocCounter(c.rpc, r.docCounter, cfg)).data.nextSeq).toBe(1);
    expect((await fetchAssetV2(c.rpc, asset, cfg)).data.holder).toBe(holder.address);

    // 체인에 올라간 거래의 메시지 바이트 = 보유자가 서명한 메시지 바이트(서버는 서명만 더함)
    const onChain = await c.rpc.getTransaction(signature as Signature, { commitment: COMMITMENT, encoding: 'base64', maxSupportedTransactionVersion: 0 }).send();
    const sent = getTransactionDecoder().decode(getBase64Encoder().encode(onChain!.transaction[0]));
    const mine = getTransactionDecoder().decode(getBase64Encoder().encode(tx));
    expect(Array.from(sent.messageBytes)).toEqual(Array.from(mine.messageBytes));
    expect(Object.keys(sent.signatures)[0]).toBe(c.feePayer.address);
    expect(h.recorded).toEqual([asset, asset]);
  });

  it('TC-REC-02(Review Focus 4): 같은 순번 두 번째 → 시뮬레이션 전에 ALREADY_RECORDED, 첫 기록 바이트는 그대로', async () => {
    const c = await ctx();
    const h = server(c);
    const holder = await newHolderV2(c);
    const asset = await relayAsset(c, h, holder, 'rec02');
    const r = await recordIx(c, holder, asset, { seq: 0 });
    const tx = await holderTx(c, [r.ix]);
    expect((await relay(h, tx)).statusCode).toBe(200);
    const before = await accountBytes(c, r.attestation);
    expect(before).not.toBeNull();

    for (const again of [tx, await holderTx(c, [(await recordIx(c, holder, asset, { seq: 0, docTag: 'other' })).ix])]) {
      h.calls.length = 0;
      const res = await relay(h, again);
      expect(res.statusCode, res.body).toBe(409);
      expect(res.json()).toMatchObject({ code: 'ALREADY_RECORDED', detail: { attestation: r.attestation } });
      expect(h.calls).not.toContain('simulateTransaction');
      expect(h.calls).not.toContain('sendTransaction');
    }
    expect(await accountBytes(c, r.attestation)).toEqual(before);
  });

  it('TC-REC-03(ADR-0004): 등록되지 않은 열쇠의 기록 → 시뮬레이션 전에 403 NOT_REGISTERED, 기록이 생기지 않음', async () => {
    const c = await ctx();
    const h = server(c);
    const stranger = await generateKeyPairSigner(); // 보유자 등록을 하지 않음(2판은 자산 등록도 막으므로 남의 자산 주소로 기록을 꾸밈)
    const owner = await newHolderV2(c);
    const asset = await relayAsset(c, h, owner, 'rec03');
    const r = await recordIx(c, stranger, asset, { seq: 0 });
    await h.app.ready();
    h.calls.length = 0;
    const res = await relay(h, await holderTx(c, [r.ix]));
    expect(res.statusCode, res.body).toBe(403);
    expect(res.json()).toMatchObject({ ...NOT_REGISTERED, detail: { signer: stranger.address } });
    for (const m of ['getBalance', 'simulateTransaction', 'sendTransaction']) expect(h.calls).not.toContain(m);
    expect(await accountBytes(c, r.attestation)).toBeNull();
  });

  it('TC-REC-04: 잔액 0인 보유자 → 기록이 생기고 보유자 잔액은 0 그대로, 서버 잔액만 수수료 + 기록·문서 카운터 보증금만큼 줆', async () => {
    const c = await ctx();
    const h = server(c);
    const holder = await newHolderV2(c);
    expect(await balance(c, holder.address)).toBe(0n);
    const asset = await relayAsset(c, h, holder, 'rec04');
    const r = await recordIx(c, holder, asset);
    const serverBefore = await balance(c, c.feePayer.address);
    const res = await relay(h, await holderTx(c, [r.ix]));
    expect(res.statusCode, res.body).toBe(200);
    const serverAfter = await balance(c, c.feePayer.address);
    expect(await balance(c, holder.address)).toBe(0n);
    const tx = await c.rpc.getTransaction(res.json().signature, { commitment: COMMITMENT, encoding: 'base64', maxSupportedTransactionVersion: 0 }).send();
    const fee = BigInt(tx!.meta!.fee);
    const rents = (await balance(c, r.attestation)) + (await balance(c, r.docCounter));
    expect(serverBefore - serverAfter).toBe(fee + rents);
  });

  it('화면이 넣는 연산 설정(ComputeBudget: 한도 = 측정 × 1.5, 우선 수수료 상수)을 단 거래도 받아 올림(G5 상한 안)', async () => {
    const c = await ctx();
    const h = server(c);
    const holder = await newHolderV2(c);
    const { ix, asset } = await registerAssetIx(c, holder, 'cu');
    const reg = await relay(h, await holderTx(c, [...computeBudgetIxs(CU_LIMIT.registerAsset), ix]));
    expect(reg.statusCode, reg.body).toBe(200);
    const r = await recordIx(c, holder, asset);
    const res = await relay(h, await holderTx(c, [...computeBudgetIxs(CU_LIMIT.createRecord), r.ix]));
    expect(res.statusCode, res.body).toBe(200);
    expect((await c.rpc.getAccountInfo(r.attestation, cfg).send()).value?.owner).toBe(SAS);
  });

  it('비율 제한(서명자당 3건으로 낮춤): 보낸 거래만 셈. 체인이 거부한 거래는 몇 번이든 세지 않고, 4건째 → RATE_LIMITED, 다른 서명자는 받음, 1분이 지나면 다시 받음', async () => {
    const c = await ctx();
    const h = server(c, { relayRateLimits: { perSignerPerMin: 3, globalPerMin: 120 } });
    const holder = await newHolderV2(c);
    const asset = await relayAsset(c, h, holder, 'rate'); // 1건
    // 순번을 건너뛴 기록(seq 5): 검사는 통과하고 시뮬레이션에서 거부됨(SeqMismatch). 한도를 쓰지 않음
    const rejected = await holderTx(c, [(await recordIx(c, holder, asset, { seq: 5 })).ix]);
    for (let i = 0; i < 5; i++) expect((await relay(h, rejected)).json().code, `${i + 1}번째 거부`).toBe('CHAIN_REJECTED');
    for (let i = 0; i < 2; i++) { // 2건, 3건
      const res = await relay(h, await holderTx(c, [(await recordIx(c, holder, asset)).ix]));
      expect(res.statusCode, res.body).toBe(200);
    }
    h.calls.length = 0;
    const over = await relay(h, await holderTx(c, [(await recordIx(c, holder, asset)).ix]));
    expect(over.statusCode).toBe(429);
    expect(over.json().code).toBe('RATE_LIMITED');
    expect(h.calls).toEqual([]); // 한도를 넘긴 요청은 체인에 닿지 않음

    const other = await newHolderV2(c);
    await relayAsset(c, h, other, 'rate-other');

    t += 61;
    const later = await relay(h, await holderTx(c, [(await recordIx(c, holder, asset)).ix]));
    expect(later.statusCode, later.body).toBe(200);
  });

  it('비율 제한: 서버 전체 한도(설정으로 3건)를 넘으면 서명자가 달라도 RATE_LIMITED', async () => {
    const c = await ctx();
    const h = server(c, { relayRateLimits: { perSignerPerMin: 30, globalPerMin: 3 } });
    const codes: number[] = [];
    for (let i = 0; i < 4; i++) {
      const s = await newHolderV2(c);
      const { ix } = await registerAssetIx(c, s, `global-${i}`);
      codes.push((await relay(h, await holderTx(c, [ix]))).statusCode);
    }
    expect(codes).toEqual([200, 200, 200, 429]);
  });

  it('잔액 낮음: 서버 잔액이 하한(이 거래의 비용 + 여유분 10 × (기록·문서 카운터 보증금 + 수수료))보다 적다고 꾸미면 SERVER_FUNDS_LOW, 서버 기록에 남고 보내지 않음', async () => {
    const c = await ctx();
    const h = server(c, { rpcOverride: { getBalance: () => ({ send: async () => ({ context: { slot: 0n }, value: 0n }) }) } });
    await h.app.ready(); // 시작할 때도 확인
    expect(h.logs.some((l) => l.includes('SERVER_FUNDS_LOW(시작)'))).toBe(true);
    const holder = await newHolderV2(c);
    const { ix, asset } = await registerAssetIx(c, holder, 'low');
    h.calls.length = 0;
    const res = await relay(h, await holderTx(c, [ix]));
    expect(res.statusCode).toBe(503);
    const body = res.json() as { code: string; detail: { balance: string; min: string } };
    expect(body.code).toBe('SERVER_FUNDS_LOW');
    const rentA = await c.rpc.getMinimumBalanceForRentExemption(BigInt(ATTESTATION_ACCOUNT_SIZE_V2)).send();
    const rentD = await c.rpc.getMinimumBalanceForRentExemption(BigInt(DOC_COUNTER_SIZE)).send();
    const rentAsset = await c.rpc.getMinimumBalanceForRentExemption(BigInt(ASSET_V2_SIZE)).send();
    expect(body.detail.min).toBe((rentAsset + 10_000n + 10n * (rentA + rentD + 10_000n)).toString());
    expect(h.logs.some((l) => l.includes('SERVER_FUNDS_LOW(보내기 전)'))).toBe(true);
    expect(h.calls).not.toContain('simulateTransaction');
    expect(h.calls).not.toContain('sendTransaction');
    expect(await accountBytes(c, asset)).toBeNull();
  });

  it('남이 기록 주소에 돈만 미리 넣어 둔 경우(시스템 소유)는 "이미 기록됨"이 아니고(B2), 서버를 거쳐 기록이 생김(D-37)', async () => {
    const c = await ctx();
    const h = server(c);
    const holder = await newHolderV2(c);
    const asset = await relayAsset(c, h, holder, 'prefund');
    const r = await recordIx(c, holder, asset);
    const dust = await c.rpc.getMinimumBalanceForRentExemption(0n).send();
    const data = new Uint8Array(12);
    new DataView(data.buffer).setUint32(0, 2, true);
    new DataView(data.buffer).setBigUint64(4, dust, true);
    await c.sendIx([{ programAddress: SYSTEM, accounts: [{ address: c.feePayer.address, role: 3, signer: c.feePayer } as never, { address: r.attestation, role: 1 } as never], data } as Instruction], []);
    expect((await c.rpc.getAccountInfo(r.attestation, cfg).send()).value?.owner).toBe(SYSTEM);
    const res = await relay(h, await holderTx(c, [r.ix]));
    expect(res.statusCode, res.body).toBe(200);
    expect((await c.rpc.getAccountInfo(r.attestation, cfg).send()).value?.owner).toBe(SAS);
  });
});

describe('등록된 보유자만(ADR-0004, 시험용 체인)', () => {
  it('등록되지 않은 지갑의 register_asset → 403 NOT_REGISTERED, 시뮬레이션·보내기 없음, 서버 잔액 그대로, 자산이 생기지 않음', async () => {
    const c = await ctx();
    const h = server(c);
    const stranger = await generateKeyPairSigner();
    const { ix, asset } = await registerAssetIx(c, stranger, 'adr4-none');
    const tx = await holderTx(c, [ix]);
    await h.app.ready();
    h.calls.length = 0;
    const before = await balance(c, c.feePayer.address);
    const res = await relay(h, tx);
    expect(res.statusCode, res.body).toBe(403);
    expect(res.json()).toMatchObject({ ...NOT_REGISTERED, detail: { signer: stranger.address } });
    for (const m of ['getBalance', 'simulateTransaction', 'sendTransaction']) expect(h.calls).not.toContain(m);
    expect(await balance(c, c.feePayer.address)).toBe(before);
    expect(await accountBytes(c, asset)).toBeNull();
  });

  it('해지된 보유자 → register_asset·create_record 모두 NOT_REGISTERED. 해지 전에는 받았음', async () => {
    const c = await ctx();
    const h = server(c);
    const holder = await newHolderV2(c);
    const asset = await relayAsset(c, h, holder, 'adr4-revoked'); // 등록된 동안은 받음
    await c.sendIx([getRevokeIssuerInstruction({ admin: c.admin, config: c.configPda, issuer: await issuer2Pda(holder.address), reason: 1 })], [c.admin]);
    const { ix } = await registerAssetIx(c, holder, 'adr4-revoked-2');
    for (const ixs of [[ix], [(await recordIx(c, holder, asset)).ix]]) {
      h.calls.length = 0;
      const res = await relay(h, await holderTx(c, ixs));
      expect(res.statusCode, res.body).toBe(403);
      expect(res.json()).toMatchObject(NOT_REGISTERED);
      expect(h.calls).not.toContain('simulateTransaction');
    }
  });

  it('D-54: 접속지별 시도 수(설정으로 3번)는 실패한 요청도 셈. 미등록 열쇠의 요청 3번 뒤 4번째는 429 RATE_LIMITED, 체인을 읽지 않음', async () => {
    const c = await ctx();
    const h = server(c, { relayRateLimits: { perSignerPerMin: 30, globalPerMin: 120, attemptsPerIpPerMin: 3 } });
    const stranger = await generateKeyPairSigner();
    const { ix } = await registerAssetIx(c, stranger, 'd54-attempts');
    const tx = await holderTx(c, [ix]);
    await h.app.ready();
    for (let i = 0; i < 3; i++) expect((await relay(h, tx)).json().code, `${i + 1}번째`).toBe('NOT_REGISTERED');
    h.calls.length = 0;
    const over = await relay(h, tx);
    expect(over.statusCode).toBe(429);
    expect(over.json().code).toBe('RATE_LIMITED');
    expect(h.calls).toEqual([]);
  });

  it('D-54: 서명자 정보 주소에 남이 돈만 보내 둔 경우(시스템 소유) → 500이 아니라 403 NOT_REGISTERED, 시뮬레이션 없음', async () => {
    const c = await ctx();
    const h = server(c);
    const stranger = await generateKeyPairSigner();
    const issuer = await issuer2Pda(stranger.address);
    const dust = await c.rpc.getMinimumBalanceForRentExemption(0n).send();
    const data = new Uint8Array(12);
    new DataView(data.buffer).setUint32(0, 2, true);
    new DataView(data.buffer).setBigUint64(4, dust, true);
    await c.sendIx([{ programAddress: SYSTEM, accounts: [{ address: c.feePayer.address, role: 3, signer: c.feePayer } as never, { address: issuer, role: 1 } as never], data } as Instruction], []);
    expect((await c.rpc.getAccountInfo(issuer, cfg).send()).value?.owner).toBe(SYSTEM);
    const { ix } = await registerAssetIx(c, stranger, 'd54-prefunded');
    await h.app.ready();
    h.calls.length = 0;
    const res = await relay(h, await holderTx(c, [ix]));
    expect(res.statusCode, res.body).toBe(403);
    expect(res.json()).toMatchObject({ ...NOT_REGISTERED, detail: { signer: stranger.address } });
    for (const m of ['getBalance', 'simulateTransaction', 'sendTransaction']) expect(h.calls).not.toContain(m);
  });
});

describe('연산량(화면 ComputeBudget 한도의 근거, Task C3)', () => {
  /** 거래 전체가 쓴 연산량(meta.computeUnitsConsumed) */
  const consumed = async (c: TestCtx, sig: Signature) => {
    const tx = await c.rpc.getTransaction(sig, { commitment: COMMITMENT, encoding: 'base64', maxSupportedTransactionVersion: 0 }).send();
    return Number(tx!.meta!.computeUnitsConsumed);
  };
  it('register_issuer·register_asset·create_record(첫·둘째)·revoke_issuer의 연산량(새 보유자 셋, 주소 계산 때문에 흔들림)이 화면 한도(잰 값 × 1.5 + 주소 계산 여유) 안', async () => {
    const c = await ctx();
    const s = await setupLocal();
    const seen: Record<keyof typeof MEASURED_CU, number[]> = { registerIssuer: [], registerAsset: [], createRecord: [], revokeIssuer: [] };
    for (let k = 0; k < 3; k++) {
      const holder = await generateKeyPairSigner();
      const issuer = await issuer2Pda(holder.address);
      seen.registerIssuer.push(await consumed(c, await c.sendIx([getRegisterIssuerInstruction({
        admin: c.admin, payer: c.feePayer, config: c.configPda, issuer, signer: holder.address, nameHash: issuerNameHash(new Uint8Array(32).fill(1), '연산량 보유자'),
      })], [c.admin])));
      const hash = idHash(1, `CU-${Date.now()}-${k}`);
      const asset = await asset2Pda(holder.address, hash);
      seen.registerAsset.push(await consumed(c, await c.sendIx([getRegisterAssetInstruction({ holder, payer: c.feePayer, issuer, asset, assetType: 1, idHash: hash })], [holder])));
      for (const seq of [0, 1]) {
        const { ix } = await buildCreateRecordIxV2({ holder, payer: c.feePayer, asset, credential: s.credential, schema: s.schema, docType: 1, seq, docHash: sha256(utf8(`CU ${k}-${seq}`)) });
        seen.createRecord.push(await consumed(c, await c.sendIx([ix], [holder])));
      }
      seen.revokeIssuer.push(await consumed(c, await c.sendIx([getRevokeIssuerInstruction({ admin: c.admin, config: c.configPda, issuer, reason: 1 })], [c.admin])));
    }
    const line = `연산량(2판, 거래 전체, 세 판): ${JSON.stringify(seen)} (화면 잰 값 ${JSON.stringify(MEASURED_CU)}, 한도 ${JSON.stringify(CU_LIMIT)})`;
    console.log(line);
    if (process.env.PPR_CU_OUT) writeFileSync(process.env.PPR_CU_OUT, line + '\n', { flag: 'a' });
    for (const k of Object.keys(seen) as (keyof typeof MEASURED_CU)[]) expect(Math.max(...seen[k]), k).toBeLessThanOrEqual(CU_LIMIT[k]);
    expect(REGISTRY_PROGRAM_ADDRESS).toBe(c.programId);
  });
});
