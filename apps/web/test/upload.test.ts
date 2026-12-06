/**
 * 보유자 올리기의 계산(2판 M1, 설계서 5.2·6.3·6.4절, ADR-0006).
 * - B2 "기록 있음" = SAS 소유이고 자료가 비어 있지 않을 때만(recordExists). 남이 돈만 보낸 주소(시스템 소유)는 "없음".
 *   올리기 화면의 "이미 있음"과 정정 대상 고르기(nextCorrection)가 같은 규칙을 씀.
 * - 다음 순번: 문서 카운터 ["doc", asset, doc_type]의 next_seq(없으면 0).
 * - 기록 주소: recordNonceV2(asset, docType, seq, correction, holder) → SAS attestation(credential, 양식, nonce). 정정은 원본의 양식.
 * - 거래(create_record): 납부자·payer = 수수료 지갑(noop), 보유자 서명, 정정이면 앞 기록 주소.
 * - 같은 파일: 이 기기에서 올린 파일 목록(파일 지문 → 기록)에서 찾음(파일과 그 지문은 서버로 보내지 않음).
 */
import { describe, it, expect } from 'vitest';
import {
  getAddressDecoder, getAddressEncoder, getCompiledTransactionMessageDecoder, type Address, type Blockhash,
} from '@solana/kit';
import { deriveAttestationPda } from 'sas-lib';
import { ATTESTATION_ACCOUNT_SIZE_V2, ATTESTATION_OFFSETS_V2, SAS_PROGRAM_ADDRESS, encodeRecordDataV2, parseBundleV2, recordNonceV2, toHex } from '@ppr/core';
import { ApiError, ServerUnreachableError } from '../lib/api';
import {
  REGISTRY_PROGRAM_ADDRESS, config2Pda, docCounterPda, getConfigV2Encoder, getCreateRecordInstructionDataDecoder, getDocCounterEncoder, issuer2Pda,
} from '@ppr/registry-client';
import { parseAddresses } from '../lib/config';
import { recordAddressV2 } from '../lib/record-address';
import { buildRecordTxV2 } from '../lib/tx';
import {
  CorrectionLimitError, NoOriginalError, UploadedFiles, nextCorrection, nextSeq, prepareUpload, readCurrentSchema, readExists, recordExists, settleSendError, type MultiRpc,
} from '../lib/upload';

const addr = (n: number): Address => getAddressDecoder().decode(new Uint8Array(32).fill(n));
const bytesOf = (a: Address) => new Uint8Array(getAddressEncoder().encode(a));
const SYSTEM = '11111111111111111111111111111111';
const SAS = SAS_PROGRAM_ADDRESS;
const ASSET = addr(21);
const HOLDER = addr(22);
const SCHEMA = addr(11);
const OLD_SCHEMA = addr(12);

async function addresses() {
  return parseAddresses({
    cluster: 'localnet', program: REGISTRY_PROGRAM_ADDRESS, authority: addr(8), attester: addr(2), credential: addr(1), schema: SCHEMA,
    config: await config2Pda(REGISTRY_PROGRAM_ADDRESS), feePayer: addr(5),
  });
}

type Wire = { owner: string; data: readonly [string, 'base64']; lamports: bigint; executable: boolean; space: bigint } | null;
const acct = (owner: string, data: Uint8Array): Wire => ({ owner, data: [Buffer.from(data).toString('base64'), 'base64'], lamports: 5n, executable: false, space: BigInt(data.length) });

/** 주소 → 계정(없으면 null). getMultipleAccounts·getAccountInfo 둘 다 */
function fakeRpc(accts: Map<string, Wire>) {
  const rpc = {
    getMultipleAccounts: (as: Address[]) => ({ send: async () => ({ context: { slot: 1n }, value: as.map((a) => accts.get(a) ?? null) }) }),
    getAccountInfo: (a: Address) => ({ send: async () => ({ context: { slot: 1n }, value: accts.get(a) ?? null }) }),
    getLatestBlockhash: () => ({ send: async () => ({ value: { blockhash: addr(77) as unknown as Blockhash, lastValidBlockHeight: 99n } }) }),
  };
  return rpc;
}

