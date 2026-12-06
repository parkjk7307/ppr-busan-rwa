'use client';
// 이메일 계정 상태를 화면 전체에 나눔(ADR-0005). 계정(서버 /api/me), 이 기기의 서명 열쇠(IndexedDB, lib/browser-key.ts), 서버 부르기(AccountClient).
// - 처음 열 때 저장된 표가 있으면 계정을 읽음. 표가 만료됐으면(401) 조용히 로그아웃 상태로 돌아감.
// - 열쇠는 계정 번호별로 이 기기에서 읽음. 없으면 signer null(열쇠 없는 기기 안내는 /kyc가 보임).
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { WEB_CONFIG } from '../lib/config';
import { loadBrowserKey } from '../lib/browser-key';
import { AccountClient, type Account } from '../lib/session';
import type { WalletPort } from '../lib/wallet';

type AccountState = {
  /** 읽는 중이면 false */
  ready: boolean;
  account: Account | null;
  /** 이 기기의 서명 열쇠(없으면 null) */
  signer: WalletPort | null;
  client: AccountClient;
  setAccount(a: Account | null): void;
  setSigner(s: WalletPort | null): void;
  /** 서버에서 계정을 다시 읽음 */
  refresh(): Promise<Account | null>;
  logout(): void;
};

const Ctx = createContext<AccountState | null>(null);

export function AccountProvider({ children }: { children: ReactNode }) {
  const client = useMemo(() => new AccountClient(WEB_CONFIG.relayUrl), []);
  const [account, setAccountState] = useState<Account | null>(null);
  const [signer, setSigner] = useState<WalletPort | null>(null);
  const [ready, setReady] = useState(false);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  const refresh = useCallback(async () => {
    if (!client.loggedIn) { setAccountState(null); return null; }
    try {
      const a = await client.me();
      if (alive.current) setAccountState(a);
      return a;
    } catch {
      // 표가 만료됐거나 서버에 닿지 않음: 로그아웃 상태로 보임(표는 지우지 않음, 서버가 돌아오면 다시 읽힘)
      if (alive.current) setAccountState(null);
      return null;
    }
  }, [client]);

  useEffect(() => { void refresh().finally(() => { if (alive.current) setReady(true); }); }, [refresh]);

  const accountId = account?.id ?? null;
  const boundSigner = useRef<string | null>(null);
  boundSigner.current = account?.signer ?? null;
  useEffect(() => {
    let live = true;
    setSigner(null);
    if (!accountId) return;
    // 저장된 열쇠가 계정에 묶인 열쇠(account.signer)와 다르면 쓰지 않음(새 열쇠 요청만 남긴 보유자가 옛 열쇠 자리에 새 열쇠를 쓰지 않게)
    loadBrowserKey(accountId).then((k) => { if (live) setSigner(k && (!boundSigner.current || k.address === boundSigner.current) ? k : null); }, () => { /* 열쇠를 읽지 못함: 없는 것으로 */ });
    return () => { live = false; };
  }, [accountId]);

  const logout = useCallback(() => { void client.logout(); setAccountState(null); setSigner(null); }, [client]);
  const value = useMemo<AccountState>(
    () => ({ ready, account, signer, client, setAccount: setAccountState, setSigner, refresh, logout }),
    [ready, account, signer, client, refresh, logout],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAccount(): AccountState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAccount: AccountProvider missing'); // 개발자 오류(화면 글이 아님)
  return v;
}
