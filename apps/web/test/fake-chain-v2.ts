/**
 * 2판 가짜 체인(2판 M2): 판정기 2판 load가 읽는 계정(config2·IssuerV2·AssetV2·SAS 기록·발급 권한·ProgramData·Clock)을 만들고
 * 걸러 읽기 조건(크기·memcmp)을 실제 체인처럼 적용한다. 기록 주소는 화면과 같은 recordAddressV2로 계산한다.
 */
import { getAddressDecoder, getBase58Encoder, type Address } from '@solana/kit';
import { ATTESTATION_ACCOUNT_SIZE_V2, ATTESTATION_OFFSETS_V2, SAS_PROGRAM_ADDRESS, encodeRecordDataV2 } from '@ppr/core';
import {
  REGISTRY_PROGRAM_ADDRESS, attesterPda, authorityPda, config2Pda, getAssetV2Encoder, getConfigV2Encoder, getIssuerV2Encoder, issuer2Pda, programDataPda,
} from '@ppr/registry-client';
import { recordAddressV2 } from '../lib/record-address';
import type { WebAddresses } from '../lib/config';

export const PROGRAM = REGISTRY_PROGRAM_ADDRESS;
const SAS = SAS_PROGRAM_ADDRESS as Address;
const LOADER = 'BPFLoaderUpgradeab1e11111111111111111111111' as Address;
const CLOCK = 'SysvarC1ock11111111111111111111111111111111' as Address;
export const addrV2 = (n: number): Address => getAddressDecoder().decode(new Uint8Array(32).fill(n));
const bytesOf = (a: Address) => new Uint8Array(getBase58Encoder().encode(a));
export const CRED_V2 = addrV2(1);
export const SCHEMA_V2 = addrV2(11);

type Acct = { address: Address; owner: Address; data: Uint8Array };
export type V2Asset = { address: Address; holder: Address; assetType: number; idFill: number; registeredAt: number };
export type V2Record = { asset: Address; holder: Address; docType: number; seq: number; correction?: number; docHash: Uint8Array; createdAt: number; signer?: Address };
export type V2Issuer = { signer: Address; revokedAt?: number; revokeReason?: number };

/** 화면 주소표(2판 칸만 의미 있음) */
export async function v2Addresses(): Promise<WebAddresses> {
  return {
    cluster: 'localnet', program: PROGRAM, authority: await authorityPda(PROGRAM), attester: await attesterPda(PROGRAM), credential: CRED_V2,
    schema: SCHEMA_V2, schemas: [SCHEMA_V2, SCHEMA_V2, SCHEMA_V2], config: await config2Pda(PROGRAM), feePayer: addrV2(90),
  } as WebAddresses;
}

