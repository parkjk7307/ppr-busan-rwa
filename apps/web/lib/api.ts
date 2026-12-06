/**
 * 중계 서버 부르기(7-1번 9.2절 api.ts, 5번 탭 2절 API-01~09, 계획 "본인 확인과 역할").
 * - 로그인: POST /api/auth/challenge → 글 모양 확인(assertLoginMessage, M-11) → 지갑 signMessage(글 전체의 UTF-8 바이트)
 *   → POST /api/auth/verify(서명 base64) → 표(10분, D-39). 지갑이 서명하지 않으면 LoginCancelledError(I-1).
 *   표는 메모리와 sessionStorage(지갑 주소별)에 둔다.
 * - 표가 필요한 요청이 401이면 한 번만 다시 서명받고 같은 요청을 다시 보낸다. 두 번째 401에서는 멈춘다(Review Focus 4).
 *   부르는 쪽이 적어 둔 입력은 이 함수가 건드리지 않는다(같은 본문을 다시 보냄).
 * - 오류 응답({code, message, detail})은 ApiError로 바꾸고 화면 글은 relayErrorText(서버 message는 화면에 내지 않음).
 * - 서버에 닿지 않으면(fetch의 TypeError) ServerUnreachableError.
 * 원본 파일·잠그지 않은 증빙 묶음·실제 식별값은 이 파일로 보내지 않는다. 전달함(API-04)에는 잠근 묶음(PPR1 암호문)과 감싼 열쇠만 보낸다(P4 Task 9).
 */
import { getBase64EncodedWireTransaction, type Address, type Transaction } from '@solana/kit';
import type { JudgeResultV2 } from '@ppr/judge';
import { BlobFormatError } from '@ppr/crypto';
import { fromBase64, toBase64 } from './base64';
import { relayErrorText } from './errors';
import type { WalletPort } from './wallet';

/** API-07의 전달 상태(7-1번 14.2절, apps/relay handoffs.ts HandoffInfo와 같은 모양). expiresAt = uploadedAt + 604800 */
export type HandoffInfo = { state: 'uploaded' | 'received' | 'expired'; uploadedAt: number; expiresAt: number };

/** API-07 한 줄(7-1번 14.2절, Task 9가 이 모양으로 냄). handoff는 올린 적이 없으면 null(P4 Task 8) */
export type ContactRequestRow = {
  id: number; asset: string; requester: string; memo: string | null;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: number; decidedAt: number | null; hasEncKey: boolean; handoff: HandoffInfo | null;
  encPubkey?: string | null; encPubkeySig?: string | null; contact?: string | null;
  /** 2판 S3: 요청자가 증권사 계정이면 그 계정의 서명 열쇠 주소와 회사 이름(보유자에게만, 옛 지갑 요청이면 null) */
  requesterSigner?: string | null; requesterCompany?: string | null;
};

/** 서버가 오류로 답함. userText는 화면에 보일 글(4번 3.5절) */
export class ApiError extends Error {
  readonly userText: string;
  constructor(public readonly code: string, public readonly status: number, public readonly detail?: unknown) {
    super(`서버 오류 ${status} ${code}`);
    this.name = 'ApiError';
    this.userText = relayErrorText({ code, detail });
  }
}

/** 로그인 글에 지갑이 서명하지 않음(사용자가 서명 창을 닫음 등). 아무것도 보내지 않음(I-1) */
export class LoginCancelledError extends Error {
  constructor(cause?: unknown) {
    super('로그인 글에 서명하지 않음', { cause });
    this.name = 'LoginCancelledError';
  }
}

/** 서버가 준 로그인 글이 이 사이트의 글 모양이 아님. 지갑에 보이지 않고 멈춤(M-11) */
export class LoginMessageError extends Error {
  constructor(why: string) {
    super(`로그인 글의 모양이 다름: ${why}`);
    this.name = 'LoginMessageError';
  }
}

// 로그인 글의 모양(apps/relay/src/auth.ts loginMessage와 같음. test/api.test.ts가 그 함수로 만든 글로 확인함)
const LOGIN_LINE_1 = 'RWA장터 플랫폼에 로그인합니다.';
const LOGIN_LINE_3 = '이 서명은 본인 확인용이며 돈이 나가지 않습니다.';
const LOGIN_TIME_LINE = /^발급 시각: \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} \(한국 시각\)$/;
const LOGIN_NONCE_LINE = /^ppr:login:v1:[A-Za-z0-9_-]+$/;

