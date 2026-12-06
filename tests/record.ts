/**
 * 기록 올리기(CH-06, 2판 ADR-0006): 등록부의 create_record가 순번 규칙을 검사한 뒤 attester PDA 서명 CPI로 SAS에 올린다.
 * 문서 모델: 기록 = (자산, 문서 종류 u16, 순번 u32, 정정 순번). 문서 카운터 ["doc", asset, doc_type]가 다음 순번을 가진다. 기한 검사는 없다.
 * 자료 80바이트에 기록 시각(체인 시계)이 들어가고 RecordTime 계정은 없다. 발급 권한은 등록부 authority PDA 소유라 관리 열쇠도 기록을 닫지 못한다.
 * 새 열쇠(generateKeyPairSigner)를 주로 쓰고, holder-1은 등록만 되어 있으면 되는 시험에만 쓴다.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import { generateKeyPairSigner, getAddressDecoder, getAddressEncoder, getBase64Encoder, type Address, type KeyPairSigner, type Signature, type TransactionSigner } from '@solana/kit';
import { SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS, getCloseAttestationInstruction, getCreateAttestationInstruction } from 'sas-lib';
import {
  ATTESTATION_ACCOUNT_SIZE_V2,
  ATTESTATION_OFFSETS_V2,
  EXPIRY_NONE,
  RECORD_DATA_LEN_V2,
  decodeRecordDataV2,
  encodeRecordDataV2,
  idHash,
  recordNonceV2,
  sha256,
} from '@ppr/core';
import {
  REGISTRY_ERROR__INVALID_RECORD_DATA,
  REGISTRY_ERROR__INVALID_SCHEMA,
  REGISTRY_ERROR__ISSUER_REVOKED,
  REGISTRY_ERROR__MISSING_PREVIOUS_RECORD,
  REGISTRY_ERROR__NOT_HOLDER,
  REGISTRY_ERROR__NOT_REGISTERED,
  REGISTRY_ERROR__SEQ_MISMATCH,
  REGISTRY_PROGRAM_ADDRESS,
  asset2Pda,
  docCounterPda,
  fetchDocCounter,
  fetchMaybeDocCounter,
  getCreateRecordInstruction,
  getRegisterAssetInstruction,
  getRevokeIssuerInstruction,
  issuer2Pda,
} from '@ppr/registry-client';
import { buildCreateRecordIxV2, recordAttestationV2 } from '../scripts/lib/records-v2';
import { isAuthorizationRejection } from '../scripts/w0/fixture';
import { COMMITMENT, SYSTEM_PROGRAM, chainClock, ctx, ensureIssuer, failureText, hasCode, setupLocal, transferIx, type LocalSetup, type TestCtx } from './helpers';

const cfg = { commitment: COMMITMENT };
const SAS = SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS;
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const bytesOf = (a: Address) => new Uint8Array(getAddressEncoder().encode(a));
const utf8 = (s: string) => new TextEncoder().encode(s);
const slice = (b: Uint8Array, at: number, len: number) => Array.from(b.subarray(at, at + len));

let n = 0;
const freshId = (tag: string) => idHash(1, `REC-${tag}-${Date.now()}-${n++}`);
const docHashOf = (tag: string) => sha256(utf8(`모의 증빙 ${tag}`));

/** 새 보유자(등록됨)와 그 자산. 보증금은 feePayer가 냄 */
async function freshHolderAsset(c: TestCtx, tag: string): Promise<{ holder: KeyPairSigner; asset: Address; issuer: Address }> {
  const holder = await generateKeyPairSigner();
  const issuer = await ensureIssuer(c, holder.address);
  const asset = await newAsset(c, holder, tag);
  return { holder, asset, issuer };
}

async function newAsset(c: TestCtx, holder: KeyPairSigner, tag: string): Promise<Address> {
  const hash = freshId(tag);
  const asset = await asset2Pda(holder.address, hash);
  await c.sendIx([getRegisterAssetInstruction({ holder, payer: c.feePayer, issuer: await issuer2Pda(holder.address), asset, assetType: 1, idHash: hash })], [holder]);
  return asset;
}

