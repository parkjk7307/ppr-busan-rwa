import { describe, expect, it } from 'vitest';
import { getAddressDecoder, getAddressEncoder, getBase58Encoder, getBase64Decoder, type Address } from '@solana/kit';
import { SAS_PROGRAM_ADDRESS } from '@ppr/core';
import { ATTESTATION_ACCOUNT_SIZE, ATTESTATION_OFFSETS, encodeRecordData, toHex } from '@ppr/core';
import {
  ASSET_DISCRIMINATOR, ASSET_SIZE, ISSUER_DISCRIMINATOR, RECORD_TIME_DISCRIMINATOR, REGISTRY_PROGRAM_ADDRESS,
  getAssetEncoder, getIssuerEncoder, getRecordTimeEncoder,
} from '@ppr/registry-client/v1';
import { AssetNotFoundError, ID_HASH_OFFSET, load, loadAndJudge, toSafeNumber, type JudgeRpc } from '../../src/v1/load';

const addr = (n: number): Address => getAddressDecoder().decode(new Uint8Array(32).fill(n));
const bytesOf = (a: Address) => new Uint8Array(getAddressEncoder().encode(a));
const b64 = (b: Uint8Array) => getBase64Decoder().decode(b);
const SAS = SAS_PROGRAM_ADDRESS as Address;
const PROGRAM = REGISTRY_PROGRAM_ADDRESS;
const CLOCK = 'SysvarC1ock11111111111111111111111111111111';

const CRED = addr(1), SCHEMAS = [addr(11), addr(12), addr(13), ...Array.from({ length: 5 }, () => addr(0))];
const ATTESTER = addr(2), HOLDER = addr(3), ASSET = addr(4), OTHER_ASSET = addr(5), OTHER_HOLDER = addr(6);
const ID_HASH = new Uint8Array(32).fill(9);
const config = { credential: CRED, schemas: SCHEMAS };

type Acct = { address: Address; owner: Address; data: Uint8Array };

function attestation(o: { address: Address; asset?: Address; schema?: Address; version?: number; period?: number; correction?: number; docHash?: Uint8Array; reason?: number; credential?: Address; signer?: Address }): Acct {
  const b = new Uint8Array(ATTESTATION_ACCOUNT_SIZE);
  b.set(bytesOf(o.credential ?? CRED), ATTESTATION_OFFSETS.credential);
  b.set(bytesOf(o.schema ?? SCHEMAS[0]!), ATTESTATION_OFFSETS.schema);
  const data = encodeRecordData({
    asset: bytesOf(o.asset ?? ASSET), version: o.version ?? 0, period: o.period ?? 0, correction: o.correction ?? 0,
    docHash: o.docHash ?? new Uint8Array(32), reason: o.reason ?? 0,
  });
  new DataView(b.buffer).setUint32(ATTESTATION_OFFSETS.dataLen, data.length, true);
  b.set(data, ATTESTATION_OFFSETS.data);
  b.set(bytesOf(o.signer ?? ATTESTER), ATTESTATION_OFFSETS.signer);
  return { address: o.address, owner: SAS, data: b };
}

const assetAcct = (address: Address, o: { holder?: Address; idHash?: Uint8Array; registeredAt?: bigint } = {}): Acct => ({
  address, owner: PROGRAM,
  data: new Uint8Array(getAssetEncoder().encode({
    holder: o.holder ?? HOLDER, assetType: 1, idHash: o.idHash ?? ID_HASH, registeredAt: o.registeredAt ?? 1000n, versionCount: 1,
    versions: [
      { startsAt: 1000n, endsAt: 0n, items: [{ code: 1, periodSec: 60 }, { code: 2, periodSec: 120 }, { code: 0, periodSec: 0 }, { code: 0, periodSec: 0 }] },
      { startsAt: 0n, endsAt: 0n, items: [0, 1, 2, 3].map(() => ({ code: 0, periodSec: 0 })) },
      { startsAt: 0n, endsAt: 0n, items: [0, 1, 2, 3].map(() => ({ code: 0, periodSec: 0 })) },
      { startsAt: 0n, endsAt: 0n, items: [0, 1, 2, 3].map(() => ({ code: 0, periodSec: 0 })) },
    ],
  })),
});

const timeAcct = (address: Address, o: { attestation: Address; asset?: Address; item?: number; version?: number; period?: number; correction?: number; createdAt?: bigint }): Acct => ({
  address, owner: PROGRAM,
  data: new Uint8Array(getRecordTimeEncoder().encode({
    asset: o.asset ?? ASSET, attestation: o.attestation, item: o.item ?? 1, version: o.version ?? 0, period: o.period ?? 0,
    correction: o.correction ?? 0, createdAt: o.createdAt ?? 1100n,
  })),
});

const issuerAcct = (address: Address, revokedAt: bigint, revokeReason: number): Acct => ({
  address, owner: PROGRAM,
  data: new Uint8Array(getIssuerEncoder().encode({ signer: HOLDER, kind: 6, nameHash: new Uint8Array(32), registeredAt: 900n, revokedAt, revokeReason, reserved: new Uint8Array(31) })),
});

