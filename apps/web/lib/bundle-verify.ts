/**
 * 받은 꾸러미·공개 대조의 계산(2판 M2, 설계서 6.3절, 캔버스 Receive·Verify). 브라우저가 공개 장부(체인)를 직접 읽어 견준다.
 * - 서버를 쓰지 않는다. 꾸러미와 원본은 어디로도 보내지 않는다(이 파일에는 서버를 부르는 코드가 없음).
 * - 지문은 늘 @ppr/core docHash(소금, 바이트)로 다시 계산하고 manifest의 docHash는 쓰지 않는다(Review Focus 2).
 * - 꾸러미 건 → 기록: 고유 번호를 recordNonceV2(asset, docType, seq, correction, signer)로 다시 계산해 manifest의 nonce와 같아야 하고,
 *   그 자산의 체인 기록 가운데 문서·순번·정정 순번이 같고 recordAddressV2(credential, 기록의 양식, 고유 번호)가 기록 주소와 같은 것.
 *   그래서 서버가 다른 꾸러미를 건네도 "같음"이 되지 않는다(그 기록의 지문과 견주므로).
 * - 결과 셋(판단 말 없음): 같음(match), 다름(mismatch: 그 기록의 지문과 다름), 공개 장부에 없음(notOnChain).
 * - 같은 이름의 ZIP 항목 둘(D-159)이나 같은 고유 번호의 건 둘(P4 I-1)은 parseBundleV2가 BundleError(format)로 거부.
 * - 판정 규칙(서명자 = attester, 계산 시각 뒤의 기록은 없는 것)은 @ppr/judge의 judge가 정한 records만 씀.
 */
import { getAddressEncoder, getBase58Decoder, getBase64Encoder, type Address } from '@solana/kit';
import {
  ATTESTATION_ACCOUNT_SIZE_V2, ATTESTATION_OFFSETS_V2, BundleError, SAS_ACCOUNT_KIND, SAS_PROGRAM_ADDRESS, decodeRecordDataV2, docHash, fromHex,
  parseBundleV2, recordExists, recordNonceV2, toHex,
} from '@ppr/core';
import { AssetNotFoundError, judge, load, type JudgeResultV2, type JudgeRpcV2 } from '@ppr/judge';
import { COPY } from './copy';
import type { WebAddresses } from './config';
import { recordAddressV2 } from './record-address';

export type VerifyResult = 'match' | 'mismatch' | 'notOnChain';
export const VERIFY_RESULTS: readonly VerifyResult[] = ['match', 'mismatch', 'notOnChain'];
type Flag = JudgeResultV2['records'][number]['flags'][number];

export type BundleRow = {
  asset: Address;
  docType: number;
  seq: number;
  correction: number;
  /** 보유자가 고른 기간 표시(YYYY·YYYY-MM·빈 글). 체인에 없는 값이라 참고로만 */
  period: string;
  fileName: string;
  /** docHash(소금, 바이트)로 이 브라우저가 계산한 지문(소문자 16진수 64자) */
  computedHash: string;
  /** 찾은 체인 기록. 없으면 null */
  record: Address | null;
  /** 그 기록에 남은 지문 */
  recordedHash: string | null;
  /** 그 기록이 남은 때(체인 시계). 없으면 null */
  createdAt: number | null;
  /** 같은 문서·순번에 더 뒤의 고쳐 올린 기록이 있음 */
  corrected: boolean;
  flags: Flag[];
  result: VerifyResult;
};

export type BundleVerify = {
  rows: BundleRow[];
  totals: Record<VerifyResult, number>;
  /** 견준 자산(꾸러미에 나온 차례) */
  assets: Address[];
  /** 자산을 정했을 때 그 자산이 아니어서 견주지 않은 건 */
  otherAsset: { asset: string; fileName: string }[];
  /** 마지막으로 읽은 자산의 체인 시계(확인서). 읽은 자산이 없으면 null */
  chainNow: { now: number; slot: number } | null;
};

export const emptyTotals = (): Record<VerifyResult, number> => ({ match: 0, mismatch: 0, notOnChain: 0 });

/** 꾸러미를 읽지 못한 까닭마다 화면의 글 */
const BUNDLE_ERROR_TEXT: Record<BundleError['reason'], string> = {
  'not-zip': COPY.verify.unreadableFile,
  format: COPY.verify.bundleFormat,
  version: COPY.verify.bundleVersion,
  'missing-file': COPY.verify.bundleMissingFile,
  'too-large': COPY.verify.tooLarge,
};
export const bundleErrorText = (e: BundleError): string => BUNDLE_ERROR_TEXT[e.reason];

const bytesOf = (a: string) => new Uint8Array(getAddressEncoder().encode(a as Address));

type Loaded = { result: JudgeResultV2; now: number; slot: number } | null;

/** 자산 하나를 읽어 판정(없는 자산이면 null). 그 밖의 읽기 실패는 그대로 던짐 */
async function loadAsset(rpc: JudgeRpcV2, a: WebAddresses, asset: Address): Promise<Loaded> {
  try {
    const input = await load(rpc, asset, { program: a.program });
    return { result: judge(input), now: input.now, slot: input.slot };
  } catch (e) {
    if (e instanceof AssetNotFoundError) return null;
    throw e;
  }
}

/**
 * 꾸러미 하나를 공개 장부와 견줌. opts.asset을 주면(받은 꾸러미) 그 자산의 건만 견주고 나머지는 otherAsset.
 * onProgress(맞춰 본 건수, 전체)는 시작할 때와 건마다 부름. 못 읽는 꾸러미는 BundleError를 그대로 던짐
 */
