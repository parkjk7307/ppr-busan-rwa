/**
 * API-01 거래 검사 inspectTx(순수 함수) 단위 시험. Review Focus 3: 위험한 거래는 모두 거부.
 * 체인에 닿지 않는다. 거래는 kit과 생성된 등록부 클라이언트(2판, Task C3)로 만들고 보유자만 서명한다(서버 서명 자리는 비움).
 * 2판에서 받는 등록부 명령은 create_record·register_asset 둘. 1판 change_commitment(구분값)는 PROGRAM_NOT_ALLOWED.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import {
  appendTransactionMessageInstructions,
  createNoopSigner,
  createTransactionMessage,
  generateKeyPairSigner,
  getCompiledTransactionMessageEncoder,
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
  signBytes,
} from '@solana/kit';
import {
  REGISTRY_PROGRAM_ADDRESS,
  getAcceptAdminInstruction,
  getCreateRecordInstruction,
  getInitConfigInstruction,
  getLinkAssetInstruction,
  getProposeAdminInstruction,
  getRegisterAssetInstruction,
  getRegisterIssuerInstruction,
  getRevokeIssuerInstruction,
  getSetSchemaInstruction,
} from '@ppr/registry-client';
import { CHANGE_COMMITMENT_DISCRIMINATOR, getChangeCommitmentInstruction } from '@ppr/registry-client/v1';
import { getSolanaErrorFromJsonRpcError, SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE } from '@solana/kit';
import { COMPUTE_BUDGET_PROGRAM_ADDRESS, customCode, inspectTx, isBlockhashExpired, preflightFailure, verifyNonServerSignatures } from '../src/relay';

const SAS = '22zoJMtdu4tQc2PzL74ZUT7FrwgB1Udec8DdW4yw4BdG' as Address;
const SYSTEM = '11111111111111111111111111111111' as Address;
const BLOCKHASH = { blockhash: '11111111111111111111111111111111' as Blockhash, lastValidBlockHeight: 100n };

let server: KeyPairSigner;
let serverNoop: TransactionSigner;
let holder: KeyPairSigner;
let other: KeyPairSigner;
const rnd = async () => (await generateKeyPairSigner()).address;
const programs = { registry: REGISTRY_PROGRAM_ADDRESS };

beforeAll(async () => {
  server = await generateKeyPairSigner();
  serverNoop = createNoopSigner(server.address);
  holder = await generateKeyPairSigner();
  other = await generateKeyPairSigner();
});

/** 보유자만 서명한 거래의 바이트(서버 서명 자리는 0) */
async function wire(ixs: Instruction[], opts: { feePayer?: TransactionSigner; version?: 0 | 'legacy' } = {}): Promise<Uint8Array> {
  const msg = pipe(
    createTransactionMessage({ version: (opts.version ?? 0) as 0 }), // 타입만 0으로(실제 값은 legacy일 수 있음)
    (m) => setTransactionMessageFeePayerSigner(opts.feePayer ?? serverNoop, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(BLOCKHASH, m),
    (m) => appendTransactionMessageInstructions(ixs, m),
  );
  const tx = await partiallySignTransactionMessageWithSigners(msg);
  return new Uint8Array(getTransactionEncoder().encode(tx));
}
const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64');

type RecArgs = { payer?: TransactionSigner; docCounter?: Address; previousAttestation?: Address; holder?: TransactionSigner; asset?: Address; attestation?: Address };
async function createRecordIx(a: RecArgs = {}): Promise<Instruction> {
  return getCreateRecordInstruction({
    holder: a.holder ?? holder, payer: a.payer ?? serverNoop, config: await rnd(), issuer: await rnd(), asset: a.asset ?? (await rnd()),
    docCounter: a.docCounter ?? (await rnd()), attester: await rnd(), credential: await rnd(), schema: await rnd(), attestation: a.attestation ?? (await rnd()),
    sasProgram: SAS, previousAttestation: a.previousAttestation, docType: 1, seq: 0, correction: 0, docHash: new Uint8Array(32), reason: 0,
  });
}
type AssetArgs = { payer?: TransactionSigner; holder?: TransactionSigner; issuer?: Address; asset?: Address };
async function registerAssetIx(a: AssetArgs | TransactionSigner = {}): Promise<Instruction> {
  const o: AssetArgs = 'address' in a ? { payer: a } : a;
  return getRegisterAssetInstruction({
    holder: o.holder ?? holder, payer: o.payer ?? serverNoop, issuer: o.issuer ?? (await rnd()), asset: o.asset ?? (await rnd()), assetType: 1, idHash: new Uint8Array(32).fill(1),
  });
}
/** 1판의 change_commitment(구분값이 2판에 없는 명령) */
async function changeCommitmentV1Ix(h: TransactionSigner = holder): Promise<Instruction> {
  return getChangeCommitmentInstruction({ holder: h, asset: await rnd(), items: [{ code: 1, periodSec: 120 }] }, { programAddress: REGISTRY_PROGRAM_ADDRESS });
}
/** ComputeBudget: SetComputeUnitLimit(2, u32), SetComputeUnitPrice(3, u64), RequestHeapFrame(1, u32) */
function cuIx(kind: 1 | 2 | 3, value: number | bigint): Instruction {
  const data = new Uint8Array(kind === 3 ? 9 : 5);
  data[0] = kind;
  const dv = new DataView(data.buffer);
  if (kind === 3) dv.setBigUint64(1, BigInt(value), true);
  else dv.setUint32(1, Number(value), true);
  return { programAddress: COMPUTE_BUDGET_PROGRAM_ADDRESS, data } as Instruction;
}
function transferIx(from: TransactionSigner, to: Address, amount: bigint): Instruction {
  const data = new Uint8Array(12);
  new DataView(data.buffer).setUint32(0, 2, true);
  new DataView(data.buffer).setBigUint64(4, amount, true);
  return { programAddress: SYSTEM, accounts: [{ address: from.address, role: 3, signer: from } as never, { address: to, role: 1 } as never], data } as Instruction;
}

const inspect = (bytes: Uint8Array | string) => inspectTx(bytes, server.address, programs);
const codeOf = (r: ReturnType<typeof inspectTx>) => (r.ok ? 'OK' : r.code);

describe('inspectTx: 받는 거래', () => {
  it('relay.inspect: 2판 create_record 허용(보유자 서명, 서버 = 납부자 + payer 자리). 기록 주소는 계정 9, 자산은 계정 4', async () => {
    const asset = await rnd(), attestation = await rnd();
    const r = inspect(await wire([await createRecordIx({ asset, attestation })]));
    expect(r).toMatchObject({ ok: true, signer: holder.address });
    if (r.ok) {
      expect(r.kinds).toEqual(['createRecord']);
      expect(r.createRecordAttestations).toEqual([attestation]);
      expect(r.assets).toEqual([asset]);
    }
  });
  it('정상 register_asset(2판: holder, payer, issuer, asset, system). 자산은 계정 3', async () => {
    const asset = await rnd();
    expect(inspect(await wire([await registerAssetIx({ asset })]))).toMatchObject({ ok: true, signer: holder.address, kinds: ['registerAsset'], assets: [asset] });
  });
  it('relay.inspect: change_commitment(1판 판별자) 거부 → PROGRAM_NOT_ALLOWED', async () => {
    expect(Array.from(CHANGE_COMMITMENT_DISCRIMINATOR)).toHaveLength(8);
    const r = inspect(await wire([await changeCommitmentV1Ix()]));
    expect(r).toMatchObject({ ok: false, code: 'PROGRAM_NOT_ALLOWED' });
  });
  it('1판 모양의 register_asset(계정 넷)은 2판 계정 수와 달라 BAD_TX', async () => {
    const v1 = { programAddress: REGISTRY_PROGRAM_ADDRESS, accounts: (await registerAssetIx()).accounts!.slice(0, 4), data: (await registerAssetIx()).data } as Instruction;
    expect(codeOf(inspect(await wire([v1])))).toBe('BAD_TX');
  });
  it('연산 한도 200,000과 연산 가격 1,000은 받음, 옛 형식(legacy) 거래도 받음, base64 글자도 받음', async () => {
    const ixs = [cuIx(2, 200_000), cuIx(3, 1_000), await createRecordIx()];
    expect(codeOf(inspect(await wire(ixs)))).toBe('OK');
    expect(codeOf(inspect(await wire(ixs, { version: 'legacy' })))).toBe('OK');
    expect(codeOf(inspect(b64(await wire(ixs))))).toBe('OK');
  });
  it('payer 자리에 서버가 아닌 보유자가 직접 내도 받음(서버 열쇠가 쓰이지 않음)', async () => {
    expect(codeOf(inspect(await wire([await registerAssetIx(holder)])))).toBe('OK');
  });
  it('명령 5개는 받음', async () => {
    const ixs = [cuIx(2, 100_000), cuIx(3, 0), await createRecordIx(), await createRecordIx(), await registerAssetIx()];
    expect(codeOf(inspect(await wire(ixs)))).toBe('OK');
  });
});

describe('inspectTx: PAYER_MISMATCH', () => {
  it('납부자가 서버가 아님', async () => {
    expect(codeOf(inspect(await wire([await createRecordIx({ payer: holder })], { feePayer: holder })))).toBe('PAYER_MISMATCH');
  });
});

describe('inspectTx: PROGRAM_NOT_ALLOWED', () => {
  it('System 송금(보유자 → 다른 곳)', async () => {
    expect(codeOf(inspect(await wire([transferIx(holder, other.address, 1n)])))).toBe('PROGRAM_NOT_ALLOWED');
  });
  it('System 송금(서버 → 다른 곳)', async () => {
    expect(codeOf(inspect(await wire([await createRecordIx(), transferIx(serverNoop, other.address, 1_000_000n)])))).toBe('PROGRAM_NOT_ALLOWED');
  });
  it('SAS 직접 호출', async () => {
    const ix = { programAddress: SAS, accounts: [{ address: holder.address, role: 2, signer: holder } as never], data: new Uint8Array([6, 0, 0]) } as Instruction;
    expect(codeOf(inspect(await wire([ix])))).toBe('PROGRAM_NOT_ALLOWED');
  });
  it('등록부의 관리 명령 init_config, register_issuer, revoke_issuer, propose_admin, accept_admin, set_schema, link_asset', async () => {
    const init = getInitConfigInstruction({ admin: holder, payer: serverNoop, config: await rnd(), programData: await rnd(), credential: await rnd(), schema: SYSTEM });
    const reg = getRegisterIssuerInstruction({ admin: holder, payer: serverNoop, config: await rnd(), issuer: await rnd(), signer: other.address, nameHash: new Uint8Array(32) });
    const rev = getRevokeIssuerInstruction({ admin: holder, config: await rnd(), issuer: await rnd(), reason: 1 });
    const prop = getProposeAdminInstruction({ admin: holder, config: await rnd(), newAdmin: other.address });
    const acc = getAcceptAdminInstruction({ newAdmin: holder, config: await rnd() });
    const set = getSetSchemaInstruction({ admin: holder, config: await rnd(), schemaAccount: await rnd(), schema: await rnd() });
    const link = getLinkAssetInstruction({ admin: holder, payer: serverNoop, config: await rnd(), oldAsset: await rnd(), newAsset: await rnd(), newHolder: holder, newIssuer: await rnd(), link: await rnd() });
    for (const ix of [init, reg, rev, prop, acc, set, link]) expect(codeOf(inspect(await wire([ix])))).toBe('PROGRAM_NOT_ALLOWED');
  });
  it('등록부의 모르는 명령(구분값이 다름)', async () => {
    const ix = { programAddress: REGISTRY_PROGRAM_ADDRESS, accounts: [{ address: holder.address, role: 2, signer: holder } as never], data: new Uint8Array(8).fill(9) } as Instruction;
    expect(codeOf(inspect(await wire([ix])))).toBe('PROGRAM_NOT_ALLOWED');
  });
  it('받지 않는 연산 설정: 연산 가격 2,000, 연산 한도 300,000, 그 밖의 ComputeBudget 명령(힙 요청)', async () => {
    expect(codeOf(inspect(await wire([cuIx(3, 2_000), await createRecordIx()])))).toBe('PROGRAM_NOT_ALLOWED');
    expect(codeOf(inspect(await wire([cuIx(2, 300_000), await createRecordIx()])))).toBe('PROGRAM_NOT_ALLOWED');
    expect(codeOf(inspect(await wire([cuIx(1, 64 * 1024), await createRecordIx()])))).toBe('PROGRAM_NOT_ALLOWED');
  });
  it('연산 가격이 u64 끝값이어도 거부(큰 수)', async () => {
    expect(codeOf(inspect(await wire([cuIx(3, 2n ** 64n - 1n), await createRecordIx()])))).toBe('PROGRAM_NOT_ALLOWED');
  });
});

describe('inspectTx: PAYER_MISUSE(Review Focus 3)', () => {
  it('서버 열쇠를 명령의 프로그램 자리에 둠(kit은 만들지 않으므로 메시지를 직접 만듦)', async () => {
    const msg = {
      version: 0 as const,
      header: { numSignerAccounts: 2, numReadonlySignerAccounts: 1, numReadonlyNonSignerAccounts: 0 },
      staticAccounts: [server.address, holder.address],
      lifetimeToken: BLOCKHASH.blockhash,
      instructions: [{ programAddressIndex: 0, accountIndices: [1], data: new Uint8Array([1]) }],
      addressTableLookups: [],
    };
    const messageBytes = new Uint8Array(getCompiledTransactionMessageEncoder().encode(msg));
    const bytes = new Uint8Array([2, ...new Uint8Array(64), ...new Uint8Array(64).fill(7), ...messageBytes]);
    expect(codeOf(inspect(bytes))).toBe('PAYER_MISUSE');
  });
  it('서버 열쇠를 doc_counter 자리에 둠', async () => {
    expect(codeOf(inspect(await wire([await createRecordIx({ docCounter: server.address })])))).toBe('PAYER_MISUSE');
  });
  it('서버 열쇠를 previous_attestation 자리에 둠', async () => {
    expect(codeOf(inspect(await wire([await createRecordIx({ previousAttestation: server.address })])))).toBe('PAYER_MISUSE');
  });
  it('서버 열쇠를 register_asset의 보유자(서명자)·issuer·자산 자리에 둠', async () => {
    expect(codeOf(inspect(await wire([await registerAssetIx({ holder: serverNoop })])))).toBe('PAYER_MISUSE');
    expect(codeOf(inspect(await wire([await registerAssetIx({ issuer: server.address })])))).toBe('PAYER_MISUSE');
    expect(codeOf(inspect(await wire([await registerAssetIx({ asset: server.address })])))).toBe('PAYER_MISUSE');
  });
  it('서버 열쇠를 create_record의 보유자(서명자) 자리에 둠', async () => {
    expect(codeOf(inspect(await wire([await createRecordIx({ holder: serverNoop })])))).toBe('PAYER_MISUSE');
  });
});

describe('inspectTx: BAD_TX', () => {
  it('register_asset는 거래 하나에 하나까지(보증금을 내는 명령으로 서버 지갑 비우기 방지, fix)', async () => {
    expect(codeOf(inspect(await wire([await registerAssetIx(), await registerAssetIx()])))).toBe('BAD_TX');
    expect(codeOf(inspect(await wire([await registerAssetIx(), await createRecordIx()])))).toBe('OK');
  });
  it('같은 연산 설정이 두 번(연산 가격 두 번), 길이가 틀린 연산 설정', async () => {
    expect(codeOf(inspect(await wire([cuIx(3, 1), cuIx(3, 2), await createRecordIx()])))).toBe('BAD_TX');
    const short = { programAddress: COMPUTE_BUDGET_PROGRAM_ADDRESS, data: new Uint8Array([2, 0, 0]) } as Instruction;
    const long = { programAddress: COMPUTE_BUDGET_PROGRAM_ADDRESS, data: new Uint8Array([3, 0, 0, 0, 0, 0, 0, 0, 0, 0]) } as Instruction;
    expect(codeOf(inspect(await wire([short, await createRecordIx()])))).toBe('BAD_TX');
    expect(codeOf(inspect(await wire([long, await createRecordIx()])))).toBe('BAD_TX');
  });
  it('1,644자보다 긴 글자는 풀기 전에 거부', () => {
    const r = inspect('A'.repeat(1648));
    expect(r).toMatchObject({ ok: false, code: 'BAD_TX' });
    if (!r.ok) expect(r.detail).toMatch(/1644/);
  });
  it('명령 6개', async () => {
    const ixs = [await createRecordIx(), await createRecordIx(), await createRecordIx(), await createRecordIx(), await createRecordIx(), await createRecordIx()];
    expect(codeOf(inspect(await wire(ixs)))).toBe('BAD_TX');
  });
  it('풀 수 없는 base64, 빈 글자, 거래가 아닌 바이트, 뒤에 남는 바이트', async () => {
    expect(codeOf(inspect('이건 base64가 아님!'))).toBe('BAD_TX');
    expect(codeOf(inspect(''))).toBe('BAD_TX');
    expect(codeOf(inspect(new Uint8Array([1, 2, 3])))).toBe('BAD_TX');
    const ok = await wire([await createRecordIx()]);
    expect(codeOf(inspect(new Uint8Array([...ok, 0, 0])))).toBe('BAD_TX');
  });
  it('명령이 없음', async () => {
    expect(codeOf(inspect(await wire([])))).toBe('BAD_TX');
  });
  it('주소 조회 표(address lookup table)를 씀', async () => {
    const msg = {
      version: 0 as const,
      header: { numSignerAccounts: 2, numReadonlySignerAccounts: 1, numReadonlyNonSignerAccounts: 1 },
      staticAccounts: [server.address, holder.address, REGISTRY_PROGRAM_ADDRESS],
      lifetimeToken: BLOCKHASH.blockhash,
      instructions: [{ programAddressIndex: 2, accountIndices: [1, 3], data: new Uint8Array([166, 254, 4, 105, 163, 170, 82, 199]) }],
      addressTableLookups: [{ lookupTableAddress: other.address, writableIndexes: [0], readonlyIndexes: [] }],
    };
    const messageBytes = new Uint8Array(getCompiledTransactionMessageEncoder().encode(msg));
    const bytes = new Uint8Array([2, ...new Uint8Array(128), ...messageBytes]);
    expect(codeOf(inspect(bytes))).toBe('BAD_TX');
  });
  it('보유자 서명이 비어 있음', async () => {
    const bytes = await wire([await createRecordIx()]);
    // 서명 2개(서버, 보유자): 1 + 64 + 64. 보유자 서명(두 번째)을 0으로
    bytes.fill(0, 65, 129);
    expect(codeOf(inspect(bytes))).toBe('BAD_TX');
  });
  it('계정 수가 생성된 클라이언트와 다른 create_record(계정 하나를 더 붙임)', async () => {
    const ix = await createRecordIx();
    const more = { ...ix, accounts: [...ix.accounts!, { address: await rnd(), role: 0 }] } as Instruction;
    expect(codeOf(inspect(await wire([more])))).toBe('BAD_TX');
  });
});

describe('verifyNonServerSignatures', () => {
  it('보유자 서명이 맞으면 통과, 한 바이트라도 바꾸면 실패', async () => {
    const bytes = await wire([await createRecordIx()]);
    const r = inspect(bytes);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(await verifyNonServerSignatures(r)).toBe(true);
    const bad = new Uint8Array(bytes);
    bad[70] ^= 1; // 보유자 서명 안
    const r2 = inspect(bad);
    expect(r2.ok).toBe(true);
    if (r2.ok) expect(await verifyNonServerSignatures(r2)).toBe(false);
  });
});

describe('체인 오류 풀기', () => {
  it('시뮬레이션 오류의 Custom 번호', () => {
    expect(customCode({ InstructionError: [0, { Custom: 3012 }] })).toBe(3012);
    expect(customCode('BlockhashNotFound')).toBeNull();
  });
  it('보내기의 사전 시뮬레이션 실패만 CHAIN_REJECTED 재료로 봄(번호는 오류 객체에서, 로그가 null이어도), 접속 오류는 null(이미 나갔을 수 있음)', () => {
    const pre = (logs: string[] | null) => getSolanaErrorFromJsonRpcError({
      code: SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE, message: 'Transaction simulation failed',
      data: { err: { InstructionError: [0, { Custom: 6011 }] }, logs, accounts: null, unitsConsumed: 0n },
    });
    expect(preflightFailure(pre(['Program log: x']))).toMatchObject({ code: 6011, logs: ['Program log: x'] });
    expect(preflightFailure(pre(null))).toMatchObject({ code: 6011, logs: [] });
    // 영어 글자가 같아도 오류 객체가 아니면 번호로 보지 않음
    expect(preflightFailure({ message: 'custom program error: #6011' })).toBeNull();
    expect(preflightFailure(new Error('fetch failed'))).toBeNull();
  });
});

describe('inspectTx: 할 일 없는 거래와 남는 서명자(P2 최종 검토, D-51)', () => {
  /** 등록부 명령 없이 ComputeBudget 명령만 있고, 무작위 지갑이 서명한 거래(서버 = 납부자). kit은 계정 없는 명령의 서명자를 넣지 않으므로 메시지를 직접 만듦 */
  async function cuOnlyWithRandomSigner(): Promise<Uint8Array> {
    const rand = await generateKeyPairSigner();
    const cu = new Uint8Array(5); cu[0] = 2; new DataView(cu.buffer).setUint32(1, 100_000, true);
    const msg = {
      version: 0 as const,
      header: { numSignerAccounts: 2, numReadonlySignerAccounts: 1, numReadonlyNonSignerAccounts: 1 },
      staticAccounts: [server.address, rand.address, COMPUTE_BUDGET_PROGRAM_ADDRESS],
      lifetimeToken: BLOCKHASH.blockhash,
      instructions: [{ programAddressIndex: 2, accountIndices: [], data: cu }],
      addressTableLookups: [],
    };
    const messageBytes = new Uint8Array(getCompiledTransactionMessageEncoder().encode(msg));
    const sig = new Uint8Array(await signBytes(rand.keyPair.privateKey, messageBytes));
    return new Uint8Array([2, ...new Uint8Array(64), ...sig, ...messageBytes]);
  }
  it('ComputeBudget 명령만 있고 무작위 지갑이 서명한 거래 → BAD_TX(서버가 할 일 없는 거래의 수수료를 내지 않음)', async () => {
    const r = inspect(await cuOnlyWithRandomSigner());
    expect(r).toMatchObject({ ok: false, code: 'BAD_TX' });
    if (!r.ok) expect(r.detail).toMatch(/등록부 명령이 없음/);
  });
  it('등록부 명령의 보유자 자리(계정 0)에 없는 서명자가 더 있으면 BAD_TX', async () => {
    const ix = await createRecordIx();
    // config 자리(계정 2)를 남(other)의 서명 자리로 바꿈: other는 어느 등록부 명령의 보유자도 아님
    const accounts = [...ix.accounts!];
    accounts[2] = { address: other.address, role: 2, signer: other } as never;
    const r = inspect(await wire([{ ...ix, accounts } as Instruction]));
    expect(r).toMatchObject({ ok: false, code: 'BAD_TX' });
    if (!r.ok) expect(r.detail).toContain(other.address);
  });
  it('보유자 둘이 각자 자기 명령의 보유자 자리에 있으면 받음. 비율 제한의 열쇠는 첫 등록부 명령의 보유자', async () => {
    const r = inspect(await wire([await createRecordIx({ holder: other }), await createRecordIx({ holder })]));
    expect(r).toMatchObject({ ok: true, signer: other.address });
    if (r.ok) expect([...r.signers].sort()).toEqual([holder.address, other.address].sort());
    const r2 = inspect(await wire([await createRecordIx({ holder }), await createRecordIx({ holder: other })]));
    expect(r2).toMatchObject({ ok: true, signer: holder.address });
  });
});

describe('BLOCKHASH_EXPIRED(D-51)', () => {
  it('보내기의 사전 시뮬레이션이 BlockhashNotFound면 블록해시 만료로 봄, 다른 실패·접속 오류는 아님', () => {
    const pre = (err: unknown) => getSolanaErrorFromJsonRpcError({
      code: SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE, message: 'Transaction simulation failed',
      data: { err, logs: [], accounts: null, unitsConsumed: 0n },
    });
    expect(isBlockhashExpired(pre('BlockhashNotFound'))).toBe(true);
    expect(isBlockhashExpired(pre({ InstructionError: [0, { Custom: 6011 }] }))).toBe(false);
    expect(isBlockhashExpired(new Error('fetch failed'))).toBe(false);
    expect(isBlockhashExpired({ message: 'BlockhashNotFound' })).toBe(false);
  });
});
