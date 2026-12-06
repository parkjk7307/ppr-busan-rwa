/**
 * 체인 읽기(W4-1). 브라우저에서도 돌도록 Node 전용 부품을 쓰지 않는다.
 * 기록은 SAS에서, 시각 계정·중복 자산은 등록부 프로그램에서 걸러 읽는다(ADR-0001, ADR-0003).
 * rpc를 다시 시도로 감싸는 일은 부르는 쪽이 한다.
 */
import { getAddressEncoder, getBase58Decoder, getBase64Encoder, type Address } from '@solana/kit';
import { ATTESTATION_ACCOUNT_SIZE, ATTESTATION_OFFSETS, SAS_PROGRAM_ADDRESS, decodeRecordData, fromHex, toHex } from '@ppr/core';
import {
  ASSET_DISCRIMINATOR, ASSET_SIZE, ISSUER_DISCRIMINATOR, RECORD_TIME_ASSET_OFFSET, RECORD_TIME_DISCRIMINATOR, RECORD_TIME_SIZE,
  getAssetDecoder, getAssetEncoder, getIssuerDecoder, getRecordTimeDecoder, issuerPda,
  type Config,
} from '@ppr/registry-client/v1';
import { judgeAsset } from './summary';
import type { JudgeInput, JudgeResult, RecordRow } from './types';

/** 읽기에 쓰는 설정 칸 */
export type ConfigData = Pick<Config, 'credential' | 'schemas'>;

type Wire = { owner: Address; data: readonly [string, string] };
/** 판정기가 쓰는 rpc의 최소 모양(@solana/kit의 rpc가 이것을 만족한다) */
export type JudgeRpc = {
  getAccountInfo: (address: Address, config: { commitment: 'confirmed'; encoding: 'base64' }) => { send: () => Promise<{ value: Wire | null }> };
  getProgramAccounts: (program: Address, config: unknown) => { send: () => Promise<readonly { pubkey: Address; account: Wire }[]> };
};

const COMMITMENT = 'confirmed' as const;
const CLOCK_SYSVAR = 'SysvarC1ock11111111111111111111111111111111' as Address;
const SLOT_OFFSET = 0;
const UNIX_TIMESTAMP_OFFSET = 32;
const CLOCK_MIN_SIZE = 40;

/** bigint를 안전한 정수 number로. 넘으면 무엇이 넘었는지 알리며 던진다 */
export function toSafeNumber(v: bigint | number, what: string): number {
  const n = Number(v);
  if (!Number.isSafeInteger(n) || (typeof v === 'bigint' && BigInt(n) !== v)) throw new RangeError(`${what}: 안전한 정수 범위를 넘음(${v})`);
  return n;
}

/** Asset 계정에서 id_hash가 시작하는 자리. 생성된 코덱의 배치에서 구한다(7-1번 5.5절의 41과 같아야 함) */
function idHashOffset(): number {
  const mark = 0xab;
  const bytes = getAssetEncoder().encode({
    holder: '11111111111111111111111111111111' as Address, assetType: 0, idHash: new Uint8Array(32).fill(mark), registeredAt: 0, versionCount: 0,
    versions: Array.from({ length: 4 }, () => ({ startsAt: 0, endsAt: 0, items: Array.from({ length: 4 }, () => ({ code: 0, periodSec: 0 })) })),
  });
  if (bytes.length !== ASSET_SIZE) throw new Error(`Asset 코덱 크기 ${bytes.length}가 ASSET_SIZE ${ASSET_SIZE}와 다름`);
  const at = bytes.indexOf(mark);
  if (at < 0 || bytes.subarray(at, at + 32).some((b) => b !== mark)) throw new Error('Asset 코덱에서 id_hash 자리를 찾지 못함');
  return at;
}
export const ID_HASH_OFFSET = idHashOffset();
if (ID_HASH_OFFSET !== 41) throw new Error(`id_hash 자리가 41이 아님(${ID_HASH_OFFSET}). 7-1번 5.5절과 어긋남`);

/** Asset 계정에서 asset_type 칸의 자리. 생성된 코덱의 배치에서 구한다(8 + 32 = 40) */
function assetTypeOffset(): number {
  const mark = 0xcd;
  const bytes = getAssetEncoder().encode({
    holder: '11111111111111111111111111111111' as Address, assetType: mark, idHash: new Uint8Array(32), registeredAt: 0, versionCount: 0,
    versions: Array.from({ length: 4 }, () => ({ startsAt: 0, endsAt: 0, items: Array.from({ length: 4 }, () => ({ code: 0, periodSec: 0 })) })),
  });
  const at = bytes.indexOf(mark);
  if (at < 0 || bytes.indexOf(mark, at + 1) >= 0) throw new Error('Asset 코덱에서 asset_type 자리를 찾지 못함');
  return at;
}
export const ASSET_TYPE_OFFSET = assetTypeOffset();
if (ASSET_TYPE_OFFSET !== 40) throw new Error(`asset_type 자리가 40이 아님(${ASSET_TYPE_OFFSET})`);

