/**
 * 판정기 2판(Task C3, ADR-0006, 설계서 5.6절): judge(순수 계산)와 load·readTrust(가짜 rpc로 체인 읽기).
 * - judge: 문서별 요약, 필수 문서, 정정, 해지·업그레이드 표시, 지워진 흔적(gaps), 투명성(trust.ok)
 * - load: 걸러 읽기에 SAS 기록 구분값 memcmp(offset 0)와 등록부 계정 구분값, 같은 minContextSlot, 잇기·중복(IssuerV2가 있는 보유자만)
 */
import { describe, expect, it } from 'vitest';
import { getAddressDecoder, getAddressEncoder, getBase58Encoder, getBase64Decoder, type Address } from '@solana/kit';
import { ATTESTATION_ACCOUNT_SIZE_V2, ATTESTATION_OFFSETS_V2, REVOKE_REASON, SAS_PROGRAM_ADDRESS, encodeRecordDataV2, requiredDocs } from '@ppr/core';
import {
  REGISTRY_PROGRAM_ADDRESS, attesterPda, authorityPda, config2Pda, issuer2Pda, programDataPda,
  getAssetLinkEncoder, getAssetV2Encoder, getConfigV2Encoder, getDocCounterEncoder, getIssuerV2Encoder,
} from '@ppr/registry-client';
import {
  AssetNotFoundError, judge, load, originalRecordSchema, readTrust, toCanonicalJson,
  type JudgeInputV2, type JudgeRpcV2, type TrustInfo,
} from '../src';

const addr = (n: number): Address => getAddressDecoder().decode(new Uint8Array(32).fill(n));
const bytesOf = (a: string) => new Uint8Array(getAddressEncoder().encode(a as Address));
const SAS = SAS_PROGRAM_ADDRESS as Address;
const PROGRAM = REGISTRY_PROGRAM_ADDRESS;
const CLOCK = 'SysvarC1ock11111111111111111111111111111111' as Address;
const LOADER = 'BPFLoaderUpgradeab1e11111111111111111111111' as Address;

// ---- judge(순수) ----

const ATTESTER = addr(2);
const trustOk = (o: Partial<TrustInfo> = {}): TrustInfo => ({
  credential: addr(1), credentialAuthority: addr(3), expectedAuthority: addr(3),
  authorizedSigners: [ATTESTER], attester: ATTESTER, upgradeAuthority: addr(4), lastDeployAt: 500, ok: true, ...o,
});
let n = 0;
const row = (docType: number, seq: number, createdAt: number, o: Partial<JudgeInputV2['records'][number]> = {}): JudgeInputV2['records'][number] => ({
  address: addr(100 + (n++ % 100)), docType, seq, correction: 0, docHash: 'ab'.repeat(32), reason: 0, createdAt, schema: addr(11), signer: ATTESTER, ...o,
});
const input = (o: Partial<JudgeInputV2> = {}): JudgeInputV2 => ({
  asset: { address: addr(50), holder: addr(51), assetType: 1, idHash: '09'.repeat(32), registeredAt: 900 },
  records: [], counters: [], holderIssuer: { revokedAt: 0, revokeReason: 0 }, duplicates: [], linkedFrom: null,
  trust: trustOk(), now: 5000, slot: 77, ...o,
});

