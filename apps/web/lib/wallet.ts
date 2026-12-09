/**
 * 지갑 연결과 역할(7-1번 9.2절 wallet.ts, 계획 "본인 확인과 역할", P3-02, P3-03, P3-06).
 * - 지갑은 WalletPort 하나의 모양으로 다룬다: Phantom(wallet-standard) 또는 시험용 지갑(lib/test-wallet.ts).
 * - Phantom은 `@wallet-standard/app`의 getWallets()에서 `solana:signTransaction`·`solana:signMessage`·`standard:connect`를 가진 지갑을 고른다.
 *   체인 이름은 `solana:devnet`으로 요청한다(시험용 체인도: Phantom은 Devnet으로 둔 채 서명만 하고 보내기는 중계 서버, P3-29).
 * - 역할은 체인에서 정한다: 운영자 = config.admin, 보유자 = 해지되지 않은 Issuer 계정(ADR-0001로 서명자 목록 대신).
 * 지갑이 하는 일은 서명뿐이다. 거래를 만들고 확인하는 것은 lib/tx.ts.
 */
import {
  getTransactionDecoder,
  getTransactionEncoder,
  type Address,
  type Transaction,
} from '@solana/kit';
import { getWallets } from '@wallet-standard/app';
import { readConfigV2Admin, readIssuerV2, type ReadRpc } from './chain';
import { testWalletEnabled, WEB_CONFIG, type WebAddresses } from './config';
import { COPY } from './copy';

export { testWalletEnabled };

export interface WalletPort {
  /** phantom = 이미 가진 지갑, test = 시험용 지갑, browser = 이메일 로그인 때 브라우저가 만든 서명 열쇠(lib/browser-key.ts, ADR-0005) */
  kind: 'phantom' | 'test' | 'browser';
  address: Address;
  /** 받은 거래에 이 지갑의 서명을 채워 돌려줌. 거래 내용이 바뀌지 않았는지는 부르는 쪽이 확인(assertOnlyHolderSigned) */
  signTransaction(tx: Transaction): Promise<Transaction>;
  /** 글 바이트에 서명(ed25519, 64바이트). 로그인(API-04)에 씀 */
  signMessage(bytes: Uint8Array): Promise<Uint8Array>;
}

// 지갑 오류 세 클래스는 다른 lib를 가져오지 않는 wallet-errors.ts에 둠(tx.ts·errors.ts가 이 파일의 화면 설정을 끌어오지 않게)
import { WalletChangedTxError, WalletNotFoundError, WalletRejectedError } from './wallet-errors';

export { WalletChangedTxError, WalletNotFoundError, WalletRejectedError };

// ---- Phantom(wallet-standard) ----

type StdWallet = ReturnType<ReturnType<typeof getWallets>['get']>[number];
type StdAccount = StdWallet['accounts'][number];
type ConnectFeature = { connect(input?: { silent?: boolean }): Promise<{ accounts: readonly StdAccount[] }> };
type SignTxFeature = {
  signTransaction(...inputs: { account: StdAccount; transaction: Uint8Array; chain?: string }[]): Promise<readonly { signedTransaction: Uint8Array }[]>;
};
type SignMsgFeature = {
  signMessage(...inputs: { account: StdAccount; message: Uint8Array }[]): Promise<readonly { signedMessage: Uint8Array; signature: Uint8Array }[]>;
};

const CONNECT = 'standard:connect';
const SIGN_TX = 'solana:signTransaction';
const SIGN_MSG = 'solana:signMessage';
/** 시험용 체인도 Devnet으로 요청(P3-29) */
export const PHANTOM_CHAIN: Record<WebAddresses['cluster'], 'solana:devnet'> = { devnet: 'solana:devnet', localnet: 'solana:devnet' };

const feature = <T>(w: StdWallet, name: string): T | undefined => (w.features as Record<string, unknown>)[name] as T | undefined;
const usable = (w: StdWallet) => !!feature(w, CONNECT) && !!feature(w, SIGN_TX) && !!feature(w, SIGN_MSG);

/**
 * Phantom(또는 같은 기능을 가진 wallet-standard 지갑)에 연결. 이름이 Phantom인 지갑을 먼저 고른다.
 * opts는 시험에서만 넘김(기본: 주소표의 cluster, 브라우저에 등록된 지갑).
 */