const b58 = (bytes: Uint8Array) => getBase58Decoder().decode(bytes);
const addrBytes = (a: Address) => new Uint8Array(getAddressEncoder().encode(a));
const raw = (w: Wire): Uint8Array => new Uint8Array(getBase64Encoder().encode(w.data[0]));
const startsWith = (b: Uint8Array, p: Uint8Array) => b.length >= p.length && p.every((v, i) => b[i] === v);
const eq = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);
const dataSize = (n: number) => ({ dataSize: BigInt(n) });
const memcmp = (offset: number, bytes: string) => ({ memcmp: { offset: BigInt(offset), bytes: bytes as never, encoding: 'base58' as const } });

const HEX64 = /^[0-9a-f]{64}$/;

/**
 * API-02 자산 목록의 걸러 읽기 조건(등록부 프로그램의 getProgramAccounts에 넘김): 크기 226, Asset 구분값,
 * 고르면 자리 40에 종류 1바이트, 자리 41에 식별값 지문 32바이트. 중계 서버와 화면(서버가 꺼졌을 때)이 같이 씀(P3 Task 5 리뷰).
 * 종류가 0~255 정수가 아니거나 지문이 소문자 16진수 64자가 아니면 RangeError
 */
export function assetListFilters(q: { assetType?: number; idHash?: string }): unknown[] {
  const filters: unknown[] = [dataSize(ASSET_SIZE), memcmp(0, b58(ASSET_DISCRIMINATOR))];
  if (q.assetType !== undefined) {
    if (!Number.isInteger(q.assetType) || q.assetType < 0 || q.assetType > 255) throw new RangeError(`assetType이 0~255 정수가 아님: ${q.assetType}`);
    filters.push(memcmp(ASSET_TYPE_OFFSET, b58(Uint8Array.of(q.assetType))));
  }
  if (q.idHash !== undefined) {
    if (!HEX64.test(q.idHash)) throw new RangeError('idHash가 소문자 16진수 64자가 아님');
    filters.push(memcmp(ID_HASH_OFFSET, b58(fromHex(q.idHash))));
  }
  return filters;
}

async function readAccount(rpc: JudgeRpc, address: Address): Promise<{ owner: Address; bytes: Uint8Array } | null> {
  const { value } = await rpc.getAccountInfo(address, { commitment: COMMITMENT, encoding: 'base64' }).send();
  return value ? { owner: value.owner, bytes: raw(value) } : null;
}

/** 그 주소에 등록부의 자산 계정이 없음(없는 주소, 다른 프로그램의 계정, 크기·구분값이 다른 계정) */
export class AssetNotFoundError extends Error {
  constructor(public readonly asset: Address) {
    super(`자산 계정을 읽지 못함: ${asset}`);
    this.name = 'AssetNotFoundError';
  }
}

/**
 * 한 자산의 판정 입력을 체인에서 읽는다.
 * 자산 계정을 먼저 읽어 확인하고, 없으면 비싼 걸러 읽기(getProgramAccounts) 없이 AssetNotFoundError를 던진다(P2 코드 리뷰 1).
 */
