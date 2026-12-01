// 7-1번 탭 15.1절 묶음 계산, 5번 탭 3.7절 증빙 묶음의 형식.
// ZIP은 fflate의 zipSync/unzipSync를 압축 없이(level 0) 쓴다(7-1번 탭 2.2절). 브라우저와 Node에서 같은 코드가 돈다.
import { getAddressEncoder } from "@solana/kit";
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from "fflate";
import { docHash, fromHex, toHex } from "./hash";
import { recordNonce } from "./nonce";

/** 5번 탭 3.7절 manifest.json `entries`의 한 줄. 칸의 순서도 그 절의 예시와 같다. */
export interface BundleEntryMeta {
  /** 자산 주소 (base58) */
  asset: string;
  item: number;
  commitmentVersion: number;
  period: number;
  amendSeq: number;
  /** 서명자 공개키 (base58) */
  signer: string;
  /** 고유 번호 (16진수 소문자 64자) */
  nonce: string;
  /** 소금 (16진수 소문자 64자) */
  salt: string;
  fileName: string;
  fileSize: number;
  /** 원본 해시 (16진수 소문자 64자). 대조할 때는 믿지 않고 다시 계산한다(5번 탭 3.7절) */
  docHash: string;
}

export interface BundleManifest {
  format: "ppr-bundle";
  version: 1;
  entries: BundleEntryMeta[];
}

/** buildBundle에 주는 한 건: meta와 원본 파일 바이트 */
export interface BundleInput {
  meta: BundleEntryMeta;
  bytes: Uint8Array;
}

export interface ParsedBundle {
  manifest: BundleManifest;
  /** nonce(16진수 64자) → 원본 바이트 */
  files: Map<string, Uint8Array>;
}

/** 묶음의 형식이 틀렸을 때. 화면은 "읽을 수 없는 파일"로 보인다(5번 탭 3.7절). */
export class BundleError extends Error {
  /** mergeBundles에서 몇 번째(0부터) 묶음이 문제였는지. 화면이 그 파일 이름을 알리는 데 씀(7-1번 탭 15.2절) */
  index?: number;
  constructor(message: string, index?: number) {
    super(message);
    this.name = "BundleError";
    if (index !== undefined) this.index = index;
  }
}

const BUNDLE_FORMAT = "ppr-bundle";
const BUNDLE_VERSION = 1;
const MANIFEST = "manifest.json";
const HEX64 = /^[0-9a-f]{64}$/;
const addressEncoder = getAddressEncoder();

/** 7-1번 탭 15.1절: 파일 이름의 `/`와 `\`는 `_`로 바꾼다 */
function safeFileName(name: string): string {
  return name.replace(/[/\\]/g, "_");
}

function filePath(nonce: string, fileName: string): string {
  return `files/${nonce}/${safeFileName(fileName)}`;
}

function isUint(v: unknown, max: number): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= max;
}

/** 한 줄의 칸 모양을 검사하고, 5번 탭 3.7절의 칸 순서로 다시 적는다. 모양이 틀리면 BundleError */
function checkMeta(m: unknown, where: string): BundleEntryMeta {
  if (typeof m !== "object" || m === null) throw new BundleError(`${where}: 건이 객체가 아님`);
  const e = m as Record<string, unknown>;
  for (const k of ["asset", "signer", "fileName"] as const) {
    if (typeof e[k] !== "string" || e[k] === "") throw new BundleError(`${where}: ${k}가 글자가 아님`);
  }
  for (const k of ["nonce", "salt", "docHash"] as const) {
    if (typeof e[k] !== "string" || !HEX64.test(e[k] as string)) throw new BundleError(`${where}: ${k}가 16진수 소문자 64자가 아님`);
  }
  // 크기는 5번 탭 3.1절 고유 번호의 재료와 같다: 항목 1, 판 1, 주기 4, 순번 1바이트
  if (!isUint(e.item, 0xff)) throw new BundleError(`${where}: item이 틀림`);
  if (!isUint(e.commitmentVersion, 0xff)) throw new BundleError(`${where}: commitmentVersion이 틀림`);
  if (!isUint(e.period, 0xffffffff)) throw new BundleError(`${where}: period가 틀림`);
  if (!isUint(e.amendSeq, 0xff)) throw new BundleError(`${where}: amendSeq가 틀림`);
  if (!isUint(e.fileSize, Number.MAX_SAFE_INTEGER)) throw new BundleError(`${where}: fileSize가 틀림`);
  return {
    asset: e.asset as string,
    item: e.item,
    commitmentVersion: e.commitmentVersion,
    period: e.period,
    amendSeq: e.amendSeq,
    signer: e.signer as string,
    nonce: e.nonce as string,
    salt: e.salt as string,
    fileName: e.fileName as string,
    fileSize: e.fileSize,
    docHash: e.docHash as string,
  };
}

