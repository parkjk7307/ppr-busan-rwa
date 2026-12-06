import { describe, it, expect, vi } from 'vitest';
import {
  appendTransactionMessageInstructions,
  compileTransaction,
  createKeyPairSignerFromPrivateKeyBytes,
  createNoopSigner,
  createTransactionMessage,
  getAddressDecoder,
  getAddressEncoder,
  getCompiledTransactionMessageDecoder,
  getSolanaErrorFromJsonRpcError,
  getTransactionEncoder,
  SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  type Address,
  type Blockhash,
  type Transaction,
} from '@solana/kit';
import { getCreateRecordInstructionDataDecoder, getRegisterIssuerInstructionDataDecoder, getRevokeIssuerInstructionDataDecoder } from '@ppr/registry-client/v1';
import { nameHash, recordNonce } from '@ppr/core';
import { BlockhashExpiredError } from '@ppr/chain';
import { inspectTx } from '@ppr/relay/v1/inspect';
import { inspectTx as inspectTxV2 } from '@ppr/relay/relay';
import { BUMP_HEADROOM_CU, COMPUTE_BUDGET_PROGRAM_ADDRESS, CU_LIMIT, MEASURED_CU, PRIORITY_FEE_MICRO_LAMPORTS, RESEND_MS } from '../lib/compute-budget';
import type { WebAddresses } from '../lib/config';
import { COPY } from '../lib/copy';
import { testWalletFromBytes } from '../lib/test-wallet';
import type { WalletPort } from '../lib/wallet';
import { ApiError, RelayClient } from '../lib/api';
import { recordAddress } from '../lib/record-address';
import {
  assertOnlyHolderSigned,
  buildAndSendViaRelay,
  buildRecordTx,
  buildRegisterAssetTxV2,
  buildRegisterIssuerTx,
  buildRevokeIssuerTx,
  DirectSendError,
  failedSignatureOf,
  needsNewTransaction,
  sendDirect,
  sendViaRelay,
  WalletChangedTxError,
  WalletRejectedError,
  type BuiltTx,
  type TxStage,
} from '../lib/tx';

const addr = (n: number): Address => getAddressDecoder().decode(new Uint8Array(32).fill(n));
const bytesOf = (a: Address) => new Uint8Array(getAddressEncoder().encode(a));
const wire = (tx: Transaction) => new Uint8Array(getTransactionEncoder().encode(tx));

// 1판 화면 시험(M1·M2가 옮김): 1판 양식 셋을 schemas 칸에 직접 둠(2판 주소표 파일에는 없는 칸, D-M0-5)
const ADDRS: WebAddresses = {
  cluster: 'localnet', program: addr(7), authority: addr(8), attester: addr(2), credential: addr(1), schema: addr(11),
  schemas: [addr(11), addr(12), addr(13)], config: addr(9), feePayer: addr(5),
};
const PROGRAMS = { registry: ADDRS.program };

/** 가짜 getLatestBlockhash: 부를 때마다 다른 블록해시(n번째 → addr(100 + n)) */
function fakeRpc() {
  let n = 0;
  const rpc = {
    getLatestBlockhash: (cfg?: unknown) => ({
      send: async () => {
        n++;
        expect(cfg).toEqual({ commitment: 'confirmed' });
        return { value: { blockhash: addr(100 + n) as unknown as Blockhash, lastValidBlockHeight: 1_000n + BigInt(n) } };
      },
    }),
  };
  return { rpc, calls: () => n };
}

/** 시험 열쇠로 흉내 낸 지갑(solana-keygen 꼴 64바이트) */
async function testWallet(seedByte: number): Promise<WalletPort> {
  const seed = new Uint8Array(32).fill(seedByte);
  const s = await createKeyPairSignerFromPrivateKeyBytes(seed);
  const bytes = new Uint8Array(64);
  bytes.set(seed, 0);
  bytes.set(bytesOf(s.address), 32);
  return testWalletFromBytes(bytes);
}