export async function load(rpc: JudgeRpc, args: { asset: Address; config: ConfigData; attester: Address; program: Address }): Promise<JudgeInput> {
  const { asset, config, attester, program } = args;
  const sas = SAS_PROGRAM_ADDRESS as Address;

  const assetRaw = await readAccount(rpc, asset);
  if (!assetRaw || assetRaw.owner !== program || assetRaw.bytes.length !== ASSET_SIZE || !startsWith(assetRaw.bytes, ASSET_DISCRIMINATOR)) {
    throw new AssetNotFoundError(asset);
  }
  const [clockRaw, recordAccts, timeAccts] = await Promise.all([
    readAccount(rpc, CLOCK_SYSVAR),
    rpc.getProgramAccounts(sas, {
      commitment: COMMITMENT, encoding: 'base64',
      filters: [dataSize(ATTESTATION_ACCOUNT_SIZE), memcmp(ATTESTATION_OFFSETS.credential, config.credential), memcmp(ATTESTATION_OFFSETS.data, asset)],
    }).send(),
    rpc.getProgramAccounts(program, {
      commitment: COMMITMENT, encoding: 'base64',
      filters: [dataSize(RECORD_TIME_SIZE), memcmp(0, b58(RECORD_TIME_DISCRIMINATOR)), memcmp(RECORD_TIME_ASSET_OFFSET, asset)],
    }).send(),
  ]);

  if (!clockRaw || clockRaw.bytes.length < CLOCK_MIN_SIZE) throw new Error('체인 시계(Clock) 계정을 읽지 못함');
  const a = getAssetDecoder().decode(assetRaw.bytes);
  const clock = new DataView(clockRaw.bytes.buffer, clockRaw.bytes.byteOffset, clockRaw.bytes.byteLength);

  const assetInfo: JudgeInput['asset'] = {
    address: asset, holder: a.holder, assetType: a.assetType, idHash: toHex(new Uint8Array(a.idHash)),
    registeredAt: toSafeNumber(a.registeredAt, 'registeredAt'), versionCount: a.versionCount,
    versions: a.versions.slice(0, a.versionCount).map((c, v) => ({
      startsAt: toSafeNumber(c.startsAt, `versions[${v}].startsAt`),
      endsAt: toSafeNumber(c.endsAt, `versions[${v}].endsAt`),
      items: c.items.filter((i) => i.code !== 0 && i.periodSec > 0).map((i) => ({ code: i.code, periodSec: i.periodSec })),
    })),
  };

  // 기록: 양식 주소가 config.schemas의 몇 번째인지로 항목을 정한다. 우리 양식이 아니거나 자산이 다르면 버린다.
  const zero = '11111111111111111111111111111111';
  const schemaIndex = new Map<string, number>();
  config.schemas.forEach((s, i) => { if (s !== zero && !schemaIndex.has(s)) schemaIndex.set(s, i); });
  const assetBytes = addrBytes(asset);
  const rows: RecordRow[] = [];
  for (const acct of recordAccts) {
    const b = raw(acct.account);
    if (b.length !== ATTESTATION_ACCOUNT_SIZE) continue;
    const schema = b58(b.subarray(ATTESTATION_OFFSETS.schema, ATTESTATION_OFFSETS.schema + 32));
    const idx = schemaIndex.get(schema);
    if (idx === undefined) continue;
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const len = dv.getUint32(ATTESTATION_OFFSETS.dataLen, true);
    let d;
    try { d = decodeRecordData(b.slice(ATTESTATION_OFFSETS.data, ATTESTATION_OFFSETS.data + len)); } catch { continue; }
    if (!eq(d.asset, assetBytes)) continue;
    rows.push({
      address: acct.pubkey,
      signer: b58(b.subarray(ATTESTATION_OFFSETS.signer, ATTESTATION_OFFSETS.signer + 32)),
      item: idx + 1, createdAt: null, version: d.version, period: d.period, correction: d.correction,
      docHash: toHex(d.docHash), reason: d.reason,
    });
  }

  // 기록 시각: 기록 주소로 맞춘다. 칸이 하나라도 다르면 null.
  const times = new Map<string, ReturnType<ReturnType<typeof getRecordTimeDecoder>['decode']>>();
  const rtDecoder = getRecordTimeDecoder();
  for (const acct of timeAccts) {
    const b = raw(acct.account);
    if (b.length !== RECORD_TIME_SIZE || !startsWith(b, RECORD_TIME_DISCRIMINATOR)) continue;
    const rt = rtDecoder.decode(b);
    times.set(rt.attestation, rt);
  }
  for (const row of rows) {
    const rt = times.get(row.address);
    if (rt && rt.asset === asset && rt.item === row.item && rt.version === row.version && rt.period === row.period && rt.correction === row.correction) {
      row.createdAt = toSafeNumber(rt.createdAt, 'createdAt');
    }
  }
  rows.sort((x, y) => (x.version - y.version) || (x.period - y.period) || (x.item - y.item) || (x.correction - y.correction) || (x.address < y.address ? -1 : x.address > y.address ? 1 : 0));

  // 보유자 서명자 정보, 중복 자산
  const [issuerRaw, dupAccts] = await Promise.all([
    issuerPda(a.holder, program).then((p) => readAccount(rpc, p)),
    rpc.getProgramAccounts(program, {
      commitment: COMMITMENT, encoding: 'base64',
      filters: [dataSize(ASSET_SIZE), memcmp(0, b58(ASSET_DISCRIMINATOR)), memcmp(ID_HASH_OFFSET, b58(new Uint8Array(a.idHash)))],
    }).send(),
  ]);
  let holderIssuer: JudgeInput['holderIssuer'] = null;
  if (issuerRaw && issuerRaw.owner === program && startsWith(issuerRaw.bytes, ISSUER_DISCRIMINATOR)) {
    const iss = getIssuerDecoder().decode(issuerRaw.bytes);
    holderIssuer = { revokedAt: toSafeNumber(iss.revokedAt, 'revokedAt'), revokeReason: iss.revokeReason };
  }
  const assetDecoder = getAssetDecoder();
  const duplicates = dupAccts
    .filter((d) => d.pubkey !== asset)
    .map((d) => ({ asset: d.pubkey as string, registeredAt: toSafeNumber(assetDecoder.decode(raw(d.account)).registeredAt, 'duplicates.registeredAt') }))
    .sort((x, y) => (x.registeredAt - y.registeredAt) || (x.asset < y.asset ? -1 : x.asset > y.asset ? 1 : 0));

  return {
    asset: assetInfo, records: rows, holderIssuer, attester, duplicates,
    now: toSafeNumber(clock.getBigInt64(UNIX_TIMESTAMP_OFFSET, true), 'now'),
    slot: toSafeNumber(clock.getBigUint64(SLOT_OFFSET, true), 'slot'),
  };
}

export async function loadAndJudge(rpc: JudgeRpc, args: Parameters<typeof load>[1]): Promise<JudgeResult> {
  return judgeAsset(await load(rpc, args));
}
