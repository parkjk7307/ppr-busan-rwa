// 7-1번 탭 9.2절 lib/chain.ts: judge의 load를 감싸 화면에서 부르기 쉽게 함.
// 계산(해시, 고유 번호, 주기, 주소)은 @ppr/core, 판정은 @ppr/judge, 증명 규격 계정은 sas-lib만 쓴다 (CLAUDE.md 4절).
import {
  createSolanaRpc, getAddressDecoder, getAddressEncoder, getBase58Decoder, getBase64Encoder,
  type Address, type Base58EncodedBytes, type Signature,
} from "@solana/kit";
import { deriveAttestationPda, fetchCredential } from "sas-lib";
import {
  ASSET_HOLDER_OFFSET, ASSET_ID_HASH_OFFSET, ASSET_SIZE, ASSET_TYPE_OFFSET, ISSUER_SIZE, RECORD_ACCOUNT, RECORD_DATA_SIZE, configPda, decodeAsset, decodeIssuer, decodeRecordData, endedPeriods, fromHex,
  issuerPda, nameHash, recordNonce, toHex,
  type AssetAccount, type ConfigAccount, type IssuerAccount,
} from "@ppr/core";
import {
  decodeRecordAccount, judgeAsset, loadConfig, loadJudgeInput, loadRecordEvents, readClock,
  type JudgeResult, type RecordRow,
} from "@ppr/judge";
import { PROGRAM_ID, RPC_URL } from "./config";

export const rpc = createSolanaRpc(RPC_URL);
export type WebRpc = typeof rpc;

const addrEnc = getAddressEncoder();
const addrDec = getAddressDecoder();
const b64 = getBase64Encoder(); // base64 글자 → 바이트
const b58 = getBase58Decoder(); // 바이트 → base58 글자

export const addrBytes = (a: string): Uint8Array => Uint8Array.from(addrEnc.encode(a as Address));
export const bytesAddr = (b: Uint8Array): Address => addrDec.decode(b);

/** 설정 계정의 주소 (["config"]) */
export function configPdaAddress(): Promise<Address> {
  return configPda(PROGRAM_ID);
}

let configCache: Promise<ConfigAccount> | null = null;
/** 설정 계정(관리 열쇠, 발급 권한, 양식 목록). 한 번 읽고 기억함 */
export function getConfig(): Promise<ConfigAccount> {
  if (!configCache) configCache = loadConfig(rpc, PROGRAM_ID).catch((e) => { configCache = null; throw e; });
  return configCache;
}

/** 발급 권한의 서명자 목록 (증명 규격). 역할 정하기와 기록 올리기 전 확인에 씀 */
export async function getAuthorizedSigners(): Promise<string[]> {
  const cfg = await getConfig();
  const cred = await fetchCredential(rpc, cfg.credential, { commitment: "confirmed" });
  return [...cred.data.authorizedSigners];
}

/** 계정 바이트. 없으면 null */
export async function accountBytes(a: Address): Promise<Uint8Array | null> {
  const r = await rpc.getAccountInfo(a, { encoding: "base64", commitment: "confirmed" }).send();
  return r.value ? Uint8Array.from(b64.encode(r.value.data[0])) : null;
}

/** 여러 주소가 있는지 한 번에 확인 (한 번에 100개까지) */
export async function existing(addrs: Address[]): Promise<boolean[]> {
  const out: boolean[] = [];
  for (let i = 0; i < addrs.length; i += 100) {
    const r = await rpc.getMultipleAccounts(addrs.slice(i, i + 100), { encoding: "base64", commitment: "confirmed" }).send();
    out.push(...r.value.map((v) => v !== null));
  }
  return out;
}

/** 브라우저가 체인을 직접 읽어 판정 (SCR-02 다시 계산, 서버에 닿지 않을 때).
 *  at이 있으면 서버 응답의 computedAt·slot을 현재 시각으로 넣는다 (7-1번 탭 9.3절 SCR-02 다시 계산 ①, 5번 탭 3.4절) */
export async function judgeFromChain(asset: Address, at?: { computedAt: number; slot: number }, closed = true): Promise<JudgeResult> {
  const config = await getConfig();
  const input = await loadJudgeInput(rpc, { programId: PROGRAM_ID, asset, config, closed });
  if (at) { input.now = at.computedAt; input.slot = at.slot; }
  return judgeAsset(input);
}