type Rec = { holder: KeyPairSigner; asset: Address; docType?: number; seq?: number; correction?: number; reason?: number; docHash?: Uint8Array; schema?: Address; payer?: TransactionSigner };

function rec(c: TestCtx, s: LocalSetup, r: Rec) {
  return buildCreateRecordIxV2({
    holder: r.holder,
    payer: r.payer ?? c.feePayer,
    asset: r.asset,
    credential: s.credential,
    schema: r.schema ?? s.schema,
    docType: r.docType ?? 1,
    seq: r.seq ?? 0,
    correction: r.correction ?? 0,
    reason: r.reason ?? ((r.correction ?? 0) > 0 ? 1 : 0),
    docHash: r.docHash ?? docHashOf(`${r.asset}-${r.docType ?? 1}-${r.seq ?? 0}-${r.correction ?? 0}`),
  });
}

const send = (c: TestCtx, ix: Parameters<TestCtx['sendIx']>[0][number], holder: KeyPairSigner): Promise<Signature> => c.sendIx([ix], [holder]);

async function accountBytes(c: TestCtx, a: Address): Promise<Uint8Array | null> {
  const info = await c.rpc.getAccountInfo(a, { encoding: 'base64', commitment: COMMITMENT }).send();
  return info.value ? new Uint8Array(Buffer.from(info.value.data[0], 'base64')) : null;
}
const balance = async (c: TestCtx, a: Address) => (await c.rpc.getBalance(a, cfg).send()).value;
const nextSeqOf = async (c: TestCtx, asset: Address, docType = 1) => {
  const m = await fetchMaybeDocCounter(c.rpc, await docCounterPda(asset, docType), cfg);
  return m.exists ? m.data.nextSeq : null;
};

async function failure(p: Promise<unknown>): Promise<unknown> {
  try {
    await p;
  } catch (e) {
    return e;
  }
  throw new Error('거래가 실패해야 하는데 성공함');
}

/** 첫 기록 시험이 만든 기록. 닫기 시험이 다시 씀 */
let first: { attestation: Address; bytes: Uint8Array } | undefined;