function clockBytes(slot: bigint, ts: bigint): Uint8Array {
  const b = new Uint8Array(40);
  const dv = new DataView(b.buffer);
  dv.setBigUint64(0, slot, true);
  dv.setBigInt64(32, ts, true);
  return b;
}

type Filter = { dataSize?: bigint; memcmp?: { offset: bigint; bytes: string; encoding: string } };
/** 가짜 rpc: 계정 목록과 걸러 읽기(dataSize, memcmp base58)를 흉내 냄. 부른 기록을 calls에 남김 */
function fakeRpc(accounts: Acct[], clock = { slot: 77n, ts: 5000n }) {
  const all = [...accounts, { address: CLOCK as Address, owner: addr(99), data: clockBytes(clock.slot, clock.ts) }];
  const calls: { method: string; args: unknown[] }[] = [];
  const wire = (a: Acct) => ({ lamports: 1n, owner: a.owner, executable: false, space: BigInt(a.data.length), data: [b64(a.data), 'base64'] as const });
  const rpc: JudgeRpc = {
    getAccountInfo: (address, cfg) => ({
      send: async () => {
        calls.push({ method: 'getAccountInfo', args: [address, cfg] });
        const a = all.find((x) => x.address === address);
        return { value: a ? wire(a) : null };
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
          const at = Number(m.offset);
          return want.every((v, i) => a.data[at + i] === v);
        })).map((a) => ({ pubkey: a.address, account: wire(a) }));
      },
    }),
  };
  return { rpc, calls };
}

const args = { asset: ASSET, config, attester: ATTESTER, program: PROGRAM };

