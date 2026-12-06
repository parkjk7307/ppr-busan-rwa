/**
 * 증빙 묶음 계산(5번 탭 3.7절, 7-1번 15.1절). 서버와 브라우저에서 같은 코드가 돈다(Node 전용 API 없음).
 * 해시·고유 번호 계산은 여기서 하지 않는다: 호출하는 쪽이 docHash, recordNonce로 meta를 채운다.
 */
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';
import { formatKst } from './time';

export type BundleEntryMeta = {
  asset: string;
  item: number;
  commitmentVersion: number;
  period: number;
  amendSeq: number;
  signer: string;
  /** 고유 번호, 16진수 소문자 64자 */
  nonce: string;
  /** 소금, 16진수 소문자 64자 */
  salt: string;
  fileName: string;
  fileSize: number;
  /** 원본 해시, 16진수 소문자 64자(참고용. 대조할 때는 다시 계산함) */
  docHash: string;
};

export type Manifest = { format: 'ppr-bundle'; version: 1; entries: BundleEntryMeta[] };

export type BundleErrorReason = 'not-zip' | 'format' | 'version' | 'missing-file' | 'too-large';

export class BundleError extends Error {
  reason: BundleErrorReason;
  constructor(reason: BundleErrorReason, message?: string) {
    super(message ?? reason);
    this.name = 'BundleError';
    this.reason = reason;
  }
}

const MANIFEST = 'manifest.json';
const HEX64 = /^[0-9a-f]{64}$/;
const BASE58_ADDR = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
/** 문서에 원본 크기 상한이 없어 정한 값(D-78). 풀기 전에 ZIP 머리의 원래 크기로 막는다 */
export const BUNDLE_MAX_FILE_BYTES = 200 * 1024 * 1024;
export const BUNDLE_MAX_TOTAL_BYTES = 1024 * 1024 * 1024;
export type BundleLimits = { maxFileBytes: number; maxTotalBytes: number };
const isUint = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const isHex64 = (v: unknown): v is string => typeof v === 'string' && HEX64.test(v);
const isAddr = (v: unknown): v is string => typeof v === 'string' && BASE58_ADDR.test(v);

function validMeta(e: unknown): e is BundleEntryMeta {
  const m = e as Record<string, unknown> | null;
  return !!m && typeof m === 'object' && isAddr(m.asset) && isAddr(m.signer)
    && isUint(m.item) && isUint(m.commitmentVersion) && isUint(m.period) && isUint(m.amendSeq) && isUint(m.fileSize)
    && isHex64(m.nonce) && isHex64(m.salt) && isHex64(m.docHash) && typeof m.fileName === 'string';
}
const WANTED = (name: string) => name === MANIFEST || name.startsWith('files/');
// 1980-01-01 고정: 같은 입력이면 같은 바이트가 나오게 함
const FIXED_MTIME = Date.UTC(1980, 0, 1, 12);

function safeName(fileName: string): string {
  return fileName.replace(/[/\\]/g, '_');
}

function filePath(meta: { nonce: string; fileName: string }): string {
  return `files/${meta.nonce}/${safeName(meta.fileName)}`;
}

export function buildBundle(entries: { meta: BundleEntryMeta; bytes: Uint8Array }[]): Uint8Array {
  const manifest: Manifest = { format: 'ppr-bundle', version: 1, entries: entries.map((e) => e.meta) };
  const tree: Record<string, Uint8Array> = { [MANIFEST]: strToU8(JSON.stringify(manifest)) };
  for (const e of entries) {
    if (!HEX64.test(e.meta.nonce)) throw new BundleError('format', `nonce 모양이 다릅니다: ${e.meta.nonce}`);
    tree[filePath(e.meta)] = e.bytes;
  }
  return zipSync(tree, { level: 0, mtime: FIXED_MTIME });
}

