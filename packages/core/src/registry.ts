// 등록부 프로그램의 명령 만들기와 계정 해석 (7-1번 탭 4.1·4.2절).
// 화면·서버·스크립트·시험이 같은 함수를 쓰도록 core에 둔다 (DECISIONS.md D-12)
import {
  AccountRole, getAddressDecoder, getAddressEncoder, type Address, type Instruction, type TransactionSigner,
} from "@solana/kit";
import { sha256 } from "./hash";
import { MAX_ITEMS, MAX_VERSIONS } from "./constants";

const SYSTEM_PROGRAM = "11111111111111111111111111111111" as Address;
const addrEnc = getAddressEncoder();
const addrDec = getAddressDecoder();
const enc = new TextEncoder();

export const CONFIG_SIZE = 328;
export const ISSUER_SIZE = 154;
export const ASSET_SIZE = 226;
/** 자산 계정 안에서 식별값 해시가 시작하는 자리 (8 + 32 + 1). 7-1번 탭 5.5절 */
export const ASSET_ID_HASH_OFFSET = 41;
/** 자산 계정 안에서 보유자(32바이트)가 시작하는 자리 (구분값 8 뒤). 7-1번 탭 4.1절 */
export const ASSET_HOLDER_OFFSET = 8;
/** 자산 계정 안에서 자산 종류(1바이트)의 자리 (8 + 32). 7-1번 탭 4.1절 */
export const ASSET_TYPE_OFFSET = 40;

export interface Item { code: number; periodSec: number }
export interface Commitment { startsAt: number; endsAt: number; items: Item[] }
export interface ConfigAccount { admin: Address; credential: Address; schemas: Address[] }
export interface IssuerAccount {
  signer: Address; kind: number; nameHash: Uint8Array; registeredAt: number; revokedAt: number; revokeReason: number;
}
export interface AssetAccount {
  holder: Address; assetType: number; idHash: Uint8Array; registeredAt: number; versionCount: number; versions: Commitment[];
}

/** Anchor 명령 구분값: sha256("global:<이름>")의 앞 8바이트 (중계 서버의 명령 검사도 이 함수를 씀) */
export const instructionDisc = (name: string) => sha256(enc.encode(`global:${name}`)).slice(0, 8);
const disc = instructionDisc;
/** Anchor 계정 구분값: sha256("account:<이름>")의 앞 8바이트 */
export const accountDisc = (name: string) => sha256(enc.encode(`account:${name}`)).slice(0, 8);

class W {
  parts: number[] = [];
  bytes(b: ArrayLike<number>) { this.parts.push(...Array.from(b)); return this; }
  u8(n: number) { this.parts.push(n & 0xff); return this; }
  u32(n: number) { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n, true); return this.bytes(b); }
  addr(a: Address) { return this.bytes(addrEnc.encode(a)); }
  items(items: Item[]) { this.u32(items.length); for (const i of items) this.u8(i.code).u32(i.periodSec); return this; }
  done() { return Uint8Array.from(this.parts); }
}

type Signerish = TransactionSigner | Address;
const meta = (a: Signerish, role: AccountRole) =>
  typeof a === "string" ? { address: a, role } : { address: a.address, role, signer: a };

export function initConfigIx(p: { programId: Address; admin: TransactionSigner; payer: Signerish; config: Address; credential: Address; schemas: Address[] }): Instruction {
  const schemas = [...p.schemas]; while (schemas.length < 8) schemas.push(SYSTEM_PROGRAM);
  return {
    programAddress: p.programId,
    accounts: [meta(p.admin, AccountRole.READONLY_SIGNER), meta(p.payer, AccountRole.WRITABLE_SIGNER),
      { address: p.config, role: AccountRole.WRITABLE }, { address: SYSTEM_PROGRAM, role: AccountRole.READONLY }],
    data: new W().bytes(disc("init_config")).addr(p.credential).bytes(schemas.flatMap((s) => [...addrEnc.encode(s)])).done(),
  } as Instruction;
}