describe('create_record 순번 규칙(ADR-0006 결정 2)', () => {
  it('create_record: 첫 기록 seq 0 — nonce·자료가 @ppr/core와 같고 서명자 칸은 attester PDA, 문서 카운터가 생겨 다음 순번 1', async () => {
    const c = await ctx();
    const s = await setupLocal();
    const { holder, asset } = await freshHolderAsset(c, 'first');
    expect(await nextSeqOf(c, asset)).toBeNull();
    const r = await rec(c, s, { holder, asset, docType: 1, seq: 0 });
    await send(c, r.ix, holder);

    const b = (await accountBytes(c, r.attestation))!;
    expect(b).not.toBeNull();
    expect(b.length).toBe(ATTESTATION_ACCOUNT_SIZE_V2);
    expect(slice(b, ATTESTATION_OFFSETS_V2.nonce, 32)).toEqual(Array.from(recordNonceV2(bytesOf(asset), 1, 0, 0, bytesOf(holder.address))));
    expect(slice(b, ATTESTATION_OFFSETS_V2.credential, 32)).toEqual(Array.from(bytesOf(s.credential)));
    expect(slice(b, ATTESTATION_OFFSETS_V2.schema, 32)).toEqual(Array.from(bytesOf(s.schema)));
    expect(slice(b, ATTESTATION_OFFSETS_V2.signer, 32)).toEqual(Array.from(bytesOf(c.attester)));
    expect(new DataView(b.buffer, b.byteOffset).getBigInt64(ATTESTATION_OFFSETS_V2.expiry, true)).toBe(BigInt(EXPIRY_NONE));
    const counter = await fetchDocCounter(c.rpc, r.docCounter, cfg);
    expect(counter.data).toMatchObject({ asset, docType: 1, nextSeq: 1, schema: s.schema });
    first = { attestation: r.attestation, bytes: b };
  });

  it('seq 건너뛰기 거부(SeqMismatch 6016): 카운터가 없을 때 seq 1, 카운터가 1일 때 seq 2. 기록·카운터는 그대로', async () => {
    const c = await ctx();
    const s = await setupLocal();
    const { holder, asset } = await freshHolderAsset(c, 'skip');
    const skip1 = await rec(c, s, { holder, asset, seq: 1 });
    expect(hasCode(await failureText(send(c, skip1.ix, holder)), REGISTRY_ERROR__SEQ_MISMATCH)).toBe(true);
    expect(await accountBytes(c, skip1.attestation)).toBeNull();
    expect(await nextSeqOf(c, asset), '거부되면 카운터도 남지 않음').toBeNull();
    await send(c, (await rec(c, s, { holder, asset, seq: 0 })).ix, holder);
    const skip2 = await rec(c, s, { holder, asset, seq: 2 });
    expect(hasCode(await failureText(send(c, skip2.ix, holder)), REGISTRY_ERROR__SEQ_MISMATCH)).toBe(true);
    expect(await accountBytes(c, skip2.attestation)).toBeNull();
    expect(await nextSeqOf(c, asset)).toBe(1);
  });

  it('순번 경쟁: 같은 seq 두 번째 거부 — 두 탭이 같은 순번으로 동시에 보내면 하나만 남고 다른 하나는 SeqMismatch, 다음 순번은 1', async () => {
    const c = await ctx();
    const s = await setupLocal();
    const { holder, asset } = await freshHolderAsset(c, 'race');
    const a = await rec(c, s, { holder, asset, seq: 0, docHash: docHashOf('race-A') });
    const b = await rec(c, s, { holder, asset, seq: 0, docHash: docHashOf('race-B') });
    expect(a.attestation).toBe(b.attestation);
    const results = await Promise.allSettled([send(c, a.ix, holder), send(c, b.ix, holder)]);
    const ok = results.filter((r) => r.status === 'fulfilled');
    const bad = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(ok).toHaveLength(1);
    expect(bad).toHaveLength(1);
    expect(hasCode(await failureText(Promise.reject(bad[0]!.reason)), REGISTRY_ERROR__SEQ_MISMATCH)).toBe(true);
    expect(await nextSeqOf(c, asset)).toBe(1);
    const winner = results[0]!.status === 'fulfilled' ? 'race-A' : 'race-B';
    const data = decodeRecordDataV2((await accountBytes(c, a.attestation))!.subarray(ATTESTATION_OFFSETS_V2.data, ATTESTATION_OFFSETS_V2.data + RECORD_DATA_LEN_V2));
    expect(Array.from(data.docHash)).toEqual(Array.from(docHashOf(winner)));
    // 다시 읽은 다음 순번으로는 받음
    await send(c, (await rec(c, s, { holder, asset, seq: 1, docHash: docHashOf('race-retry') })).ix, holder);
    expect(await nextSeqOf(c, asset)).toBe(2);
  });

  it('남의 자산 거부: 등록된 다른 보유자가 올리면 NotHolder(6007)이고 기록·카운터가 안 생김', async () => {
    const c = await ctx();
    const s = await setupLocal();
    const { asset } = await freshHolderAsset(c, 'owner');
    const other = await generateKeyPairSigner();
    await ensureIssuer(c, other.address);
    const r = await rec(c, s, { holder: other, asset });
    expect(hasCode(await failureText(send(c, r.ix, other)), REGISTRY_ERROR__NOT_HOLDER)).toBe(true);
    expect(await accountBytes(c, r.attestation)).toBeNull();
    expect(await nextSeqOf(c, asset)).toBeNull();
  });

  it('정정 1은 원본 뒤에만: 원본 없이 정정 1은 SeqMismatch, 원본 뒤 정정 1(사유 1)은 받고 다음 순번은 그대로, 원본은 그대로', async () => {
    const c = await ctx();
    const s = await setupLocal();
    const { holder, asset } = await freshHolderAsset(c, 'corr');
    const early = await rec(c, s, { holder, asset, seq: 0, correction: 1, reason: 1 });
    expect(hasCode(await failureText(send(c, early.ix, holder)), REGISTRY_ERROR__SEQ_MISMATCH)).toBe(true);
    expect(await accountBytes(c, early.attestation)).toBeNull();

    const orig = await rec(c, s, { holder, asset, seq: 0, docHash: docHashOf('corr-A') });
    await send(c, orig.ix, holder);
    const origBytes = await accountBytes(c, orig.attestation);
    // 아직 올리지 않은 순번 1의 정정도 거부
    const ahead = await rec(c, s, { holder, asset, seq: 1, correction: 1, reason: 1 });
    expect(hasCode(await failureText(send(c, ahead.ix, holder)), REGISTRY_ERROR__SEQ_MISMATCH)).toBe(true);

    const fix = await rec(c, s, { holder, asset, seq: 0, correction: 1, reason: 2, docHash: docHashOf('corr-B') });
    expect(fix.attestation).not.toBe(orig.attestation);
    await send(c, fix.ix, holder);
    const fixData = decodeRecordDataV2((await accountBytes(c, fix.attestation))!.subarray(ATTESTATION_OFFSETS_V2.data, ATTESTATION_OFFSETS_V2.data + RECORD_DATA_LEN_V2));
    expect(fixData).toMatchObject({ docType: 1, seq: 0, correction: 1, reason: 2 });
    expect(Array.from(fixData.docHash)).toEqual(Array.from(docHashOf('corr-B')));
    expect(await accountBytes(c, orig.attestation)).toEqual(origBytes);
    expect(await nextSeqOf(c, asset)).toBe(1);
  });

  it('정정 순번 건너뛰기 거부: 원본 뒤 바로 정정 2는 MissingPreviousRecord(6015). 정정 1 뒤 정정 2는 받음. 정정 2에 원본을 앞 기록으로 넘기면 6015', async () => {
    const c = await ctx();
    const s = await setupLocal();
    const { holder, asset } = await freshHolderAsset(c, 'corrskip');
    await send(c, (await rec(c, s, { holder, asset, seq: 0 })).ix, holder);
    const skip = await rec(c, s, { holder, asset, seq: 0, correction: 2, reason: 1 });
    expect(hasCode(await failureText(send(c, skip.ix, holder)), REGISTRY_ERROR__MISSING_PREVIOUS_RECORD)).toBe(true);
    expect(await accountBytes(c, skip.attestation)).toBeNull();

    await send(c, (await rec(c, s, { holder, asset, seq: 0, correction: 1, reason: 1 })).ix, holder);
    // 정정 2에 앞 기록 자리로 원본(정정 0)을 넘김
    const { attestation: original } = await recordAttestationV2(s, asset, holder.address, 1, 0, 0);
    const ixWrong = getCreateRecordInstruction({ ...(await rawRecordInput(c, s, holder, asset, 0, 2)), previousAttestation: original });
    expect(hasCode(await failureText(send(c, ixWrong, holder)), REGISTRY_ERROR__MISSING_PREVIOUS_RECORD)).toBe(true);
    const two = await rec(c, s, { holder, asset, seq: 0, correction: 2, reason: 1 });
    await send(c, two.ix, holder);
    expect(await accountBytes(c, two.attestation)).not.toBeNull();
  });

  it('정정 사유 짝: 원본에 사유 1, 정정에 사유 0·4는 InvalidRecordData(6011)', async () => {
    const c = await ctx();
    const s = await setupLocal();
    const { holder, asset } = await freshHolderAsset(c, 'reason');
    const bad0 = await rec(c, s, { holder, asset, seq: 0, reason: 1 });
    expect(hasCode(await failureText(send(c, bad0.ix, holder)), REGISTRY_ERROR__INVALID_RECORD_DATA)).toBe(true);
    await send(c, (await rec(c, s, { holder, asset, seq: 0 })).ix, holder);
    for (const reason of [0, 4]) {
      const bad = await rec(c, s, { holder, asset, seq: 0, correction: 1, reason });
      expect(hasCode(await failureText(send(c, bad.ix, holder)), REGISTRY_ERROR__INVALID_RECORD_DATA)).toBe(true);
    }
  });

  it('기한 없음: 등록 직후 바로 기록 — 시계를 건너뛰지 않고 같은 문서 seq 0·1·2를 잇달아 올리고, 다른 문서 종류(직접 입력 0x8001 포함)는 따로 셈', async () => {
    const c = await ctx();
    const s = await setupLocal();
    const { holder, asset } = await freshHolderAsset(c, 'nodeadline');
    for (let seq = 0; seq < 3; seq++) await send(c, (await rec(c, s, { holder, asset, docType: 3, seq })).ix, holder);
    expect(await nextSeqOf(c, asset, 3)).toBe(3);
    await send(c, (await rec(c, s, { holder, asset, docType: 0x8001, seq: 0 })).ix, holder);
    expect(await nextSeqOf(c, asset, 0x8001)).toBe(1);
    expect(await nextSeqOf(c, asset, 1)).toBeNull();
  });

  it('자료 80바이트와 created_at == 블록 시각: 자료는 @ppr/core encodeRecordDataV2와 같고 created_at은 체인 시계(거래 전후 Clock 사이, blockTime과 2초 안)', async () => {
    const c = await ctx();
    const s = await setupLocal();
    const { holder, asset } = await freshHolderAsset(c, 'time');
    const h = docHashOf('time');
    const r = await rec(c, s, { holder, asset, docType: 7, seq: 0, docHash: h });
    const before = await chainClock(c);
    const sig = await send(c, r.ix, holder);
    const after = await chainClock(c);
    const b = (await accountBytes(c, r.attestation))!;
    expect(new DataView(b.buffer, b.byteOffset).getUint32(ATTESTATION_OFFSETS_V2.dataLen, true)).toBe(80);
    const raw = b.subarray(ATTESTATION_OFFSETS_V2.data, ATTESTATION_OFFSETS_V2.data + RECORD_DATA_LEN_V2);
    const d = decodeRecordDataV2(raw);
    expect(Array.from(raw)).toEqual(Array.from(encodeRecordDataV2(bytesOf(asset), 7, 0, 0, h, 0, d.createdAt)));
    expect(d.createdAt).toBeGreaterThanOrEqual(before);
    expect(d.createdAt).toBeLessThanOrEqual(after);
    const tx = await c.rpc.getTransaction(sig, { commitment: COMMITMENT, encoding: 'base64', maxSupportedTransactionVersion: 0 }).send();
    expect(tx?.blockTime).not.toBeNull();
    expect(Math.abs(d.createdAt - Number(tx!.blockTime))).toBeLessThanOrEqual(2);
  });

  it('RecordTime 계정 없음: IDL 계정은 ConfigV2·IssuerV2·AssetV2·DocCounter와 C2의 AssetLink 다섯이고, 등록부가 가진 모든 계정이 그 다섯 가운데 하나', async () => {
    const c = await ctx();
    await setupLocal();
    const idl = JSON.parse(readFileSync(join(ROOT, 'target/idl/registry.json'), 'utf8')) as { accounts: { name: string; discriminator: number[] }[] };
    expect(idl.accounts.map((a) => a.name).sort()).toEqual(['AssetLink', 'AssetV2', 'ConfigV2', 'DocCounter', 'IssuerV2']);
    const known = new Set(idl.accounts.map((a) => Buffer.from(a.discriminator).toString('hex')));
    const all = await c.rpc.getProgramAccounts(c.programId, { commitment: COMMITMENT, encoding: 'base64' }).send();
    expect(all.length).toBeGreaterThan(0);
    for (const a of all) {
      const bytes = getBase64Encoder().encode(a.account.data[0]);
      expect(known.has(Buffer.from(bytes.subarray(0, 8)).toString('hex')), `${a.pubkey}`).toBe(true);
      expect(bytes.length).not.toBe(87);
    }
  });
});

