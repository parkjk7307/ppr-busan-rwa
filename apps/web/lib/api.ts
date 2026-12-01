// 7-1번 탭 9.2절 lib/api.ts: 서버 주소 부르기, 표 보관과 다시 받기, 오류 code를 4번 탭 3.5절의 문구로 바꾸기.
// 서버는 편의를 위한 것이고 서버가 주는 값 가운데 믿어야만 하는 것은 없다 (5번 탭 2절).
// 원본 파일, 증빙 묶음, 실제 식별값은 이 파일의 어느 함수로도 보내지 않는다 (CLAUDE.md 5절, REQ-F-21).
// 전달함(API-04)에는 브라우저가 열람자의 공개키로 잠근 암호문과 감싼 열쇠만 보낸다(uploadHandoff).
// 요청·응답의 칸 이름은 apps/relay/src(relay.ts, assets.ts, issuers.ts, auth.ts)에 맞춘다.
import type { JudgeResult } from "@ppr/judge";
import { RELAY_URL } from "./config";
import { ERR, REGISTRY_ERRORS, say } from "./messages";
import type { ContactRequest } from "./contact";

/** 서버가 돌려준 오류 {"code", "message", ...} (5번 탭 2.1절) */
export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public body: Record<string, unknown> = {}) {
    super(message);
  }
}
/** 서버에 닿지 않음 (꺼졌거나 연결이 끊김) */
export class ServerUnreachable extends Error {
  constructor(cause?: unknown) {
    super(ERR.serverDown);
    this.cause = cause;
  }
}

