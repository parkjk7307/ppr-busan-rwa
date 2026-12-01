// 전수 검사 스크립트(audit-chain, audit-server, audit-repo, W10-1)가 함께 쓰는 "바이트 안에서 값 찾기".
// 찾는 값의 출처: 체인은 scripts/lib/demo-data.ts(한곳), 서버는 표시 문구 PPR-PLAINTEXT-CHECK(6번 탭 TC-ENC-05)와 파일 이름.
import { createPrivateKey, createPublicKey } from "node:crypto";
import { normalizeId } from "@ppr/core";
import { DEMO_ASSETS, DEMO_HOLDERS, demoAmounts } from "./demo-data";

export type Kind = "회사 이름" | "식별값" | "금액" | "표시 문구" | "파일 이름" | "묶음 흔적";
/** text=true면 영문 대소문자를 가리지 않고 찾는다(bytes는 이미 소문자) */
export interface Needle { kind: Kind; value: string; form: string; bytes: Buffer; text: boolean }
export interface Found { needle: Needle; offset: number }

const utf8 = (s: string) => Buffer.from(s, "utf8");

/** 영문만 소문자로. 한글 UTF-8 바이트는 0x80 이상이라 그대로 남는다 */
export function asciiLower(b: Uint8Array): Buffer {
  const out = Buffer.from(b);
  for (let i = 0; i < out.length; i++) if (out[i] >= 0x41 && out[i] <= 0x5a) out[i] += 0x20;
  return out;
}

/** 글자 값의 여러 꼴. 소문자로 같아지는 꼴은 한 번만 */
export function textNeedles(kind: Kind, value: string, forms: [string, string][]): Needle[] {
  const seen = new Set<string>();
  const out: Needle[] = [];
  for (const [form, s] of forms) {
    const key = s.toLowerCase();
    if (!s || seen.has(key)) continue;
    seen.add(key);
    out.push({ kind, value, form, bytes: asciiLower(utf8(s)), text: true });
  }
  return out;
}

/** 금액의 꼴: 숫자 글자, 쉼표 숫자 글자, u64·u32 정수(LE·BE) */
export function amountNeedles(n: number): Needle[] {
  const value = String(n);
  const out: Needle[] = [
    { kind: "금액", value, form: "숫자 글자", bytes: utf8(value), text: true },
    { kind: "금액", value, form: "쉼표 숫자 글자", bytes: utf8(n.toLocaleString("en-US")), text: true },
  ];
  const u64le = Buffer.alloc(8); u64le.writeBigUInt64LE(BigInt(n));
  const u64be = Buffer.alloc(8); u64be.writeBigUInt64BE(BigInt(n));
  out.push({ kind: "금액", value, form: "u64 LE", bytes: u64le, text: false });
  out.push({ kind: "금액", value, form: "u64 BE", bytes: u64be, text: false });
  if (n <= 0xffffffff) {
    const u32le = Buffer.alloc(4); u32le.writeUInt32LE(n);
    const u32be = Buffer.alloc(4); u32be.writeUInt32BE(n);
    out.push({ kind: "금액", value, form: "u32 LE", bytes: u32le, text: false });
    out.push({ kind: "금액", value, form: "u32 BE", bytes: u32be, text: false });
  }
  return out;
}

/** TC-N-01: demo-data.ts의 회사 이름·식별값(입력 그대로, normalizeId, 공백 꼴)·금액을 바이트 꼴로 펼침 */
export function buildChainNeedles(): Needle[] {
  const out: Needle[] = [];
  for (const h of DEMO_HOLDERS)
    out.push(...textNeedles("회사 이름", h.name, [["그대로", h.name.trim()], ["공백 없앰", h.name.replace(/\s/g, "")]]));
  for (const a of DEMO_ASSETS)
    out.push(...textNeedles("식별값", a.rawId, [
      ["입력 그대로", a.rawId],
      ["다듬은 꼴(normalizeId)", normalizeId(a.rawId)],
      ["붙임표를 공백으로", a.rawId.replace(/-/g, " ")],
    ]));
  for (const n of new Set(demoAmounts())) out.push(...amountNeedles(n));
  return out;
}

/** 6번 탭 TC-ENC-05의 표시 문구 */
export const PLAINTEXT_MARK = "PPR-PLAINTEXT-CHECK";

/**
 * 글자 하나를 서버 저장물에서 찾을 꼴: UTF-8, UTF-16LE, base64(세 가지 정렬). 대소문자는 UTF-8 꼴에서만 무시.
 * base64는 본문이 base64로 오는 주소(API-04 등)에서 평문이 풀리지 않은 채 남는 경우를 잡기 위함
 */