/** 자산 계정 하나 (등록부). 없으면 null */
export async function readAsset(asset: Address): Promise<AssetAccount | null> {
  const b = await accountBytes(asset);
  if (!b) return null;
  try { return decodeAsset(b); } catch { return null; }
}

/** 등록부의 자산 계정 전부 (조건: 크기 226, 종류, 보유자). 서버에 닿지 않을 때 SCR-01과 내 자산 목록에 씀 */
export async function listAssets(filter: { assetType?: number; holder?: string; idHash?: Uint8Array }): Promise<{ address: Address; asset: AssetAccount }[]> {
  const f: object[] = [{ dataSize: BigInt(ASSET_SIZE) }];
  // 자산 계정의 칸 자리 (5번 탭 1.2절, 앞에 구분값 8바이트): 보유자, 종류, 식별값 해시. 값은 core의 상수 하나만 씀
  if (filter.holder) f.push({ memcmp: { offset: BigInt(ASSET_HOLDER_OFFSET), bytes: filter.holder as Base58EncodedBytes, encoding: "base58" } });
  if (filter.assetType !== undefined) f.push({ memcmp: { offset: BigInt(ASSET_TYPE_OFFSET), bytes: bytesB58(Uint8Array.of(filter.assetType)), encoding: "base58" } });
  if (filter.idHash) f.push({ memcmp: { offset: BigInt(ASSET_ID_HASH_OFFSET), bytes: bytesB58(filter.idHash), encoding: "base58" } });
  const res = await rpc.getProgramAccounts(PROGRAM_ID, { commitment: "confirmed", encoding: "base64", filters: f as never }).send();
  const out: { address: Address; asset: AssetAccount }[] = [];
  for (const r of res) {
    try { out.push({ address: r.pubkey, asset: decodeAsset(Uint8Array.from(b64.encode(r.account.data[0]))) }); } catch { /* 자산 계정이 아님 */ }
  }
  return out;
}

const bytesB58 = (b: Uint8Array) => b58.decode(b) as Base58EncodedBytes;

/** 서명자 정보 전부 (SCR-07 보유자 목록) */
export async function listIssuers(): Promise<{ address: Address; issuer: IssuerAccount }[]> {
  const res = await rpc.getProgramAccounts(PROGRAM_ID, {
    commitment: "confirmed", encoding: "base64", filters: [{ dataSize: BigInt(ISSUER_SIZE) }],
  }).send();
  const out: { address: Address; issuer: IssuerAccount }[] = [];
  for (const r of res) {
    try { out.push({ address: r.pubkey, issuer: decodeIssuer(Uint8Array.from(b64.encode(r.account.data[0]))) }); } catch { /* 건너뜀 */ }
  }
  return out;
}

/** 서명자 정보 하나 */
export async function readIssuer(signer: Address): Promise<IssuerAccount | null> {
  const b = await accountBytes(await issuerPda(PROGRAM_ID, signer));
  if (!b) return null;
  try { return decodeIssuer(b); } catch { return null; }
}

/** API-09 이름을 체인의 이름 해시와 맞춰 봄 (5번 탭 2.3절 API-09: 같을 때만 이름을 보임) */
export function nameMatches(name: string, issuer: IssuerAccount | null): boolean {
  return !!issuer && toHex(nameHash(name)) === toHex(issuer.nameHash);
}

/** 기록 주소 계산 (7-1번 탭 5.3절의 1~3번). SCR-05의 ②, SCR-03의 묶음 대조가 같은 함수를 씀 */
export async function recordAddress(config: ConfigAccount, asset: string, item: number, version: number, period: number,
  correction: number, signer: string): Promise<{ address: Address; nonce: Uint8Array }> {
  const nonce = recordNonce(addrBytes(asset), item, version, period, correction, addrBytes(signer));
  const [address] = await deriveAttestationPda({ credential: config.credential, schema: config.schemas[item - 1], nonce: bytesAddr(nonce) });
  return { address, nonce };
}

export type ChainRecord = Omit<RecordRow, "createdAt"> & {
  /** 자료의 첫 32바이트: 자산 주소 */
  asset: Address;
  createdAt: number | null;
  /** 지금 계정을 만든 거래의 번호 */
  signature: string | null;
};