describe('B2 기록 있음 규칙', () => {
  it('돈만 들어 있는 주소는 없음으로(B2)', async () => {
    expect(recordExists(null)).toBe(false);
    expect(recordExists({ owner: SYSTEM, data: new Uint8Array(0) })).toBe(false);
    expect(recordExists({ owner: SAS, data: new Uint8Array(0) })).toBe(false);
    expect(recordExists({ owner: REGISTRY_PROGRAM_ADDRESS, data: new Uint8Array(80) })).toBe(false);
    expect(recordExists({ owner: SAS, data: new Uint8Array(253) })).toBe(true);
    // 여러 주소를 한 번에 읽을 때도 같은 규칙: 돈만 보낸 시스템 계정은 "없음"
    const a1 = addr(31), a2 = addr(32), a3 = addr(33);
    const rpc = fakeRpc(new Map([[a1, acct(SAS, new Uint8Array(253))], [a2, acct(SYSTEM, new Uint8Array(0))]]));
    expect(await readExists(rpc as unknown as MultiRpc, [a1, a2, a3])).toEqual([true, false, false]);
  });

  it('정정 대상 고를 때도 같은 규칙', async () => {
    const a = await addresses();
    const at = { asset: ASSET, holder: HOLDER, docType: 3, seq: 2 };
    const original = await recordAddressV2(a, { ...at, schema: OLD_SCHEMA, correction: 0 });
    const c1 = await recordAddressV2(a, { ...at, schema: OLD_SCHEMA, correction: 1 });
    // 정정 1번 자리에 남이 돈만 보내 둠: "있음"으로 보면 2번으로 건너뛰어 체인이 거부함(앞 기록 없음, 6015)
    const rpc = fakeRpc(new Map([[original, acct(SAS, new Uint8Array(253))], [c1, acct(SYSTEM, new Uint8Array(0))]]));
    expect(await nextCorrection(rpc as unknown as MultiRpc, a, { ...at, schema: OLD_SCHEMA })).toEqual({ correction: 1, previous: original });
    // 원본이 돈만 든 주소면 원본이 없는 것
    const rpc2 = fakeRpc(new Map([[original, acct(SYSTEM, new Uint8Array(0))]]));
    await expect(nextCorrection(rpc2 as unknown as MultiRpc, a, { ...at, schema: OLD_SCHEMA })).rejects.toBeInstanceOf(NoOriginalError);
  });

  it('정정은 3건까지: 1~3이 모두 있으면 CorrectionLimitError', async () => {
    const a = await addresses();
    const at = { asset: ASSET, holder: HOLDER, docType: 3, seq: 0, schema: SCHEMA };
    const m = new Map<string, Wire>();
    for (const c of [0, 1, 2, 3]) m.set(await recordAddressV2(a, { ...at, correction: c }), acct(SAS, new Uint8Array(253)));
    await expect(nextCorrection(fakeRpc(m) as unknown as MultiRpc, a, at)).rejects.toBeInstanceOf(CorrectionLimitError);
  });
});

