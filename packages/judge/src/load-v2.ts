/**
 * 판정기 2판의 체인 읽기(ADR-0006, 설계서 5.6절). 브라우저에서도 돌도록 Node 전용 부품을 쓰지 않는다(sas-lib도 쓰지 않음).
 * - 걸러 읽기(getProgramAccounts)는 크기 + 구분값(offset 0)을 늘 함께 건다: SAS 기록은 계정 종류 2, 등록부 계정은 Anchor 구분값 8바이트.
 *   AssetV2와 AssetLink가 같은 81바이트라 크기만으로는 섞인다(D-C2-4).
 * - 모든 읽기는 처음 읽은 계정(자산)의 슬롯을 minContextSlot으로 넘겨 그보다 앞선 상태를 섞지 않는다.
 * - 같은 식별값 자산(중복)은 보유자가 IssuerV2를 가진 것만(5.4절).
 * rpc를 다시 시도로 감싸는 일은 부르는 쪽이 한다.
 */
import { getAddressEncoder, getBase58Decoder, getBase64Encoder, type Address } from '@solana/kit';
import {
  ATTESTATION_ACCOUNT_SIZE_V2, ATTESTATION_OFFSETS_V2, SAS_ACCOUNT_KIND, SAS_PROGRAM_ADDRESS, decodeRecordDataV2, fromHex, recordExists, toHex,
} from '@ppr/core';
import {
  ASSET_LINK_DISCRIMINATOR, ASSET_LINK_NEW_ASSET_OFFSET, ASSET_LINK_SIZE, ASSET_V2_DISCRIMINATOR, ASSET_V2_SIZE, CONFIG_V2_DISCRIMINATOR,
  DOC_COUNTER_ASSET_OFFSET, DOC_COUNTER_DISCRIMINATOR, DOC_COUNTER_SIZE, ISSUER_V2_DISCRIMINATOR, REGISTRY_PROGRAM_ADDRESS,
  attesterPda, authorityPda, config2Pda, getAssetLinkDecoder, getAssetV2Decoder, getConfigV2Decoder, getDocCounterDecoder, getIssuerV2Decoder,
  issuer2Pda, programDataPda,
} from '@ppr/registry-client';
import { judge } from './judge-v2';
import type { JudgeInputV2, JudgeResultV2, TrustInfo } from './types-v2';

type Wire = { owner: Address; data: readonly [string, string] };
type ReadCfg = { commitment: 'confirmed'; encoding: 'base64'; minContextSlot?: bigint; dataSlice?: { offset: number; length: number } };
/** 판정기 2판이 쓰는 rpc의 최소 모양(@solana/kit의 rpc가 이것을 만족한다) */
export type JudgeRpcV2 = {
  getAccountInfo: (address: Address, config: ReadCfg) => { send: () => Promise<{ context: { slot: bigint }; value: Wire | null }> };
  getProgramAccounts: (program: Address, config: unknown) => { send: () => Promise<readonly { pubkey: Address; account: Wire }[]> };
  getBlockTime: (slot: bigint) => { send: () => Promise<bigint | number | null> };
};

const COMMITMENT = 'confirmed' as const;
const CLOCK_SYSVAR = 'SysvarC1ock11111111111111111111111111111111' as Address;
const LOADER_UPGRADEABLE = 'BPFLoaderUpgradeab1e11111111111111111111111' as Address;
/** AssetV2: 구분값 8 ‖ holder 32 ‖ asset_type 1 ‖ id_hash 32 ‖ registered_at 8(state.rs) */
export const ASSET_TYPE_OFFSET = 40;
export const ID_HASH_OFFSET = 41;
/** ProgramData(업그레이드 가능 로더): u32 종류 3 ‖ slot u64 ‖ Option<Pubkey>(1 + 32) */
const PROGRAM_DATA_KIND = 3;
const PROGRAM_DATA_HEADER = 45;

const b58 = (bytes: Uint8Array) => getBase58Decoder().decode(bytes);
const raw = (w: Wire): Uint8Array => new Uint8Array(getBase64Encoder().encode(w.data[0]));
const startsWith = (b: Uint8Array, p: Uint8Array | ArrayLike<number>) => b.length >= p.length && Array.from(p).every((v, i) => b[i] === v);
const dataSize = (n: number) => ({ dataSize: BigInt(n) });
const memcmp = (offset: number, bytes: string) => ({ memcmp: { offset: BigInt(offset), bytes: bytes as never, encoding: 'base58' as const } });
const disc = (d: ArrayLike<number>) => memcmp(0, b58(Uint8Array.from(d)));
const HEX64 = /^[0-9a-f]{64}$/;