/**
 * 서버가 준 로그인 글이 이 사이트의 글인가(M-11). 다섯 줄이고, 첫째·셋째 줄이 정한 글, 둘째 줄이 `사이트: <이 화면의 주소>`,
 * 넷째 줄이 발급 시각, 마지막 줄이 `ppr:login:v1:<무작위 문구>`. 아니면 LoginMessageError(다른 사이트의 로그인 글을 대신 서명하지 않게).
 * 글에는 지갑 주소가 없음(서버가 글을 지갑마다 따로 적어 둠, D-39). 그래서 지갑 주소는 확인하지 않음(D-106)
 */
export function assertLoginMessage(message: unknown, siteOrigin: string | undefined): asserts message is string {
  if (!siteOrigin) throw new LoginMessageError('화면 주소를 모름');
  if (typeof message !== 'string') throw new LoginMessageError('글이 아님');
  const lines = message.split('\n');
  if (lines.length !== 5) throw new LoginMessageError(`줄 수 ${lines.length}`);
  const [l1, l2, l3, l4, l5] = lines as [string, string, string, string, string];
  if (l1 !== LOGIN_LINE_1 || l3 !== LOGIN_LINE_3) throw new LoginMessageError('정한 글과 다름');
  if (l2 !== `사이트: ${siteOrigin}`) throw new LoginMessageError('사이트 줄이 이 화면의 주소가 아님');
  if (!LOGIN_TIME_LINE.test(l4)) throw new LoginMessageError('발급 시각 줄');
  if (!LOGIN_NONCE_LINE.test(l5)) throw new LoginMessageError('마지막 줄');
}

/** 서버에 닿지 않음(꺼짐, 접속 끊김, CORS 거부) */
export class ServerUnreachableError extends Error {
  constructor(cause?: unknown) {
    super('서버에 닿지 않음', { cause });
    this.name = 'ServerUnreachableError';
  }
}

const TOKEN_KEY = (wallet: string) => `ppr:token:${wallet}`;
const UNKNOWN_CODE = 'UNKNOWN';

const bytesToBase64 = toBase64;
/** 전달함의 감싼 열쇠 머리글(apps/relay handoffs.ts WRAPPED_KEY_HEADER와 같음) */
const WRAPPED_KEY_HEADER = 'x-wrapped-key';

/** sessionStorage가 없거나 막힌 곳(시험, 사생활 보호 창)에서는 메모리만 씀 */
function session(): Storage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}

/** body는 JSON으로 보냄. raw는 바이트 그대로(application/octet-stream)와 더할 머리글(전달함 API-04) */
type Req = {
  method: 'GET' | 'POST' | 'PUT'; path: string; body?: unknown; auth?: boolean;
  raw?: { bytes: Uint8Array; headers: Record<string, string> };
};

export class RelayClient {
  private readonly base: string;
  private readonly fetchImpl: typeof fetch;
  /** 메모리의 표(지갑 주소 → 표) */
  private readonly tokens = new Map<string, string>();

  /** 이 화면의 주소(로그인 글의 사이트 줄과 맞춰 봄, M-11). 기본은 브라우저의 location.origin */
  private readonly siteOrigin: string | undefined;

  constructor(
    baseUrl: string,
    private readonly getWallet: () => WalletPort | null,
    fetchImpl?: typeof fetch,
    opts: { siteOrigin?: string } = {},
  ) {
    this.base = baseUrl.replace(/\/+$/, '');
    this.siteOrigin = opts.siteOrigin ?? (typeof location === 'undefined' ? undefined : location.origin);
    // 브라우저의 fetch는 window에 묶인 채로 불러야 함
    this.fetchImpl = fetchImpl ?? ((input, init) => fetch(input, init));
  }

  private wallet(): WalletPort {
    const w = this.getWallet();
    if (!w) throw new Error('지갑이 연결돼 있지 않음');
    return w;
  }

  private async send(r: Req, token?: string): Promise<Response> {
    const headers: Record<string, string> = {};
    if (r.body !== undefined) headers['content-type'] = 'application/json';
    if (r.raw) Object.assign(headers, r.raw.headers, { 'content-type': 'application/octet-stream' });
    if (token) headers.authorization = `Bearer ${token}`;
    try {
      return await this.fetchImpl(`${this.base}${r.path}`, {
        method: r.method,
        headers,
        body: r.raw ? (r.raw.bytes as BodyInit) : r.body === undefined ? undefined : JSON.stringify(r.body),
      });
    } catch (e) {
      if (e instanceof TypeError) throw new ServerUnreachableError(e);
      throw e;
    }
  }