describe('다음 순번과 기록 주소', () => {
  it('nextSeq: 카운터가 없으면 0, 있으면 next_seq(등록부 소유일 때만)', async () => {
    const counter = await docCounterPda(ASSET, 4);
    const data = new Uint8Array(getDocCounterEncoder().encode({ asset: ASSET, docType: 4, nextSeq: 7, schema: SCHEMA }));
    expect(await nextSeq(fakeRpc(new Map()) as never, ASSET, 4)).toBe(0);
    expect(await nextSeq(fakeRpc(new Map([[counter, acct(REGISTRY_PROGRAM_ADDRESS, data)]])) as never, ASSET, 4)).toBe(7);
    // 남이 돈만 보낸 카운터 주소는 카운터가 아님
    expect(await nextSeq(fakeRpc(new Map([[counter, acct(SYSTEM, new Uint8Array(0))]])) as never, ASSET, 4)).toBe(0);
  });

  it('recordAddressV2 = deriveAttestationPda(credential, 양식, recordNonceV2(asset, docType, seq, correction, holder))', async () => {
    const a = await addresses();
    const nonce = recordNonceV2(bytesOf(ASSET), 9, 3, 1, bytesOf(HOLDER));
    const [want] = await deriveAttestationPda({ credential: a.credential, schema: OLD_SCHEMA, nonce: getAddressDecoder().decode(nonce) });
    expect(await recordAddressV2(a, { asset: ASSET, holder: HOLDER, docType: 9, seq: 3, correction: 1, schema: OLD_SCHEMA })).toBe(want);
  });
});

describe('create_record 거래(2판)', () => {
  it('원본: config 양식, 순번 그대로, 납부자는 수수료 지갑, 앞 기록 없음', async () => {
    const a = await addresses();
    const rpc = fakeRpc(new Map());
    const docHash = new Uint8Array(32).fill(9);
    const b = await buildRecordTxV2({ rpc, addresses: a }, { holder: HOLDER, asset: ASSET, docType: 0x8000, seq: 5, docHash });
    expect(b.attestation).toBe(await recordAddressV2(a, { asset: ASSET, holder: HOLDER, docType: 0x8000, seq: 5, correction: 0, schema: SCHEMA }));
    const msg = getCompiledTransactionMessageDecoder().decode(b.transaction.messageBytes);
    expect(msg.staticAccounts[0]).toBe(a.feePayer);
    const ix = msg.instructions.at(-1)!;
    const d = getCreateRecordInstructionDataDecoder().decode(ix.data!);
    expect([d.docType, d.seq, d.correction, d.reason, toHex(new Uint8Array(d.docHash))]).toEqual([0x8000, 5, 0, 0, toHex(docHash)]);
    const accts = ix.accountIndices!.map((i) => msg.staticAccounts[i]);
    expect(accts[3]).toBe(await issuer2Pda(HOLDER));
    expect(accts[5]).toBe(await docCounterPda(ASSET, 0x8000));
    expect(accts[8]).toBe(SCHEMA);
    expect(accts[9]).toBe(b.attestation);
  });

  it('정정: 원본의 양식으로 주소를 계산하고 앞 기록(정정 순번 − 1)을 넘김, 사유가 없으면 만들지 않음', async () => {
    const a = await addresses();
    const rpc = fakeRpc(new Map());
    const p = { holder: HOLDER, asset: ASSET, docType: 2, seq: 1, docHash: new Uint8Array(32).fill(4), correction: 2, reason: 1 as const, schema: OLD_SCHEMA };
    const b = await buildRecordTxV2({ rpc, addresses: a }, p);
    const msg = getCompiledTransactionMessageDecoder().decode(b.transaction.messageBytes);
    const accts = msg.instructions.at(-1)!.accountIndices!.map((i) => msg.staticAccounts[i]);
    expect(accts[8]).toBe(OLD_SCHEMA);
    expect(accts[12]).toBe(await recordAddressV2(a, { asset: ASSET, holder: HOLDER, docType: 2, seq: 1, correction: 1, schema: OLD_SCHEMA }));
    await expect(buildRecordTxV2({ rpc, addresses: a }, { ...p, reason: 0 as never })).rejects.toThrow(RangeError);
  });
});

