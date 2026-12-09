'use client';
// 지갑 연결 상태와 역할을 화면 전체에 나눔(7-1번 9.2절, P3-02, P3-03, P3-06, PF-12).
// - 시험용 지갑 조건(NEXT_PUBLIC_TEST_WALLET=1 + localnet)이고 window에 열쇠가 있으면 처음 열 때 스스로 연결함(testWalletFromWindow만 그 값을 읽음).
// - 그 밖에는 "로그인하기"를 누르면 Phantom(wallet-standard)에 연결함. 단추 옆 "이게 뭐예요?"에 Phantom을 시험 환경에 맞추는 법(PF-D6).
// - 역할은 연결할 때마다 체인에서 읽음(rolesOf, lib/roles.ts loadRoles). 읽기 전·실패면 roles는 null(메뉴는 자산 찾기만).
//   읽기 상태(rolesState)는 none·loading·failed·ready로 나눔: 실패하면 보유자·운영자 화면이 읽는 중에 머물지 않고
//   안내와 다시 읽기(retryRoles)를 보임. 지갑이 바뀌면 처음부터 다시 읽어 앞 지갑의 실패가 남지 않음(M-9).
// - 서버 부르기(RelayClient)는 하나를 나눠 씀: 로그인 표를 지갑마다 한 번만 받기 위함.
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { COPY } from '../lib/copy';
import { WEB_CONFIG } from '../lib/config';
import { webRpc } from '../lib/chain';
import { RelayClient } from '../lib/api';
import { connectPhantom, rolesOf, WalletNotFoundError, type Roles, type WalletPort } from '../lib/wallet';
import { loadRoles, type RolesState } from '../lib/roles';
import { testWalletFromWindow } from '../lib/test-wallet';
import { Addr } from './Addr';
import { useAccount } from './AccountProvider';
import { Button } from './ui/Button';

type WalletState = {
  wallet: WalletPort | null;
  /** 연결하지 않았거나, 아직 읽는 중이거나, 읽지 못했으면 null */
  roles: Roles | null;
  /** 역할 읽기의 상태(none·loading·failed·ready, M-9) */
  rolesState: RolesState;
  /** 역할을 다시 읽음(읽지 못했을 때의 다시 읽기 단추) */
  retryRoles(): void;
  /** 연결 실패의 화면 글 */
  error: string | null;
  connecting: boolean;
  /** 화면 전체가 함께 쓰는 서버 부르기(로그인 표를 나눠 씀) */
  relay: RelayClient;
  connect(kind: 'phantom' | 'test'): Promise<void>;
  disconnect(): void;
};

const WalletContext = createContext<WalletState | null>(null);

export function WalletProvider({ children }: { children: ReactNode }) {
  const [wallet, setWallet] = useState<WalletPort | null>(null);
  const [rolesState, setRolesState] = useState<RolesState>({ status: 'none' });
  const [rolesTry, setRolesTry] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const current = useRef<WalletPort | null>(null);
  current.current = wallet;
  const relay = useMemo(() => new RelayClient(WEB_CONFIG.relayUrl, () => current.current), []);

  // 시험용 지갑 자동 연결(PF-12). 조건이 꺼져 있으면 testWalletFromWindow가 null
  useEffect(() => {
    const tw = testWalletFromWindow();
    if (tw) setWallet(tw);
  }, []);

  // 역할은 체인에서(P3-06). 지갑이 바뀌거나 다시 읽기를 누르면 처음부터(loading) 다시 읽고, 늦게 온 앞 답은 버림(M-9)
  useEffect(
    () => loadRoles((w) => rolesOf(webRpc(), WEB_CONFIG.addresses, w), wallet?.address ?? null, setRolesState),
    [wallet, rolesTry],
  );
  const retryRoles = useCallback(() => setRolesTry((n) => n + 1), []);
  const roles = rolesState.status === 'ready' ? rolesState.roles : null;

  const connect = useCallback(async (kind: 'phantom' | 'test') => {
    setError(null);
    setConnecting(true);
    try {
      const w = kind === 'test' ? testWalletFromWindow() : await connectPhantom();
      if (!w) throw new WalletNotFoundError();
      setWallet(w);
    } catch (e) {
      setError(e instanceof WalletNotFoundError ? COPY.common.walletNotFound : COPY.common.connectFailed);
    } finally {
      setConnecting(false);
    }
  }, []);

  const disconnect = useCallback(() => {
    if (current.current) relay.forget(current.current.address);
    setWallet(null);
    setError(null);
  }, [relay]);

  const value = useMemo<WalletState>(
    () => ({ wallet, roles, rolesState, retryRoles, error, connecting, relay, connect, disconnect }),
    [wallet, roles, rolesState, retryRoles, error, connecting, relay, connect, disconnect],
  );
  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>;
}