describe('보유자 거래 만들기: 중계 서버의 inspectTx가 받는 모양(계획 "보유자 거래")', () => {
  it('buildRegisterAssetTxV2 → 보유자 서명 → 2판 inspectTx ok, kinds [registerAsset], signer = 보유자. 서명 전 납부자 자리는 비어 있음', async () => {
    const holder = await testWallet(21);
    const { rpc } = fakeRpc();
    const built = await buildRegisterAssetTxV2({ rpc, addresses: ADDRS }, {
      holder: holder.address, assetType: 1, idHash: new Uint8Array(32).fill(3),
    });
    expect(built.lastValidBlockHeight).toBe(1_001n);
    expect(built.transaction.signatures[ADDRS.feePayer]).toBeNull();
    expect(built.transaction.signatures[holder.address]).toBeNull();
    const msg = getCompiledTransactionMessageDecoder().decode(built.transaction.messageBytes);
    expect(msg.staticAccounts[0]).toBe(ADDRS.feePayer);
    expect(msg.instructions.length).toBe(3); // 연산 설정 둘(맨 앞) + 등록부 명령(Task C3)

    const signed = await holder.signTransaction(built.transaction);
    const r = inspectTxV2(wire(signed), ADDRS.feePayer, PROGRAMS);
    expect(r.ok, JSON.stringify(r, (_k, v) => (typeof v === "bigint" ? v.toString() : v))).toBe(true);
    if (!r.ok) return;
    expect(r.kinds).toEqual(['registerAsset']);
    expect(r.signer).toBe(holder.address);
    expect(r.signers).toEqual([holder.address]);
    expect(r.assets).toEqual([built.asset]);
  });

  it('buildRecordTx → inspectTx ok, kinds [createRecord], 기록 주소 = attestation, nonce = recordNonce(asset, item, version, period, 0, holder)', async () => {
    const holder = await testWallet(22);
    const { rpc } = fakeRpc();
    const asset = addr(60);
    const built = await buildRecordTx({ rpc, addresses: ADDRS }, {
      holder: holder.address, asset, item: 2, version: 0, period: 17, docHash: new Uint8Array(32).fill(9),
    });
    expect(built.nonce).toEqual(recordNonce(bytesOf(asset), 2, 0, 17, 0, bytesOf(holder.address)));
    const signed = await holder.signTransaction(built.transaction);
    const r = inspectTx(wire(signed), ADDRS.feePayer, PROGRAMS);
    expect(r.ok, JSON.stringify(r, (_k, v) => (typeof v === "bigint" ? v.toString() : v))).toBe(true);
    if (!r.ok) return;
    expect(r.kinds).toEqual(['createRecord']);
    expect(r.createRecordAttestations[0]).toBe(built.attestation);
    expect(r.signer).toBe(holder.address);
    expect(r.assets).toEqual([asset]);
  });

  it('buildRecordTx({ correction: 1, reason: 1 }) → 보유자 서명 → inspectTx ok. 기록 주소 = recordAddress(…, 1), 13번째 계정 = recordAddress(…, 0), 명령 자료의 정정 순번 1·사유 1(P4 Task 3)', async () => {
    const holder = await testWallet(24);
    const { rpc } = fakeRpc();
    const asset = addr(62);
    const base = { asset, holder: holder.address, item: 1, version: 0, period: 6 };
    const built = await buildRecordTx({ rpc, addresses: ADDRS }, { ...base, item: 1, docHash: new Uint8Array(32).fill(4), correction: 1, reason: 1 });
    expect(built.attestation).toBe(await recordAddress(ADDRS, { ...base, correction: 1 }));
    expect(built.nonce).toEqual(recordNonce(bytesOf(asset), 1, 0, 6, 1, bytesOf(holder.address)));
    const signed = await holder.signTransaction(built.transaction);
    const r = inspectTx(wire(signed), ADDRS.feePayer, PROGRAMS);
    expect(r.ok, JSON.stringify(r, (_k, v) => (typeof v === "bigint" ? v.toString() : v))).toBe(true);
    if (!r.ok) return;
    expect(r.kinds).toEqual(['createRecord']);
    expect(r.createRecordAttestations[0]).toBe(await recordAddress(ADDRS, { ...base, correction: 1 }));
    const msg = getCompiledTransactionMessageDecoder().decode(signed.messageBytes);
    const ix = msg.instructions.at(-1)!;
    expect(ix.accountIndices).toHaveLength(13);
    expect(msg.staticAccounts[ix.accountIndices![12]!]).toBe(await recordAddress(ADDRS, { ...base, correction: 0 }));
    const data = getCreateRecordInstructionDataDecoder().decode(ix.data!);
    expect([data.correction, data.reason]).toEqual([1, 1]);
  });

  it('correction 없이 부른 거래는 그대로(정정 0·사유 0, 13번째 계정은 앞 기록이 아님)', async () => {
    const holder = await testWallet(25);
    const { rpc } = fakeRpc();
    const asset = addr(63);
    const base = { asset, holder: holder.address, item: 1, version: 0, period: 6 };
    const built = await buildRecordTx({ rpc, addresses: ADDRS }, { ...base, item: 1, docHash: new Uint8Array(32).fill(4) });
    expect(built.attestation).toBe(await recordAddress(ADDRS, base));
    const signed = await holder.signTransaction(built.transaction);
    const r = inspectTx(wire(signed), ADDRS.feePayer, PROGRAMS);
    expect(r.ok, JSON.stringify(r, (_k, v) => (typeof v === "bigint" ? v.toString() : v))).toBe(true);
    const msg = getCompiledTransactionMessageDecoder().decode(signed.messageBytes);
    const ix = msg.instructions.at(-1)!;
    const data = getCreateRecordInstructionDataDecoder().decode(ix.data!);
    expect([data.correction, data.reason]).toEqual([0, 0]);
    expect(msg.staticAccounts[ix.accountIndices![12]!]).toBe(ADDRS.program);
  });

  it('정정 순번과 사유는 짝이 맞아야 만든다(정정 0이면 사유 0, 1 이상이면 사유 1~3). 아니면 RangeError', async () => {
    const { rpc } = fakeRpc();
    const base = { asset: addr(64), holder: addr(65), item: 1 as const, version: 0, period: 1, docHash: new Uint8Array(32) };
    await expect(buildRecordTx({ rpc, addresses: ADDRS }, { ...base, correction: 1 })).rejects.toBeInstanceOf(RangeError);
    await expect(buildRecordTx({ rpc, addresses: ADDRS }, { ...base, correction: 0, reason: 2 })).rejects.toBeInstanceOf(RangeError);
    await expect(buildRecordTx({ rpc, addresses: ADDRS }, { ...base, correction: 256, reason: 1 })).rejects.toBeInstanceOf(RangeError);
  });

  it('buildRegisterIssuerTx의 납부자는 admin이고 명령의 nameHash = nameHash(name)', async () => {
    const admin = addr(3);
    const signer = addr(44);
    const { rpc } = fakeRpc();
    const built = await buildRegisterIssuerTx({ rpc, addresses: ADDRS }, { admin, signer, name: '모의 보유자' });
    const msg = getCompiledTransactionMessageDecoder().decode(built.transaction.messageBytes);
    expect(msg.staticAccounts[0]).toBe(admin);
    expect(Object.keys(built.transaction.signatures)).toEqual([admin]);
    const ix = msg.instructions.at(-1)!;
    expect(msg.staticAccounts[ix.programAddressIndex]).toBe(ADDRS.program);
    const data = getRegisterIssuerInstructionDataDecoder().decode(ix.data!);
    expect(data.signer).toBe(signer);
    expect(new Uint8Array(data.nameHash)).toEqual(nameHash('모의 보유자'));
  });

  it('buildRevokeIssuerTx의 납부자는 admin이고 사유가 들어간다', async () => {
    const admin = addr(3);
    const { rpc } = fakeRpc();
    const built = await buildRevokeIssuerTx({ rpc, addresses: ADDRS }, { admin, signer: addr(44), reason: 2 });
    const msg = getCompiledTransactionMessageDecoder().decode(built.transaction.messageBytes);
    expect(msg.staticAccounts[0]).toBe(admin);
    expect(Object.keys(built.transaction.signatures)).toEqual([admin]);
    expect(getRevokeIssuerInstructionDataDecoder().decode(msg.instructions.at(-1)!.data!).reason).toBe(2);
  });
});