async function call<T>(method: string, path: string, body?: unknown, token?: string, timeoutMs = 15_000): Promise<T> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(`${RELAY_URL}${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: ctl.signal,
    });
  } catch (e) {
    throw new ServerUnreachable(e);
  } finally {
    clearTimeout(timer);
  }
  const text = await res.text();
  let json: unknown = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = null; }
  if (!res.ok) {
    const j = (json ?? {}) as Record<string, unknown>;
    // next dev의 넘기기가 중계 서버에 닿지 못하면 500/502/503/504와 함께 JSON이 아닌 글이 옴
    if (typeof j.code !== "string") {
      if (res.status >= 500 || res.status === 404) throw new ServerUnreachable(new Error(`${res.status} ${text.slice(0, 100)}`));
      throw new ApiError(res.status, "UNKNOWN", text.slice(0, 200));
    }
    throw new ApiError(res.status, j.code, String(j.message ?? ""), j);
  }
  return json as T;
}

/** API-02 한 줄 (apps/relay/src/assets.ts listRow): 판정기 결과의 일부와 소개 */
export interface AssetListRow {
  asset: string;
  assetType: number;
  registeredAt: number;
  computedAt: number;
  slot: number;
  duplicates: JudgeResult["duplicates"];
  items: JudgeResult["items"];
  /** 공개 소개 (W16, 이 화면 묶음에서는 보이지 않음) */
  intro?: string | null;
}

/** API-03: 5번 탭 3.4절의 판정 결과 뒤에 소개 칸이 붙음 */
export type AssetDetailResponse = JudgeResult & { intro?: string | null; introPublic?: boolean };

export const api = {
  /** API-02. 식별값은 보내지 않고 해시(16진수 소문자 64자)만 보냄 (5번 탭 2.1절, TC-QRY-01) */
  assets(q: { type?: number; idHash?: string }) {
    const p = new URLSearchParams();
    if (q.type !== undefined) p.set("type", String(q.type));
    if (q.idHash) p.set("idHash", q.idHash);
    const qs = p.toString();
    return call<{ assets: AssetListRow[] }>("GET", `/api/assets${qs ? `?${qs}` : ""}`);
  },
  /** API-03 */
  asset(address: string) {
    return call<AssetDetailResponse>("GET", `/api/assets/${encodeURIComponent(address)}`);
  },
  /** API-09 */
  issuers() {
    return call<{ issuers: { pubkey: string; name: string }[] }>("GET", "/api/issuers");
  },
  /** API-01: 보유자가 서명한 거래(base64). 서버가 수수료 서명만 더해 보내고 확정을 기다린 뒤 거래 번호를 돌려줌 */
  relay(transaction: string) {
    return call<{ signature: string }>("POST", "/api/relay", { transaction }, undefined, 90_000);
  },
  /** 7-1번 탭 8.2절 본인 확인 */
  challenge(wallet: string) {
    return call<{ message: string }>("POST", "/api/auth/challenge", { wallet });
  },
  verify(wallet: string, signature: string) {
    return call<{ token: string; expiresAt: number }>("POST", "/api/auth/verify", { wallet, signature });
  },
  /** 보유자 이름 넣기 (7-1번 탭 8.3절 아래, 13.1절 S-04). 관리 열쇠의 표가 필요 */
  saveIssuerName(token: string, pubkey: string, name: string) {
    return call<{ pubkey: string; name: string }>("POST", "/api/issuers", { pubkey, name }, token);
  },
  /** API-03을 표와 함께: 그 자산의 보유자면 비공개 소개와 introPublic도 옴 (7-1번 탭 14.2절, 14.5절 SCR-04 소개 고치기 ①) */
  assetAsHolder(token: string, address: string) {
    return call<AssetDetailResponse>("GET", `/api/assets/${encodeURIComponent(address)}`, undefined, token);
  },
  /** API-10 소개 저장 (CON-01). 체인 거래 없이 서버에만 */
  saveIntro(token: string, asset: string, intro: string, isPublic: boolean) {
    return call<{ intro: string; isPublic: boolean }>("PUT", `/api/assets/${encodeURIComponent(asset)}/intro`, { intro, isPublic }, token);
  },
  /** API-06 접촉 요청 (CON-02). 전달함으로 받으려면 암호화 공개키(spki)와 그 지갑 서명을 base64로 */
  createContactRequest(token: string, body: { asset: string; memo: string; encPubkey?: string; encPubkeySig?: string }) {
    return call<{ id: number }>("POST", "/api/contact-requests", body, token);
  },
  /** API-07 요청 목록. holder: 내 자산에 들어온 요청, viewer: 내가 보낸 요청 */
  contactRequests(token: string, role: "holder" | "viewer") {
    return call<{ requests: ContactRequest[] }>("GET", `/api/contact-requests?role=${role}`, undefined, token);
  },
  /** API-08 승인과 거절 (CON-03) */
  decideContactRequest(token: string, id: number, approve: boolean, contact?: string) {
    return call<{ id: number; status: string; decidedAt: number }>("POST", `/api/contact-requests/${id}/decision`, approve ? { approve, contact } : { approve }, token);
  },
  /** API-04 전달함에 올리기 (ENC-04). 잠근 묶음과 감싼 열쇠만 보냄 (DECISIONS.md D-36: JSON + base64) */
  uploadHandoff(token: string, id: number, blob: Uint8Array, wrappedKey: Uint8Array) {
    return call<{ uploadedAt: number; expiresAt: number }>("PUT", `/api/handoffs/${id}`, { blob: bytesToBase64(blob), wrappedKey: bytesToBase64(wrappedKey) }, token, 120_000);
  },
  /** API-05 전달함에서 받기 (ENC-05) */
  async downloadHandoff(token: string, id: number): Promise<{ blob: Uint8Array; wrappedKey: Uint8Array }> {
    const r = await call<{ blob: string; wrappedKey: string }>("GET", `/api/handoffs/${id}`, undefined, token, 120_000);
    return { blob: base64ToBytes(r.blob), wrappedKey: base64ToBytes(r.wrappedKey) };
  },
  /** API-11 받았음 알림. 서버가 암호문과 감싼 열쇠를 지움 */
  handoffReceived(token: string, id: number) {
    return call<{ state: string }>("POST", `/api/handoffs/${id}/received`, undefined, token);
  },
};

// ───────── 표 보관과 다시 받기 (8.2절: 10분짜리 표) ─────────

const tokens = new Map<string, { token: string; expiresAt: number }>();

/** 지갑의 표. 없거나 1분 안에 지나면 서명할 글을 받아 지갑으로 서명하고 새로 받음. 서명은 base64 (apps/relay/src/auth.ts) */
export async function tokenFor(wallet: string, signMessage: (msg: Uint8Array) => Promise<Uint8Array>): Promise<string> {
  const t = tokens.get(wallet);
  if (t && t.expiresAt - 60 > Date.now() / 1000) return t.token;
  const { message } = await api.challenge(wallet);
  const sig = await signMessage(new TextEncoder().encode(message));
  const v = await api.verify(wallet, bytesToBase64(sig));
  tokens.set(wallet, v);
  return v.token;
}

/** 이미 받아 둔 표가 있는가 (지갑에 서명을 새로 요청하지 않고 부를 수 있는가) */
export function hasToken(wallet: string): boolean {
  const t = tokens.get(wallet);
  return !!t && t.expiresAt - 60 > Date.now() / 1000;
}

/** 표가 필요한 서버 주소를 부름. 표가 틀렸다는 답(401)이면 표를 버리고 한 번만 다시 받아 부름
 *  (서버를 다시 켜면 표의 비밀값이 새로 만들어져 앞의 표가 틀린 것이 됨, DECISIONS.md D-39) */
export async function withToken<T>(wallet: { address: string; signMessage: (msg: Uint8Array) => Promise<Uint8Array> }, fn: (token: string) => Promise<T>): Promise<T> {
  const sign = (m: Uint8Array) => wallet.signMessage(m);
  try {
    return await fn(await tokenFor(wallet.address, sign));
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) {
      tokens.delete(wallet.address);
      return fn(await tokenFor(wallet.address, sign));
    }
    throw e;
  }
}

export function base64ToBytes(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function bytesToBase64(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

// ───────── 오류를 화면 문구로 (4번 탭 3.5절) ─────────

/** 체인 거부 내용에서 오류 번호를 꺼냄 (Anchor 6000~, 증명 규격, 시스템 프로그램) */
export function customCode(text: string): number | undefined {
  const m = text.match(/custom program error: #?(0x[0-9a-f]+|\d+)/i) ?? text.match(/"Custom":\s*"?(\d+)/) ?? text.match(/Error Number: (\d+)/);
  return m ? Number(m[1]) : undefined;
}

/** 지갑에서 서명을 거절했는가 (wallet-standard 지갑마다 표기가 달라 글자로 봄) */
export function isUserRejection(e: unknown): boolean {
  const any = e as { code?: unknown; name?: string; message?: string };
  if (any?.code === 4001) return true;
  return /reject|denied|cancel|declin|취소|거절/i.test(`${any?.name ?? ""} ${any?.message ?? ""}`);
}

/**
 * 거래가 거부·실패했을 때의 화면 문구.
 * kind: record(기록 올리기)면 "이미 있음"을 3.5절 첫째 줄로 바꿈.
 */
export function txErrorText(e: unknown, kind: "record" | "asset" | "issuer" | "revoke" | "commitment"): string {
  if (e instanceof ServerUnreachable) return ERR.serverDown;
  if (isUserRejection(e)) return ERR.signCancelled;
  const text = e instanceof ApiError
    ? `${e.code} ${e.message} ${JSON.stringify(e.body.logs ?? "")} ${JSON.stringify(e.body.err ?? "")}`
    : String((e as Error)?.message ?? e) + JSON.stringify((e as { context?: unknown })?.context ?? "", (_k, v) => (typeof v === "bigint" ? String(v) : v));
  if (e instanceof ApiError && e.code === "NOT_CONFIRMED") return ERR.notConfirmed(String(e.body.signature ?? "(서버가 거래 번호를 주지 않음)"));
  if (e instanceof ApiError && e.code === "RATE_LIMITED")
    return say("거래를 보내지 않았습니다.", "같은 지갑으로 1분에 30건을 넘게 보냈기 때문입니다.", "1분쯤 기다린 뒤 다시 시도하세요.");
  const code = customCode(text);
  if (code !== undefined && REGISTRY_ERRORS[code]) return REGISTRY_ERRORS[code];
  // 계정이 이미 있음: 시스템 프로그램 오류 0 ("already in use"). 기록이면 같은 고유 번호의 기록이 이미 있음 (W0-결과.md 4번)
  if (/already in use/i.test(text) || (code === 0 && /Allocate|already/i.test(text))) {
    if (kind === "record") return ERR.alreadyRecorded;
    if (kind === "asset") return say("자산을 등록하지 않았습니다.", "이 지갑이 같은 식별값의 자산을 이미 등록했습니다.", "내 자산 목록에서 그 자산을 여세요.");
    if (kind === "issuer") return say("보유자를 등록하지 않았습니다.", "이 공개키는 이미 등록돼 있습니다.", "보유자 목록에서 그 보유자를 확인하세요.");
  }
  if (kind === "record" && /signer|unauthori|authority/i.test(text) && /not|invalid|unauthori/i.test(text)) return ERR.notRegistered;
  if (e instanceof ApiError) {
    if (e.code === "PAYER_MISMATCH") return say("서버가 거래를 받지 않았습니다.", "거래의 수수료 납부자가 서버의 공개키와 다릅니다.", "화면을 새로 고친 뒤 다시 시도하세요. 계속되면 운영자에게 알리세요.");
    return say("서버가 거래를 받지 않았습니다.", `서버의 답: ${e.code} ${e.message}`.trim() + ".", "내용을 확인한 뒤 다시 시도하세요.");
  }
  return say("거래가 실패했습니다.", `체인의 답: ${String((e as Error)?.message ?? e).slice(0, 200)}.`, "내용을 확인한 뒤 다시 시도하세요.");
}
