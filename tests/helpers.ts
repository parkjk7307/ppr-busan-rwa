/**
 * 체인 통합 시험의 공통 부품. 접속·열쇠·보내기는 scripts/lib의 것을 그대로 쓴다(새로 만들지 않음).
 * 접속 주소: anchor test가 준 ANCHOR_PROVIDER_URL, 없으면 RPC_URL(scripts/lib/env.ts).
 */
import { generateKeyPairSigner, type Address, type Instruction, type KeyPairSigner, type Signature, type TransactionSigner } from '@solana/kit';
import { idHash, issuerNameHash, sha256 } from '@ppr/core';
import {
  REGISTRY_PROGRAM_ADDRESS, asset2Pda, attesterPda, authorityPda, config2Pda, fetchMaybeIssuerV2, getInitConfigInstruction, getRegisterAssetInstruction, getRegisterIssuerInstruction,
  issuer2Pda, programDataPda,
} from '@ppr/registry-client';
import { buildCreateRecordIxV2, nextSeq } from '../scripts/lib/records-v2';
import { COMMITMENT, getRpc, getRpcSubscriptions, RPC_URL } from '../scripts/lib/env';
import { loadFeePayer, loadSigner } from '../scripts/lib/keys';
import { CREDENTIAL_NAME, assertLocalnet, ZERO_ADDRESS, SCHEMA_VERSION, setupChain } from '../scripts/lib/setup';
import { payerNoop, sendIx, sendPartiallySigned } from '../scripts/lib/send';
import { ensureFunds } from '../scripts/w0/fund';
import type { W0Ctx } from '../scripts/w0/types';

export const CLUSTER_URL = process.env.ANCHOR_PROVIDER_URL ?? RPC_URL;
// 시험용 체인이 아니면 불러오자마자 멈춤(개발망 SOL 보호)
assertLocalnet(CLUSTER_URL);
export { COMMITMENT };

const SOL = 1_000_000_000n;

export type TestCtx = {
  rpc: ReturnType<typeof getRpc>;
  rpcSubscriptions: ReturnType<typeof getRpcSubscriptions>;
  admin: KeyPairSigner;
  feePayer: KeyPairSigner;
  holders: [KeyPairSigner, KeyPairSigner, KeyPairSigner];
  programId: Address;
  /** ["config2"] */
  configPda: Address;
  /** ["authority"]: SAS 발급 권한·양식의 권한자 */
  authority: Address;
  attester: Address;
  /** 서명 없이 납부자 주소만 가진 서명자. sendPartiallySigned를 쓰는 명령의 payer 자리에 넣음 */
  payerNoop: TransactionSigner;
  /** 납부자 = feePayer. scripts/lib/send.ts sendIx */
  sendIx: (ixs: Instruction[], signers?: TransactionSigner[]) => Promise<Signature>;
  /** 중계 서버 흐름(보유자만 서명 → 서버가 납부자 서명). scripts/lib/send.ts sendPartiallySigned */
  sendPartiallySigned: (ixs: Instruction[], authority: KeyPairSigner) => Promise<Signature>;
};

let cached: Promise<TestCtx> | undefined;

/** 한 번만 만들어 모든 시험 파일이 같이 씀. 관리 열쇠와 수수료 열쇠는 모자라면 airdrop(시험용 체인) */
export function ctx(): Promise<TestCtx> {
  return (cached ??= build());
}

