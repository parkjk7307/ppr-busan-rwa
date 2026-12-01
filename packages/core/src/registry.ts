// 등록부 프로그램의 명령 만들기와 계정 해석 (7-1번 탭 4.1·4.2절).
// 화면·서버·스크립트·시험이 같은 함수를 쓰도록 core에 둔다 (DECISIONS.md D-12)
import {
  AccountRole, getAddressDecoder, getAddressEncoder, type Address, type Instruction, type TransactionSigner,
} from "@solana/kit";
import { sha256 } from "./hash";
import { MAX_ITEMS, MAX_VERSIONS, RECORD_EXPIRY } from "./constants";
import { issuerPda } from "./addresses";
import { recordNonce } from "./nonce";
import { encodeRecordData } from "./data";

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

// ───────────── 증명 규격 명령과 함께 쓰는 묶기 (7-1번 탭 4.3·5.3·5.4절) ─────────────
// 화면(apps/web/lib/tx.ts)과 스크립트(scripts/lib/chain.ts)가 따로 갖던 명령 묶기와 인자 만들기를 여기 하나로 모은다
// (CLAUDE.md 7절 "서명자 목록 바꾸기 명령의 이름과 인자 → 한곳에"). core는 sas-lib에 의존하지 않으므로, 명령을 만드는
// sas-lib 함수는 부르는 쪽이 넘긴다(sas-lib의 getChangeAuthorizedSignersInstruction을 그대로 넘김). W0 8번에서 명령의
// 이름이나 인자가 달라지면 이 파일의 SasBuilders와 아래 두 함수만 고친다.

/** core가 쓰는 sas-lib 함수의 모양. sas-lib의 같은 이름 함수를 그대로 넘긴다 */
export interface SasBuilders {
  /** 서명자 목록 바꾸기 (CH-07). 목록 전체를 바꿔 끼운다 (7-1번 탭 5.4절) */
  getChangeAuthorizedSignersInstruction(input: { payer: TransactionSigner; authority: TransactionSigner; credential: Address; signers: Address[] }): Instruction;
}

export interface HolderTxCtx {
  programId: Address;
  /** 관리 열쇠: 등록부 명령의 admin이자 발급 권한의 권한자(authority) */
  admin: TransactionSigner;
  /** 비용을 내는 열쇠 (4.2절: 화면과 스크립트 모두 관리 열쇠) */
  payer: TransactionSigner;
  config: Address;
  credential: Address;
  /** 발급 권한의 지금 서명자 목록 (부르는 쪽이 fetchCredential로 읽어 넘김, 5.4절 1번) */
  currentSigners: readonly Address[];
  sas: SasBuilders;
}

const changeSigners = (c: HolderTxCtx, signers: Address[]) =>
  c.sas.getChangeAuthorizedSignersInstruction({ payer: c.payer, authority: c.admin, credential: c.credential, signers });

/** ISS-01 보유자 등록: register_issuer(CH-01) → 서명자 목록 바꾸기(CH-07). 한 거래에 넣어 보낸다 (4.3절).
 *  새 목록 = 지금 목록에서 그 공개키를 뺀 뒤 끝에 더한 전체 (5.4절 2·3번) */
export async function registerHolderIxs(c: HolderTxCtx, signer: Address, nameHash: Uint8Array): Promise<Instruction[]> {
  const issuer = await issuerPda(c.programId, signer);
  return [
    registerIssuerIx({ programId: c.programId, admin: c.admin, payer: c.payer, config: c.config, issuer, signer, nameHash }),
    changeSigners(c, [...c.currentSigners.filter((s) => s !== signer), signer]),
  ];
}

/** ISS-02 보유자 해지: 서명자 목록 바꾸기(CH-07) → revoke_issuer(CH-02). 한 거래에 넣어 보낸다 (4.3절).
 *  새 목록 = 지금 목록에서 그 공개키만 뺀 전체 (5.4절 2·3번) */
export async function revokeHolderIxs(c: HolderTxCtx, signer: Address, reason: number): Promise<Instruction[]> {
  const issuer = await issuerPda(c.programId, signer);
  return [
    changeSigners(c, c.currentSigners.filter((s) => s !== signer)),
    revokeIssuerIx({ programId: c.programId, admin: c.admin, config: c.config, issuer, reason }),
  ];
}

export interface RecordAttestationInput {
  credential: Address;
  /** 설정 계정의 양식 목록. 항목 코드 n의 양식이 n−1번째 */
  schemas: readonly Address[];
  asset: Address; item: number; version: number; period: number; correction: number;
  /** 기록에 서명하는 보유자 (createAttestation의 authority) */
  signer: Address;
  docHash: Uint8Array; reason: number;
}

/**
 * 기록 올리기(CH-06) 명령 getCreateAttestationInstruction의 인자 가운데 주소 계산과 서명자를 뺀 것 (7-1번 탭 5.3절 1·2·4·6번).
 * 부르는 쪽은 nonceAddress로 기록 주소(deriveAttestationPda, 3번)를 계산하고, payer·authority·attestation을 더해 명령을 만든다.
 */
export function recordAttestationArgs(a: RecordAttestationInput): {
  nonce: Uint8Array; nonceAddress: Address; credential: Address; schema: Address; data: Uint8Array; expiry: number;
} {
  const schema = a.schemas[a.item - 1];
  if (!schema) throw new Error(`항목 ${a.item}의 양식이 설정 계정에 없음`);
  const assetBytes = Uint8Array.from(addrEnc.encode(a.asset));
  const nonce = recordNonce(assetBytes, a.item, a.version, a.period, a.correction, Uint8Array.from(addrEnc.encode(a.signer)));
  const data = encodeRecordData({ asset: assetBytes, version: a.version, period: a.period, correction: a.correction, docHash: a.docHash, reason: a.reason });
  return { nonce, nonceAddress: addrDec.decode(nonce), credential: a.credential, schema, data, expiry: RECORD_EXPIRY };
}
