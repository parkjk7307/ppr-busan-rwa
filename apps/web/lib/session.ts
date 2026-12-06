/**
 * 이메일 계정 세션과 서버 부르기(ADR-0005, 설계서 6.1). 지갑 서명 로그인(lib/api.ts RelayClient)과 따로:
 * 계정 표(Bearer)는 sessionStorage에 두고(없거나 막히면 메모리만), 오류 응답은 api.ts의 ApiError로 바꿔 화면 글(relayErrorText)을 씀.
 * 서버로 가는 것: 이메일, 코드, 회사 정보(가입 검토), 열쇠의 공개 주소와 소유 증명. 열쇠 자체나 백업 암호는 보내지 않음.
 */
import { ApiError, ServerUnreachableError } from './api';
import { toBase64 } from './base64';
import type { WalletPort } from './wallet';

export type Role = 'firm' | 'holder' | 'operator';
export type Account = { id: string; email: string; role: Role | null; kyc: 'none' | 'pending' | 'approved'; company: string | null; signer: string | null };
export type Registration = { signer: string; nameHash: string; salt: string };
export type KycRow = Account & {
  bizNo: string | null; contact: string | null; title: string | null; newSigner: string | null; createdAt: number; registration?: Registration;
};

export const KEY_PROOF_PREFIX = 'ppr:key:v1:';
const TOKEN_KEY = 'ppr:account-token';

function store(): Storage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}

export class AccountClient {
  private readonly base: string;
  private token: string | null = null;

  constructor(baseUrl: string, private readonly fetchImpl: typeof fetch = (i, init) => fetch(i, init)) {
    this.base = baseUrl.replace(/\/+$/, '');
    try {
      this.token = store()?.getItem(TOKEN_KEY) ?? null;
    } catch {
      this.token = null;
    }
  }

  get loggedIn(): boolean { return this.token !== null; }

  setToken(token: string | null): void {
    this.token = token;
    try {
      if (token) store()?.setItem(TOKEN_KEY, token);
      else store()?.removeItem(TOKEN_KEY);
    } catch {
      // 저장이 막혀도 메모리 표로 계속
    }
  }

  /** 내 소싱 등 계정 표로 부르는 길(lib/sourcing.ts의 전송) */
  request<T>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T> { return this.call<T>(method, path, body); }