async function build(): Promise<TestCtx> {
  const base = {
    rpc: getRpc(CLUSTER_URL),
    rpcSubscriptions: getRpcSubscriptions(CLUSTER_URL),
    admin: await loadSigner('admin'),
    feePayer: await loadFeePayer(),
    holders: [await loadSigner('holder-1'), await loadSigner('holder-2'), await loadSigner('holder-3')] as [KeyPairSigner, KeyPairSigner, KeyPairSigner],
  };
  // 배포된 프로그램 주소(IDL → 클라이언트)가 keys/registry-program.json과 다르면 바로 멈춤
  const programKey = await loadSigner('registry-program');
  if (programKey.address !== REGISTRY_PROGRAM_ADDRESS) {
    throw new Error(`클라이언트의 프로그램 주소 ${REGISTRY_PROGRAM_ADDRESS}가 keys/registry-program.json(${programKey.address})과 다름. pnpm build:program을 다시 돌릴 것`);
  }
  const w0Like = { ...base, runId: 0, notes: [] } as W0Ctx;
  await ensureFunds(w0Like, { admin: 10n * SOL, feePayer: 10n * SOL });
  return {
    ...base,
    programId: REGISTRY_PROGRAM_ADDRESS,
    configPda: await config2Pda(),
    authority: await authorityPda(),
    attester: await attesterPda(),
    payerNoop: payerNoop(w0Like),
    sendIx: (ixs, signers = []) => sendIx(w0Like, ixs, signers),
    sendPartiallySigned: (ixs, authority) => sendPartiallySigned(w0Like, ixs, authority),
  };
}

export { ZERO_ADDRESS };

/** admin을 주지 않으면 c.admin(등록부 프로그램의 업그레이드 권한자). 권한자가 아닌 열쇠의 거부 시험만 admin을 바꿈 */
export async function initConfigIx(c: TestCtx, args: { credential: Address; schema: Address; admin?: KeyPairSigner }): Promise<Instruction> {
  return getInitConfigInstruction({
    admin: args.admin ?? c.admin,
    payer: c.feePayer,
    config: c.configPda,
    programData: await programDataPda(c.programId),
    credential: args.credential,
    schema: args.schema,
  });
}

/** 보유자(IssuerV2)가 없으면 admin이 등록한다. 있으면 그대로 둔다. 돌려주는 값은 issuer 주소 */
export async function ensureIssuer(c: TestCtx, signer: Address, nameByte = 5): Promise<Address> {
  const issuer = await issuer2Pda(signer);
  if (!(await fetchMaybeIssuerV2(c.rpc, issuer, { commitment: COMMITMENT })).exists) {
    const ix = getRegisterIssuerInstruction({ admin: c.admin, payer: c.feePayer, config: c.configPda, issuer, signer, nameHash: new Uint8Array(32).fill(nameByte) });
    await c.sendIx([ix], [c.admin]);
  }
  return issuer;
}

export const SYSTEM_PROGRAM = '11111111111111111111111111111111' as Address;
/** 시스템 프로그램 transfer(명령 2, u64 LE). 남이 어떤 주소에 돈만 미리 보내 두는 경우를 꾸밀 때 씀 */
export function transferIx(from: TransactionSigner, to: Address, amount: bigint): Instruction {
  const data = new Uint8Array(12);
  new DataView(data.buffer).setUint32(0, 2, true);
  new DataView(data.buffer).setBigUint64(4, amount, true);
  return {
    programAddress: SYSTEM_PROGRAM,
    accounts: [
      { address: from.address, role: 3 /* writable signer */, signer: from } as never,
      { address: to, role: 1 /* writable */ } as never,
    ],
    data,
  } as Instruction;
}

/** 프로그램 오류 번호가 거래 실패 글자에 들어 있는가(Anchor 사용자 오류는 custom program error: 0x…) */
export const hasCode = (text: string, code: number) => text.includes(`custom program error: 0x${code.toString(16)}`) || text.includes(`"Custom":${code}`);

/** 거래 실패의 글자(메시지, 원인, 프로그램 기록)를 한 줄로 모음. 기대한 이유로 실패했는지 보려고 씀 */
export async function failureText(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    const parts: string[] = [];
    for (let cur: unknown = e, d = 0; cur && d < 6; d++) {
      const x = cur as { message?: string; context?: unknown; cause?: unknown };
      if (x.message) parts.push(x.message);
      if (x.context) parts.push(JSON.stringify(x.context, (_, v) => (typeof v === 'bigint' ? v.toString() : v)));
      cur = x.cause;
    }
    return parts.join('\n');
  }
  throw new Error('거래가 실패해야 하는데 성공함');
}