describe('꾸러미와 같은 파일', () => {
  it('prepareUpload: 소금으로 지문, 2판 꾸러미에 자산·문서 종류·순번·소금·지문·원본', () => {
    const file = { name: '보험증권.pdf', bytes: new TextEncoder().encode('모의 보험증권') };
    const salt = new Uint8Array(32).fill(3);
    const p = prepareUpload({ asset: ASSET, holder: HOLDER, docType: 3, seq: 0, file, now: 1_796_187_785, salt, period: '2026' });
    const { manifest, files } = parseBundleV2(p.bundle);
    expect(manifest.version).toBe(2);
    expect(manifest.entries).toHaveLength(1);
    const e = manifest.entries[0]!;
    expect([e.asset, e.docType, e.seq, e.correction, e.signer, e.salt, e.docHash, e.fileName, e.period]).toEqual([
      ASSET, 3, 0, 0, HOLDER, toHex(salt), toHex(p.docHash), '보험증권.pdf', '2026',
    ]);
    expect(e.nonce).toBe(toHex(recordNonceV2(bytesOf(ASSET), 3, 0, 0, bytesOf(HOLDER))));
    expect(files.get(e.nonce)).toEqual(file.bytes);
  });

  it('이 기기에서 올린 파일은 파일 지문으로 찾음(보유자마다 따로, 저장이 막혀도 동작)', async () => {
    const mem = new Map<string, string>();
    const store = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, v); } };
    const bytes = new TextEncoder().encode('같은 파일');
    const u = new UploadedFiles(HOLDER, store);
    expect(await u.find(bytes)).toBeNull();
    await u.add(bytes, { record: addr(40), asset: ASSET, docType: 6, createdAt: 1_796_000_000, docHash: 'ab'.repeat(32) });
    expect(await u.find(bytes)).toEqual({ record: addr(40), asset: ASSET, docType: 6, createdAt: 1_796_000_000, docHash: 'ab'.repeat(32) });
    expect(await new UploadedFiles(addr(41), store).find(bytes)).toBeNull();
    // 저장 칸에 파일 이름·파일 내용이 들어가지 않음(지문만)
    expect([...mem.values()].join('')).not.toContain('같은 파일');
    const broken = { getItem: () => { throw new Error('막힘'); }, setItem: () => { throw new Error('막힘'); } };
    const u2 = new UploadedFiles(HOLDER, broken);
    await u2.add(bytes, { record: addr(40), asset: ASSET, docType: 6, createdAt: 1, docHash: 'cd'.repeat(32) });
    expect(await u2.find(bytes)).not.toBeNull();
  });
});