describe('judge(2판, 순수 계산)', () => {
  it('trust.ok false when signers 2개: 서명자 목록이 [attester]가 아니면 ok false 그대로 결과에(경고 재료)', () => {
    const t = trustOk({ authorizedSigners: [ATTESTER, addr(9)], ok: false });
    const r = judge(input({ trust: t }));
    expect(r.trust.ok).toBe(false);
    expect(r.trust.authorizedSigners).toEqual([ATTESTER, addr(9)]);
  });

  it('gaps: 카운터 3, 기록 2 → [{docType, counter:3, found:2}]. 카운터와 원본 수가 같으면 없음', () => {
    const r = judge(input({
      records: [row(1, 0, 1000), row(1, 1, 1100), row(2, 0, 1200)],
      counters: [{ docType: 1, nextSeq: 3 }, { docType: 2, nextSeq: 1 }],
    }));
    expect(r.gaps).toEqual([{ docType: 1, counter: 3, found: 2 }]);
  });

  it('gaps: 정정 기록은 원본으로 세지 않음(원본 하나가 지워지고 정정만 남아도 흔적)', () => {
    const r = judge(input({
      records: [row(4, 0, 1000), row(4, 0, 1100, { correction: 1, reason: 1 }), row(4, 1, 1200, { correction: 1, reason: 1 })],
      counters: [{ docType: 4, nextSeq: 2 }],
    }));
    expect(r.gaps).toEqual([{ docType: 4, counter: 2, found: 1 }]);
  });

  it('afterUpgrade 표시: createdAt < lastDeployAt인 기록에만. lastDeployAt이 없으면 붙이지 않음', () => {
    const recs = [row(1, 0, 400), row(1, 1, 500), row(1, 2, 600)];
    const r = judge(input({ records: recs, counters: [{ docType: 1, nextSeq: 3 }] }));
    expect(r.records.map((x) => x.flags)).toEqual([['afterUpgrade'], [], []]);
    const none = judge(input({ records: recs, counters: [{ docType: 1, nextSeq: 3 }], trust: trustOk({ lastDeployAt: null }) }));
    expect(none.records.every((x) => x.flags.length === 0)).toBe(true);
  });

  it('required: 감정평가서만 있으면 나머지 has false(requiredDocs(assetType) 차례)', () => {
    const r = judge(input({ records: [row(1, 0, 1000)], counters: [{ docType: 1, nextSeq: 1 }] }));
    expect(r.required).toEqual(requiredDocs(1).map((docType) => ({ docType, has: docType === 1 })));
  });

  it('required: 플랫폼 목록에 없는 자산 종류면 빈 목록(던지지 않음)', () => {
    expect(judge(input({ asset: { ...input().asset, assetType: 200 } })).required).toEqual([]);
  });

  it('해지 뒤 기록 revokedSigner: 보유자가 해지됐으면(계산 시각 전) 그 보유자의 기록에 revokedSigner, 사유가 열쇠 유출이면 leakDispute도. holderRevoked에 시각·사유', () => {
    const r = judge(input({
      records: [row(1, 0, 1000), row(1, 1, 2000)], counters: [{ docType: 1, nextSeq: 2 }],
      holderIssuer: { revokedAt: 1500, revokeReason: REVOKE_REASON.KEY_LEAKED },
    }));
    expect(r.records.map((x) => x.flags)).toEqual([['revokedSigner', 'leakDispute'], ['revokedSigner', 'leakDispute']]);
    expect(r.holderRevoked).toEqual({ at: 1500, reason: REVOKE_REASON.KEY_LEAKED });
    // 계산 시각보다 뒤의 해지는 그때 없었음
    const before = judge(input({ records: [row(1, 0, 1000)], counters: [{ docType: 1, nextSeq: 1 }], holderIssuer: { revokedAt: 9000, revokeReason: 1 } }));
    expect(before.records[0]!.flags).toEqual([]);
    expect(before.holderRevoked).toBeNull();
  });

  it('정정된 원본 corrected true: 같은 (문서 종류, 순번)에 더 큰 정정 순번이 있으면 참. 마지막 정정은 거짓. docs의 corrected는 정정된 순번 수', () => {
    const orig = row(3, 0, 1000);
    const c1 = row(3, 0, 1100, { correction: 1, reason: 1 });
    const other = row(3, 1, 1200);
    const r = judge(input({ records: [other, c1, orig], counters: [{ docType: 3, nextSeq: 2 }] }));
    const by = (a: string) => r.records.find((x) => x.address === a)!;
    expect(by(orig.address).corrected).toBe(true);
    expect(by(c1.address).corrected).toBe(false);
    expect(by(other.address).corrected).toBe(false);
    expect(r.docs).toEqual([{ docType: 3, uploads: 2, lastAt: 1200, corrected: 1 }]);
    // 기록은 올린 시각 순
    expect(r.records.map((x) => x.address)).toEqual([orig.address, c1.address, other.address]);
  });

  it('서명자 칸이 attester가 아닌 기록은 세지 않음(발급 권한의 서명자가 바뀐 경우, trust 경고와 함께)', () => {
    const r = judge(input({ records: [row(1, 0, 1000), row(1, 1, 1100, { signer: addr(9) })], counters: [{ docType: 1, nextSeq: 2 }] }));
    expect(r.records).toHaveLength(1);
    expect(r.docs).toEqual([{ docType: 1, uploads: 1, lastAt: 1000, corrected: 0 }]);
  });

  it('계산 시각 뒤에 올라온 기록과 등록된 중복 자산은 그때 없었음. 결과 칸은 입력 그대로(linkedFrom, slot, computedAt = now, intro null)', () => {
    const r = judge(input({
      records: [row(1, 0, 1000), row(1, 1, 6000)], counters: [{ docType: 1, nextSeq: 2 }],
      duplicates: [{ asset: addr(61), registeredAt: 800 }, { asset: addr(62), registeredAt: 7000 }],
      linkedFrom: { asset: addr(70), oldHolderSigned: false },
    }));
    expect(r.records).toHaveLength(1);
    expect(r.duplicates).toEqual([{ asset: addr(61), registeredAt: 800 }]);
    expect(r).toMatchObject({ asset: addr(50), holder: addr(51), assetType: 1, registeredAt: 900, computedAt: 5000, slot: 77, linkedFrom: { asset: addr(70), oldHolderSigned: false }, intro: null });
    expect(r.gaps).toEqual([]); // 흔적은 계산 시각과 상관없이 체인의 원본 수로 봄
  });

  it('toCanonicalJson: JudgeResultV2의 열쇠 차례 그대로, 정수만', () => {
    const r = judge(input({ records: [row(1, 0, 1000)], counters: [{ docType: 1, nextSeq: 1 }] }));
    const keys = Object.keys(JSON.parse(toCanonicalJson(r)));
    expect(keys).toEqual(['asset', 'holder', 'assetType', 'registeredAt', 'computedAt', 'slot', 'linkedFrom', 'duplicates', 'docs', 'required', 'records', 'gaps', 'trust', 'holderRevoked', 'intro']);
    expect(() => toCanonicalJson({ ...r, computedAt: 1.5 })).toThrow();
  });
});