export const LOCAL_CREDENTIAL_NAME = CREDENTIAL_NAME;
export { SCHEMA_VERSION };

export type LocalSetup = { credential: Address; schema: Address; authority: Address };

let setupCached: Promise<LocalSetup> | undefined;

/** 모든 체인 시험 파일이 지나는 단 하나의 준비(P1-R5). 본체는 scripts/lib/setup.ts의 setupChain(setup:chain과 같은 것) */
export function setupLocal(): Promise<LocalSetup> {
  return (setupCached ??= doSetup());
}

async function doSetup(): Promise<LocalSetup> {
  const c = await ctx();
  const r = await setupChain(c);
  return { credential: r.credential, schema: r.schema, authority: r.authority };
}

// ---- 체인 시계와 시간 건너뛰기 ----
// 프로그램이 보는 시각은 Clock 시스템 계정의 unix_timestamp다. 시험도 이것만 본다(컴퓨터 시계는 쓰지 않음).

const CLOCK_SYSVAR = 'SysvarC1ock11111111111111111111111111111111' as Address;
/** Clock 계정 바이트: slot u64 ‖ epoch_start_timestamp i64 ‖ epoch u64 ‖ leader_schedule_epoch u64 ‖ unix_timestamp i64 */
const CLOCK_UNIX_TIMESTAMP_OFFSET = 32;

/** 체인 시계(초): 프로그램이 Clock::get()으로 읽는 것과 같은 값 */
export async function chainClock(c: Pick<TestCtx, 'rpc'>): Promise<number> {
  const info = await c.rpc.getAccountInfo(CLOCK_SYSVAR, { encoding: 'base64', commitment: COMMITMENT }).send();
  if (!info.value) throw new Error('Clock 계정을 읽지 못함');
  const b = Buffer.from(info.value.data[0], 'base64');
  return Number(b.readBigInt64LE(CLOCK_UNIX_TIMESTAMP_OFFSET));
}

/** surfpool 전용 RPC(surfnet_*). 시험용 체인에서만 부름(assertLocalnet) */
async function surfnet(method: string, params: unknown[] = []): Promise<unknown> {
  const res = await fetch(CLUSTER_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const body = (await res.json()) as { result?: unknown; error?: { message: string } };
  if (body.error) throw new Error(`${method} 실패: ${body.error.message}`);
  return body.result;
}

/**
 * 체인 시계가 t(초) 이상이 되게 한다. 이미 지났으면 아무것도 안 함(시계는 앞으로만 감).
 * surfpool의 시간 건너뛰기(surfnet_timeTravel, 밀리초)를 쓰고, Clock 계정이 t에 닿을 때까지 확인한다.
 */
export async function advanceChainTo(c: Pick<TestCtx, 'rpc'>, t: number): Promise<number> {
  const now = await chainClock(c);
  if (now >= t) return now;
  await surfnet('surfnet_timeTravel', [{ absoluteTimestamp: t * 1000 }]);
  for (let i = 0; i < 50; i++) {
    const after = await chainClock(c);
    if (after >= t) return after;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`시간 건너뛰기 뒤에도 체인 시계가 ${t}에 닿지 않음`);
}

/** withClockPausedAt의 fn이 이 안에 끝나지 않으면 실패로 보고 시계를 다시 흐르게 함 */
const PAUSE_LIMIT_MS = 15_000;

/**
 * 체인 시계를 t초에 멈춘 채 fn을 부르고, 끝나면 반드시 다시 흐르게 한다(주기 끝 경계 시험용).
 * fn은 moveTo(t2)로 멈춘 시계를 t2(앞으로만)로 옮길 수 있다.
 * 시계가 멈춰 있으면 거래 확정을 기다리지 못하므로, fn 안에서 확정을 기다리는 거래는 기다리지 말고 돌려줄 것(멈춤을 푼 뒤 기다림).
 * t는 지금 체인 시계보다 뒤여야 함(시계는 앞으로만 감).
 */
export async function withClockPausedAt<T>(c: Pick<TestCtx, 'rpc'>, t: number, fn: (moveTo: (t2: number) => Promise<void>) => Promise<T>): Promise<T> {
  const now = await chainClock(c);
  if (t <= now) throw new Error(`멈출 시각 ${t}가 지금 체인 시계 ${now}보다 뒤가 아님`);
  const moveTo = async (t2: number) => {
    await surfnet('surfnet_timeTravel', [{ absoluteTimestamp: t2 * 1000 }]);
    const at = await chainClock(c);
    if (at !== t2) throw new Error(`체인 시계를 ${t2}에 멈추지 못함(지금 ${at})`);
  };
  await surfnet('surfnet_pauseClock');
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await moveTo(t);
    // fn이 멈춘 시계 때문에 끝나지 않아도(확정을 기다리는 거래 등) 시계는 반드시 다시 흐르게 함: 다른 시험이 멈추지 않도록
    const limit = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`체인 시계를 멈춘 동안 ${PAUSE_LIMIT_MS}ms 안에 끝나지 않음`)), PAUSE_LIMIT_MS);
    });
    return await Promise.race([fn(moveTo), limit]);
  } finally {
    clearTimeout(timer);
    await surfnet('surfnet_resumeClock');
  }
}