describe('최종 검토 I-2: 확정을 확인하지 못한 뒤 다시 보내도 같은 파일이 두 번 올라가지 않음(settleSendError)', () => {
  const HASH = new Uint8Array(32).fill(0xab);
  const OTHER = new Uint8Array(32).fill(0xcd);
  /** 그 기록 주소에 지문 hash로 남은 2판 기록 계정(SAS 소유, 253바이트) */
  const recordAcct = (hash: Uint8Array, createdAt = 1_796_000_000) => {
    const b = new Uint8Array(ATTESTATION_ACCOUNT_SIZE_V2);
    b[0] = 2;
    b.set(encodeRecordDataV2(bytesOf(ASSET), 1, 0, 0, hash, 0, createdAt), ATTESTATION_OFFSETS_V2.data);
    return acct(SAS, b);
  };
  const p = { asset: ASSET, holder: HOLDER, docType: 1, seq: 0 };
  const noSleep = async () => {};
  const already = new ApiError('ALREADY_RECORDED', 409);
  const notConfirmed = new ApiError('NOT_CONFIRMED', 504, { signature: 'sig' });

  it('ALREADY_RECORDED인데 그 기록의 지문이 내 것 → 올라감(landed, 기록 주소와 남은 시각). 순번 경쟁으로 보지 않음', async () => {
    const a = await addresses();
    const at = await recordAddressV2(a, { ...p, schema: SCHEMA });
    const rpc = fakeRpc(new Map([[at, recordAcct(HASH, 1_796_000_123)]]));
    const r = await settleSendError(already, { rpc: rpc as never, addresses: a, p, docHash: HASH, sleep: noSleep });
    expect(r).toEqual({ kind: 'landed', record: at, createdAt: 1_796_000_123 });
  });

  it('ALREADY_RECORDED·6016인데 다른 지문 → 순번 경쟁(seqRace)', async () => {
    const a = await addresses();
    const at = await recordAddressV2(a, { ...p, schema: SCHEMA });
    const rpc = fakeRpc(new Map([[at, recordAcct(OTHER)]]));
    expect((await settleSendError(already, { rpc: rpc as never, addresses: a, p, docHash: HASH, sleep: noSleep })).kind).toBe('seqRace');
    const race = new ApiError('CHAIN_REJECTED', 400, { code: 6016 });
    expect((await settleSendError(race, { rpc: rpc as never, addresses: a, p, docHash: HASH, sleep: noSleep })).kind).toBe('seqRace');
  });

  it('연결이 끊김·NOT_CONFIRMED: 그 기록 주소를 몇 번 다시 읽어 올라갔으면 landed, 끝내 없으면 다시 보내기(sendFailed)', async () => {
    const a = await addresses();
    const at = await recordAddressV2(a, { ...p, schema: SCHEMA });
    const accts = new Map<string, Wire>();
    const rpc = fakeRpc(accts);
    let reads = 0;
    const sleep = async () => { reads++; if (reads === 2) accts.set(at, recordAcct(HASH, 1_796_000_200)); };
    expect(await settleSendError(new ServerUnreachableError(new TypeError('x')), { rpc: rpc as never, addresses: a, p, docHash: HASH, sleep, tries: 4 }))
      .toEqual({ kind: 'landed', record: at, createdAt: 1_796_000_200 });
    accts.clear();
    const none = await settleSendError(notConfirmed, { rpc: rpc as never, addresses: a, p, docHash: HASH, sleep: noSleep, tries: 3 });
    expect(none.kind).toBe('sendFailed');
  });

  it('정정이면 원본의 양식(schema)과 정정 순번으로 주소를 계산함. 서명 취소·한도 같은 다른 실패는 읽지 않고 그대로', async () => {
    const a = await addresses();
    const fix = { ...p, correction: 1, schema: OLD_SCHEMA };
    const at = await recordAddressV2(a, fix);
    const rpc = fakeRpc(new Map([[at, recordAcct(HASH)]]));
    expect((await settleSendError(already, { rpc: rpc as never, addresses: a, p: fix, docHash: HASH, sleep: noSleep })).kind).toBe('landed');
    const limit = new ApiError('LIMIT_REACHED', 429);
    expect((await settleSendError(limit, { rpc: rpc as never, addresses: a, p, docHash: HASH, sleep: noSleep })).kind).toBe('limit');
  });
});

describe('최종 검토 Minor 4: 원본의 양식은 보내기 직전 체인 설정(config2.schema)에서 읽음', () => {
  it('설정 계정의 schema를 돌려주고, 읽지 못하거나 등록부 계정이 아니면 주소표의 schema', async () => {
    const a = await addresses();
    const NEW_SCHEMA = addr(13);
    const cfg = new Uint8Array(getConfigV2Encoder().encode({ admin: addr(7), pendingAdmin: addr(0), credential: a.credential, schema: NEW_SCHEMA }));
    const ok = fakeRpc(new Map([[a.config, acct(REGISTRY_PROGRAM_ADDRESS, cfg)]]));
    expect(await readCurrentSchema(ok as never, a)).toBe(NEW_SCHEMA);
    expect(await readCurrentSchema(fakeRpc(new Map()) as never, a)).toBe(SCHEMA);
    expect(await readCurrentSchema(fakeRpc(new Map([[a.config, acct(SYSTEM, cfg)]])) as never, a)).toBe(SCHEMA);
    const down = { getAccountInfo: () => ({ send: async () => { throw new TypeError('down'); } }) };
    expect(await readCurrentSchema(down as never, a)).toBe(SCHEMA);
  });
});