describe('load: 체인 읽기', () => {
  const R = [addr(21), addr(22), addr(23)];
  const base = (): Acct[] => [
    assetAcct(ASSET),
    attestation({ address: R[0]!, period: 0 }),
    attestation({ address: R[1]!, period: 1, schema: SCHEMAS[1]!, docHash: new Uint8Array(32).fill(0xab) }),
    attestation({ address: R[2]!, period: 2 }),
    timeAcct(addr(31), { attestation: R[0]!, period: 0, createdAt: 1100n }),
    timeAcct(addr(32), { attestation: R[1]!, item: 2, period: 1, createdAt: 1200n }),
    // 다른 자산의 시각 계정 1건
    timeAcct(addr(33), { attestation: addr(24), asset: OTHER_ASSET, createdAt: 1300n }),
  ];

  it('기록 3건 중 시각 계정이 없는 1건은 createdAt null, 다른 자산의 시각 계정은 쓰지 않음', async () => {
    const { rpc } = fakeRpc(base());
    const r = await load(rpc, args);
    expect(r.records.map((x) => [x.address, x.item, x.period, x.createdAt])).toEqual([
      [R[0], 1, 0, 1100], [R[1], 2, 1, 1200], [R[2], 1, 2, null],
    ]);
    expect(r.records[1]!.docHash).toBe('ab'.repeat(32));
    expect(r.records[0]!.docHash).toBe('00'.repeat(32));
    expect(r.records[0]!.signer).toBe(ATTESTER);
    expect(r.attester).toBe(ATTESTER);
  });

  it('자산 정보, 체인 시계의 now/slot, 지금 판의 쓰는 자리만', async () => {
    const { rpc, calls } = fakeRpc(base());
    const r = await load(rpc, args);
    expect(r.now).toBe(5000);
    expect(r.slot).toBe(77);
    expect(r.asset).toEqual({
      address: ASSET, holder: HOLDER, assetType: 1, idHash: toHex(ID_HASH), registeredAt: 1000, versionCount: 1,
      versions: [{ startsAt: 1000, endsAt: 0, items: [{ code: 1, periodSec: 60 }, { code: 2, periodSec: 120 }] }],
    });
    // 모든 읽기가 confirmed
    for (const c of calls) expect((c.args[1] as { commitment: string }).commitment).toBe('confirmed');
    expect(calls.some((c) => c.method === 'getAccountInfo' && c.args[0] === CLOCK)).toBe(true);
  });

  it('우리 양식이 아닌 기록, 다른 발급 권한의 기록, 다른 자산의 기록은 버린다', async () => {
    const accts = [
      ...base(),
      attestation({ address: addr(41), schema: addr(77) }), // 우리 양식 아님
      attestation({ address: addr(42), credential: addr(78) }), // 다른 발급 권한
      attestation({ address: addr(43), asset: OTHER_ASSET }), // 다른 자산
      attestation({ address: addr(44), schema: addr(0) }), // 안 쓰는 자리(0)와 같은 양식 취급 금지
    ];
    const r = await load(fakeRpc(accts).rpc, args);
    expect(r.records.map((x) => x.address)).toEqual([R[0], R[1], R[2]]);
  });

  it('시각 계정의 칸이 기록과 맞지 않으면 null(던지지 않음)', async () => {
    for (const bad of [{ item: 2 }, { version: 1 }, { period: 5 }, { correction: 1 }, { asset: OTHER_ASSET }]) {
      const accts = [assetAcct(ASSET), attestation({ address: R[0]! }), timeAcct(addr(31), { attestation: R[0]!, ...bad })];
      const r = await load(fakeRpc(accts).rpc, args);
      expect(r.records).toHaveLength(1);
      expect(r.records[0]!.createdAt).toBeNull();
    }
  });

  it('시각 계정 읽기는 구분값(0번 자리)과 자산 자리 조건을 쓴다', async () => {
    const { rpc, calls } = fakeRpc(base());
    await load(rpc, args);
    const gpa = calls.filter((c) => c.method === 'getProgramAccounts' && c.args[0] === PROGRAM);
    const rt = gpa.map((c) => (c.args[1] as { filters: Filter[] }).filters).find((f) => f.some((x) => x.dataSize === 87n))!;
    expect(rt.some((f) => f.memcmp?.offset === 0n && f.memcmp.bytes === (getBase58EncoderDecode(RECORD_TIME_DISCRIMINATOR)))).toBe(true);
    expect(rt.some((f) => f.memcmp?.offset === 8n && f.memcmp.bytes === ASSET)).toBe(true);
  });

  it('보유자 서명자 정보: 있으면 해지 정보, 없으면 null', async () => {
    const issuerAddr = (await import('@ppr/registry-client/v1')).issuerPda(HOLDER, PROGRAM);
    const none = await load(fakeRpc(base()).rpc, args);
    expect(none.holderIssuer).toBeNull();
    const revoked = await load(fakeRpc([...base(), issuerAcct(await issuerAddr, 4000n, 1)]).rpc, args);
    expect(revoked.holderIssuer).toEqual({ revokedAt: 4000, revokeReason: 1 });
    const live = await load(fakeRpc([...base(), issuerAcct(await issuerAddr, 0n, 0)]).rpc, args);
    expect(live.holderIssuer).toEqual({ revokedAt: 0, revokeReason: 0 });
  });

  it('중복: 같은 식별값의 다른 자산을 등록 시각, 주소 차례로. 자기 자신과 다른 식별값은 뺀다', async () => {
    const accts = [
      ...base(),
      assetAcct(addr(52), { holder: OTHER_HOLDER, registeredAt: 900n }),
      assetAcct(addr(51), { holder: OTHER_HOLDER, registeredAt: 900n }),
      assetAcct(addr(53), { holder: OTHER_HOLDER, registeredAt: 800n }),
      assetAcct(addr(54), { holder: OTHER_HOLDER, idHash: new Uint8Array(32).fill(8) }),
    ];
    const r = await load(fakeRpc(accts).rpc, args);
    expect(r.duplicates).toEqual([
      { asset: addr(53), registeredAt: 800 }, { asset: addr(51), registeredAt: 900 }, { asset: addr(52), registeredAt: 900 },
    ]);
  });

  it('id_hash 자리는 생성된 코덱 배치에서 구해 41', () => {
    expect(ID_HASH_OFFSET).toBe(41);
    expect(ASSET_SIZE).toBe(226);
    expect(ASSET_DISCRIMINATOR.length).toBe(8);
  });

  it('자산이 없으면 던진다', async () => {
    await expect(load(fakeRpc([]).rpc, args)).rejects.toThrow(/자산/);
  });

  it('없는 주소(또는 자산이 아닌 계정)는 AssetNotFoundError이고, 비싼 걸러 읽기(getProgramAccounts)를 하지 않음(P2 코드 리뷰 1)', async () => {
    for (const accts of [[], [{ address: ASSET, owner: addr(98), data: new Uint8Array(ASSET_SIZE) }]] as Acct[][]) {
      const { rpc, calls } = fakeRpc(accts);
      const e = await load(rpc, args).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(AssetNotFoundError);
      expect((e as AssetNotFoundError).asset).toBe(ASSET);
      expect(calls.filter((c) => c.method === 'getProgramAccounts')).toEqual([]);
      expect(calls.map((c) => c.method)).toEqual(['getAccountInfo']);
    }
  });

  it('안전한 정수 범위를 넘는 숫자는 분명하게 던진다', () => {
    expect(toSafeNumber(5n, 'x')).toBe(5);
    expect(() => toSafeNumber(2n ** 60n, 'registeredAt')).toThrow(/registeredAt/);
  });

  it('loadAndJudge는 load 결과를 judgeAsset에 넘긴 결과', async () => {
    const res = await loadAndJudge(fakeRpc(base()).rpc, args);
    expect(res.asset).toBe(ASSET);
    expect(res.computedAt).toBe(5000);
    expect(res.slot).toBe(77);
    expect(res.outOfRule).toBe(0);
    expect(res.items.map((i) => [i.item, i.records])).toEqual([[1, 2], [2, 1]]);
  });
});

import { getBase58Decoder } from '@solana/kit';
function getBase58EncoderDecode(b: Uint8Array): string { return getBase58Decoder().decode(b); }
void ISSUER_DISCRIMINATOR; void RECORD_TIME_DISCRIMINATOR;