export async function connectPhantom(opts: { cluster?: WebAddresses['cluster']; wallets?: readonly StdWallet[] } = {}): Promise<WalletPort> {
  const cluster = opts.cluster ?? WEB_CONFIG.addresses.cluster;
  const all = (opts.wallets ?? getWallets().get()).filter(usable);
  const w = all.find((x) => x.name === 'Phantom') ?? all[0];
  if (!w) throw new WalletNotFoundError();
  let accounts: readonly StdAccount[];
  try {
    ({ accounts } = await feature<ConnectFeature>(w, CONNECT)!.connect());
  } catch (e) {
    throw new WalletRejectedError(e);
  }
  const account = accounts[0];
  if (!account) throw new WalletRejectedError(new Error('연결한 계정이 없음'));
  const chain = PHANTOM_CHAIN[cluster];
  return {
    kind: 'phantom',
    address: account.address as Address,
    async signTransaction(tx) {
      const bytes = new Uint8Array(getTransactionEncoder().encode(tx));
      let out: readonly { signedTransaction: Uint8Array }[];
      try {
        out = await feature<SignTxFeature>(w, SIGN_TX)!.signTransaction({ account, transaction: bytes, chain });
      } catch (e) {
        throw new WalletRejectedError(e);
      }
      const signed = out[0]?.signedTransaction;
      if (!signed) throw new WalletChangedTxError('돌려준 거래가 없음');
      try {
        return getTransactionDecoder().decode(signed);
      } catch {
        throw new WalletChangedTxError('돌려준 거래를 풀 수 없음');
      }
    },
    async signMessage(message) {
      let out: readonly { signature: Uint8Array }[];
      try {
        out = await feature<SignMsgFeature>(w, SIGN_MSG)!.signMessage({ account, message });
      } catch (e) {
        throw new WalletRejectedError(e);
      }
      const sig = out[0]?.signature;
      if (!sig || sig.length !== 64) throw new WalletRejectedError(new Error('글 서명이 64바이트가 아님'));
      return new Uint8Array(sig);
    },
  };
}

// ---- 역할(체인에서 읽음) ----

export type Roles = { admin: boolean; holder: boolean; revokedHolder: boolean };

/**
 * 지갑의 역할. 운영자 = 2판 설정 계정(config2)의 admin. 보유자 = 등록부 소유이고 크기·구분값이 맞는 IssuerV2 계정이 있고 revokedAt == 0.
 * revokedAt > 0이면 revokedHolder(보유자 메뉴는 없음). 남이 돈만 보내 둔 시스템 소유 계정 등 읽을 수 없는 Issuer는 보유자가 아님(D-54와 같은 판단).
 * 체인을 읽지 못하면 던진다(역할을 모르는 채로 메뉴를 고르지 않음).
 */
export async function rolesOf(rpc: ReadRpc, a: WebAddresses, wallet: Address): Promise<Roles> {
  // 2판 M1: 운영자 = config2.admin, 보유자 = 해지되지 않은 IssuerV2(["issuer2", 지갑]). 1판 설정·Issuer는 보지 않음(2판 체인에는 없음)
  const [admin, issuer] = await Promise.all([readConfigV2Admin(rpc, a), readIssuerV2(rpc, a, wallet)]);
  const roles: Roles = { admin: admin === wallet, holder: false, revokedHolder: false };
  if (issuer) {
    roles.holder = issuer.revokedAt === 0n;
    roles.revokedHolder = issuer.revokedAt > 0n;
  }
  return roles;
}

// ---- 메뉴(4번 탭 1절: 역할에 맞는 것만) ----

export type MenuEntry = { href: string; key: keyof typeof COPY.menu };

const SEARCH: MenuEntry = { href: '/', key: 'scr01' };
const HOLDER: MenuEntry[] = [
  { href: '/holder/assets', key: 'scr04' },
  { href: '/holder/upload', key: 'scr05' },
  { href: '/holder/requests', key: 'scr06' },
];
const ADMIN: MenuEntry = { href: '/admin/holders', key: 'scr07' };
/**
 * 지갑으로만 들어온 보유자의 메뉴(2판 M3, D-M3-2): 받은 연락 요청(/holder/requests)은 이메일 계정 화면이 되었고(D-M2-5)
 * 보낸 연락 요청(/viewer/requests)은 증권사 계정의 내 소싱으로 옮겨(D-M2-2) 지갑 메뉴에는 두지 않음
 */
