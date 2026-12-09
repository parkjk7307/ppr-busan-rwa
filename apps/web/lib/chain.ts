/**
 * 브라우저의 체인 읽기(계획의 공통 규칙 "체인 읽기(브라우저)"). rpc, 체인 시계, 설정 계정, 보유자 목록(SCR-07), 내 자산(SCR-04).
 * - 확정 수준은 confirmed, rpc는 @ppr/chain retryingRpc로 한 겹 감쌈.
 * - "지금"은 기기 시계가 아니라 체인 Clock(unix_timestamp)으로 정함(Review Focus 3).
 */
import { createSolanaRpc, getBase58Decoder, getBase64Encoder, type Address, type Rpc, type SolanaRpcApi } from '@solana/kit';
import { retryingRpc } from '@ppr/chain';
import { toHex } from '@ppr/core';
import type { JudgeRpc } from '@ppr/judge/v1';
import { ISSUER_DISCRIMINATOR, getIssuerDecoder, getIssuerSize } from '@ppr/registry-client/v1';
import {
  ASSET_V2_DISCRIMINATOR, ASSET_V2_SIZE, CONFIG_V2_DISCRIMINATOR, CONFIG_V2_SIZE, ISSUER_V2_DISCRIMINATOR, ISSUER_V2_SIZE,
  config2Pda, getAssetV2Decoder, getConfigV2Decoder, getIssuerV2Decoder, issuer2Pda,
} from '@ppr/registry-client';
import { WEB_CONFIG, type WebAddresses } from './config';

const COMMITMENT = 'confirmed' as const;
const CLOCK_SYSVAR = 'SysvarC1ock11111111111111111111111111111111' as Address;
// Clock 계정: slot u64(0~8), epoch_start_timestamp i64, epoch u64, leader_schedule_epoch u64, unix_timestamp i64(32~40)
const CLOCK_SLOT_OFFSET = 0;
const CLOCK_UNIX_TIMESTAMP_OFFSET = 32;
const CLOCK_MIN_SIZE = 40;

/** 이 파일의 읽기가 쓰는 rpc의 최소 모양(JudgeRpc와 같음) */
export type ReadRpc = Pick<JudgeRpc, 'getAccountInfo'>;

let cached: (JudgeRpc & Rpc<SolanaRpcApi>) | null = null;

/** 화면 전체가 함께 쓰는 rpc(WEB_CONFIG.rpcUrl). 429만 다시 시도 */
export function webRpc(): JudgeRpc & Rpc<SolanaRpcApi> {
  if (!cached) cached = retryingRpc(createSolanaRpc(WEB_CONFIG.rpcUrl)) as unknown as JudgeRpc & Rpc<SolanaRpcApi>;
  return cached;
}

/** 계정 하나를 confirmed로 읽음(소유 프로그램과 자료 바이트). 없으면 null */
export async function readRaw(rpc: ReadRpc, address: Address): Promise<{ owner: Address; bytes: Uint8Array } | null> {
  const { value } = await rpc.getAccountInfo(address, { commitment: COMMITMENT, encoding: 'base64' }).send();
  return value ? { owner: value.owner, bytes: new Uint8Array(getBase64Encoder().encode(value.data[0])) } : null;
}

const toSafe = (v: bigint, what: string): number => {
  const n = Number(v);
  if (!Number.isSafeInteger(n)) throw new RangeError(`${what}: 안전한 정수 범위를 넘음(${v})`);
  return n;
};

/** 체인 Clock 계정의 지금 시각(초)과 slot */
export async function readChainNow(rpc: ReadRpc): Promise<{ now: number; slot: number }> {
  const raw = await readRaw(rpc, CLOCK_SYSVAR);
  if (!raw || raw.bytes.length < CLOCK_MIN_SIZE) throw new Error('Clock 계정을 읽지 못함');
  const view = new DataView(raw.bytes.buffer, raw.bytes.byteOffset, raw.bytes.byteLength);
  return {
    now: toSafe(view.getBigInt64(CLOCK_UNIX_TIMESTAMP_OFFSET, true), 'Clock unix_timestamp'),
    slot: toSafe(view.getBigUint64(CLOCK_SLOT_OFFSET, true), 'Clock slot'),
  };
}

// ---- 보유자 목록(SCR-07), 내 자산(SCR-04): 등록부 프로그램의 걸러 읽기 ----