export function useWallet(): WalletState {
  const v = useContext(WalletContext);
  if (!v) throw new Error('useWallet: WalletProvider missing'); // 개발자 오류(화면 글이 아님). 화면 파일에는 한글을 적지 않음
  return v;
}

/**
 * "Phantom 설정 방법"(PF-D6, D 최종 검토 M-2: "이게 뭐예요?"는 화면마다 한 곳이라 틀 쪽은 제 이름): 로그인하기 옆의 조용한 글자 단추. 누르면 틀 아래에 한 장이 뜨고
 * Phantom을 시험 환경에 맞추는 법(COPY.help.phantomDevnet)을 보임. 연 때만 그림, Esc·바깥 누름·다시 누름으로 닫힘. 화면을 잠그지 않음
 */
function WalletWhatIsThis() {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const root = useRef<HTMLDivElement | null>(null);
  const toggle = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setOpen(false); toggle.current?.focus(); }
    };
    const onDown = (e: PointerEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onDown);
    };
  }, [open]);
  return (
    <div className="wallet-what" ref={root} data-open={open ? 'true' : 'false'}>
      <button
        ref={toggle}
        type="button"
        className="wallet-what-toggle"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen((v) => !v)}
      >
        {COPY.common.phantomGuide}
      </button>
      {open && (
        <div className="wallet-what-panel" id={panelId} role="note">
          <p>{COPY.help.phantomDevnet}</p>
        </div>
      )}
    </div>
  );
}

/** 위쪽 틀의 지갑 자리: 로그인하기(connect-wallet)와 "이게 뭐예요?", 또는 로그인한 주소와 로그아웃(disconnect-wallet) */
export function WalletControls() {
  const { wallet, error, rolesState, connecting, connect, disconnect } = useWallet();
  // 이메일로 로그인했으면 위쪽 틀에는 지갑 로그인을 두지 않음(두 개의 "로그인"이 헷갈리고 폰 첫 줄이 좁음). 관리 열쇠 지갑은 가입 검토 화면에서 연결함(ADR-0005)
  const { account } = useAccount();
  // 연결 실패 글이 없고 역할을 읽지 못했으면 머리에도 알림(메뉴가 다 보이지 않는 까닭)
  // 이메일로 로그인한 증권사·고객사에게는 지갑 연결 실패 글을 위쪽 틀에 띄우지 않음(지갑은 운영자만 씀. 로그인 화면에서 눌렀던 실패가 따라와 틀을 두 줄로 만듦, D-LIVE-33)
  const quiet = !!account && account.role !== 'operator' && !wallet;
  const shown = quiet ? null : error ?? (wallet && rolesState.status === 'failed' ? COPY.common.rolesUnreadable : null);
  return (
    <>
      {wallet ? (
        <>
          <span className="wallet-address">
            <span className="visually-hidden">{COPY.common.connectedWallet}</span>
            <Addr value={wallet.address} />
          </span>
          <Button variant="quiet" size="sm" data-testid="disconnect-wallet" onClick={disconnect}>
            {COPY.common.disconnectWallet}
          </Button>
        </>
      // 데모 모드(D-LIVE-30): 로그인 안 한 사람에게 위쪽 틀의 "로그인"은 하나만 보임(와이어플로우). 운영자의 지갑 로그인은 로그인 화면 아래에 있음
      ) : account || WEB_CONFIG.demoLogin ? null : (
        <>
          <WalletWhatIsThis />
          <Button
            variant="line"
            size="sm"
            data-testid="connect-wallet"
            disabled={connecting}
            onClick={() => { void connect(testWalletFromWindow() ? 'test' : 'phantom'); }}
          >
            {COPY.common.connectWallet}
          </Button>
        </>
      )}
      {shown && <p className="wallet-error" role="alert">{shown}</p>}
    </>
  );
}