const HOLDER_WALLET: MenuEntry[] = HOLDER.filter((m) => m.href !== '/holder/requests');
/** 2판 S3: 증권사 계정의 내 소싱(저장함·연락 중·지난 업체) */
const SOURCING: MenuEntry = { href: '/sourcing', key: 'sourcing' };

/** null = 지갑 연결 안 함(자산 찾기만). 보유자·운영자는 그 메뉴를 더함(연락 요청 화면은 이메일 계정 메뉴에만, D-M3-2) */
export function menuFor(roles: Roles | null): MenuEntry[] {
  if (!roles) return [SEARCH];
  return [SEARCH, ...(roles.holder ? HOLDER_WALLET : []), ...(roles.admin ? [ADMIN] : [])];
}

const KYC_REVIEW: MenuEntry = { href: '/admin/kyc', key: 'kycReview' };
const VERIFY: MenuEntry = { href: '/verify', key: 'verify' };
/** 와이어플로우의 위쪽 메뉴(D-LIVE-26): 증권사에 비교함, 고객사에 올린 문서를 더함(고객사 화면의 왼쪽 메뉴를 대신함) */
const COMPARE: MenuEntry = { href: '/compare', key: 'compare' };
const HOLDER_ACCOUNT: MenuEntry[] = [HOLDER[0]!, HOLDER[1]!, { href: '/holder/uploads', key: 'holderUploads' }, HOLDER[2]!];

/**
 * 이메일 계정의 역할별 메뉴(설계서 6.2, ADR-0005). 로그인 안 함·승인 전은 자산 찾기만.
 * 증권사 = 내 소싱(보낸 연락 요청은 그 안의 연락 중), 보유자 = 내 자산·기록 남기기·받은 연락 요청, 운영자 = 가입 검토·보유자 관리
 */
export function menuForAccount(a: { role: 'firm' | 'holder' | 'operator' | null; kyc: 'none' | 'pending' | 'approved' } | null): MenuEntry[] {
  // 로그인 안 함: 공개 대조도 위쪽 메뉴에(와이어플로우 "들어오기 공개 대조", D-LIVE-30. 폰 아래 탭에는 이미 있음)
  if (!a) return [SEARCH, VERIFY];
  if (a.kyc !== 'approved') return [SEARCH];
  if (a.role === 'firm') return [SEARCH, COMPARE, SOURCING];
  if (a.role === 'holder') return [SEARCH, ...HOLDER_ACCOUNT];
  if (a.role === 'operator') return [KYC_REVIEW, ADMIN];
  return [SEARCH];
}

/** 메뉴를 차례대로 합치되 같은 길은 처음 것만 */
export function mergeMenus(...lists: MenuEntry[][]): MenuEntry[] {
  const seen = new Set<string>();
  return lists.flat().filter((m) => (seen.has(m.href) ? false : (seen.add(m.href), true)));
}

/** 메뉴의 이름표(P3-15): `/` → menu-search, `/holder/upload` → menu-holder-upload */
export function menuTestId(m: MenuEntry): string {
  return m.href === '/' ? 'menu-search' : `menu-${m.href.slice(1).split('/').join('-')}`;
}

/**
 * 위쪽 틀의 역할 표시(live-demo, DECISIONS D-LIVE-28): 승인된 계정이 어느 쪽 화면을 보고 있는지 글자로 알림.
 * 위쪽 틀의 바탕도 역할마다 다르지만(styles/screens/line-theme.css), 색만으로 가르지 않게 글자를 늘 함께 둠
 */
export function roleTag(a: { role: 'firm' | 'holder' | 'operator' | null; kyc: 'none' | 'pending' | 'approved' } | null): { role: 'firm' | 'holder' | 'operator'; label: string } | null {
  if (!a || a.kyc !== 'approved' || a.role === null) return null;
  return { role: a.role, label: COPY.account.roleTag[a.role] };
}