// ---- 2판 자산·기록 만들기(Task C3: 판정기·중계 서버 체인 시험이 같이 씀) ----

/** 새 열쇠를 보유자로 등록(이름 지문 = issuerNameHash(소금, 이름))하고 돌려줌 */
export async function newHolderV2(c: TestCtx, name = '모의 체인 시험 보유자', salt: Uint8Array = new Uint8Array(32).fill(0x33)): Promise<KeyPairSigner> {
  await setupLocal();
  const holder = await generateKeyPairSigner();
  const ix = getRegisterIssuerInstruction({
    admin: c.admin, payer: c.feePayer, config: c.configPda, issuer: await issuer2Pda(holder.address), signer: holder.address, nameHash: issuerNameHash(salt, name),
  });
  await c.sendIx([ix], [c.admin]);
  return holder;
}

/** 자산 하나 등록(보유자 서명, 납부자 = 수수료 지갑). hash가 없으면 새 식별값 */
export async function newAssetV2(c: TestCtx, holder: KeyPairSigner, o: { hash?: Uint8Array; assetType?: number; tag?: string } = {}): Promise<{ asset: Address; hash: Uint8Array }> {
  const hash = o.hash ?? idHash(o.assetType ?? 1, `${o.tag ?? 'V2'}-${Date.now()}-${Math.random()}`);
  const asset = await asset2Pda(holder.address, hash);
  await c.sendIx([getRegisterAssetInstruction({ holder, payer: c.feePayer, issuer: await issuer2Pda(holder.address), asset, assetType: o.assetType ?? 1, idHash: hash })], [holder]);
  return { asset, hash };
}

/** 원본 기록 하나(다음 순번). 거래의 blockTime과 기록 주소를 돌려줌 */
export async function putRecordV2(c: TestCtx, holder: KeyPairSigner, asset: Address, docType = 1, tag = ''): Promise<{ attestation: Address; seq: number; blockTime: number }> {
  const s = await setupLocal();
  const seq = await nextSeq(c.rpc, asset, docType);
  const { ix, attestation } = await buildCreateRecordIxV2({
    holder, payer: c.feePayer, asset, credential: s.credential, schema: s.schema, docType, seq, docHash: sha256(new TextEncoder().encode(`체인 시험 ${asset}-${docType}-${seq}-${tag}`)),
  });
  const sig = await c.sendIx([ix], [holder]);
  const tx = await c.rpc.getTransaction(sig, { commitment: COMMITMENT, encoding: 'base64', maxSupportedTransactionVersion: 0 }).send();
  return { attestation, seq, blockTime: Number(tx!.blockTime) };
}