/** 일부러 틀린 계정을 넣으려고 create_record 입력을 직접 만듦(정정이면 기본 앞 기록 주소 포함) */
async function rawRecordInput(c: TestCtx, s: LocalSetup, holder: KeyPairSigner, asset: Address, seq: number, correction: number) {
  const { attestation } = await recordAttestationV2(s, asset, holder.address, 1, seq, correction);
  return {
    holder, payer: c.feePayer, config: c.configPda, issuer: await issuer2Pda(holder.address), asset, docCounter: await docCounterPda(asset, 1),
    attester: c.attester, credential: s.credential, schema: s.schema, attestation, sasProgram: SAS,
    docType: 1, seq, correction, docHash: docHashOf('raw'), reason: correction > 0 ? 1 : 0,
  };
}

describe('기록 올리기 거부와 권한', () => {
  it('미등록 보유자의 create_record는 NotRegistered(6017), SAS create_attestation을 직접 불러도 권한 오류(0x5)', async () => {
    const c = await ctx();
    const s = await setupLocal();
    // 등록되지 않은 새 열쇠는 자산을 등록할 수도 없으므로(asset.ts), 남의 자산에 올려 보아 보유자 검사가 먼저 걸리는지 봄
    const stranger = await generateKeyPairSigner();
    const { asset: realAsset } = await freshHolderAsset(c, 'unreg');
    const r = await rec(c, s, { holder: stranger, asset: realAsset });
    expect(hasCode(await failureText(send(c, r.ix, stranger)), REGISTRY_ERROR__NOT_REGISTERED)).toBe(true);
    expect(await accountBytes(c, r.attestation)).toBeNull();
    // SAS를 직접 부름(보유자·관리 열쇠가 authority). 서명자 목록에 attester PDA뿐이므로 거부
    for (const who of [stranger, c.admin]) {
      const nonce = recordNonceV2(bytesOf(realAsset), 1, 0, 0, bytesOf(who.address));
      const nonceAddr = getAddressDecoder().decode(nonce);
      const { attestation } = await recordAttestationV2(s, realAsset, who.address, 1, 0, 0);
      const direct = getCreateAttestationInstruction({
        payer: c.payerNoop, authority: who, credential: s.credential, schema: s.schema,
        attestation, nonce: nonceAddr, data: encodeRecordDataV2(bytesOf(realAsset), 1, 0, 0, docHashOf('direct'), 0, 0), expiry: EXPIRY_NONE,
      });
      expect(isAuthorizationRejection(await failure(c.sendPartiallySigned([direct], who)))).toBe(true);
      expect(await accountBytes(c, attestation)).toBeNull();
    }
  });

  it('해지된 보유자: 해지 전 기록은 남고, 해지 뒤 다음 순번은 IssuerRevoked(6009)', async () => {
    const c = await ctx();
    const s = await setupLocal();
    const { holder, asset, issuer } = await freshHolderAsset(c, 'revoked');
    const before = await rec(c, s, { holder, asset, seq: 0 });
    await send(c, before.ix, holder);
    const beforeBytes = await accountBytes(c, before.attestation);
    await c.sendIx([getRevokeIssuerInstruction({ admin: c.admin, config: c.configPda, issuer, reason: 1 })], [c.admin]);
    const after = await rec(c, s, { holder, asset, seq: 1 });
    expect(hasCode(await failureText(send(c, after.ix, holder)), REGISTRY_ERROR__ISSUER_REVOKED)).toBe(true);
    expect(await accountBytes(c, after.attestation)).toBeNull();
    expect(await accountBytes(c, before.attestation)).toEqual(beforeBytes);
  });

  it('닫기 불가(ADR-0006): 보유자도 관리 열쇠도 SAS 닫기를 직접 부르면 권한 오류(0x5)이고 기록은 남음', async () => {
    const c = await ctx();
    const s = await setupLocal();
    expect(first).toBeDefined();
    for (const who of [c.holders[0], c.admin]) {
      const ix = getCloseAttestationInstruction({ payer: c.payerNoop, authority: who, credential: s.credential, attestation: first!.attestation });
      const e = await failure(c.sendPartiallySigned([ix], who));
      expect(isAuthorizationRejection(e) || /custom program error/.test(String((e as Error).message))).toBe(true);
      expect(await accountBytes(c, first!.attestation)).toEqual(first!.bytes);
    }
  });

  it('원본에 지금 양식이 아닌 주소(다른 계정)를 넘기면 InvalidSchema(6010), 설정과 다른 발급 권한도 6010', async () => {
    const c = await ctx();
    const s = await setupLocal();
    const { holder, asset } = await freshHolderAsset(c, 'schema');
    const wrongSchema = getCreateRecordInstruction({ ...(await rawRecordInput(c, s, holder, asset, 0, 0)), schema: c.attester });
    expect(hasCode(await failureText(send(c, wrongSchema, holder)), REGISTRY_ERROR__INVALID_SCHEMA)).toBe(true);
    const wrongCred = getCreateRecordInstruction({ ...(await rawRecordInput(c, s, holder, asset, 0, 0)), credential: c.attester });
    expect(hasCode(await failureText(send(c, wrongCred, holder)), REGISTRY_ERROR__INVALID_SCHEMA)).toBe(true);
    expect(await nextSeqOf(c, asset)).toBeNull();
  });

  it('프로그램이 계산한 것과 다른 기록 주소, SAS가 아닌 프로그램 주소는 InvalidRecordData(6011)', async () => {
    const c = await ctx();
    const s = await setupLocal();
    const { holder, asset } = await freshHolderAsset(c, 'addr');
    const { attestation: other } = await recordAttestationV2(s, asset, holder.address, 1, 5, 0);
    const wrongAddr = getCreateRecordInstruction({ ...(await rawRecordInput(c, s, holder, asset, 0, 0)), attestation: other });
    expect(hasCode(await failureText(send(c, wrongAddr, holder)), REGISTRY_ERROR__INVALID_RECORD_DATA)).toBe(true);
    const wrongSas = getCreateRecordInstruction({ ...(await rawRecordInput(c, s, holder, asset, 0, 0)), sasProgram: REGISTRY_PROGRAM_ADDRESS });
    expect(hasCode(await failureText(send(c, wrongSas, holder)), REGISTRY_ERROR__INVALID_RECORD_DATA)).toBe(true);
  });

  it('정정의 앞 기록 자리에 SAS 소유가 아닌 계정(돈만 보낸 주소)을 넘기면 MissingPreviousRecord(6015)', async () => {
    const c = await ctx();
    const s = await setupLocal();
    const { holder, asset } = await freshHolderAsset(c, 'prevdust');
    // 원본 seq 0을 올린 뒤 정정 1의 앞 기록 자리에 원본 대신 돈만 받은 지갑을 넘김
    await send(c, (await rec(c, s, { holder, asset, seq: 0 })).ix, holder);
    const wallet = await generateKeyPairSigner();
    await c.sendIx([transferIx(c.feePayer, wallet.address, await c.rpc.getMinimumBalanceForRentExemption(0n).send())], []);
    const ix = getCreateRecordInstruction({ ...(await rawRecordInput(c, s, holder, asset, 0, 1)), previousAttestation: wallet.address });
    expect(hasCode(await failureText(send(c, ix, holder)), REGISTRY_ERROR__MISSING_PREVIOUS_RECORD)).toBe(true);
  });

  it('잔액 0인 새 보유자가 서명만 하고 납부자가 수수료와 보증금을 내도 기록이 생기고 잔액은 0 그대로', async () => {
    const c = await ctx();
    const s = await setupLocal();
    const { holder, asset } = await freshHolderAsset(c, 'zero');
    expect(await balance(c, holder.address)).toBe(0n);
    const r = await rec(c, s, { holder, asset, payer: c.payerNoop });
    await c.sendPartiallySigned([r.ix], holder);
    expect(await accountBytes(c, r.attestation)).not.toBeNull();
    expect(await balance(c, holder.address)).toBe(0n);
  });
});