describe('assertOnlyHolderSigned: 지갑이 거래를 바꿔 돌려줌(Review Focus 1)', () => {
  async function setup() {
    const holder = await testWallet(23);
    const { rpc } = fakeRpc();
    const built = await buildRegisterAssetTxV2({ rpc, addresses: ADDRS }, {
      holder: holder.address, assetType: 1, idHash: new Uint8Array(32).fill(4),
    });
    return { holder, built };
  }

  it('메시지가 같고 보유자 서명만 → 통과', async () => {
    const { holder, built } = await setup();
    const signed = await holder.signTransaction(built.transaction);
    expect(() => assertOnlyHolderSigned(built.transaction, signed, holder.address)).not.toThrow();
  });

  it('명령을 하나 더한 메시지 → WalletChangedTxError', async () => {
    const { holder, built } = await setup();
    const feePayer = createNoopSigner(ADDRS.feePayer);
    const holderNoop = createNoopSigner(holder.address);
    // 원래 명령에 지갑이 넣을 법한 명령 하나(시스템 프로그램, 보유자가 서명)를 더해 다시 만든 거래
    const msg = getCompiledTransactionMessageDecoder().decode(built.transaction.messageBytes);
    const reg = msg.instructions.at(-1)!;
    const original = { programAddress: msg.staticAccounts[reg.programAddressIndex]!, accounts: reg.accountIndices!.map((i) => ({ address: msg.staticAccounts[i]!, role: 0 as const })), data: reg.data! };
    const extra = { programAddress: '11111111111111111111111111111111' as Address, accounts: [{ address: holder.address, role: 3 as const, signer: holderNoop }], data: new Uint8Array([2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]) };
    const changed = compileTransaction(pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayerSigner(feePayer, m),
      (m) => setTransactionMessageLifetimeUsingBlockhash({ blockhash: msg.lifetimeToken as Blockhash, lastValidBlockHeight: built.lastValidBlockHeight }, m),
      (m) => appendTransactionMessageInstructions([original, extra], m),
    ));
    const signedChanged = await holder.signTransaction(changed);
    expect(() => assertOnlyHolderSigned(built.transaction, signedChanged, holder.address)).toThrow(WalletChangedTxError);
  });

  it('납부자 서명이 채워짐 → WalletChangedTxError', async () => {
    const { holder, built } = await setup();
    const signed = await holder.signTransaction(built.transaction);
    const filled: Transaction = { ...signed, signatures: { ...signed.signatures, [ADDRS.feePayer]: new Uint8Array(64).fill(1) as never } };
    expect(() => assertOnlyHolderSigned(built.transaction, filled, holder.address)).toThrow(WalletChangedTxError);
  });

  it('보유자 서명이 없음 → WalletChangedTxError', async () => {
    const { holder, built } = await setup();
    expect(() => assertOnlyHolderSigned(built.transaction, built.transaction, holder.address)).toThrow(WalletChangedTxError);
  });

  it('서명 자리가 하나 더 생김 → WalletChangedTxError', async () => {
    const { holder, built } = await setup();
    const signed = await holder.signTransaction(built.transaction);
    const extra: Transaction = { ...signed, signatures: { ...signed.signatures, [addr(99)]: null } };
    expect(() => assertOnlyHolderSigned(built.transaction, extra, holder.address)).toThrow(WalletChangedTxError);
  });
});