  private static async fail(res: Response): Promise<ApiError> {
    let code = UNKNOWN_CODE;
    let detail: unknown;
    try {
      const j = (await res.json()) as { code?: unknown; detail?: unknown };
      if (typeof j?.code === 'string') code = j.code;
      detail = j?.detail;
    } catch {
      // JSON이 아닌 답: 모르는 오류
    }
    return new ApiError(code, res.status, detail);
  }

  private async text(r: Req): Promise<string> {
    return (await this.respond(r)).text();
  }

  /** 표가 필요하면 붙여 보내고(401이면 한 번 다시 서명) 성공한 답을 돌려줌. 오류 답은 ApiError */
  private async respond(r: Req): Promise<Response> {
    let res: Response;
    if (!r.auth) {
      res = await this.send(r);
    } else {
      const w = this.wallet();
      const used = this.savedToken(w.address) ?? (await this.loginAs(w));
      res = await this.send(r, used);
      if (res.status === 401) {
        // 표가 만료됨: 한 번만 다시 서명받고 같은 요청을 다시 보냄. 두 번째 401은 아래에서 ApiError(UNAUTHORIZED).
        // 함께 보낸 다른 요청이 이미 새 표를 받아 두었으면 그 표를 씀(서명 창이 두 번 뜨지 않게)
        const now = this.savedToken(w.address);
        res = await this.send(r, now && now !== used ? now : await this.loginAs(w));
      }
    }
    if (!res.ok) throw await RelayClient.fail(res);
    return res;
  }

  private async json<T>(r: Req): Promise<T> {
    return JSON.parse(await this.text(r)) as T;
  }

  private savedToken(wallet: string): string | null {
    const m = this.tokens.get(wallet);
    if (m) return m;
    try {
      const s = session()?.getItem(TOKEN_KEY(wallet)) ?? null;
      if (s) this.tokens.set(wallet, s);
      return s;
    } catch {
      return null;
    }
  }

  private saveToken(wallet: string, token: string): void {
    this.tokens.set(wallet, token);
    try {
      session()?.setItem(TOKEN_KEY(wallet), token);
    } catch {
      // 저장이 막힘: 메모리에만 둠
    }
  }

  /** 이 지갑의 표를 잊음(연결 끊기) */
  forget(wallet: string): void {
    this.tokens.delete(wallet);
    this.logins.delete(wallet);
    try {
      session()?.removeItem(TOKEN_KEY(wallet));
    } catch {
      // 지울 곳이 없음
    }
  }

  /** 지갑마다 하나만 진행 중인 로그인(동시에 부른 요청들이 한 번의 서명을 나눠 씀) */
  private readonly logins = new Map<string, Promise<string>>();

  private loginAs(w: WalletPort): Promise<string> {
    const running = this.logins.get(w.address);
    if (running) return running;
    const p: Promise<string> = this.doLogin(w, () => this.logins.get(w.address) === p).finally(() => {
      // 연결을 끊고 다시 시작한 새 로그인이 있으면 그것을 지우지 않음
      if (this.logins.get(w.address) === p) this.logins.delete(w.address);
    });
    this.logins.set(w.address, p);
    return p;
  }

  private async doLogin(w: WalletPort, stillCurrent: () => boolean): Promise<string> {
    const { message } = await this.json<{ message: unknown }>({ method: 'POST', path: '/api/auth/challenge', body: { wallet: w.address } });
    // 모양이 다르면 지갑에 보이지 않고 멈춤(M-11)
    assertLoginMessage(message, this.siteOrigin);
    let sig: Uint8Array;
    try {
      sig = await w.signMessage(new TextEncoder().encode(message));
    } catch (e) {
      // 서명 창을 닫았거나 지갑이 서명하지 못함: 서버 탓이 아니므로 따로 알림(I-1)
      throw new LoginCancelledError(e);
    }
    const { token } = await this.json<{ token: string }>({
      method: 'POST', path: '/api/auth/verify', body: { wallet: w.address, signature: bytesToBase64(sig) },
    });
    // 로그인하는 사이 연결이 끊겨(forget) 이 로그인이 더는 현재가 아니면 표를 저장하지 않음
    if (stillCurrent()) this.saveToken(w.address, token);
    return token;
  }