/** ZIP을 한도 안에서 풀고 manifest.json을 읽음(판 1·2 공통). 판 검사는 부르는 쪽 */
function unzipManifest(bytes: Uint8Array, limits: BundleLimits): { o: { format?: unknown; version?: unknown; entries?: unknown }; tree: Record<string, Uint8Array> } {
  // 1단계: 풀지 않고 ZIP 머리의 원래 크기만 모아 한도를 본다
  let total = 0;
  let tooLarge = false;
  // 같은 이름의 항목이 둘이면 풀린 표에는 하나만 남아 사용자가 보는 것과 달라질 수 있으므로 받지 않음(D-159)
  const seenNames = new Set<string>();
  let duplicate = false;
  try {
    unzipSync(bytes, {
      filter: (f) => {
        if (!WANTED(f.name)) return false;
        if (seenNames.has(f.name)) duplicate = true;
        seenNames.add(f.name);
        total += f.originalSize;
        if (f.originalSize > limits.maxFileBytes || total > limits.maxTotalBytes) tooLarge = true;
        return false;
      },
    });
  } catch {
    throw new BundleError('not-zip');
  }
  if (duplicate) throw new BundleError('format', '같은 이름의 항목이 두 번 있습니다');
  if (tooLarge) throw new BundleError('too-large');
  // 2단계: 필요한 것만 푼다. 이 단계의 실패는 ZIP이 아니라는 뜻이 아니므로 따로 구분한다
  let tree: Record<string, Uint8Array>;
  try {
    tree = unzipSync(bytes, { filter: (f) => WANTED(f.name) });
  } catch (e) {
    if (e instanceof RangeError) throw new BundleError('too-large', '메모리를 할당하지 못했습니다');
    throw new BundleError('not-zip');
  }
  const raw = tree[MANIFEST];
  if (!raw) throw new BundleError('format', 'manifest.json이 없습니다');
  let m: unknown;
  try {
    m = JSON.parse(strFromU8(raw));
  } catch {
    throw new BundleError('format', 'manifest.json을 읽을 수 없습니다');
  }
  const o = m as { format?: unknown; version?: unknown; entries?: unknown } | null;
  if (!o || typeof o !== 'object' || o.format !== 'ppr-bundle') throw new BundleError('format');
  return { o, tree };
}

/** 건마다 모양을 보고 원본 파일을 고유 번호로 모음(같은 고유 번호 두 번은 받지 않음) */
function collectFiles<M extends { nonce: string; fileName: string }>(entries: unknown, tree: Record<string, Uint8Array>, valid: (e: unknown) => e is M): Map<string, Uint8Array> {
  if (!Array.isArray(entries)) throw new BundleError('format', 'entries가 목록이 아닙니다');
  const files = new Map<string, Uint8Array>();
  for (const e of entries) {
    if (!valid(e)) throw new BundleError('format', '건의 모양이 다릅니다');
    // 같은 고유 번호가 두 번이면 이름·소금과 바이트가 다른 건에서 올 수 있으므로 받지 않음(최종 검토 I-1, D-77 (3)을 바꿈)
    if (files.has(e.nonce)) throw new BundleError('format', '같은 고유 번호가 두 번 있습니다');
    const f = tree[filePath(e)];
    if (!f) throw new BundleError('missing-file', `원본 파일이 없습니다: ${e.nonce}`);
    files.set(e.nonce, f);
  }
  return files;
}

export function parseBundle(
  bytes: Uint8Array,
  limits: BundleLimits = { maxFileBytes: BUNDLE_MAX_FILE_BYTES, maxTotalBytes: BUNDLE_MAX_TOTAL_BYTES },
): { manifest: Manifest; files: Map<string, Uint8Array> } {
  const { o, tree } = unzipManifest(bytes, limits);
  if (o.version !== 1) throw new BundleError('version');
  const files = collectFiles(o.entries, tree, validMeta);
  return { manifest: o as Manifest, files };
}

// ── 2판 꾸러미(2판 M1, ADR-0006 문서 모델) ─────────────────────────────────

/** 2판 꾸러미의 건 하나. 고유 번호는 recordNonceV2(asset, docType, seq, correction, signer) */
export type BundleEntryMetaV2 = {
  asset: string;
  docType: number;
  seq: number;
  correction: number;
  signer: string;
  /** 고유 번호, 16진수 소문자 64자 */
  nonce: string;
  /** 소금, 16진수 소문자 64자 */
  salt: string;
  fileName: string;
  fileSize: number;
  /** 원본 해시, 16진수 소문자 64자(참고용. 대조할 때는 다시 계산함) */
  docHash: string;
  /** 보유자가 고른 "어느 기간 문서인가요"(YYYY, YYYY-MM, 없으면 빈 글). 체인에 없는 값 */
  period: string;
};
export type ManifestV2 = { format: 'ppr-bundle'; version: 2; entries: BundleEntryMetaV2[] };