/** 가짜 중계 서버: POST /api/relay에 차례로 답함 */
function fakeRelay(answers: ({ status: number; body: unknown })[]) {
  const bodies: unknown[] = [];
  const fetchImpl = vi.fn(async (url: string | URL, init?: RequestInit) => {
    expect(String(url)).toBe('http://relay.test/api/relay');
    bodies.push(JSON.parse(String(init?.body)));
    const a = answers.shift() ?? { status: 500, body: { code: 'INTERNAL' } };
    return new Response(JSON.stringify(a.body), { status: a.status, headers: { 'content-type': 'application/json' } });
  });
  return { fetchImpl, bodies };
}

describe('sendViaRelay: 세 단계와 실패(계획의 공통 규칙 "화면 규칙")', () => {
  async function setup() {
    const holder = await testWallet(24);
    const { rpc } = fakeRpc();
    const built = await buildRegisterAssetTxV2({ rpc, addresses: ADDRS }, {
      holder: holder.address, assetType: 1, idHash: new Uint8Array(32).fill(5),
    });
    const stages: [TxStage, string | undefined][] = [];
    const onStage = (s: TxStage, text?: string) => stages.push([s, text]);
    return { holder, built, stages, onStage };
  }

  it('awaitingSignature → sent → confirmed. 본문의 tx는 보유자가 서명한 base64 wire', async () => {
    const { holder, built, stages, onStage } = await setup();
    const { fetchImpl, bodies } = fakeRelay([{ status: 200, body: { signature: 'SIG1' } }]);
    const client = new RelayClient('http://relay.test', () => holder, fetchImpl as typeof fetch);
    expect(await sendViaRelay(client, holder, built, onStage)).toEqual({ signature: 'SIG1' });
    expect(stages.map((s) => s[0])).toEqual(['awaitingSignature', 'sent', 'confirmed']);
    const r = inspectTxV2((bodies[0] as { tx: string }).tx, ADDRS.feePayer, PROGRAMS);
    expect(r.ok).toBe(true);
  });

  it('지갑이 거절하면 failed + walletRejected, 서버를 부르지 않는다', async () => {
    const { holder, built, stages, onStage } = await setup();
    const rejecting: WalletPort = { ...holder, signTransaction: async () => { throw new Error('User rejected the request.'); } };
    const { fetchImpl } = fakeRelay([]);
    const client = new RelayClient('http://relay.test', () => rejecting, fetchImpl as typeof fetch);
    await expect(sendViaRelay(client, rejecting, built, onStage)).rejects.toBeInstanceOf(WalletRejectedError);
    expect(stages).toEqual([['awaitingSignature', undefined], ['failed', COPY.errors.walletRejected]]);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('지갑이 바뀐 거래를 돌려주면 서버를 부르지 않고 failed + walletChangedTx(PF-5)', async () => {
    const { holder, built, stages, onStage } = await setup();
    const changing: WalletPort = {
      ...holder,
      signTransaction: async (tx) => {
        const s = await holder.signTransaction(tx);
        return { ...s, signatures: { ...s.signatures, [ADDRS.feePayer]: new Uint8Array(64).fill(7) as never } };
      },
    };
    const { fetchImpl } = fakeRelay([]);
    const client = new RelayClient('http://relay.test', () => changing, fetchImpl as typeof fetch);
    await expect(sendViaRelay(client, changing, built, onStage)).rejects.toBeInstanceOf(WalletChangedTxError);
    expect(stages).toEqual([['awaitingSignature', undefined], ['failed', COPY.errors.walletChangedTx]]);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('서버가 BLOCKHASH_EXPIRED면 failed + 그 글', async () => {
    const { holder, built, stages, onStage } = await setup();
    const { fetchImpl } = fakeRelay([{ status: 422, body: { code: 'BLOCKHASH_EXPIRED', message: 'x' } }]);
    const client = new RelayClient('http://relay.test', () => holder, fetchImpl as typeof fetch);
    const err = await sendViaRelay(client, holder, built, onStage).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(needsNewTransaction(err)).toBe(true);
    expect(stages.map((s) => s[0])).toEqual(['awaitingSignature', 'sent', 'failed']);
    expect(stages.at(-1)![1]).toBe(COPY.errors.BLOCKHASH_EXPIRED);
  });

  it('서버가 NOT_CONFIRMED + 거래 번호면 failed의 셋째 값으로 전체 거래 번호를 넘김(화면이 복사·탐색기로 보임, M-2)', async () => {
    const { holder, built } = await setup();
    const SIG = '5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKdiSZkQUW';
    const { fetchImpl } = fakeRelay([{ status: 504, body: { code: 'NOT_CONFIRMED', message: 'x', detail: { signature: SIG } } }]);
    const client = new RelayClient('http://relay.test', () => holder, fetchImpl as typeof fetch);
    const stages: [TxStage, string | undefined, string | undefined][] = [];
    const err = await sendViaRelay(client, holder, built, (s, t, sig) => stages.push([s, t, sig])).catch((e: unknown) => e);
    expect(failedSignatureOf(err)).toBe(SIG);
    expect(stages.at(-1)![0]).toBe('failed');
    expect(stages.at(-1)![2]).toBe(SIG);
    // 거래 번호가 없는 실패에는 넘기지 않음
    expect(failedSignatureOf(new ApiError('CHAIN_REJECTED', 422))).toBeUndefined();
  });

  it('CHAIN_REJECTED의 등록부 오류 번호는 그 번호의 글', async () => {
    const { holder, built, stages, onStage } = await setup();
    const { fetchImpl } = fakeRelay([{ status: 422, body: { code: 'CHAIN_REJECTED', message: 'x', detail: { code: 6013 } } }]);
    const client = new RelayClient('http://relay.test', () => holder, fetchImpl as typeof fetch);
    await expect(sendViaRelay(client, holder, built, onStage)).rejects.toBeInstanceOf(ApiError);
    expect(stages.at(-1)).toEqual(['failed', COPY.errors.chain[6013]]);
  });

  it('BLOCKHASH_EXPIRED 뒤 다시 누르면 거래를 새로 만든다(새 블록해시, PF-14)', async () => {
    const holder = await testWallet(25);
    const { rpc, calls } = fakeRpc();
    const { fetchImpl, bodies } = fakeRelay([
      { status: 422, body: { code: 'BLOCKHASH_EXPIRED', message: 'x' } },
      { status: 200, body: { signature: 'SIG2' } },
    ]);
    const client = new RelayClient('http://relay.test', () => holder, fetchImpl as typeof fetch);
    const build = () => buildRecordTx({ rpc, addresses: ADDRS }, { holder: holder.address, asset: addr(61), item: 1, version: 0, period: 3, docHash: new Uint8Array(32) });
    const stages: TxStage[] = [];
    const first = await buildAndSendViaRelay(client, holder, build, (s) => stages.push(s)).catch((e: unknown) => e);
    expect(needsNewTransaction(first)).toBe(true);
    const second = await buildAndSendViaRelay(client, holder, build, (s) => stages.push(s));
    expect(second.signature).toBe('SIG2');
    expect(calls()).toBe(2);
    expect(bodies.length).toBe(2);
    const [b1, b2] = bodies as { tx: string }[];
    const r1 = inspectTx(b1!.tx, ADDRS.feePayer, PROGRAMS);
    const r2 = inspectTx(b2!.tx, ADDRS.feePayer, PROGRAMS);
    if (!r1.ok || !r2.ok) throw new Error('inspect');
    const life = (t: Transaction) => getCompiledTransactionMessageDecoder().decode(t.messageBytes).lifetimeToken;
    expect(life(r1.transaction)).not.toBe(life(r2.transaction));
    // 같은 기록 주소(같은 고유 번호)라 두 번 올라가지 않음
    expect(r1.createRecordAttestations).toEqual(r2.createRecordAttestations);
    expect(second.built.attestation).toBe(r2.createRecordAttestations[0]);
    expect(stages).toEqual(['awaitingSignature', 'sent', 'failed', 'awaitingSignature', 'sent', 'confirmed']);
  });
});

describe('sendDirect: 운영자 거래를 체인에 직접 보냄(S-05)', () => {
  function fakeSendRpc(opts: { sendError?: unknown; status?: { err: unknown; confirmationStatus: string } } = {}) {
    const sent: string[] = [];
    const rpc = {
      sendTransaction: (w: string, cfg: unknown) => ({
        send: async () => {
          expect(cfg).toEqual({ encoding: 'base64', preflightCommitment: 'confirmed' });
          if (opts.sendError) throw opts.sendError;
          sent.push(w);
          return 'sig';
        },
      }),
      getSignatureStatuses: () => ({ send: async () => ({ value: [opts.status ?? { err: null, confirmationStatus: 'confirmed' }] }) }),
      getBlockHeight: () => ({ send: async () => 1n }),
    };
    return { rpc, sent };
  }

  it('awaitingSignature → sent → confirmed, 운영자 서명만 채운 거래를 보냄', async () => {
    const admin = await testWallet(26);
    const { rpc: bh } = fakeRpc();
    const built = await buildRegisterIssuerTx({ rpc: bh, addresses: ADDRS }, { admin: admin.address, signer: addr(45), name: 'n' });
    const { rpc, sent } = fakeSendRpc();
    const stages: TxStage[] = [];
    const r = await sendDirect(rpc as never, admin, built, (s) => stages.push(s));
    expect(stages).toEqual(['awaitingSignature', 'sent', 'confirmed']);
    expect(sent.length).toBe(1);
    expect(typeof r.signature).toBe('string');
  });

  it('체인이 등록부 오류 번호로 거부하면 failed + 그 번호의 글', async () => {
    const admin = await testWallet(27);
    const { rpc: bh } = fakeRpc();
    const built = await buildRevokeIssuerTx({ rpc: bh, addresses: ADDRS }, { admin: admin.address, signer: addr(45), reason: 1 });
    const { rpc } = fakeSendRpc({ status: { err: { InstructionError: [0, { Custom: 6001 }] }, confirmationStatus: 'confirmed' } });
    const stages: [TxStage, string | undefined][] = [];
    await expect(sendDirect(rpc as never, admin, built, (s, t) => stages.push([s, t]))).rejects.toThrow();
    expect(stages.at(-1)).toEqual(['failed', COPY.errors.chain[6001]]);
  });

  const preflight = (err: unknown) => getSolanaErrorFromJsonRpcError({
    code: SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE, message: 'Transaction simulation failed',
    data: { err, logs: [], accounts: null, unitsConsumed: 0n },
  });
  async function revokeBuilt(n: number) {
    const admin = await testWallet(n);
    const { rpc: bh } = fakeRpc();
    const built = await buildRevokeIssuerTx({ rpc: bh, addresses: ADDRS }, { admin: admin.address, signer: addr(45), reason: 1 });
    return { admin, built };
  }

  it('확정을 기다리다 블록해시 수명이 지나면(BlockhashExpiredError) 블록해시 만료: 새 거래로 다시 서명(M-5, T3-d)', async () => {
    const { admin, built } = await revokeBuilt(29);
    const { rpc } = fakeSendRpc();
    // 상태가 끝까지 없고 블록 높이가 한도를 넘음
    const expiring = {
      ...rpc,
      getSignatureStatuses: () => ({ send: async () => ({ value: [null] }) }),
      getBlockHeight: () => ({ send: async () => built.lastValidBlockHeight + 1n }),
    };
    const stages: [TxStage, string | undefined][] = [];
    const err = await sendDirect(expiring as never, admin, built, (s, t) => stages.push([s, t])).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DirectSendError);
    expect((err as DirectSendError).reason).toBe('blockhashExpired');
    expect((err as DirectSendError).cause).toBeInstanceOf(BlockhashExpiredError);
    expect(needsNewTransaction(err)).toBe(true);
    expect(stages.at(-1)).toEqual(['failed', COPY.errors.BLOCKHASH_EXPIRED]);
  });

  it('수명이 지났어도 상태가 maxMs까지 processed면 블록해시 만료가 아님: notConfirmed + 거래 번호, 다시 서명시키지 않음(Task 4 리뷰·최종 검토 CR-2)', async () => {
    const { admin, built } = await revokeBuilt(36);
    const { rpc } = fakeSendRpc();
    const late = {
      ...rpc,
      getSignatureStatuses: () => ({ send: async () => ({ value: [{ err: null, confirmationStatus: 'processed' }] }) }),
      getBlockHeight: () => ({ send: async () => built.lastValidBlockHeight + 1n }),
    };
    const err = await sendDirect(late as never, admin, built, () => {}, { pollMs: 1, maxMs: 20 }).catch((e: unknown) => e);
    expect((err as DirectSendError).reason).toBe('notConfirmed');
    expect(needsNewTransaction(err)).toBe(false);
  });

  it('최종 검토 CR-2: 수명이 지난 뒤 processed였다가 confirmed가 되면 확정(바로 notConfirmed로 끝내지 않음)', async () => {
    const { admin, built } = await revokeBuilt(37);
    const { rpc } = fakeSendRpc();
    let n = 0;
    const late = {
      ...rpc,
      getSignatureStatuses: () => ({ send: async () => ({ value: [{ err: null, confirmationStatus: ++n < 4 ? 'processed' : 'confirmed' }] }) }),
      getBlockHeight: () => ({ send: async () => built.lastValidBlockHeight + 1n }),
    };
    const stages: TxStage[] = [];
    await expect(sendDirect(late as never, admin, built, (s) => stages.push(s), { pollMs: 1, maxMs: 5_000 })).resolves.toHaveProperty('signature');
    expect(stages.at(-1)).toBe('confirmed');
  });

  it('사전 시뮬레이션이 등록부 오류 번호로 거부하면 chainRejected + 그 번호의 글(아무것도 나가지 않음)', async () => {
    const { admin, built } = await revokeBuilt(30);
    const { rpc } = fakeSendRpc({ sendError: preflight({ InstructionError: [0, { Custom: 6001 }] }) });
    const stages: [TxStage, string | undefined][] = [];
    const err = await sendDirect(rpc as never, admin, built, (s, t) => stages.push([s, t])).catch((e: unknown) => e);
    expect((err as DirectSendError).reason).toBe('chainRejected');
    expect(stages.at(-1)).toEqual(['failed', COPY.errors.chain[6001]]);
    // 번호 없는 시뮬레이션 실패도 chainRejected(일반 글)
    const { rpc: rpc2 } = fakeSendRpc({ sendError: preflight('AccountNotFound') });
    const e2 = await sendDirect(rpc2 as never, admin, built, () => {}).catch((e: unknown) => e);
    expect((e2 as DirectSendError).reason).toBe('chainRejected');
    expect((e2 as DirectSendError).userText).toBe(COPY.errors.CHAIN_REJECTED);
  });

  it('사전 시뮬레이션의 BlockhashNotFound는 블록해시 만료', async () => {
    const { admin, built } = await revokeBuilt(31);
    const { rpc } = fakeSendRpc({ sendError: preflight('BlockhashNotFound') });
    const err = await sendDirect(rpc as never, admin, built, () => {}).catch((e: unknown) => e);
    expect((err as DirectSendError).reason).toBe('blockhashExpired');
    expect(needsNewTransaction(err)).toBe(true);
  });

  it('알 수 없는 보내기 실패(429, 시간 초과, 접속 끊김)는 "아무것도 올라가지 않았다"고 말하지 않고 notConfirmed + 전체 거래 번호(M-5, M-2)', async () => {
    const { admin, built } = await revokeBuilt(32);
    const failures: unknown[] = [
      new Error('HTTP error (429): Too Many Requests'),
      new Error('The operation was aborted due to timeout'),
      new TypeError('fetch failed'),
    ];
    for (const sendError of failures) {
      const { rpc } = fakeSendRpc({ sendError });
      const stages: [TxStage, string | undefined, string | undefined][] = [];
      const err = await sendDirect(rpc as never, admin, built, (s, t, sig) => stages.push([s, t, sig])).catch((e: unknown) => e);
      const label = String((sendError as Error).message);
      expect((err as DirectSendError).reason, label).toBe('notConfirmed');
      expect(needsNewTransaction(err), label).toBe(false);
      const [stage, text, sig] = stages.at(-1)!;
      expect(stage, label).toBe('failed');
      expect(text, label).not.toContain('아무것도 남지 않았');
      expect(text, label).not.toBe(COPY.errors.CHAIN_REJECTED);
      // 화면이 복사·탐색기로 보일 전체 거래 번호
      expect(sig, label).toBe((err as DirectSendError).signature);
      expect(failedSignatureOf(err), label).toBe((err as DirectSendError).signature);
      expect(sig!.length, label).toBeGreaterThan(80);
    }
  });

  it('지갑이 거절하면 보내지 않는다', async () => {
    const admin = await testWallet(28);
    const { rpc: bh } = fakeRpc();
    const built: BuiltTx = await buildRevokeIssuerTx({ rpc: bh, addresses: ADDRS }, { admin: admin.address, signer: addr(45), reason: 1 });
    const { rpc, sent } = fakeSendRpc();
    const rejecting: WalletPort = { ...admin, signTransaction: async () => { throw new Error('no'); } };
    const stages: [TxStage, string | undefined][] = [];
    await expect(sendDirect(rpc as never, rejecting, built, (s, t) => stages.push([s, t]))).rejects.toBeInstanceOf(WalletRejectedError);
    expect(stages.at(-1)).toEqual(['failed', COPY.errors.walletRejected]);
    expect(sent).toEqual([]);
  });
});

describe('연산 설정과 다시 보내기(Task C3, 설계서 5.6절)', () => {
  /** 컴파일된 거래의 명령: 프로그램 주소와 자료 */
  const ixsOf = (t: Transaction) => {
    const m = getCompiledTransactionMessageDecoder().decode(t.messageBytes);
    return m.instructions.map((ix) => ({ program: m.staticAccounts[ix.programAddressIndex]!, data: new Uint8Array(ix.data ?? []), accounts: ix.accountIndices ?? [] }));
  };
  const u32 = (d: Uint8Array) => new DataView(d.buffer, d.byteOffset).getUint32(1, true);
  const u64 = (d: Uint8Array) => new DataView(d.buffer, d.byteOffset).getBigUint64(1, true);

  it('한도 = 측정 CU × 1.5 올림 + 주소 계산 여유 40,000(2판 M2: register_asset이 시험용 체인에서 21,157 CU, 개발망 seed에서도 옛 한도 18,240을 넘음), 중계 서버의 상한(200,000) 안, 우선 수수료는 상수(상한 1,000 안)', () => {
    expect(BUMP_HEADROOM_CU).toBe(40_000);
    for (const [k, v] of Object.entries(MEASURED_CU)) {
      expect(CU_LIMIT[k as keyof typeof CU_LIMIT], k).toBe(Math.ceil(v * 1.5) + BUMP_HEADROOM_CU);
      expect(CU_LIMIT[k as keyof typeof CU_LIMIT], k).toBeLessThanOrEqual(200_000);
    }
    expect(PRIORITY_FEE_MICRO_LAMPORTS).toBeGreaterThan(0n);
    expect(PRIORITY_FEE_MICRO_LAMPORTS).toBeLessThanOrEqual(1_000n);
  });

  it('tx: ComputeBudget 두 명령이 맨 앞(SetComputeUnitLimit → SetComputeUnitPrice), 그다음 등록부 명령 하나', async () => {
    const { rpc } = fakeRpc();
    const cases: [BuiltTx, number][] = [
      [await buildRegisterAssetTxV2({ rpc, addresses: ADDRS }, { holder: addr(21), assetType: 1, idHash: new Uint8Array(32).fill(3) }), CU_LIMIT.registerAsset],
      [await buildRecordTx({ rpc, addresses: ADDRS }, { holder: addr(21), asset: addr(61), item: 1, version: 0, period: 0, docHash: new Uint8Array(32) }), CU_LIMIT.createRecord],
      [await buildRegisterIssuerTx({ rpc, addresses: ADDRS }, { admin: addr(3), signer: addr(44), name: 'n' }), CU_LIMIT.registerIssuer],
      [await buildRevokeIssuerTx({ rpc, addresses: ADDRS }, { admin: addr(3), signer: addr(44), reason: 1 }), CU_LIMIT.revokeIssuer],
    ];
    for (const [built, limit] of cases) {
      const ixs = ixsOf(built.transaction);
      expect(ixs).toHaveLength(3);
      expect(ixs[0]!.program).toBe(COMPUTE_BUDGET_PROGRAM_ADDRESS);
      expect(ixs[0]!.data[0]).toBe(2);
      expect(ixs[0]!.data.length).toBe(5);
      expect(u32(ixs[0]!.data)).toBe(limit);
      expect(ixs[0]!.accounts).toEqual([]);
      expect(ixs[1]!.program).toBe(COMPUTE_BUDGET_PROGRAM_ADDRESS);
      expect(ixs[1]!.data[0]).toBe(3);
      expect(ixs[1]!.data.length).toBe(9);
      expect(u64(ixs[1]!.data)).toBe(PRIORITY_FEE_MICRO_LAMPORTS);
      expect(ixs[2]!.program).toBe(ADDRS.program);
    }
  });

  it('확정 전 같은 바이트로 다시 보냄(다시 서명하지 않음): 확정이 늦으면 같은 글자를 여러 번 보내고 지갑 서명은 한 번, 확정 뒤에는 멈춤', async () => {
    const admin = await testWallet(41);
    const signSpy = vi.spyOn(admin, 'signTransaction');
    const { rpc: bh } = fakeRpc();
    const built = await buildRevokeIssuerTx({ rpc: bh, addresses: ADDRS }, { admin: admin.address, signer: addr(45), reason: 1 });
    const sent: string[] = [];
    let polls = 0;
    const rpc = {
      sendTransaction: (w: string) => ({ send: async () => { sent.push(w); return 'sig'; } }),
      getSignatureStatuses: () => ({ send: async () => ({ value: [++polls < 6 ? null : { err: null, confirmationStatus: 'confirmed' }] }) }),
      getBlockHeight: () => ({ send: async () => 1n }),
    };
    const stages: TxStage[] = [];
    await sendDirect(rpc as never, admin, built, (s) => stages.push(s), { pollMs: 10, maxMs: 5_000 }, 5);
    expect(stages).toEqual(['awaitingSignature', 'sent', 'confirmed']);
    expect(signSpy).toHaveBeenCalledTimes(1);
    expect(sent.length).toBeGreaterThan(1);
    expect(new Set(sent).size).toBe(1);
    const after = sent.length;
    await new Promise((r) => setTimeout(r, 30));
    expect(sent.length).toBe(after);
    expect(RESEND_MS).toBe(2_000);
  });
});