/** 걸러 읽기를 하는 rpc의 최소 모양 */
export type ListRpc = Pick<JudgeRpc, 'getProgramAccounts'>;

/** 자산 계정에서 holder 칸이 시작하는 자리(구분값 8 바로 뒤) */
const ASSET_HOLDER_OFFSET = 8;

const b58 = (b: Uint8Array) => getBase58Decoder().decode(b);
const sizeFilter = (n: number) => ({ dataSize: BigInt(n) });
const memcmp = (offset: number, bytes: string) => ({ memcmp: { offset: BigInt(offset), bytes, encoding: 'base58' as const } });
const startsWith = (b: Uint8Array, p: Uint8Array) => b.length >= p.length && p.every((v, i) => b[i] === v);

async function programAccounts(rpc: ListRpc, a: WebAddresses, filters: unknown[], disc: Uint8Array): Promise<{ address: Address; bytes: Uint8Array }[]> {
  const accts = await rpc.getProgramAccounts(a.program, { commitment: COMMITMENT, encoding: 'base64', filters }).send();
  return accts
    .map((x) => ({ address: x.pubkey, bytes: new Uint8Array(getBase64Encoder().encode(x.account.data[0])) }))
    .filter((x) => startsWith(x.bytes, disc));
}

const byAddr = (x: string, y: string) => (x < y ? -1 : x > y ? 1 : 0);

export type IssuerRow = { signer: Address; nameHash: string; registeredAt: number; revokedAt: number; revokeReason: number };

/** 등록부의 Issuer 계정 모두(크기 154 + 구분값). 등록 시각 순, 같으면 지갑 주소 순 */
export async function listIssuers(rpc: ListRpc, a: WebAddresses): Promise<IssuerRow[]> {
  const size = getIssuerSize();
  const raw = await programAccounts(rpc, a, [sizeFilter(size), memcmp(0, b58(ISSUER_DISCRIMINATOR))], ISSUER_DISCRIMINATOR);
  return raw
    .filter((x) => x.bytes.length === size)
    .map((x) => {
      const d = getIssuerDecoder().decode(x.bytes);
      return {
        signer: d.signer,
        nameHash: toHex(new Uint8Array(d.nameHash)),
        registeredAt: toSafe(d.registeredAt, 'Issuer registeredAt'),
        revokedAt: toSafe(d.revokedAt, 'Issuer revokedAt'),
        revokeReason: d.revokeReason,
      };
    })
    .sort((x, y) => (x.registeredAt - y.registeredAt) || byAddr(x.signer, y.signer));
}

/** 2판 IssuerV2 모두(크기 154 + 2판 구분값, 2판 M0: 가입 검토의 등록 여부). 등록 시각 순, 같으면 지갑 주소 순 */
export async function listIssuersV2(rpc: ListRpc, a: WebAddresses): Promise<IssuerRow[]> {
  const raw = await programAccounts(rpc, a, [sizeFilter(ISSUER_V2_SIZE), memcmp(0, b58(ISSUER_V2_DISCRIMINATOR))], ISSUER_V2_DISCRIMINATOR);
  return raw
    .filter((x) => x.bytes.length === ISSUER_V2_SIZE)
    .map((x) => {
      const d = getIssuerV2Decoder().decode(x.bytes);
      return {
        signer: d.signer,
        nameHash: toHex(new Uint8Array(d.nameHash)),
        registeredAt: toSafe(d.registeredAt, 'IssuerV2 registeredAt'),
        revokedAt: toSafe(d.revokedAt, 'IssuerV2 revokedAt'),
        revokeReason: d.revokeReason,
      };
    })
    .sort((x, y) => (x.registeredAt - y.registeredAt) || byAddr(x.signer, y.signer));
}

/** 보유자 하나의 2판 IssuerV2(등록부 소유, 크기·구분값이 맞을 때만). 없으면 null */
export async function readIssuerV2(rpc: ReadRpc, a: WebAddresses, signer: Address): Promise<{ nameHash: Uint8Array; revokedAt: bigint } | null> {
  const raw = await readRaw(rpc, await issuer2Pda(signer, a.program));
  if (!raw || raw.owner !== a.program || raw.bytes.length !== ISSUER_V2_SIZE || !startsWith(raw.bytes, ISSUER_V2_DISCRIMINATOR)) return null;
  const d = getIssuerV2Decoder().decode(raw.bytes);
  return { nameHash: new Uint8Array(d.nameHash), revokedAt: d.revokedAt };
}