// ---- load·readTrust(가짜 rpc) ----

type Acct = { address: Address; owner: Address; data: Uint8Array };
type Filter = { dataSize?: bigint; memcmp?: { offset: bigint; bytes: string; encoding: string } };

function attestationV2(o: { address: Address; asset: Address; credential: Address; schema: Address; docType: number; seq: number; correction?: number; createdAt: number; signer: Address }): Acct {
  const b = new Uint8Array(ATTESTATION_ACCOUNT_SIZE_V2);
  b[0] = 2;
  b.set(bytesOf(o.credential), ATTESTATION_OFFSETS_V2.credential);
  b.set(bytesOf(o.schema), ATTESTATION_OFFSETS_V2.schema);
  const data = encodeRecordDataV2(bytesOf(o.asset), o.docType, o.seq, o.correction ?? 0, new Uint8Array(32).fill(0xab), o.correction ? 1 : 0, o.createdAt);
  new DataView(b.buffer).setUint32(ATTESTATION_OFFSETS_V2.dataLen, data.length, true);
  b.set(data, ATTESTATION_OFFSETS_V2.data);
  b.set(bytesOf(o.signer), ATTESTATION_OFFSETS_V2.signer);
  return { address: o.address, owner: SAS, data: b };
}
function credentialAcct(address: Address, authority: Address, signers: Address[]): Acct {
  const name = new TextEncoder().encode('ppr');
  const b = new Uint8Array(1 + 32 + 4 + name.length + 4 + 32 * signers.length);
  const dv = new DataView(b.buffer);
  b[0] = 0;
  b.set(bytesOf(authority), 1);
  dv.setUint32(33, name.length, true);
  b.set(name, 37);
  dv.setUint32(37 + name.length, signers.length, true);
  signers.forEach((s, i) => b.set(bytesOf(s), 41 + name.length + 32 * i));
  return { address, owner: SAS, data: b };
}
function programDataAcct(address: Address, slot: bigint, authority: Address | null): Acct {
  const b = new Uint8Array(45 + 16);
  const dv = new DataView(b.buffer);
  dv.setUint32(0, 3, true);
  dv.setBigUint64(4, slot, true);
  b[12] = authority ? 1 : 0;
  if (authority) b.set(bytesOf(authority), 13);
  return { address, owner: LOADER, data: b };
}
function clockBytes(slot: bigint, ts: bigint): Uint8Array {
  const b = new Uint8Array(40);
  const dv = new DataView(b.buffer);
  dv.setBigUint64(0, slot, true);
  dv.setBigInt64(32, ts, true);
  return b;
}
const enc = <T>(e: { encode: (v: T) => Uint8Array | ArrayLike<number> }, v: T) => new Uint8Array(e.encode(v) as ArrayLike<number>);