export async function v2Chain(o: { issuers: V2Issuer[]; assets: V2Asset[]; records: V2Record[]; now?: number }) {
  const attester = await attesterPda(PROGRAM);
  const authority = await authorityPda(PROGRAM);
  const all: Acct[] = [];
  for (const i of o.issuers) {
    all.push({
      address: await issuer2Pda(i.signer, PROGRAM), owner: PROGRAM,
      data: new Uint8Array(getIssuerV2Encoder().encode({
        signer: i.signer, kind: 6, nameHash: new Uint8Array(32), registeredAt: 800n, revokedAt: BigInt(i.revokedAt ?? 0), revokeReason: i.revokeReason ?? 0, reserved: new Uint8Array(64),
      })),
    });
  }
  for (const a of o.assets) {
    all.push({
      address: a.address, owner: PROGRAM,
      data: new Uint8Array(getAssetV2Encoder().encode({ holder: a.holder, assetType: a.assetType, idHash: new Uint8Array(32).fill(a.idFill), registeredAt: BigInt(a.registeredAt) })),
    });
  }
  const addresses: Address[] = [];
  for (const r of o.records) {
    const address = await recordAddressV2({ credential: CRED_V2 }, { asset: r.asset, holder: r.holder, docType: r.docType, seq: r.seq, correction: r.correction ?? 0, schema: SCHEMA_V2 });
    addresses.push(address);
    const b = new Uint8Array(ATTESTATION_ACCOUNT_SIZE_V2);
    b[0] = 2;
    b.set(bytesOf(CRED_V2), ATTESTATION_OFFSETS_V2.credential);
    b.set(bytesOf(SCHEMA_V2), ATTESTATION_OFFSETS_V2.schema);
    const d = encodeRecordDataV2(bytesOf(r.asset), r.docType, r.seq, r.correction ?? 0, r.docHash, r.correction ? 1 : 0, r.createdAt);
    new DataView(b.buffer).setUint32(ATTESTATION_OFFSETS_V2.dataLen, d.length, true);
    b.set(d, ATTESTATION_OFFSETS_V2.data);
    b.set(bytesOf(r.signer ?? attester), ATTESTATION_OFFSETS_V2.signer);
    all.push({ address, owner: SAS, data: b });
  }
  const name = new TextEncoder().encode('ppr');
  const cred = new Uint8Array(1 + 32 + 4 + name.length + 4 + 32);
  const cdv = new DataView(cred.buffer);
  cred.set(bytesOf(authority), 1);
  cdv.setUint32(33, name.length, true);
  cred.set(name, 37);
  cdv.setUint32(37 + name.length, 1, true);
  cred.set(bytesOf(attester), 41 + name.length);
  const pd = new Uint8Array(45 + 64);
  new DataView(pd.buffer).setUint32(0, 3, true);
  new DataView(pd.buffer).setBigUint64(4, 600n, true);
  const clock = new Uint8Array(40);
  new DataView(clock.buffer).setBigUint64(0, 77n, true);
  new DataView(clock.buffer).setBigInt64(32, BigInt(o.now ?? 5000), true);
  all.push(
    { address: await config2Pda(PROGRAM), owner: PROGRAM, data: new Uint8Array(getConfigV2Encoder().encode({ admin: addrV2(80), pendingAdmin: addrV2(0), credential: CRED_V2, schema: SCHEMA_V2 })) },
    { address: CRED_V2, owner: SAS, data: cred },
    { address: await programDataPda(PROGRAM), owner: LOADER, data: pd },
    { address: CLOCK, owner: addrV2(99), data: clock },
  );
  const wire = (a: Acct) => ({ lamports: 1n, owner: a.owner, executable: false, space: BigInt(a.data.length), rentEpoch: 0n, data: [Buffer.from(a.data).toString('base64'), 'base64'] as const });
  type F = { dataSize?: bigint; memcmp?: { offset: bigint; bytes: string } };
  let gpaCalls = 0;
  const rpc = {
    getAccountInfo: (a: Address, cfg?: { dataSlice?: { offset: number; length: number } }) => ({
      send: async () => {
        const x = all.find((y) => y.address === a);
        const ds = cfg?.dataSlice;
        return { context: { slot: 77n }, value: x ? wire(ds ? { ...x, data: x.data.slice(ds.offset, ds.offset + ds.length) } : x) : null };
      },
    }),
    getProgramAccounts: (program: Address, cfg: { filters: F[] }) => ({
      send: async () => {
        gpaCalls++;
        return all.filter((x) => x.owner === program && cfg.filters.every((f) => {
          if (f.dataSize !== undefined) return BigInt(x.data.length) === f.dataSize;
          const want = new Uint8Array(getBase58Encoder().encode(f.memcmp!.bytes));
          return want.every((v, i) => x.data[Number(f.memcmp!.offset) + i] === v);
        })).map((x) => ({ pubkey: x.address, account: wire(x) }));
      },
    }),
    getBlockTime: () => ({ send: async () => 1050n }),
  };
  return { rpc, records: addresses, gpaCount: () => gpaCalls };
}