/** 기록 계정 하나를 체인에서 직접 읽음 (SCR-03, 4번 탭 "서버가 꺼져 있어도 동작"). 없거나 우리 발급 권한의 기록이 아니면 null */
export async function readRecord(address: Address): Promise<ChainRecord | null> {
  const config = await getConfig();
  const raw = await accountBytes(address);
  if (!raw) return null;
  const o = RECORD_ACCOUNT.offsets;
  let row: Omit<RecordRow, "createdAt">;
  let asset: Address;
  try {
    if (bytesAddr(raw.slice(o.credential, o.credential + 32)) !== config.credential) return null;
    row = decodeRecordAccount(address, raw, config);
    asset = bytesAddr(decodeRecordData(raw.slice(o.data, o.data + RECORD_DATA_SIZE)).asset);
  } catch {
    return null;
  }
  const events = await loadRecordEvents(rpc, address, true);
  const creates = events.filter((e) => e.kind === "create");
  const last = creates[creates.length - 1];
  return { ...row, asset, createdAt: last ? last.at : null, signature: last ? last.signature : null };
}

/** 증빙 묶음의 한 건(고유 번호 16진수)으로 기록 주소를 계산 (5번 탭 3.7절 "nonce로 기록 주소를 계산해 체인에서 그 기록을 읽는다") */
export async function attestationFromNonce(config: ConfigAccount, item: number, nonceHex: string): Promise<Address | null> {
  const schema = config.schemas[item - 1];
  if (!schema) return null;
  const [address] = await deriveAttestationPda({ credential: config.credential, schema, nonce: bytesAddr(fromHex(nonceHex)) });
  return address;
}

/** 지금 계정을 만든 거래의 번호 (SCR-02 기록 이력의 탐색기 링크) */
export async function creationSignature(address: Address): Promise<string | null> {
  const events = await loadRecordEvents(rpc, address, true);
  const creates = events.filter((e) => e.kind === "create");
  return creates.length ? creates[creates.length - 1].signature : null;
}

/** 체인의 지금 블록 시각 */
export async function chainNow(): Promise<{ slot: number; now: number }> {
  return readClock(rpc);
}

/** 계정 크기에 맞는 맡겨 두는 SOL (lamports) */
export async function rentFor(size: number): Promise<bigint> {
  return rpc.getMinimumBalanceForRentExemption(BigInt(size)).send();
}

/** 거래가 확정될 때까지 기다림. 확정되면 블록 시각, 기한 안에 안 되면 null */
export async function waitConfirmed(signature: string, timeoutMs = 60_000): Promise<{ ok: true; blockTime: number | null } | { ok: false; err?: unknown } | null> {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const st = (await rpc.getSignatureStatuses([signature as Signature]).send()).value[0];
    if (st?.err) return { ok: false, err: st.err };
    if (st && (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized")) {
      return { ok: true, blockTime: await blockTimeOf(signature) };
    }
    await new Promise((r) => setTimeout(r, 800));
  }
  return null;
}

/** 거래의 블록 시각 */
export async function blockTimeOf(signature: string): Promise<number | null> {
  for (let i = 0; i < 10; i++) {
    const tx = await rpc.getTransaction(signature as Signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0, encoding: "json" }).send();
    if (tx?.blockTime != null) return Number(tx.blockTime);
    await new Promise((r) => setTimeout(r, 500));
  }
  return null;
}

/** SCR-05 ②: 끝난 주기 가운데 아직 내 기록이 없는 주기. 최근 것부터 limit개만 봄 */
export async function openPeriods(p: { config: ConfigAccount; asset: string; holder: string; version: number; startsAt: number;
  periodSec: number; item: number; now: number; limit: number }): Promise<{ periods: number[]; ended: number; truncated: boolean }> {
  const ended = endedPeriods(p.startsAt, p.periodSec, p.now);
  const from = Math.max(0, ended - p.limit);
  const ks: number[] = [];
  for (let k = ended - 1; k >= from; k--) ks.push(k);
  const addrs = await Promise.all(ks.map(async (k) => (await recordAddress(p.config, p.asset, p.item, p.version, k, 0, p.holder)).address));
  const ex = await existing(addrs);
  return { periods: ks.filter((_, i) => !ex[i]), ended, truncated: from > 0 };
}
