"use client";
// 지갑 연결 상태와 역할을 화면 전체에 나눠 줌 (W6-1, 7-1번 탭 9.2절 lib/wallet.ts의 화면 쪽).
// wallet-standard 지갑은 @wallet-standard/react의 useWallets·useConnect, 서명은 @solana/react의 useSignTransaction·useSignMessage를 쓴다.
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useSignMessage, useSignTransaction } from "@solana/react";
import { useConnect, useWallets, type UiWallet, type UiWalletAccount } from "@wallet-standard/react";
import type { Address } from "@solana/kit";
import { WALLET_CHAIN } from "@/lib/config";
import { TEST_WALLET_ENABLED, testWalletFromFile } from "@/lib/testWallet";
import { detectRoles, type Roles, type WalletApi } from "@/lib/wallet";
import { Ico, Logout, User, Wallet } from "./Icon";

interface WalletCtx {
  wallet: WalletApi | null;
  roles: Roles | null;
  rolesError: string | null;
  connectTest(file: File): Promise<void>;
  selectStandard(wallet: UiWallet, account: UiWalletAccount): void;
  disconnect(): void;
  refreshRoles(): void;
}

const Ctx = createContext<WalletCtx | null>(null);

export function useWallet(): WalletCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error("WalletProvider 밖에서 useWallet을 불렀습니다.");
  return c;
}

const SIGN_TX = "solana:signTransaction";
const SIGN_MSG = "solana:signMessage";

/** 지갑이 이 체인 이름을 모르면(예: 시험용 체인) 지갑이 아는 솔라나 체인으로 서명을 요청. 보내기는 화면이 직접 하므로 서명만 받으면 됨 */
function chainFor(account: UiWalletAccount): `solana:${string}` {
  if (account.chains.includes(WALLET_CHAIN)) return WALLET_CHAIN;
  return (account.chains.find((c) => c.startsWith("solana:")) ?? WALLET_CHAIN) as `solana:${string}`;
}

/** 고른 wallet-standard 계정을 WalletApi로 바꿔 올려 줌. 훅은 계정마다 따로 불러야 해서 부품으로 둠 */
function StandardBridge({ wallet, account, onApi }: { wallet: UiWallet; account: UiWalletAccount; onApi: (api: WalletApi) => void }) {
  const signTx = useSignTransaction(account, chainFor(account));
  const signMsg = useSignMessage(account);
  useEffect(() => {
    onApi({
      address: account.address as Address,
      kind: "standard",
      name: wallet.name,
      async signTransaction(wire) {
        const out = await signTx({ transaction: wire });
        return Uint8Array.from(out.signedTransaction);
      },
      async signMessage(message) {
        if (!account.features.includes(SIGN_MSG)) throw new Error("이 지갑은 글 서명을 지원하지 않아 서버 본인 확인을 할 수 없습니다. 글 서명을 지원하는 지갑을 쓰세요.");
        const out = await signMsg({ message });
        return Uint8Array.from(out.signature);
      },
    });
  }, [account, wallet, signTx, signMsg, onApi]);
  return null;
}

export function WalletProvider({ children }: { children: ReactNode }) {
  const [wallet, setWallet] = useState<WalletApi | null>(null);
  const [std, setStd] = useState<{ wallet: UiWallet; account: UiWalletAccount } | null>(null);
  const [roles, setRoles] = useState<Roles | null>(null);
  const [rolesError, setRolesError] = useState<string | null>(null);
  const [rolesTick, setRolesTick] = useState(0);

  useEffect(() => {
    setRoles(null);
    setRolesError(null);
    if (!wallet) return;
    let live = true;
    detectRoles(wallet.address)
      .then((r) => { if (live) setRoles(r); })
      .catch((e) => { if (live) setRolesError(`역할을 읽지 못했습니다. 체인에 연결할 수 없습니다(${String(e?.message ?? e).slice(0, 80)}). 잠시 뒤 다시 연결하세요.`); });
    return () => { live = false; };
  }, [wallet, rolesTick]);

  const connectTest = useCallback(async (file: File) => {
    setStd(null);
    setWallet(await testWalletFromFile(file));
  }, []);

  const selectStandard = useCallback((w: UiWallet, account: UiWalletAccount) => {
    if (!account.features.includes(SIGN_TX)) throw new Error(`${w.name} 지갑은 거래 서명(solana:signTransaction)을 지원하지 않습니다. 다른 지갑을 쓰세요.`);
    setWallet(null);
    setStd({ wallet: w, account });
  }, []);

  const disconnect = useCallback(() => { setStd(null); setWallet(null); }, []);
  const refreshRoles = useCallback(() => setRolesTick((t) => t + 1), []);

  const value = useMemo<WalletCtx>(() => ({ wallet, roles, rolesError, connectTest, selectStandard, disconnect, refreshRoles }),
    [wallet, roles, rolesError, connectTest, selectStandard, disconnect, refreshRoles]);

  return (
    <Ctx.Provider value={value}>
      {std && <StandardBridge key={std.account.address} wallet={std.wallet} account={std.account} onApi={setWallet} />}
      {children}
    </Ctx.Provider>
  );
}