function addressBytes(a: string, where: string, index?: number): Uint8Array {
  try {
    return new Uint8Array(addressEncoder.encode(a as Parameters<typeof addressEncoder.encode>[0]));
  } catch {
    throw new BundleError(`${where}: 주소(base58)가 아님`, index);
  }
}

/**
 * 한 건의 meta를 원본과 맞춰 본다. 묶음에 틀린 소금이 들어가면 체인의 해시를 영영 대조할 수 없으므로
 * 담기 전에 확인한다: nonce = recordNonce(재료), docHash = docHash(salt, 원본), fileSize = 원본 크기.
 * 맞지 않으면 BundleError. 파일 이름의 `/`, `\`는 `_`로 바꾼 meta를 돌려준다.
 */
function checkInput({ meta, bytes }: BundleInput, where: string, index?: number): BundleEntryMeta {
  const fail = (msg: string) => new BundleError(`${where}: ${msg}`, index);
  let m: BundleEntryMeta;
  try {
    m = checkMeta(meta, where);
  } catch (err) {
    throw new BundleError((err as Error).message, index);
  }
  m.fileName = safeFileName(m.fileName);
  if (m.fileSize !== bytes.length) throw fail("fileSize가 원본 크기와 다름");
  const nonce = recordNonce(
    addressBytes(m.asset, where, index), m.item, m.commitmentVersion, m.period, m.amendSeq,
    addressBytes(m.signer, where, index),
  );
  if (toHex(nonce) !== m.nonce) throw fail("nonce가 재료로 계산한 값과 다름");
  if (toHex(docHash(fromHex(m.salt), bytes)) !== m.docHash) throw fail("docHash가 소금과 원본으로 계산한 값과 다름");
  return m;
}

/**
 * 7-1번 탭 15.1절 buildBundle. `manifest.json`과 `files/<nonce>/<fileName>`을 담은 ZIP의 바이트.
 * 건마다 checkInput으로 맞춰 보고, 한 묶음에 같은 nonce가 둘이면 BundleError.
 */
export function buildBundle(entries: BundleInput[]): Uint8Array {
  const metas: BundleEntryMeta[] = [];
  const seen = new Set<string>();
  entries.forEach((input, i) => {
    const where = `${i + 1}번째 건`;
    const m = checkInput(input, where);
    if (seen.has(m.nonce)) throw new BundleError(`${where}: 같은 nonce가 이미 있음`);
    seen.add(m.nonce);
    metas.push(m);
  });
  const manifest: BundleManifest = { format: BUNDLE_FORMAT, version: BUNDLE_VERSION, entries: metas };
  // manifest.json을 맨 앞에 넣는다(5번 탭 3.7절 "ZIP 맨 위의 manifest.json")
  const zippable: Zippable = { [MANIFEST]: strToU8(JSON.stringify(manifest, null, 2)) };
  entries.forEach(({ bytes }, i) => {
    zippable[filePath(metas[i].nonce, metas[i].fileName)] = bytes;
  });
  return zipSync(zippable, { level: 0 });
}