/** bigint를 안전한 정수 number로. 넘으면 무엇이 넘었는지 알리며 던진다 */
export function toSafeNumber(v: bigint | number, what: string): number {
  const n = Number(v);
  if (!Number.isSafeInteger(n) || (typeof v === 'bigint' && BigInt(n) !== v)) throw new RangeError(`${what}: 안전한 정수 범위를 넘음(${v})`);
  return n;
}

/** 그 주소에 등록부의 2판 자산 계정이 없음(없는 주소, 다른 프로그램의 계정, 크기·구분값이 다른 계정) */
export class AssetNotFoundError extends Error {
  constructor(public readonly asset: Address) {
    super(`자산 계정을 읽지 못함: ${asset}`);
    this.name = 'AssetNotFoundError';
  }
}

/**
 * 자산 목록의 걸러 읽기 조건(등록부 getProgramAccounts): 크기 81 + AssetV2 구분값, 고르면 자리 40에 종류 1바이트, 자리 41에 식별값 지문.
 * 종류가 0~255 정수가 아니거나 지문이 소문자 16진수 64자가 아니면 RangeError
 */
export function assetListFilters(q: { assetType?: number; idHash?: string }): unknown[] {
  const filters: unknown[] = [dataSize(ASSET_V2_SIZE), disc(ASSET_V2_DISCRIMINATOR)];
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

type Reader = {
  /** dataSlice를 주면 그 범위만 읽음 */
  account: (a: Address, dataSlice?: { offset: number; length: number }) => Promise<{ owner: Address; bytes: Uint8Array } | null>;
  gpa: (program: Address, filters: unknown[]) => Promise<{ pubkey: Address; bytes: Uint8Array }[]>;
};
function reader(rpc: JudgeRpcV2, minContextSlot: bigint | undefined): Reader {
  const base = { commitment: COMMITMENT, encoding: 'base64' as const, ...(minContextSlot !== undefined ? { minContextSlot } : {}) };
  return {
    account: async (a, dataSlice) => {
      const { value } = await rpc.getAccountInfo(a, dataSlice ? { ...base, dataSlice } : base).send();
      return value ? { owner: value.owner, bytes: raw(value) } : null;
    },
    gpa: async (program, filters) => (await rpc.getProgramAccounts(program, { ...base, filters }).send()).map((x) => ({ pubkey: x.pubkey, bytes: raw(x.account) })),
  };
}

/** 등록부가 가진 IssuerV2인가(없음·돈만 받은 시스템 계정·다른 구분값은 아님) */
const isIssuerV2 = (a: { owner: Address; bytes: Uint8Array } | null, program: Address) => !!a && a.owner === program && startsWith(a.bytes, ISSUER_V2_DISCRIMINATOR);

/** SAS 발급 권한 계정: 종류 0 ‖ authority 32 ‖ name(u32 길이 + 바이트) ‖ authorized_signers(u32 개수 + 32 × n) */
function decodeCredential(b: Uint8Array): { authority: string; signers: string[] } | null {
  if (b.length < 41 || b[0] !== SAS_ACCOUNT_KIND.credential) return null;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const nameLen = dv.getUint32(33, true);
  const at = 37 + nameLen;
  if (at + 4 > b.length) return null;
  const count = dv.getUint32(at, true);
  if (at + 4 + 32 * count > b.length) return null;
  return {
    authority: b58(b.subarray(1, 33)),
    signers: Array.from({ length: count }, (_, i) => b58(b.subarray(at + 4 + 32 * i, at + 36 + 32 * i))),
  };
}

/**
 * 투명성 정보(설계서 5.6절): 발급 권한의 권한자·서명자 목록과 등록부의 업그레이드 권한자·마지막 배포 시각.
 * ok = 권한자 == 등록부 authority PDA && 서명자 == [attester PDA]. 발급 권한을 읽지 못하면 ok false(던지지 않음).
 * 마지막 배포 시각 = ProgramData 슬롯의 getBlockTime. 읽지 못하면 null
 */
export async function readTrust(rpc: JudgeRpcV2, config: { program: Address; credential: Address }, opts: { minContextSlot?: bigint } = {}): Promise<TrustInfo> {
  const r = reader(rpc, opts.minContextSlot);
  // ProgramData는 머리 45바이트(종류·슬롯·업그레이드 권한자)만 읽음: 뒤의 프로그램 바이트(약 330KB)는 쓰지 않음(2판 M0, D-M0-4)
  const [expectedAuthority, attester, credRaw, pdRaw] = await Promise.all([
    authorityPda(config.program), attesterPda(config.program), r.account(config.credential),
    programDataPda(config.program).then((a) => r.account(a, { offset: 0, length: PROGRAM_DATA_HEADER })),
  ]);
  const cred = credRaw && credRaw.owner === SAS_PROGRAM_ADDRESS ? decodeCredential(credRaw.bytes) : null;
  let upgradeAuthority: string | null = null;
  let lastDeployAt: number | null = null;
  if (pdRaw && pdRaw.owner === LOADER_UPGRADEABLE && pdRaw.bytes.length >= PROGRAM_DATA_HEADER) {
    const dv = new DataView(pdRaw.bytes.buffer, pdRaw.bytes.byteOffset, pdRaw.bytes.byteLength);
    if (dv.getUint32(0, true) === PROGRAM_DATA_KIND) {
      const slot = dv.getBigUint64(4, true);
      upgradeAuthority = pdRaw.bytes[12] === 1 ? b58(pdRaw.bytes.subarray(13, 45)) : null;
      try {
        const t = await rpc.getBlockTime(slot).send();
        lastDeployAt = t === null ? null : toSafeNumber(t, 'lastDeployAt');
      } catch {
        lastDeployAt = null; // 오래된 슬롯은 RPC가 시각을 주지 않을 수 있음
      }
    }
  }
  const authorizedSigners = cred?.signers ?? [];
  const credentialAuthority = cred?.authority ?? '';
  return {
    credential: config.credential, credentialAuthority, expectedAuthority, authorizedSigners, attester,
    upgradeAuthority, lastDeployAt,
    ok: cred !== null && credentialAuthority === expectedAuthority && authorizedSigners.length === 1 && authorizedSigners[0] === attester,
  };
}

/**
 * 기록 계정의 양식 주소(65번째 바이트부터 32). 양식이 바뀐 뒤(set_schema) 옛 순번을 정정할 때는 카운터의 양식이 아니라
 * 그 원본의 양식으로 기록 주소를 계산해야 한다(D-C1-5, C2 걱정 5). 기록이 아니면(B2 규칙) 던짐
 */
export async function originalRecordSchema(rpc: JudgeRpcV2, recordAddress: Address): Promise<Address> {
  const a = await reader(rpc, undefined).account(recordAddress);
  if (!a || !recordExists({ owner: a.owner, dataLength: a.bytes.length }) || a.bytes.length !== ATTESTATION_ACCOUNT_SIZE_V2 || a.bytes[0] !== SAS_ACCOUNT_KIND.attestation) {
    throw new Error(`2판 기록 계정이 아님: ${recordAddress}`);
  }
  return b58(a.bytes.subarray(ATTESTATION_OFFSETS_V2.schema, ATTESTATION_OFFSETS_V2.schema + 32)) as Address;
}

/**
 * 한 자산의 판정 입력을 체인에서 읽는다. 자산 계정을 먼저 읽어 확인하고, 아니면 걸러 읽기 없이 AssetNotFoundError.
 * opts.program: 등록부 프로그램(없으면 생성된 클라이언트의 주소). opts.minContextSlot: 첫 읽기의 하한
 */
export async function load(rpc: JudgeRpcV2, asset: Address, opts: { minContextSlot?: bigint; program?: Address } = {}): Promise<JudgeInputV2> {
  const program = opts.program ?? REGISTRY_PROGRAM_ADDRESS;
  const first = await rpc.getAccountInfo(asset, { commitment: COMMITMENT, encoding: 'base64', ...(opts.minContextSlot !== undefined ? { minContextSlot: opts.minContextSlot } : {}) }).send();
  const assetRaw = first.value ? { owner: first.value.owner, bytes: raw(first.value) } : null;
  if (!assetRaw || assetRaw.owner !== program || assetRaw.bytes.length !== ASSET_V2_SIZE || !startsWith(assetRaw.bytes, ASSET_V2_DISCRIMINATOR)) {
    throw new AssetNotFoundError(asset);
  }
  const slot = first.context.slot;
  const r = reader(rpc, slot);
  const a = getAssetV2Decoder().decode(assetRaw.bytes);
  const assetB58 = asset as string;

  const [clockRaw, configRaw, issuerRaw, counterAccts, linkAccts, dupAccts] = await Promise.all([
    r.account(CLOCK_SYSVAR),
    config2Pda(program).then(r.account),
    issuer2Pda(a.holder, program).then(r.account),
    r.gpa(program, [dataSize(DOC_COUNTER_SIZE), disc(DOC_COUNTER_DISCRIMINATOR), memcmp(DOC_COUNTER_ASSET_OFFSET, assetB58)]),
    r.gpa(program, [dataSize(ASSET_LINK_SIZE), disc(ASSET_LINK_DISCRIMINATOR), memcmp(ASSET_LINK_NEW_ASSET_OFFSET, assetB58)]),
    r.gpa(program, [dataSize(ASSET_V2_SIZE), disc(ASSET_V2_DISCRIMINATOR), memcmp(ID_HASH_OFFSET, b58(new Uint8Array(a.idHash)))]),
  ]);
  if (!clockRaw || clockRaw.bytes.length < 40) throw new Error('체인 시계(Clock) 계정을 읽지 못함');
  if (!configRaw || configRaw.owner !== program || !startsWith(configRaw.bytes, CONFIG_V2_DISCRIMINATOR)) throw new Error('등록부 설정(config2)을 읽지 못함');
  const config = getConfigV2Decoder().decode(configRaw.bytes);

  const [recordAccts, trust, dupIssuers] = await Promise.all([
    r.gpa(SAS_PROGRAM_ADDRESS as Address, [
      dataSize(ATTESTATION_ACCOUNT_SIZE_V2), memcmp(0, b58(Uint8Array.of(SAS_ACCOUNT_KIND.attestation))),
      memcmp(ATTESTATION_OFFSETS_V2.credential, config.credential), memcmp(ATTESTATION_OFFSETS_V2.data, assetB58),
    ]),
    readTrust(rpc, { program, credential: config.credential }, { minContextSlot: slot }),
    Promise.all(dupAccts.filter((d) => d.pubkey !== asset).map(async (d) => {
      const dup = getAssetV2Decoder().decode(d.bytes);
      return { asset: d.pubkey as string, registeredAt: toSafeNumber(dup.registeredAt, 'duplicates.registeredAt'), registered: isIssuerV2(await issuer2Pda(dup.holder, program).then(r.account), program) };
    })),
  ]);

  const records: JudgeInputV2['records'] = [];
  for (const acct of recordAccts) {
    const b = acct.bytes;
    if (b.length !== ATTESTATION_ACCOUNT_SIZE_V2 || b[0] !== SAS_ACCOUNT_KIND.attestation) continue;
    const len = new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(ATTESTATION_OFFSETS_V2.dataLen, true);
    let d;
    try { d = decodeRecordDataV2(b.slice(ATTESTATION_OFFSETS_V2.data, ATTESTATION_OFFSETS_V2.data + len)); } catch { continue; }
    if (b58(d.asset) !== assetB58) continue;
    records.push({
      address: acct.pubkey, docType: d.docType, seq: d.seq, correction: d.correction, docHash: toHex(d.docHash), reason: d.reason,
      createdAt: d.createdAt, schema: b58(b.subarray(ATTESTATION_OFFSETS_V2.schema, ATTESTATION_OFFSETS_V2.schema + 32)),
      signer: b58(b.subarray(ATTESTATION_OFFSETS_V2.signer, ATTESTATION_OFFSETS_V2.signer + 32)),
    });
  }
  records.sort((x, y) => (x.docType - y.docType) || (x.seq - y.seq) || (x.correction - y.correction) || (x.address < y.address ? -1 : x.address > y.address ? 1 : 0));

  const counters = counterAccts
    .map((c) => getDocCounterDecoder().decode(c.bytes))
    .filter((c) => c.asset === asset)
    .map((c) => ({ docType: c.docType, nextSeq: c.nextSeq }))
    .sort((x, y) => x.docType - y.docType);

  const links = linkAccts.map((l) => getAssetLinkDecoder().decode(l.bytes)).filter((l) => l.newAsset === asset);
  // ["link", old]은 옛 자산마다 하나라 새 자산 쪽에는 여럿일 수 있음(D-C2-4): 가장 먼저 이은 것
  links.sort((x, y) => Number(x.linkedAt - y.linkedAt) || (x.oldAsset < y.oldAsset ? -1 : 1));
  const linkedFrom = links[0] ? { asset: links[0].oldAsset as string, oldHolderSigned: links[0].oldHolderSigned } : null;

  let holderIssuer: JudgeInputV2['holderIssuer'] = null;
  if (isIssuerV2(issuerRaw, program)) {
    const iss = getIssuerV2Decoder().decode(issuerRaw!.bytes);
    holderIssuer = { revokedAt: toSafeNumber(iss.revokedAt, 'revokedAt'), revokeReason: iss.revokeReason };
  }
  const clock = new DataView(clockRaw.bytes.buffer, clockRaw.bytes.byteOffset, clockRaw.bytes.byteLength);
  return {
    asset: { address: assetB58, holder: a.holder, assetType: a.assetType, idHash: toHex(new Uint8Array(a.idHash)), registeredAt: toSafeNumber(a.registeredAt, 'registeredAt') },
    records, counters, holderIssuer,
    duplicates: dupIssuers.filter((d) => d.registered).map(({ asset: x, registeredAt }) => ({ asset: x, registeredAt })),
    linkedFrom, trust,
    now: toSafeNumber(clock.getBigInt64(32, true), 'now'),
    slot: toSafeNumber(clock.getBigUint64(0, true), 'slot'),
  };
}

/** load → judge */
export async function loadAndJudge(rpc: JudgeRpcV2, asset: Address, opts: Parameters<typeof load>[2] = {}): Promise<JudgeResultV2> {
  return judge(await load(rpc, asset, opts));
}
