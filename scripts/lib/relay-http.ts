/**
 * 시연 자료(seed·demo:upload)가 중계 서버를 부르는 자리(2판 M2). 화면과 같은 길을 씀:
 * 이메일 로그인(시연·시험 모드의 모의 코드) → 가입 검토 → 서명 열쇠 묶기 → 운영자 승인 → 소개 칸·직접 입력 문서 번호 → 보유자 거래(API-01).
 * - 로그인 코드는 중계 서버가 시연 모드(PPR_DEMO=1)나 시험 모드(PPR_TEST=1)일 때만 응답에 줌. 아니면 멈춤(메일을 읽지 않음).
 * - 회사 이름·이메일은 모두 지어낸 값. 열쇠 자체는 보내지 않고 공개 주소와 소유 증명 서명만 보냄.
 */
import { signBytes, type KeyPairSigner } from '@solana/kit';

export class RelayHttpError extends Error {
  constructor(public readonly status: number, public readonly code: string, path: string, detail?: unknown) {
    super(`중계 서버 ${path}: ${status} ${code}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}`);
    this.name = 'RelayHttpError';
  }
}

export type Account = { id: string; email: string; role: string | null; kyc: string; company: string | null; signer: string | null };
export type Registration = { signer: string; nameHash: string; salt: string };
type Fetch = typeof fetch;

export function relayHttp(baseUrl: string, f: Fetch = (i, init) => fetch(i, init)) {
  const base = baseUrl.replace(/\/+$/, '');
  const call = async <T>(method: string, path: string, body?: unknown, token?: string): Promise<T> => {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (token) headers.authorization = `Bearer ${token}`;
    const res = await f(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    if (!res.ok) {
      const j = (await res.json().catch(() => ({}))) as { code?: string; detail?: unknown };
      throw new RelayHttpError(res.status, j.code ?? 'UNKNOWN', path, j.detail);
    }
    return (await res.json()) as T;
  };
  return {
    call,
    /** 이메일 로그인: 모의 코드를 응답에서 받아 바로 넣음. 코드가 오지 않으면(운영 모드) 멈춤 */
    async login(email: string): Promise<{ token: string; account: Account }> {
      // 로그인 한도(접속지마다 1분 20번)에 걸리면 한 번만 1분 기다렸다 다시
      const code = () => call<{ sent: true; mockCode?: string }>('POST', '/api/login/code', { email });
      const r = await code().catch(async (e: unknown) => {
        if (!(e instanceof RelayHttpError) || e.status !== 429) throw e;
        await new Promise((ok) => setTimeout(ok, 61_000));
        return code();
      });
      if (!r.mockCode) throw new Error('중계 서버가 로그인 코드를 응답에 주지 않음: 시연 모드(PPR_DEMO=1)나 시험 모드(PPR_TEST=1)로 켠 서버에서만 seed를 돌릴 것');
      return call('POST', '/api/login/verify', { email, code: r.mockCode });
    },
    /** 관리 열쇠 지갑 표(adminToken)로 운영자 세션(운영자 이메일은 모의 코드가 응답에 오지 않음, 최종 검토 Minor 1) */
    operatorByAdminWallet: (walletToken: string) => call<{ token: string; account: Account }>('POST', '/api/login/admin-wallet', {}, walletToken),
    me: (token: string) => call<Account>('GET', '/api/me', undefined, token),
    kyc: (token: string, p: { role: 'holder' | 'firm'; company: string; bizNo: string; contact: string; title: string }) => call<Account>('POST', '/api/kyc', p, token),
    /** 서명 열쇠 묶기: "ppr:key:v1:"+계정 번호에 그 열쇠로 서명해 공개 주소와 함께 보냄 */
    async bindKey(token: string, accountId: string, key: KeyPairSigner): Promise<Account> {
      const sig = await signBytes(key.keyPair.privateKey, new TextEncoder().encode(`ppr:key:v1:${accountId}`));
      return call('POST', '/api/keys', { pubkey: key.address, proof: Buffer.from(sig).toString('base64') }, token);
    },
    adminKyc: (token: string) => call<(Account & { registration?: Registration })[]>('GET', '/api/admin/kyc', undefined, token),
    approve: (token: string, id: string) => call<{ account: Account; registration?: Registration }>('POST', `/api/admin/kyc/${encodeURIComponent(id)}/approve`, {}, token),
    putIssuer: (adminToken: string, p: { pubkey: string; name: string; salt: string }) => call('POST', '/api/issuers', p, adminToken),
    /** 자산 소개 칸(서버에만): 이름·지역·종류·어떻게 돈이 되나요 + 고객사가 쓴 소개(없으면 빈 글) */
    putIntro: (token: string, asset: string, p: { name: string; region: string; category: number; howItEarns: string; intro?: string }) => {
      const { intro, ...meta } = p;
      return call('PUT', `/api/assets/${encodeURIComponent(asset)}/intro`, { intro: intro ?? '', isPublic: true, ...meta }, token);
    },
    meta: (asset: string) => call<{ meta: { name: string } | null }>('GET', `/api/assets/${encodeURIComponent(asset)}/meta`),
    docLabel: (token: string, asset: string, name: string) => call<{ docType: number }>('POST', '/api/doc-labels', { asset, name }, token),
    docLabels: (asset: string) => call<{ labels: { docType: number; name: string }[] }>('GET', `/api/doc-labels/${encodeURIComponent(asset)}`),
    /** API-01: 보유자가 서명한 거래(납부자 자리 비움)를 보냄. 서버가 납부자 서명을 더해 확정까지 기다림 */
    relay: (tx: string, period?: string) => call<{ signature: string }>('POST', '/api/relay', period ? { tx, period } : { tx }),
  };
}

export type RelayHttp = ReturnType<typeof relayHttp>;
