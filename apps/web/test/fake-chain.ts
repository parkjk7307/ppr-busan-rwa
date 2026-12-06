/**
 * 단위 시험용 가짜 체인(체인 없음). getAccountInfo·getProgramAccounts를 계정 목록과 걸러 읽기 조건(dataSize, memcmp)으로 답하고 부른 것을 적어 둠.
 * 자산·기록(SAS attestation)·기록 시각·설정·Clock 계정을 만드는 도우미를 함께 둠. lib/assets.ts·lib/recompute.ts 시험과 중계 서버 대조 시험이 같이 씀.
 */
import { getAddressDecoder, getAddressEncoder, getBase58Encoder, type Address } from '@solana/kit';
import { ATTESTATION_ACCOUNT_SIZE, ATTESTATION_OFFSETS, SAS_PROGRAM_ADDRESS, encodeRecordData } from '@ppr/core';
import {
  REGISTRY_PROGRAM_ADDRESS, attesterPda, configPda, getAssetEncoder, getConfigEncoder, getRecordTimeEncoder,
} from '@ppr/registry-client/v1';
import type { WebAddresses } from '../lib/config';

export const addr = (n: number): Address => getAddressDecoder().decode(new Uint8Array(32).fill(n));
const bytesOf = (a: Address) => new Uint8Array(getAddressEncoder().encode(a));

export const PROGRAM = REGISTRY_PROGRAM_ADDRESS;
export const SAS = SAS_PROGRAM_ADDRESS as Address;
export const CLOCK = 'SysvarC1ock11111111111111111111111111111111' as Address;
export const CRED = addr(1);
export const SCHEMAS = [addr(11), addr(12), addr(13), ...Array.from({ length: 5 }, () => addr(0))];
export const HOLDER = addr(3);

export type Acct = { address: Address; owner: Address; data: Uint8Array };

/** 주소표: 설정·발급 권한 주소는 등록부 프로그램에서 계산한 PDA(중계 서버가 쓰는 것과 같게) */
export async function fakeAddresses(): Promise<WebAddresses> {
  // 1판 가짜 체인(M1·M2가 옮김): 1판 양식 셋을 schemas 칸에 직접 둠(2판 주소표 파일에는 없는 칸, D-M0-5)
  return {
    cluster: 'localnet', program: PROGRAM, authority: addr(8), attester: await attesterPda(PROGRAM), credential: CRED, schema: SCHEMAS[0],
    schemas: [SCHEMAS[0], SCHEMAS[1], SCHEMAS[2]], config: await configPda(PROGRAM), feePayer: addr(5),
  };
}

export async function configAcct(): Promise<Acct> {
  return {
    address: await configPda(PROGRAM), owner: PROGRAM,
    data: new Uint8Array(getConfigEncoder().encode({ admin: addr(7), credential: CRED, schemas: SCHEMAS })),
  };
}

export function clockAcct(now: number, slot: number): Acct {
  const b = new Uint8Array(40);
  new DataView(b.buffer).setBigUint64(0, BigInt(slot), true);
  new DataView(b.buffer).setBigInt64(32, BigInt(now), true);
  return { address: CLOCK, owner: addr(99), data: b };
}

const emptyItems = () => Array.from({ length: 4 }, () => ({ code: 0, periodSec: 0 }));

/** 자산 계정 하나(약속 판 0: 주어진 항목들, startsAt = registeredAt) */
export function assetAcct(address: Address, o: { assetType?: number; idFill?: number; registeredAt: number; items?: { code: number; periodSec: number }[]; holder?: Address;
  /** 약속 판 여럿(주면 items·registeredAt 대신 이것). endsAt 0은 지금 판 */
  versions?: { startsAt: number; endsAt: number; items: { code: number; periodSec: number }[] }[] }): Acct {
  const items = o.items ?? [{ code: 1, periodSec: 60 }];
  return {
    address, owner: PROGRAM,
    data: new Uint8Array(getAssetEncoder().encode({
      holder: o.holder ?? HOLDER, assetType: o.assetType ?? 1, idHash: new Uint8Array(32).fill(o.idFill ?? 9),
      registeredAt: BigInt(o.registeredAt), versionCount: o.versions?.length ?? 1,
      versions: Array.from({ length: 4 }, (_, v) => (o.versions?.[v]
        ? { startsAt: BigInt(o.versions[v]!.startsAt), endsAt: BigInt(o.versions[v]!.endsAt), items: [...o.versions[v]!.items, ...emptyItems()].slice(0, 4) }
        : o.versions ? { startsAt: 0n, endsAt: 0n, items: emptyItems() } : v === 0
        ? { startsAt: BigInt(o.registeredAt), endsAt: 0n, items: [...items, ...emptyItems()].slice(0, 4) }
        : { startsAt: 0n, endsAt: 0n, items: emptyItems() })),
    })),
  };
}