const PERIOD = /^(\d{4}(-(0[1-9]|1[0-2]))?)?$/;

function validMetaV2(e: unknown): e is BundleEntryMetaV2 {
  const m = e as Record<string, unknown> | null;
  return !!m && typeof m === 'object' && isAddr(m.asset) && isAddr(m.signer)
    && isUint(m.docType) && (m.docType as number) <= 0xffff && isUint(m.seq) && (m.seq as number) <= 0xffffffff
    && isUint(m.correction) && (m.correction as number) <= 255 && isUint(m.fileSize)
    && isHex64(m.nonce) && isHex64(m.salt) && isHex64(m.docHash) && typeof m.fileName === 'string'
    && typeof m.period === 'string' && PERIOD.test(m.period);
}

export function buildBundleV2(entries: { meta: BundleEntryMetaV2; bytes: Uint8Array }[]): Uint8Array {
  const manifest: ManifestV2 = { format: 'ppr-bundle', version: 2, entries: entries.map((e) => e.meta) };
  const tree: Record<string, Uint8Array> = { [MANIFEST]: strToU8(JSON.stringify(manifest)) };
  for (const e of entries) {
    if (!HEX64.test(e.meta.nonce)) throw new BundleError('format', `nonce 모양이 다릅니다: ${e.meta.nonce}`);
    tree[filePath(e.meta)] = e.bytes;
  }
  return zipSync(tree, { level: 0, mtime: FIXED_MTIME });
}

export function parseBundleV2(
  bytes: Uint8Array,
  limits: BundleLimits = { maxFileBytes: BUNDLE_MAX_FILE_BYTES, maxTotalBytes: BUNDLE_MAX_TOTAL_BYTES },
): { manifest: ManifestV2; files: Map<string, Uint8Array> } {
  const { o, tree } = unzipManifest(bytes, limits);
  if (o.version !== 2) throw new BundleError('version');
  const files = collectFiles(o.entries, tree, validMetaV2);
  return { manifest: o as ManifestV2, files };
}

/** 같은 nonce가 둘이면 먼저 온 것만 남김 */
export function mergeBundles(list: Uint8Array[]): Uint8Array {
  const seen = new Set<string>();
  const out: { meta: BundleEntryMeta; bytes: Uint8Array }[] = [];
  for (const b of list) {
    const { manifest, files } = parseBundle(b);
    for (const meta of manifest.entries) {
      if (seen.has(meta.nonce)) continue;
      seen.add(meta.nonce);
      out.push({ meta, bytes: files.get(meta.nonce)! });
    }
  }
  return buildBundle(out);
}

/**
 * 2판 꾸러미 여러 개를 하나로(2판 M2: 보유자가 전달함에 문서 여러 건을 한 번에 보냄). 차례대로 모으고 같은 고유 번호는 앞의 것 하나만.
 * 꾸러미마다 parseBundleV2로 풀어 보므로 못 읽는 꾸러미(1판 포함)는 BundleError 그대로
 */
export function mergeBundlesV2(list: Uint8Array[]): Uint8Array {
  const seen = new Set<string>();
  const out: { meta: BundleEntryMetaV2; bytes: Uint8Array }[] = [];
  for (const b of list) {
    const { manifest, files } = parseBundleV2(b);
    for (const meta of manifest.entries) {
      if (seen.has(meta.nonce)) continue;
      seen.add(meta.nonce);
      out.push({ meta, bytes: files.get(meta.nonce)! });
    }
  }
  return buildBundleV2(out);
}

/** `ppr-bundle-<자산 앞 8자>-<YYYYMMDD-HHmmss>.zip`, 시각은 한국 시각(P3-22) */
export function bundleFileName(asset: string, nowUnixSec: number): string {
  const [d, t] = formatKst(nowUnixSec).split(' ') as [string, string];
  return `ppr-bundle-${asset.slice(0, 8)}-${d.replaceAll('-', '')}-${t.replaceAll(':', '')}.zip`;
}