function fakeRpc(accounts: Acct[], o: { contextSlot?: bigint; blockTimes?: Record<string, number> } = {}) {
  const all = [...accounts, { address: CLOCK, owner: addr(99), data: clockBytes(77n, 5000n) }];
  const calls: { method: string; args: unknown[] }[] = [];
  const b64 = (b: Uint8Array) => getBase64Decoder().decode(b);
  const wire = (a: Acct) => ({ lamports: 1n, owner: a.owner, executable: false, space: BigInt(a.data.length), data: [b64(a.data), 'base64'] as const });
  const ctxSlot = o.contextSlot ?? 1234n;
  const rpc: JudgeRpcV2 = {
    getAccountInfo: (address, cfg) => ({
      send: async () => {
        calls.push({ method: 'getAccountInfo', args: [address, cfg] });
        const a = all.find((x) => x.address === address);
        // 실제 rpc처럼 dataSlice가 있으면 그 범위만 돌려줌
        const ds = (cfg as { dataSlice?: { offset: number; length: number } }).dataSlice;
        const sliced = a && ds ? { ...a, data: a.data.slice(ds.offset, ds.offset + ds.length) } : a;
        return { context: { slot: ctxSlot }, value: sliced ? wire(sliced) : null };
      },
    }),
    getProgramAccounts: (program, cfg) => ({
      send: async () => {
        calls.push({ method: 'getProgramAccounts', args: [program, cfg] });
        const filters = (cfg as { filters: Filter[] }).filters;
        return all.filter((a) => a.owner === program && filters.every((f) => {
          if (f.dataSize !== undefined) return BigInt(a.data.length) === f.dataSize;
          const m = f.memcmp!;
          const want = new Uint8Array(getBase58Encoder().encode(m.bytes));
          return want.every((v, i) => a.data[Number(m.offset) + i] === v);
        })).map((a) => ({ pubkey: a.address, account: wire(a) }));
      },
    }),
    getBlockTime: (slot) => ({
      send: async () => {
        calls.push({ method: 'getBlockTime', args: [slot] });
        const t = o.blockTimes?.[String(slot)];
        if (t === undefined) throw new Error('블록 시각 없음');
        return BigInt(t);
      },
    }),
  };
  return { rpc, calls };
}