export function registerIssuerIx(p: { programId: Address; admin: Signerish; payer: Signerish; config: Address; issuer: Address; signer: Address; nameHash: Uint8Array }): Instruction {
  return {
    programAddress: p.programId,
    accounts: [meta(p.admin, AccountRole.READONLY_SIGNER), meta(p.payer, AccountRole.WRITABLE_SIGNER),
      { address: p.config, role: AccountRole.READONLY }, { address: p.issuer, role: AccountRole.WRITABLE },
      { address: SYSTEM_PROGRAM, role: AccountRole.READONLY }],
    data: new W().bytes(disc("register_issuer")).addr(p.signer).bytes(p.nameHash).done(),
  } as Instruction;
}

export function revokeIssuerIx(p: { programId: Address; admin: Signerish; config: Address; issuer: Address; reason: number }): Instruction {
  return {
    programAddress: p.programId,
    accounts: [meta(p.admin, AccountRole.READONLY_SIGNER), { address: p.config, role: AccountRole.READONLY },
      { address: p.issuer, role: AccountRole.WRITABLE }],
    data: new W().bytes(disc("revoke_issuer")).u8(p.reason).done(),
  } as Instruction;
}

export function registerAssetIx(p: { programId: Address; holder: Signerish; payer: Signerish; asset: Address; assetType: number; idHash: Uint8Array; items: Item[] }): Instruction {
  return {
    programAddress: p.programId,
    accounts: [meta(p.holder, AccountRole.READONLY_SIGNER), meta(p.payer, AccountRole.WRITABLE_SIGNER),
      { address: p.asset, role: AccountRole.WRITABLE }, { address: SYSTEM_PROGRAM, role: AccountRole.READONLY }],
    data: new W().bytes(disc("register_asset")).u8(p.assetType).bytes(p.idHash).items(p.items).done(),
  } as Instruction;
}

export function changeCommitmentIx(p: { programId: Address; holder: Signerish; asset: Address; items: Item[] }): Instruction {
  return {
    programAddress: p.programId,
    accounts: [meta(p.holder, AccountRole.READONLY_SIGNER), { address: p.asset, role: AccountRole.WRITABLE }],
    data: new W().bytes(disc("change_commitment")).items(p.items).done(),
  } as Instruction;
}

class R {
  o = 8; // 계정 구분값 8바이트를 건너뜀
  v: DataView;
  constructor(public b: Uint8Array) { this.v = new DataView(b.buffer, b.byteOffset, b.byteLength); }
  u8() { return this.v.getUint8(this.o++); }
  u32() { const x = this.v.getUint32(this.o, true); this.o += 4; return x; }
  i64() { const x = Number(this.v.getBigInt64(this.o, true)); this.o += 8; return x; }
  bytes(n: number) { const x = this.b.slice(this.o, this.o + n); this.o += n; return x; }
  addr() { return addrDec.decode(this.bytes(32)); }
}

function checkDisc(b: Uint8Array, name: string, size: number) {
  if (b.length !== size) throw new Error(`${name} 계정 크기가 ${size}가 아님: ${b.length}`);
  const d = accountDisc(name);
  if (!d.every((x, i) => b[i] === x)) throw new Error(`${name} 계정 구분값이 다름`);
}

export function decodeConfig(b: Uint8Array): ConfigAccount {
  checkDisc(b, "Config", CONFIG_SIZE);
  const r = new R(b);
  return { admin: r.addr(), credential: r.addr(), schemas: Array.from({ length: 8 }, () => r.addr()) };
}

export function decodeIssuer(b: Uint8Array): IssuerAccount {
  checkDisc(b, "Issuer", ISSUER_SIZE);
  const r = new R(b);
  return { signer: r.addr(), kind: r.u8(), nameHash: r.bytes(32), registeredAt: r.i64(), revokedAt: r.i64(), revokeReason: r.u8() };
}

export function decodeAsset(b: Uint8Array): AssetAccount {
  checkDisc(b, "Asset", ASSET_SIZE);
  const r = new R(b);
  const holder = r.addr(), assetType = r.u8(), idHash = r.bytes(32), registeredAt = r.i64(), versionCount = r.u8();
  const versions: Commitment[] = [];
  for (let v = 0; v < MAX_VERSIONS; v++) {
    const startsAt = r.i64(), endsAt = r.i64();
    const items: Item[] = [];
    for (let i = 0; i < MAX_ITEMS; i++) { const code = r.u8(), periodSec = r.u32(); if (code) items.push({ code, periodSec }); }
    if (v < versionCount) versions.push({ startsAt, endsAt, items });
  }
  return { holder, assetType, idHash, registeredAt, versionCount, versions };
}