  /** 지금 연결한 지갑으로 로그인하고 표를 돌려줌 */
  async login(): Promise<string> {
    return this.loginAs(this.wallet());
  }

  /** API-02 자산 목록(종류, 식별값 지문으로 거름). 2판: 자산마다 JudgeResultV2(D-C3-2) */
  assets(q: { type?: number; idHash?: string } = {}): Promise<JudgeResultV2[]> {
    const p = new URLSearchParams();
    if (q.type !== undefined) p.set('type', String(q.type));
    if (q.idHash !== undefined) p.set('idHash', q.idHash);
    const qs = p.toString();
    return this.json({ method: 'GET', path: `/api/assets${qs ? `?${qs}` : ''}` });
  }

  /** API-03 자산 하나(5번 3.4절의 글 그대로. "다시 계산"이 글자로 비교함) */
  assetText(address: Address): Promise<string> {
    return this.text({ method: 'GET', path: `/api/assets/${encodeURIComponent(address)}` });
  }

  /**
   * API-03을 지금 지갑의 표로 읽어 소개의 지금 값을 줌(SCR-04 소개 고치기, P4-09). 보유자의 올바른 표면 비공개 글과 introPublic이 오고
   * (소개가 아직 없으면 introPublic: null, 최종 검토 CR-4), 표가 없거나 틀리면 서버가 401 없이 공개 글만 줌(introPublic 칸 없음).
   * 저장해 둔 표로 읽었는데 introPublic 칸이 없으면 표가 만료된 것이므로 바로 다시 서명해 한 번 더 읽음(API-07로 따로 묻지 않음).
   * 그래도 칸이 없으면(보유자가 아닌 지갑) 소개가 없는 것과 같이 introPublic: null
   */
  async getIntro(asset: Address): Promise<{ intro: string | null; introPublic: boolean | null }> {
    const w = this.wallet();
    const path = `/api/assets/${encodeURIComponent(asset)}`;
    const read = async (token: string) => {
      const res = await this.send({ method: 'GET', path }, token);
      if (!res.ok) throw await RelayClient.fail(res);
      return JSON.parse(await res.text()) as { intro?: string | null; introPublic?: boolean | null };
    };
    const saved = this.savedToken(w.address);
    let j = await read(saved ?? (await this.loginAs(w)));
    if (j.introPublic === undefined && saved) j = await read(await this.loginAs(w));
    return { intro: j.intro ?? null, introPublic: j.introPublic ?? null };
  }

  /** API-10 공개 소개 쓰기(그 자산의 보유자만) */
  putIntro(asset: Address, intro: string, isPublic: boolean): Promise<{ intro: string; isPublic: boolean }> {
    return this.json({ method: 'PUT', path: `/api/assets/${encodeURIComponent(asset)}/intro`, body: { intro, isPublic }, auth: true });
  }

  /** API-09 보유자 이름 목록 */
  issuers(): Promise<{ pubkey: string; name: string }[]> {
    return this.json({ method: 'GET', path: '/api/issuers' });
  }

  /** API-09 보유자 이름과 소금(2판 M2 SCR-07): 관리 열쇠 지갑의 표로 읽음(자격 있는 사람만, D-M0-2) */
  issuerNames(): Promise<{ pubkey: string; name: string; salt: string | null }[]> {
    return this.json({ method: 'GET', path: '/api/issuers', auth: true });
  }

  /**
   * API-01: 보유자가 서명한 거래를 보냄. 서버는 납부자 서명만 더해 confirmed까지 기다림.
   * extra.period: 문서 올리기의 "어느 기간 문서인가요"(YYYY·YYYY-MM, 2판 M1). 서버가 확정된 기록 주소에 붙여 둠(체인에는 없음)
   */
  relay(tx: Transaction, extra?: { period?: string }): Promise<{ signature: string }> {
    let wire: string;
    try {
      wire = getBase64EncodedWireTransaction(tx);
    } catch (e) {
      return Promise.reject(e);
    }
    return this.json({ method: 'POST', path: '/api/relay', body: extra?.period ? { tx: wire, period: extra.period } : { tx: wire } });
  }