/**
 * 7-1번 탭 15.1절 parseBundle. ZIP을 풀어 manifest와 nonce → 원본 바이트 표를 돌려준다.
 * `format`이 `ppr-bundle`이 아니거나 `version`이 1이 아니거나, 건에 해당하는 파일이 없으면 BundleError.
 * 원본 해시는 여기서 맞춰 보지 않는다. 바뀐 원본은 형식 오류가 아니라 대조에서 "불일치"로 드러나야 한다.
 */
export function parseBundle(bytes: Uint8Array): ParsedBundle {
  let raw: Record<string, Uint8Array>;
  try {
    raw = unzipSync(bytes);
  } catch {
    throw new BundleError("ZIP 파일이 아님");
  }
  const manifestBytes = raw[MANIFEST];
  if (!manifestBytes) throw new BundleError("manifest.json이 없음");
  let parsed: unknown;
  try {
    parsed = JSON.parse(strFromU8(manifestBytes));
  } catch {
    throw new BundleError("manifest.json이 JSON이 아님");
  }
  if (typeof parsed !== "object" || parsed === null) throw new BundleError("manifest.json이 객체가 아님");
  const p = parsed as Record<string, unknown>;
  if (p.format !== BUNDLE_FORMAT) throw new BundleError("format이 ppr-bundle이 아님");
  if (p.version !== BUNDLE_VERSION) throw new BundleError("version이 1이 아님");
  if (!Array.isArray(p.entries)) throw new BundleError("entries가 목록이 아님");

  const entries: BundleEntryMeta[] = [];
  const files = new Map<string, Uint8Array>();
  p.entries.forEach((e, i) => {
    const where = `${i + 1}번째 건`;
    const m = checkMeta(e, where);
    if (files.has(m.nonce)) throw new BundleError(`${where}: 같은 nonce가 이미 있음`);
    const file = raw[filePath(m.nonce, m.fileName)];
    if (!file) throw new BundleError(`${where}: 원본 파일이 없음`);
    files.set(m.nonce, file);
    entries.push(m);
  });
  return { manifest: { format: BUNDLE_FORMAT, version: BUNDLE_VERSION, entries }, files };
}

/**
 * 7-1번 탭 15.1절 mergeBundles. 묶음마다 parseBundle로 푼 뒤 건을 이어 붙여 buildBundle.
 * 같은 nonce가 둘이면 먼저 온 것만 남긴다. 읽을 수 없는 묶음이나 meta와 원본이 맞지 않는 건(바뀐 원본 등)이
 * 섞이면 합치지 않고 BundleError를 던진다. `index`는 그 묶음의 차례(0부터)다.
 */
export function mergeBundles(list: Uint8Array[]): Uint8Array {
  const inputs: BundleInput[] = [];
  const seen = new Set<string>();
  list.forEach((bytes, i) => {
    let parsed: ParsedBundle;
    try {
      parsed = parseBundle(bytes);
    } catch (err) {
      throw new BundleError(`${i + 1}번째 묶음: ${(err as Error).message}`, i);
    }
    parsed.manifest.entries.forEach((meta, j) => {
      const input = { meta, bytes: parsed.files.get(meta.nonce)! };
      checkInput(input, `${i + 1}번째 묶음의 ${j + 1}번째 건`, i);
      if (seen.has(meta.nonce)) return;
      seen.add(meta.nonce);
      inputs.push(input);
    });
  });
  return buildBundle(inputs);
}

/** 한국 시각(UTC+9, 서머타임 없음). 화면의 시각을 한국 시각으로 보이는 것(4번 탭 3.4절)에 맞춤 */
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** 7-1번 탭 15.1절: `ppr-bundle-<자산 주소 앞 8자>-<YYYYMMDD-HHmmss>.zip`. 시각은 한국 시각 */
export function bundleFileName(asset: string, now: Date): string {
  const t = new Date(now.getTime() + KST_OFFSET_MS);
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  const stamp = `${p(t.getUTCFullYear(), 4)}${p(t.getUTCMonth() + 1)}${p(t.getUTCDate())}`
    + `-${p(t.getUTCHours())}${p(t.getUTCMinutes())}${p(t.getUTCSeconds())}`;
  return `ppr-bundle-${asset.slice(0, 8)}-${stamp}.zip`;
}