/** wallet-standard 지갑 하나의 연결 단추 */
function StandardWalletButton({ w, onError }: { w: UiWallet; onError: (msg: string) => void }) {
  const [connecting, connect] = useConnect(w);
  const { selectStandard } = useWallet();
  return (
    <button
      type="button"
      className="btn btn-small"
      disabled={connecting}
      data-testid="wallet-connect-standard"
      data-wallet={w.name}
      onClick={async () => {
        try {
          const accounts = await connect();
          const acc = accounts[0] ?? w.accounts[0];
          if (!acc) throw new Error("지갑이 계정을 주지 않았습니다.");
          selectStandard(w, acc);
        } catch (e) {
          onError(`지갑을 연결하지 못했습니다. ${String((e as Error)?.message ?? e).slice(0, 120)} 지갑 창을 확인한 뒤 다시 누르세요.`);
        }
      }}
    >
      {w.icon && <img src={w.icon} alt="" width={16} height={16} />} {w.name}
    </button>
  );
}


/** 위쪽 틀의 지갑 연결 영역 (W6-1) */
export function WalletConnect() {
  const wallets = useWallets();
  const { wallet, roles, rolesError, connectTest, disconnect } = useWallet();
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const solana = wallets.filter((w) => w.chains.some((c) => c.startsWith("solana:")) && w.features.includes("standard:connect"));

  if (wallet) {
    const roleText = roles === null ? (rolesError ? "역할 모름" : "역할 확인 중") : [roles.admin && "운영자", roles.holder && "보유자"].filter(Boolean).join(", ") || "열람자"; // 운영자도 보유자도 아닌 지갑은 열람자 (DECISIONS.md D-50)
    return (
      <div className="wallet" data-testid="wallet-status" data-address={wallet.address} data-kind={wallet.kind}>
        <span className="wallet-name"><Ico icon={Wallet} />{wallet.name}</span>
        <code className="wallet-addr" title={wallet.address}>{wallet.address.slice(0, 4)}…{wallet.address.slice(-4)}</code>
        <span className="wallet-role" data-testid="wallet-role"><Ico icon={User} />{roleText}</span>
        <button type="button" className="btn btn-small btn-ghost" data-testid="wallet-disconnect" onClick={disconnect}><Ico icon={Logout} />연결 끊기</button>
        {rolesError && <span className="alert-inline" role="alert">{rolesError}</span>}
      </div>
    );
  }
  return (
    <div className="wallet">
      <button type="button" className="btn btn-small" data-testid="wallet-connect" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        <Ico icon={Wallet} />지갑 연결
      </button>
      {open && (
        <div className="wallet-menu" role="dialog" aria-label="지갑 고르기">
          {solana.length === 0 && <p className="muted">이 브라우저에서 찾은 솔라나 지갑이 없습니다. 지갑 확장 프로그램을 설치한 뒤 새로 고치세요.</p>}
          {solana.map((w) => <StandardWalletButton key={w.name} w={w} onError={setError} />)}
          {TEST_WALLET_ENABLED && (
            <label className="test-wallet">
              시험용 지갑 (시험 환경에서만 보임): 열쇠 파일 고르기
              <input
                type="file"
                accept=".json,application/json"
                data-testid="test-wallet-key-file"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (!f) return;
                  try { await connectTest(f); setOpen(false); setError(null); } catch (err) { setError(String((err as Error).message)); }
                }}
              />
            </label>
          )}
          {error && <p className="alert alert-error" role="alert">{error}</p>}
        </div>
      )}
    </div>
  );
}