export function stringNeedles(kind: Kind, value: string): Needle[] {
  const out: Needle[] = [
    { kind, value, form: "UTF-8", bytes: asciiLower(utf8(value)), text: true },
    { kind, value, form: "UTF-16LE", bytes: Buffer.from(value, "utf16le"), text: false },
  ];
  const raw = utf8(value);
  for (let pad = 0; pad < 3; pad++) {
    // base64 글자 i는 비트 [6i, 6i+6)을 담는다. 앞뒤 바이트와 상관없이 이 값의 비트로만 정해지는 글자만 씀
    const enc = Buffer.concat([Buffer.alloc(pad), raw, Buffer.alloc(2)]).toString("base64");
    const mid = enc.slice(Math.ceil((8 * pad) / 6), Math.floor((8 * (pad + raw.length)) / 6));
    if (mid.length >= 8) out.push({ kind, value, form: `base64(정렬 ${pad})`, bytes: utf8(mid), text: false });
  }
  return out;
}

/** 바이트 안에서 모든 값을 찾아 위치를 돌려줌 */
export function findAll(data: Uint8Array, needles: Needle[]): Found[] {
  const raw = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  const lower = needles.some((n) => n.text) ? asciiLower(raw) : raw;
  const out: Found[] = [];
  for (const needle of needles) {
    const hay = needle.text ? lower : raw;
    for (let at = hay.indexOf(needle.bytes); at !== -1; at = hay.indexOf(needle.bytes, at + 1)) out.push({ needle, offset: at });
  }
  return out;
}

// ───────────── TC-N-02: 열쇠 모양 ─────────────

const ED25519_PKCS8_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");

/** 솔라나 열쇠 파일의 64바이트(앞 32 = 비밀 씨앗, 뒤 32 = 공개키)인가: 씨앗에서 만든 공개키가 뒤 32바이트와 같으면 참 */
export function isSolanaSecretKey(b: Uint8Array): boolean {
  if (b.length !== 64) return false;
  try {
    const priv = createPrivateKey({ key: Buffer.concat([ED25519_PKCS8_PREFIX, Buffer.from(b.subarray(0, 32))]), format: "der", type: "pkcs8" });
    const pub = createPublicKey(priv).export({ format: "der", type: "spki" }).subarray(-32);
    return pub.equals(Buffer.from(b.subarray(32)));
  } catch {
    return false;
  }
}

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
export function base58Decode(s: string): Uint8Array | null {
  let n = 0n;
  for (const c of s) {
    const v = B58.indexOf(c);
    if (v < 0) return null;
    n = n * 58n + BigInt(v);
  }
  const bytes: number[] = [];
  while (n > 0n) { bytes.unshift(Number(n % 256n)); n /= 256n; }
  for (const c of s) { if (c === "1") bytes.unshift(0); else break; }
  return Uint8Array.from(bytes);
}
export function base58Encode(b: Uint8Array): string {
  let n = 0n;
  for (const x of b) n = n * 256n + BigInt(x);
  let s = "";
  while (n > 0n) { s = B58[Number(n % 58n)] + s; n /= 58n; }
  for (const x of b) { if (x === 0) s = "1" + s; else break; }
  return s;
}

export interface KeyFinding { form: string; offset: number }

/**
 * 글자 안에서 열쇠 모양을 찾음. 열쇠로 확인된 것만 돌려준다(서명 64바이트 같은 다른 값은 거름).
 * ① 0~255 숫자 64개의 배열 ② base58 86~88자 ③ 16진수 128자 — 셋 다 isSolanaSecretKey로 확인
 * ④ PEM 개인키 머리말("-----BEGIN ... PRIVATE KEY-----")은 그 자체로 찾음
 */
export function findKeyShapes(text: string): KeyFinding[] {
  const out: KeyFinding[] = [];
  for (const m of text.matchAll(/\[\s*(?:\d{1,3}\s*,\s*){63}\d{1,3}\s*,?\s*\]/g)) {
    const nums = m[0].match(/\d{1,3}/g)!.map(Number);
    if (nums.every((x) => x <= 255) && isSolanaSecretKey(Uint8Array.from(nums))) out.push({ form: "숫자 64개 배열", offset: m.index! });
  }
  for (const m of text.matchAll(/(?<![1-9A-HJ-NP-Za-km-z])[1-9A-HJ-NP-Za-km-z]{86,88}(?![1-9A-HJ-NP-Za-km-z])/g)) {
    const b = base58Decode(m[0]);
    if (b && isSolanaSecretKey(b)) out.push({ form: "base58", offset: m.index! });
  }
  for (const m of text.matchAll(/(?<![0-9a-fA-F])[0-9a-fA-F]{128}(?![0-9a-fA-F])/g)) {
    if (isSolanaSecretKey(Buffer.from(m[0], "hex"))) out.push({ form: "16진수", offset: m.index! });
  }
  for (const m of text.matchAll(/-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/g)) out.push({ form: "PEM 개인키", offset: m.index! });
  return out;
}