  /**
   * 바이트 그대로 보내거나 받는 길(전달함 API-04·05, lib/handoff-api.ts). 계정 표를 붙이고, 오류 답은 ApiError(code·status)
   */
  async raw(method: 'GET' | 'PUT', path: string, raw?: { bytes: Uint8Array; headers: Record<string, string> }): Promise<{
    headers: { get(name: string): string | null }; bytes: Uint8Array; json(): Promise<unknown>;
  }> {
    const headers: Record<string, string> = {};
    if (raw) Object.assign(headers, raw.headers, { 'content-type': 'application/octet-stream' });
    if (this.token) headers.authorization = `Bearer ${this.token}`;
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.base}${path}`, { method, headers, body: raw ? (raw.bytes as BodyInit) : undefined });
    } catch (e) {
      if (e instanceof TypeError) throw new ServerUnreachableError(e);
      throw e;
    }
    if (!res.ok) {
      let code = 'UNKNOWN';
      try {
        const j = (await res.json()) as { code?: unknown };
        if (typeof j?.code === 'string') code = j.code;
      } catch {
        // JSON이 아닌 답
      }
      throw new ApiError(code, res.status);
    }
    const bytes = new Uint8Array(await res.arrayBuffer());
    return { headers: res.headers, bytes, json: async () => JSON.parse(new TextDecoder().decode(bytes)) as unknown };
  }

  private async call<T>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (this.token) headers.authorization = `Bearer ${this.token}`;
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    } catch (e) {
      if (e instanceof TypeError) throw new ServerUnreachableError(e);
      throw e;
    }
    if (!res.ok) {
      let code = 'UNKNOWN';
      try {
        const j = (await res.json()) as { code?: unknown };
        if (typeof j?.code === 'string') code = j.code;
      } catch {
        // JSON이 아닌 답
      }
      throw new ApiError(code, res.status);
    }
    return (await res.json()) as T;
  }

  requestCode(email: string) { return this.call<{ sent: true; mockCode?: string }>('POST', '/api/login/code', { email }); }

  async verify(email: string, code: string): Promise<Account> {
    const r = await this.call<{ token: string; account: Account }>('POST', '/api/login/verify', { email, code });
    this.setToken(r.token);
    return r.account;
  }

  /**
   * 관리 열쇠 지갑으로 운영자 세션(시연의 운영자 로그인, 최종 검토 Minor 1): 지갑 표(lib/api.ts RelayClient.login)를 붙여 보내고
   * 받은 계정 표를 저장함. 중계 서버가 그 지갑이 체인 설정의 관리 열쇠인지 봄
   */
  async adminWalletLogin(walletToken: string): Promise<Account> {
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.base}/api/login/admin-wallet`, {
        method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${walletToken}` }, body: '{}',
      });
    } catch (e) {
      if (e instanceof TypeError) throw new ServerUnreachableError(e);
      throw e;
    }
    if (!res.ok) {
      let code = 'UNKNOWN';
      try {
        const j = (await res.json()) as { code?: unknown };
        if (typeof j?.code === 'string') code = j.code;
      } catch {
        // JSON이 아닌 답
      }
      throw new ApiError(code, res.status);
    }
    const r = (await res.json()) as { token: string; account: Account };
    this.setToken(r.token);
    return r.account;
  }

  me() { return this.call<Account>('GET', '/api/me'); }

  /** 로그아웃: 서버의 세션도 지움(최종 검토 Minor 3). 서버에 닿지 않아도 이 기기의 표는 지움 */
  async logout(): Promise<void> {
    const token = this.token;
    this.setToken(null); // 이 기기의 표는 먼저 지움
    if (!token) return;
    try {
      await this.fetchImpl(`${this.base}/api/logout`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: '{}' });
    } catch {
      // 서버에 닿지 않음: 서버 세션은 8시간 뒤 끝남
    }
  }

  submitKyc(p: { role: 'firm' | 'holder'; company: string; bizNo: string; contact: string; title: string }) {
    return this.call<Account>('POST', '/api/kyc', p);
  }

  /** 열쇠의 공개 주소와, 그 열쇠로 "ppr:key:v1:"+계정 번호에 한 서명을 보냄(소유 증명). 비밀은 보내지 않음 */
  async bindKey(account: Account, signer: WalletPort, replace = false): Promise<Account> {
    const sig = await signer.signMessage(new TextEncoder().encode(KEY_PROOF_PREFIX + account.id));
    return this.call<Account>('POST', '/api/keys', { pubkey: signer.address, proof: toBase64(sig), ...(replace ? { replace: true } : {}) });
  }

  adminKycList() { return this.call<KycRow[]>('GET', '/api/admin/kyc'); }
  /** 운영자의 새 열쇠 등록(최종 검토 I-4): 새 열쇠의 등록 값(같은 이름·같은 소금) → 화면이 2판 register_issuer → done이 계정의 서명 열쇠를 바꿈 */
  adminNewKey(id: string) { return this.call<{ registration: Registration }>('POST', `/api/admin/kyc/${encodeURIComponent(id)}/new-key`, {}); }
  adminNewKeyDone(id: string) { return this.call<{ account: Account; registration?: Registration }>('POST', `/api/admin/kyc/${encodeURIComponent(id)}/new-key/done`, {}); }
  adminApprove(id: string) { return this.call<{ account: Account; registration?: Registration }>('POST', `/api/admin/kyc/${encodeURIComponent(id)}/approve`, {}); }
}