/** getMultipleAccounts의 최소 모양(여러 계정을 한 번에) */
export type MultiReadRpc = {
  getMultipleAccounts(addresses: Address[], cfg: { commitment: 'confirmed'; encoding: 'base64' }): {
    send(): Promise<{ value: readonly ({ owner: string; data: readonly [string, string] } | null)[] }>;
  };
};

/** 한 번에 묻는 계정 수(getMultipleAccounts의 한계) */
const MULTI_CHUNK = 100;

/**
 * 보유자 여럿의 체인 이름 지문(IssuerV2.name_hash = sha256(소금 ‖ 이름))을 한 번에(백 곳씩). readIssuerV2와 같은 확인(등록부 소유, 크기, 구분값)을 하고 아니면 null.
 * 둘러보기가 보유자마다 따로 물으면 공개 개발망의 요청 제한(한 명령 10초에 40번)을 넘어 화면이 늦게 뜸(D-LIVE-36)
 */
export async function readIssuerV2NameHashes(rpc: MultiReadRpc, a: WebAddresses, signers: Address[]): Promise<Map<string, Uint8Array | null>> {
  const out = new Map<string, Uint8Array | null>();
  for (let i = 0; i < signers.length; i += MULTI_CHUNK) {
    const chunk = signers.slice(i, i + MULTI_CHUNK);
    const pdas = await Promise.all(chunk.map((s) => issuer2Pda(s, a.program)));
    const { value } = await rpc.getMultipleAccounts(pdas, { commitment: COMMITMENT, encoding: 'base64' }).send();
    for (const [j, signer] of chunk.entries()) {
      const v = value[j];
      const bytes = v ? new Uint8Array(getBase64Encoder().encode(v.data[0])) : null;
      const ok = !!v && !!bytes && v.owner === a.program && bytes.length === ISSUER_V2_SIZE && startsWith(bytes, ISSUER_V2_DISCRIMINATOR);
      out.set(signer, ok ? new Uint8Array(getIssuerV2Decoder().decode(bytes!).nameHash) : null);
    }
  }
  return out;
}

export type MyAsset = { address: Address; assetType: number; idHash: string; registeredAt: number };

/**
 * 이 보유자의 2판 자산 모두(AssetV2 81바이트 + 2판 구분값 + 자리 8 = holder, 2판 M1). 잇기 계정(AssetLink)도 81바이트라 구분값으로 거름(C2 걱정 1).
 * 등록 시각 순, 같으면 주소 순
 */
export async function listMyAssets(rpc: ListRpc, a: WebAddresses, holder: Address): Promise<MyAsset[]> {
  const raw = await programAccounts(
    rpc, a, [sizeFilter(ASSET_V2_SIZE), memcmp(0, b58(ASSET_V2_DISCRIMINATOR)), memcmp(ASSET_HOLDER_OFFSET, holder)], ASSET_V2_DISCRIMINATOR,
  );
  return raw
    .filter((x) => x.bytes.length === ASSET_V2_SIZE)
    .map((x) => {
      const d = getAssetV2Decoder().decode(x.bytes);
      return { address: x.address, assetType: d.assetType, idHash: toHex(new Uint8Array(d.idHash)), registeredAt: toSafe(d.registeredAt, 'AssetV2 registeredAt') };
    })
    .sort((x, y) => (x.registeredAt - y.registeredAt) || byAddr(x.address, y.address));
}

/** 2판 설정(config2)의 관리 열쇠. 등록부의 ConfigV2가 아니면 던짐(역할 읽기, 2판 M1) */
export async function readConfigV2Admin(rpc: ReadRpc, a: WebAddresses): Promise<Address> {
  const raw = await readRaw(rpc, await config2Pda(a.program));
  const ok = raw && raw.owner === a.program && raw.bytes.length === CONFIG_V2_SIZE && startsWith(raw.bytes, CONFIG_V2_DISCRIMINATOR);
  if (!ok) throw new Error('2판 설정 계정을 읽지 못함');
  return getConfigV2Decoder().decode(raw.bytes).admin;
}