describe('남이 미리 돈을 넣어 기록 막기(P1b-R3, 2판)', () => {
  for (const which of ['기록 계정(SAS PDA)', '문서 카운터(["doc", asset, doc_type])'] as const) {
    it(`제3자가 ${which}에 미리 돈을 넣어도 보유자의 create_record는 성공하고 두 계정이 모두 생김`, async () => {
      const c = await ctx();
      const s = await setupLocal();
      const { holder, asset } = await freshHolderAsset(c, `prefund-${which.slice(0, 2)}`);
      const r = await rec(c, s, { holder, asset });
      const target = which.startsWith('기록') ? r.attestation : r.docCounter;
      await c.sendIx([transferIx(c.feePayer, target, await c.rpc.getMinimumBalanceForRentExemption(0n).send())], []);
      expect((await c.rpc.getAccountInfo(target, { encoding: 'base64', commitment: COMMITMENT }).send()).value?.owner).toBe(SYSTEM_PROGRAM);
      await send(c, r.ix, holder);
      const ownerOf = async (a: Address) => (await c.rpc.getAccountInfo(a, { encoding: 'base64', commitment: COMMITMENT }).send()).value!.owner;
      expect(await ownerOf(r.attestation)).toBe(SAS);
      expect(await ownerOf(r.docCounter)).toBe(c.programId);
      expect(await nextSeqOf(c, asset)).toBe(1);
    });
  }
});

