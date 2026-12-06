/**
 * 역할 읽기의 상태(M-9, T3-f). WalletProvider가 지갑이 바뀔 때마다, 그리고 "다시 읽기"를 누를 때 loadRoles를 부른다.
 * - none: 지갑 없음 / loading: 읽는 중 / failed: 읽지 못함(체인 접속 실패 등) / ready: 역할을 앎
 * - 부를 때마다 먼저 loading(또는 none)을 알려, 앞 지갑의 실패가 다음 지갑에 남지 않게 한다.
 * - 돌려주는 함수를 부르면(지갑이 바뀜, 화면을 떠남) 그 뒤에 온 답은 버린다.
 * 보유자·운영자 화면(SCR-04·05·06·07)은 roleGate로 무엇을 보일지 정한다. failed면 안내와 다시 읽기(RolesFailed).
 */
import type { Address } from '@solana/kit';
import type { Roles } from './wallet';

export type RolesState =
  | { status: 'none' }
  | { status: 'loading' }
  | { status: 'failed' }
  | { status: 'ready'; roles: Roles };

export function loadRoles(read: (wallet: Address) => Promise<Roles>, wallet: Address | null, set: (s: RolesState) => void): () => void {
  if (!wallet) {
    set({ status: 'none' });
    return () => {};
  }
  set({ status: 'loading' });
  let alive = true;
  read(wallet).then(
    (roles) => { if (alive) set({ status: 'ready', roles }); },
    () => { if (alive) set({ status: 'failed' }); },
  );
  return () => { alive = false; };
}

export type RoleGate = 'noWallet' | 'loading' | 'failed' | 'allowed' | 'denied';

/** 역할이 필요한 화면이 무엇을 보일지. need = 그 화면에 필요한 역할(보유자 또는 운영자) */
export function roleGate(hasWallet: boolean, state: RolesState, need: 'holder' | 'admin'): RoleGate {
  if (!hasWallet) return 'noWallet';
  // 지갑은 있는데 아직 읽기 전(첫 그림)도 읽는 중
  if (state.status === 'none' || state.status === 'loading') return 'loading';
  if (state.status === 'failed') return 'failed';
  return (need === 'holder' ? state.roles.holder : state.roles.admin) ? 'allowed' : 'denied';
}