  /** API-09 이름 넣기(관리 열쇠의 표만). salt(16진수 64자)를 주면 함께 넣음(2판, 서버가 sha256(소금 ‖ 이름)을 체인과 맞춰 봄) */
  async putIssuerName(pubkey: Address, name: string, salt?: string): Promise<void> {
    await this.json({ method: 'POST', path: '/api/issuers', body: salt === undefined ? { pubkey, name } : { pubkey, name, salt }, auth: true });
  }

  /**
   * API-06 접촉 요청. enc를 주면 "원본을 전달함으로 받기"(14.3절 첫 줄 ⑤): 암호화 공개키(spki)와 그 키에 대한 지갑 서명을 base64로 함께 보냄.
   * 개인키·열쇠 사본은 이 함수로 보내지 않음(받는 칸이 없음)
   */
  createContactRequest(asset: Address, memo: string, enc?: { encPubkey: Uint8Array; encPubkeySig: Uint8Array }): Promise<{ id: number }> {
    const body = enc
      ? { asset, memo, encPubkey: toBase64(enc.encPubkey), encPubkeySig: toBase64(enc.encPubkeySig) }
      : { asset, memo };
    return this.json({ method: 'POST', path: '/api/contact-requests', body, auth: true });
  }

  /**
   * API-04 전달함에 올리기(보유자). 본문은 잠근 묶음(PPR1 암호문) 바이트 그대로, 감싼 열쇠는 X-Wrapped-Key 머리글(base64).
   * 잠그지 않은 묶음은 이 함수에 넘기지 않는다(부르는 쪽이 sealForRequest를 거침)
   */
  uploadHandoff(id: number, blob: Uint8Array, wrappedKey: Uint8Array): Promise<{ uploadedAt: number; expiresAt: number }> {
    return this.json({
      method: 'PUT', path: `/api/handoffs/${encodeURIComponent(String(id))}`, auth: true,
      raw: { bytes: blob, headers: { [WRAPPED_KEY_HEADER]: toBase64(wrappedKey) } },
    });
  }

  /** API-05 전달함에서 받기(요청자). 암호문 바이트와 감싼 열쇠. 머리글이 없거나 꼴이 틀리면 BlobFormatError(풀어 보지 않음) */
  async downloadHandoff(id: number): Promise<{ blob: Uint8Array; wrappedKey: Uint8Array }> {
    const res = await this.respond({ method: 'GET', path: `/api/handoffs/${encodeURIComponent(String(id))}`, auth: true });
    const header = res.headers.get(WRAPPED_KEY_HEADER);
    const wrappedKey = header ? fromBase64(header) : null;
    const blob = new Uint8Array(await res.arrayBuffer());
    if (!wrappedKey) throw new BlobFormatError('감싼 열쇠 머리글이 없거나 꼴이 틀립니다.');
    return { blob, wrappedKey };
  }

  /** API-11 받았음(요청자). 서버가 전달함을 비움 */
  async markReceived(id: number): Promise<void> {
    await this.json({ method: 'POST', path: `/api/handoffs/${encodeURIComponent(String(id))}/received`, auth: true });
  }

  /** API-07 요청 목록(holder: 받은 것, viewer: 보낸 것) */
  listContactRequests(role: 'holder' | 'viewer'): Promise<ContactRequestRow[]> {
    return this.json({ method: 'GET', path: `/api/contact-requests?role=${role}`, auth: true });
  }

  /** API-08 승인(연락 방법) 또는 거절 */
  decide(id: number, approve: boolean, contact?: string): Promise<{ status: string }> {
    const body = approve ? { approve, contact } : { approve };
    return this.json({ method: 'POST', path: `/api/contact-requests/${encodeURIComponent(String(id))}/decision`, body, auth: true });
  }
}

/** 서버에 닿아 보는 한도(P3-24). 넘으면 닿지 않은 것으로 봄 */
export const PING_TIMEOUT_MS = 3_000;

/**
 * 서버에 한 번 닿아 봄(GET /api/issuers, SCR-02 "다시 계산", P3-24). 어떤 답이든(오류 답 ApiError 포함) 오면 true,
 * 닿지 않거나(ServerUnreachableError 등) 한도 안에 답이 없으면 false
 */
export async function pingServer(relay: Pick<RelayClient, 'issuers'>, timeoutMs = PING_TIMEOUT_MS): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(false), timeoutMs); });
  const ping = relay.issuers().then(() => true, (e: unknown) => e instanceof ApiError);
  try {
    return await Promise.race([ping, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