export async function verifyBundleV2(
  rpc: JudgeRpcV2, a: WebAddresses, bundle: Uint8Array,
  opts: { asset?: Address; onProgress?: (done: number, total: number) => void } = {},
): Promise<BundleVerify> {
  const { manifest, files } = parseBundleV2(bundle);
  const otherAsset: BundleVerify['otherAsset'] = [];
  const entries = manifest.entries.filter((m) => {
    if (opts.asset && m.asset !== opts.asset) {
      otherAsset.push({ asset: m.asset, fileName: m.fileName });
      return false;
    }
    return true;
  });
  const total = entries.length;
  opts.onProgress?.(0, total);
  const loaded = new Map<string, Loaded>();
  const assets: Address[] = [];
  let chainNow: BundleVerify['chainNow'] = null;
  const rows: BundleRow[] = [];
  const totals = emptyTotals();
  for (const [i, m] of entries.entries()) {
    if (!loaded.has(m.asset)) {
      const l = await loadAsset(rpc, a, m.asset as Address);
      loaded.set(m.asset, l);
      assets.push(m.asset as Address);
      if (l) chainNow = { now: l.now, slot: l.slot };
    }
    const l = loaded.get(m.asset)!;
    const computedHash = toHex(docHash(fromHex(m.salt), files.get(m.nonce)!));
    const nonceOk = toHex(recordNonceV2(bytesOf(m.asset), m.docType, m.seq, m.correction, bytesOf(m.signer))) === m.nonce;
    let rec: JudgeResultV2['records'][number] | null = null;
    if (l && nonceOk) {
      for (const r of l.result.records) {
        if (r.docType !== m.docType || r.seq !== m.seq || r.correction !== m.correction) continue;
        const want = await recordAddressV2(a, { asset: m.asset as Address, holder: m.signer as Address, docType: m.docType, seq: m.seq, correction: m.correction, schema: r.schema as Address });
        if (want === r.address) { rec = r; break; }
      }
    }
    const result: VerifyResult = !rec ? 'notOnChain' : rec.docHash.toLowerCase() === computedHash ? 'match' : 'mismatch';
    totals[result]++;
    rows.push({
      asset: m.asset as Address, docType: m.docType, seq: m.seq, correction: m.correction, period: m.period, fileName: m.fileName, computedHash,
      record: (rec?.address as Address | undefined) ?? null, recordedHash: rec?.docHash.toLowerCase() ?? null, createdAt: rec?.createdAt ?? null,
      corrected: rec?.corrected ?? false, flags: rec ? [...rec.flags] : [], result,
    });
    opts.onProgress?.(i + 1, total);
  }
  return { rows, totals, assets, otherAsset, chainNow };
}

export type FileHit = {
  record: Address; asset: Address; docType: number; seq: number; correction: number; createdAt: number; computedHash: string;
};

const b58 = (b: Uint8Array) => getBase58Decoder().decode(b);
/** 기록 자료 안 지문의 자리(2판 자료 80바이트: asset 32 ‖ docType 2 ‖ seq 4 ‖ correction 1 ‖ docHash 32 …) */
const DOC_HASH_AT = 39;

/**
 * 파일 하나 + 대조 코드(소금, 32바이트): 지문 docHash(소금, 바이트)를 계산해 우리 발급 권한의 2판 기록 가운데 그 지문을 가진 것을 걸러 읽음
 * (자산을 몰라도 됨). 서명자가 attester이고 "기록 있음"(B2)인 것만. 없으면 null
 */
export async function findRecordByFile(rpc: JudgeRpcV2, a: WebAddresses, salt: Uint8Array, bytes: Uint8Array): Promise<FileHit | null> {
  const computed = docHash(salt, bytes);
  const memcmp = (offset: number, value: Uint8Array) => ({ memcmp: { offset: BigInt(offset), bytes: b58(value), encoding: 'base58' as const } });
  const accts = await rpc.getProgramAccounts(SAS_PROGRAM_ADDRESS as Address, {
    commitment: 'confirmed', encoding: 'base64',
    filters: [
      { dataSize: BigInt(ATTESTATION_ACCOUNT_SIZE_V2) },
      memcmp(0, Uint8Array.of(SAS_ACCOUNT_KIND.attestation)),
      memcmp(ATTESTATION_OFFSETS_V2.credential, bytesOf(a.credential)),
      memcmp(ATTESTATION_OFFSETS_V2.data + DOC_HASH_AT, computed),
    ],
  }).send();
  const hits: FileHit[] = [];
  for (const x of accts) {
    const raw = new Uint8Array(getBase64Encoder().encode(x.account.data[0]));
    if (!recordExists({ owner: x.account.owner, dataLength: raw.length })) continue;
    if (b58(raw.subarray(ATTESTATION_OFFSETS_V2.signer, ATTESTATION_OFFSETS_V2.signer + 32)) !== a.attester) continue;
    let d;
    try { d = decodeRecordDataV2(raw.slice(ATTESTATION_OFFSETS_V2.data, ATTESTATION_OFFSETS_V2.data + 80)); } catch { continue; }
    if (toHex(d.docHash) !== toHex(computed)) continue;
    hits.push({ record: x.pubkey, asset: b58(d.asset) as Address, docType: d.docType, seq: d.seq, correction: d.correction, createdAt: d.createdAt, computedHash: toHex(computed) });
  }
  hits.sort((p, q) => p.createdAt - q.createdAt);
  return hits[0] ?? null;
}

/** 대조 코드(16진수 64자, 앞뒤 공백·대문자 허용) → 32바이트. 모양이 틀리면 null */
export function parseSaltHex(text: string): Uint8Array | null {
  const t = text.trim().toLowerCase();
  return /^[0-9a-f]{64}$/.test(t) ? fromHex(t) : null;
}