describe('보증금과 연산량(TC-N-04, 2판)', () => {
  it('TC-N-04: 첫 기록 = SAS 기록 + 문서 카운터, 둘째 기록 = SAS 기록만. 각각 ≤ 3,000,000 lamports. create_record 연산량을 잼', async () => {
    const c = await ctx();
    const s = await setupLocal();
    const { holder, asset } = await freshHolderAsset(c, 'n04');
    const measure = async (seq: number) => {
      const r = await rec(c, s, { holder, asset, seq });
      const payerBefore = await balance(c, c.feePayer.address);
      const sig = await send(c, r.ix, holder);
      const payerAfter = await balance(c, c.feePayer.address);
      const tx = await c.rpc.getTransaction(sig, { commitment: COMMITMENT, encoding: 'base64', maxSupportedTransactionVersion: 0 }).send();
      const fee = BigInt(tx!.meta!.fee);
      const consumed = (tx!.meta!.logMessages ?? []).flatMap((l) => {
        const m = /^Program (\S+) consumed (\d+) of (\d+) compute units$/.exec(l);
        return m && m[1] === REGISTRY_PROGRAM_ADDRESS ? [Number(m[2])] : [];
      });
      expect(consumed.length).toBeGreaterThan(0);
      return { r, deposit: payerBefore - payerAfter - fee, fee, cu: consumed[0]! };
    };
    const one = await measure(0);
    const two = await measure(1);
    const lamportsOf = async (a: Address) => BigInt((await c.rpc.getAccountInfo(a, { encoding: 'base64', commitment: COMMITMENT }).send()).value!.lamports);
    const recRent = await lamportsOf(one.r.attestation);
    const counterRent = await lamportsOf(one.r.docCounter);
    expect(one.deposit).toBe(recRent + counterRent);
    expect(two.deposit).toBe(await lamportsOf(two.r.attestation));
    expect(one.deposit).toBeLessThanOrEqual(3_000_000n);
    expect(one.cu).toBeLessThan(200_000);
    const line = `TC-N-04(2판): create_record 연산량 첫 기록 ${one.cu}·둘째 ${two.cu} compute units(한도 200000). 보증금 첫 기록 ${one.deposit}(기록 ${recRent} + 카운터 ${counterRent})·둘째 ${two.deposit} lamports, 수수료 ${one.fee}`;
    console.log(line);
    if (process.env.PPR_CU_OUT) writeFileSync(process.env.PPR_CU_OUT, line + '\n');
  });
});