async function chain(o: { signers?: Address[]; authority?: Address } = {}) {
  const CRED = addr(1), SCHEMA = addr(11), HOLDER = addr(51), OTHER = addr(52), STRANGER = addr(53);
  const ID = new Uint8Array(32).fill(9);
  const ASSET = addr(50), DUP_OK = addr(60), DUP_NO_ISSUER = addr(61), OLD = addr(70);
  const attester = await attesterPda(PROGRAM);
  const authority = await authorityPda(PROGRAM);
  const issuer = (signer: Address, revokedAt = 0n): Acct => ({
    address: '' as Address, owner: PROGRAM,
    data: enc(getIssuerV2Encoder(), { signer, kind: 6, nameHash: new Uint8Array(32), registeredAt: 800n, revokedAt, revokeReason: 0, reserved: new Uint8Array(64) }),
  });
  const asset2 = (address: Address, holder: Address, registeredAt: bigint): Acct => ({
    address, owner: PROGRAM, data: enc(getAssetV2Encoder(), { holder, assetType: 1, idHash: ID, registeredAt }),
  });
  const accounts: Acct[] = [
    { address: await config2Pda(PROGRAM), owner: PROGRAM, data: enc(getConfigV2Encoder(), { admin: addr(80), pendingAdmin: addr(0), credential: CRED, schema: SCHEMA }) },
    asset2(ASSET, HOLDER, 900n),
    { ...issuer(HOLDER), address: await issuer2Pda(HOLDER, PROGRAM) },
    asset2(DUP_OK, OTHER, 950n),
    { ...issuer(OTHER), address: await issuer2Pda(OTHER, PROGRAM) },
    asset2(DUP_NO_ISSUER, STRANGER, 960n), // 보유자에게 IssuerV2가 없음(옛 자료 등): 중복에 넣지 않음
    { address: addr(30), owner: PROGRAM, data: enc(getDocCounterEncoder(), { asset: ASSET, docType: 1, nextSeq: 3, schema: SCHEMA }) },
    { address: addr(31), owner: PROGRAM, data: enc(getDocCounterEncoder(), { asset: OLD, docType: 1, nextSeq: 9, schema: SCHEMA }) },
    { address: addr(32), owner: PROGRAM, data: enc(getAssetLinkEncoder(), { oldAsset: OLD, newAsset: ASSET, oldHolderSigned: true, linkedAt: 990n }) },
    attestationV2({ address: addr(40), asset: ASSET, credential: CRED, schema: SCHEMA, docType: 1, seq: 0, createdAt: 1000, signer: attester }),
    attestationV2({ address: addr(41), asset: ASSET, credential: CRED, schema: SCHEMA, docType: 1, seq: 1, createdAt: 1100, signer: attester }),
    attestationV2({ address: addr(42), asset: OLD, credential: CRED, schema: SCHEMA, docType: 1, seq: 0, createdAt: 1000, signer: attester }),
    attestationV2({ address: addr(43), asset: ASSET, credential: addr(5), schema: SCHEMA, docType: 2, seq: 0, createdAt: 1000, signer: attester }), // 다른 발급 권한
    credentialAcct(CRED, o.authority ?? authority, o.signers ?? [attester]),
    programDataAcct(await programDataPda(PROGRAM), 600n, addr(81)),
  ];
  return { accounts, ASSET, DUP_OK, OLD, CRED, SCHEMA, attester, authority };
}