/** 기록 하나(SAS attestation 계정)와 그 기록 시각 계정. 서명자 칸은 발급 권한 PDA */
export async function recordAccts(o: { address: Address; timeAddress: Address; asset: Address; item: number; period: number; createdAt: number; signer?: Address; docHash?: Uint8Array; correction?: number; version?: number; reason?: number }): Promise<Acct[]> {
  const b = new Uint8Array(ATTESTATION_ACCOUNT_SIZE);
  b.set(bytesOf(CRED), ATTESTATION_OFFSETS.credential);
  b.set(bytesOf(SCHEMAS[o.item - 1]!), ATTESTATION_OFFSETS.schema);
  const data = encodeRecordData({ asset: bytesOf(o.asset), version: o.version ?? 0, period: o.period, correction: o.correction ?? 0, docHash: o.docHash ?? new Uint8Array(32), reason: o.reason ?? 0 });
  new DataView(b.buffer).setUint32(ATTESTATION_OFFSETS.dataLen, data.length, true);
  b.set(data, ATTESTATION_OFFSETS.data);
  b.set(bytesOf(o.signer ?? (await attesterPda(PROGRAM))), ATTESTATION_OFFSETS.signer);
  const time = new Uint8Array(getRecordTimeEncoder().encode({
    asset: o.asset, attestation: o.address, item: o.item, version: o.version ?? 0, period: o.period, correction: o.correction ?? 0, createdAt: BigInt(o.createdAt),
  }));
  return [{ address: o.address, owner: SAS, data: b }, { address: o.timeAddress, owner: PROGRAM, data: time }];
}

type Filter = { dataSize?: bigint; memcmp?: { offset: bigint; bytes: string; encoding: string } };
export type GpaCall = { program: Address; config: { filters: Filter[]; dataSlice?: unknown; commitment?: string; encoding?: string } };

/** 가짜 rpc. 걸러 읽기 조건은 실제 체인처럼 적용하고(dataSlice는 무시), 부른 것을 적어 둠 */
export function fakeRpc(accounts: Acct[]) {
  const gpa: GpaCall[] = [];
  const reads: Address[] = [];
  const wire = (a: Acct) => ({
    lamports: 1n, owner: a.owner, executable: false, space: BigInt(a.data.length), rentEpoch: 0n,
    data: [Buffer.from(a.data).toString('base64'), 'base64'] as const,
  });
  const rpc = {
    getAccountInfo: (address: Address) => ({
      send: async () => {
        reads.push(address);
        const a = accounts.find((x) => x.address === address);
        return { context: { slot: 0n }, value: a ? wire(a) : null };
      },
    }),
    getProgramAccounts: (program: Address, cfg: unknown) => ({
      send: async () => {
        const config = cfg as GpaCall['config'];
        gpa.push({ program, config });
        return accounts.filter((a) => a.owner === program && config.filters.every((f) => {
          if (f.dataSize !== undefined) return BigInt(a.data.length) === f.dataSize;
          const want = new Uint8Array(getBase58Encoder().encode(f.memcmp!.bytes));
          const at = Number(f.memcmp!.offset);
          return want.every((v, i) => a.data[at + i] === v);
        })).map((a) => ({ pubkey: a.address, account: wire(a) }));
      },
    }),
  };
  return { rpc, gpa, reads };
}