describe('load·readTrust(2판, 가짜 rpc)', () => {
  it('자산 하나를 읽어 판정: 기록 2건(우리 발급 권한·이 자산만), 카운터 3 → gaps, 잇기(옛 보유자 서명 있음), 중복은 IssuerV2가 있는 보유자의 것만', async () => {
    const c = await chain();
    const { rpc } = fakeRpc(c.accounts, { blockTimes: { 600: 1050 } });
    const inp = await load(rpc, c.ASSET);
    expect(inp.asset).toEqual({ address: c.ASSET, holder: addr(51), assetType: 1, idHash: '09'.repeat(32), registeredAt: 900 });
    expect(inp.records.map((r) => r.address)).toEqual([addr(40), addr(41)]);
    expect(inp.records[0]).toMatchObject({ docType: 1, seq: 0, correction: 0, createdAt: 1000, schema: c.SCHEMA, signer: c.attester, docHash: 'ab'.repeat(32) });
    expect(inp.counters).toEqual([{ docType: 1, nextSeq: 3 }]);
    expect(inp.linkedFrom).toEqual({ asset: c.OLD, oldHolderSigned: true });
    expect(inp.duplicates).toEqual([{ asset: c.DUP_OK, registeredAt: 950 }]);
    expect(inp.holderIssuer).toEqual({ revokedAt: 0, revokeReason: 0 });
    expect(inp).toMatchObject({ now: 5000, slot: 77 });
    const r = judge(inp);
    expect(r.gaps).toEqual([{ docType: 1, counter: 3, found: 2 }]);
    // 마지막 배포(slot 600 → 1050) 앞의 기록에만 afterUpgrade
    expect(r.records.map((x) => x.flags)).toEqual([['afterUpgrade'], []]);
    expect(r.trust).toEqual({
      credential: c.CRED, credentialAuthority: c.authority, expectedAuthority: c.authority,
      authorizedSigners: [c.attester], attester: c.attester, upgradeAuthority: addr(81), lastDeployAt: 1050, ok: true,
    });
  });

  it('걸러 읽기: SAS 기록은 크기 253 + 구분값 2(offset 0) + credential + asset, 등록부 계정은 크기 + 구분값(AssetV2와 AssetLink가 같은 81바이트)', async () => {
    const c = await chain();
    const { rpc, calls } = fakeRpc(c.accounts, { blockTimes: { 600: 1050 } });
    await load(rpc, c.ASSET);
    const gpas = calls.filter((x) => x.method === 'getProgramAccounts').map((x) => ({ program: x.args[0], filters: (x.args[1] as { filters: Filter[] }).filters }));
    const sas = gpas.filter((g) => g.program === SAS);
    expect(sas).toHaveLength(1);
    expect(sas[0]!.filters[0]).toEqual({ dataSize: 253n });
    expect(sas[0]!.filters[1]).toEqual({ memcmp: { offset: 0n, bytes: '3', encoding: 'base58' } }); // [2]의 base58
    expect(sas[0]!.filters.slice(2).map((f) => Number(f.memcmp!.offset))).toEqual([33, 101]);
    for (const g of gpas.filter((x) => x.program === PROGRAM)) {
      expect(g.filters[0]!.dataSize).toBeDefined();
      expect(Number(g.filters[1]!.memcmp!.offset)).toBe(0);
      expect(new Uint8Array(getBase58Encoder().encode(g.filters[1]!.memcmp!.bytes)).length).toBe(8);
    }
  });

  it('모든 읽기는 처음 읽은 슬롯을 minContextSlot으로(옵션으로 받은 값이 있으면 첫 읽기에도)', async () => {
    const c = await chain();
    const { rpc, calls } = fakeRpc(c.accounts, { contextSlot: 4321n, blockTimes: { 600: 1050 } });
    await load(rpc, c.ASSET, { minContextSlot: 4000n });
    const reads = calls.filter((x) => x.method !== 'getBlockTime');
    expect((reads[0]!.args[1] as { minContextSlot?: bigint }).minContextSlot).toBe(4000n);
    for (const x of reads.slice(1)) expect((x.args[1] as { minContextSlot?: bigint }).minContextSlot, x.method).toBe(4321n);
  });

  it('자산이 아니면(없음, 잇기 계정처럼 크기는 같고 구분값이 다른 계정) 걸러 읽기 없이 AssetNotFoundError', async () => {
    const c = await chain();
    const { rpc, calls } = fakeRpc(c.accounts);
    await expect(load(rpc, addr(32))).rejects.toBeInstanceOf(AssetNotFoundError);
    await expect(load(rpc, addr(200))).rejects.toBeInstanceOf(AssetNotFoundError);
    expect(calls.some((x) => x.method === 'getProgramAccounts')).toBe(false);
  });

  it('readTrust: 서명자가 2개면 ok false, 권한자가 등록부 PDA가 아니면 ok false, 업그레이드 권한이 없으면(고정) null, 블록 시각을 못 읽으면 lastDeployAt null', async () => {
    const two = await chain({ signers: [await attesterPda(PROGRAM), addr(9)] });
    const t2 = await readTrust(fakeRpc(two.accounts, { blockTimes: { 600: 1050 } }).rpc, { program: PROGRAM, credential: two.CRED });
    expect(t2.ok).toBe(false);
    expect(t2.authorizedSigners).toHaveLength(2);
    const wrongAuth = await chain({ authority: addr(80) });
    expect((await readTrust(fakeRpc(wrongAuth.accounts).rpc, { program: PROGRAM, credential: wrongAuth.CRED })).ok).toBe(false);

    const fixed = await chain();
    const pd = fixed.accounts.findIndex((a) => a.owner === LOADER);
    fixed.accounts[pd] = programDataAcct(fixed.accounts[pd]!.address, 600n, null);
    const t = await readTrust(fakeRpc(fixed.accounts).rpc, { program: PROGRAM, credential: fixed.CRED });
    expect(t).toMatchObject({ upgradeAuthority: null, lastDeployAt: null, ok: true });
  });

  it('readTrust: ProgramData는 머리 45바이트만 읽음(dataSlice, 2판 M0 판정). 결과는 전체를 읽을 때와 같음', async () => {
    const c = await chain();
    const pdAddr = await programDataPda(PROGRAM);
    const i = c.accounts.findIndex((a) => a.address === pdAddr);
    // 실제 ProgramData처럼 머리 뒤에 프로그램 바이트(약 330KB)가 붙어 있음
    const big = new Uint8Array(45 + 330_440);
    big.set(c.accounts[i]!.data.subarray(0, 45));
    big.fill(0xee, 45);
    c.accounts[i] = { ...c.accounts[i]!, data: big };
    const { rpc, calls } = fakeRpc(c.accounts, { blockTimes: { 600: 1050 } });
    const t = await readTrust(rpc, { program: PROGRAM, credential: c.CRED }, { minContextSlot: 9n });
    expect(t).toEqual({
      credential: c.CRED, credentialAuthority: c.authority, expectedAuthority: c.authority,
      authorizedSigners: [c.attester], attester: c.attester, upgradeAuthority: addr(81), lastDeployAt: 1050, ok: true,
    });
    const pdCall = calls.find((x) => x.method === 'getAccountInfo' && x.args[0] === pdAddr)!;
    expect(pdCall.args[1]).toEqual({ commitment: 'confirmed', encoding: 'base64', minContextSlot: 9n, dataSlice: { offset: 0, length: 45 } });
    // 발급 권한 계정은 자르지 않음(서명자 목록 길이가 정해져 있지 않음)
    const credCall = calls.find((x) => x.method === 'getAccountInfo' && x.args[0] === c.CRED)!;
    expect((credCall.args[1] as { dataSlice?: unknown }).dataSlice).toBeUndefined();
  });

  it('readTrust: 발급 권한 계정이 없으면 ok false(던지지 않음)', async () => {
    const c = await chain();
    const t = await readTrust(fakeRpc(c.accounts.filter((a) => a.address !== c.CRED)).rpc, { program: PROGRAM, credential: c.CRED });
    expect(t).toMatchObject({ credentialAuthority: '', authorizedSigners: [], ok: false });
  });

  it('originalRecordSchema: 기록 계정의 65번째 바이트부터 양식 주소(정정 거래는 원본의 양식으로). 기록이 아니면 던짐', async () => {
    const c = await chain();
    const { rpc } = fakeRpc(c.accounts);
    expect(await originalRecordSchema(rpc, addr(40))).toBe(c.SCHEMA);
    await expect(originalRecordSchema(rpc, addr(200))).rejects.toThrow();
    await expect(originalRecordSchema(rpc, addr(32))).rejects.toThrow(); // 등록부 계정
  });
});

