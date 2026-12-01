"use client";
// SCR-07 보유자 등록 관리 (4번 탭 SCR-07, 7-1번 탭 9.3절 "SCR-07 등록/해지", 4.3절). 관리 열쇠를 연결했을 때만 보인다.
// 시안이 없어 4번 탭 표의 위에서 아래 순서로 놓음: 보유자 목록 → 등록 → 해지(대상 고르기, 사유 고르기, 단추) (CLAUDE.md 6절).
// 등록: CH-01과 CH-07을 한 거래로, 해지: CH-07과 CH-02를 한 거래로. 관리 열쇠 지갑이 서명해 직접 보낸다(중계 서버를 거치지 않음, 13.1절 S-05).
// 이름은 체인에 해시만 올리고, 이름 자체는 거래가 확정된 뒤 서버에 넣는다(7-1번 탭 9.3절 ④, 8.3절 아래 POST /api/issuers).
import { useCallback, useEffect, useState } from "react";
import { isAddress, type Address } from "@solana/kit";
import { REVOKE_REASON_LABEL, nameHash, toHex, type IssuerAccount } from "@ppr/core";
import { api, ServerUnreachable, tokenFor } from "@/lib/api";
import { getConfig, listIssuers, nameMatches } from "@/lib/chain";
import { shorten } from "@/lib/format";
import { REGISTRY_ERRORS, say } from "@/lib/messages";
import { buildRegisterIssuerTx, buildRevokeIssuerTx } from "@/lib/tx";
import { Addr } from "@/components/Addr";
import { ErrorText, ServerDown } from "@/components/ServerDown";
import { StatusBadge } from "@/components/Status";
import { Time } from "@/components/Time";
import { TxProgress, useTx } from "@/components/TxProgress";
import { useWallet } from "@/components/WalletProvider";
import { Ban, Ico } from "@/components/Icon";

interface HolderRow { signer: Address; issuer: IssuerAccount; name: string | null }

export function AdminHolders() {
  const { wallet, roles, refreshRoles } = useWallet();
  const [rows, setRows] = useState<HolderRow[] | null>(null);
  const [serverDown, setServerDown] = useState(false);
  const [tick, setTick] = useState(0);
  const [pubkey, setPubkey] = useState("");
  const [name, setName] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const [pendingName, setPendingName] = useState<{ pubkey: Address; name: string } | null>(null);
  const [done, setDone] = useState<string | null>(null);
  /** 해지 영역: 고른 대상과 사유, 서명 전 검사의 오류 */
  const [revokeTarget, setRevokeTarget] = useState<string>("");
  const [revokeReason, setRevokeReason] = useState<string>("");
  const [revokeError, setRevokeError] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<Address | null>(null);
  const reg = useTx();
  const rev = useTx();

  useEffect(() => {
    let live = true;
    (async () => {
      const list = await listIssuers();
      let names: { pubkey: string; name: string }[] = [];
      try { names = (await api.issuers()).issuers; if (live) setServerDown(false); } catch (e) { if (live && e instanceof ServerUnreachable) setServerDown(true); }
      const out = list.map(({ issuer }) => {
        const n = names.find((x) => x.pubkey === issuer.signer)?.name ?? null;
        return { signer: issuer.signer, issuer, name: n && nameMatches(n, issuer) ? n : null };
      }).sort((a, b) => b.issuer.registeredAt - a.issuer.registeredAt);
      if (live) setRows(out);
    })().catch(() => { if (live) setRows([]); });
    return () => { live = false; };
  }, [tick]);

  const saveName = useCallback(async (p: { pubkey: Address; name: string }) => {
    if (!wallet) return;
    setNameError(null);
    try {
      const token = await tokenFor(wallet.address, (m) => wallet.signMessage(m));
      await api.saveIssuerName(token, p.pubkey, p.name);
      setPendingName(null);
      setTick((t) => t + 1);
    } catch (e) {
      setPendingName(p);
      setNameError(e instanceof ServerUnreachable
        ? say("이름을 서버에 넣지 못했습니다.", "서버에 연결할 수 없습니다. 체인의 등록은 끝났고 이름 해시는 체인에 있습니다.", "서버가 켜진 뒤 \"이름 다시 넣기\"를 누르세요.")
        : say("이름을 서버에 넣지 못했습니다.", `서버의 답: ${String((e as Error).message)}`, "\"이름 다시 넣기\"를 누르세요."));
    }
  }, [wallet]);

  const register = async () => {
    setFormError(null); setDone(null); setNameError(null);
    if (!wallet) return;
    const pk = pubkey.trim();
    if (!isAddress(pk)) { setFormError(say("등록하지 않았습니다.", "공개키의 형식이 틀립니다(base58 주소 32바이트).", "보유자의 지갑 공개키를 다시 넣으세요.")); return; }
    if (!name.trim()) { setFormError(say("등록하지 않았습니다.", "이름이 비어 있습니다.", "보유자의 이름을 넣으세요.")); return; }
    if (rows?.some((r) => r.signer === pk)) { setFormError(say("등록하지 않았습니다.", "이 공개키는 이미 등록돼 있습니다.", "보유자 목록에서 그 보유자를 확인하세요.")); return; }
    const config = await getConfig();
    const s = await reg.run({
      wallet, via: "direct", kind: "issuer", targetCreates: true,
      build: async () => {
        const b = await buildRegisterIssuerTx({ config, admin: wallet.address, signer: pk as Address, nameHash: nameHash(name) });
        return { wire: b.wire, target: b.issuer };
      },
    });
    if (s.step === "confirmed") {
      setDone(`보유자를 등록했습니다: ${name.trim()}`);
      const p = { pubkey: pk as Address, name: name.trim() };
      setPubkey(""); setName("");
      setTick((t) => t + 1);
      refreshRoles();
      await saveName(p);
    }
  };

  const revoke = async () => {
    if (!wallet) return;
    setRevokeError(null);
    if (!revokeTarget) { setRevokeError(say("해지하지 않았습니다.", "해지할 보유자를 고르지 않았습니다.", "대상을 고르세요.")); return; }
    const signer = revokeTarget as Address;
    const reason = Number(revokeReason);
    if (![1, 2, 3].includes(reason)) { setRevokeError(REGISTRY_ERRORS[6002]); return; }
    setRevoking(signer);
    const config = await getConfig();
    const s = await rev.run({
      wallet, via: "direct", kind: "revoke",
      build: async () => (await buildRevokeIssuerTx({ config, admin: wallet.address, signer, reason })),
    });
    if (s.step === "confirmed") { setTick((t) => t + 1); setRevokeTarget(""); setRevokeReason(""); refreshRoles(); }
  };

  /** 해지할 수 있는 보유자 (아직 해지되지 않은 것) */
  const active = (rows ?? []).filter((r) => r.issuer.revokedAt === 0);

  if (!wallet) {
    return (<><h1>보유자 등록 관리</h1><p className="alert alert-warn" role="alert">이 화면은 관리 열쇠를 연결했을 때만 보입니다. 지금은 지갑이 연결돼 있지 않습니다. 위쪽의 "지갑 연결"에서 관리 열쇠 지갑을 연결하세요.</p></>);
  }
  if (roles === null) return (<><h1>보유자 등록 관리</h1><p className="muted">이 지갑이 관리 열쇠인지 체인에서 확인하는 중…</p></>);
  if (!roles.admin) {
    return (<><h1>보유자 등록 관리</h1><p className="alert alert-error" role="alert" data-testid="admin-only">이 화면을 열지 않았습니다. 연결한 지갑이 관리 열쇠가 아닙니다. 관리 열쇠 지갑으로 다시 연결하세요.</p></>);
  }
  return (
    <>
      <h1>보유자 등록 관리</h1>
      {serverDown && <ServerDown />}

      <section className="panel" aria-label="보유자 목록">
        <h2>보유자 목록</h2>
        {rows === null ? <p className="muted">체인에서 읽는 중…</p> : rows.length === 0 ? <p className="muted">등록된 보유자가 없습니다.</p> : (
          <table className="list">
            <thead><tr><th>이름</th><th>공개키</th><th>등록 시각</th><th>상태</th></tr></thead>
            <tbody>
              {rows.map((r) => {
                const revoked = r.issuer.revokedAt !== 0;
                return (
                  <tr key={r.signer} data-testid="holder-row" data-pubkey={r.signer} data-status={revoked ? "revoked" : "registered"}>
                    <td>{r.name ?? <span className="muted small">이름 없음 (서버의 이름과 체인의 이름 해시가 맞지 않거나 서버에 없음)</span>}</td>
                    <td><Addr value={r.signer} /></td>
                    <td><Time sec={r.issuer.registeredAt} /></td>
                    <td>
                      {revoked
                        ? <><StatusBadge text="해지됨" shape="outline" value="revoked" /><br /><span className="small">해지 시각 <Time sec={r.issuer.revokedAt} /> · 사유 {REVOKE_REASON_LABEL[r.issuer.revokeReason] ?? r.issuer.revokeReason}</span></>
                        : <StatusBadge text="등록됨" shape="filled" value="registered" />}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>

      <section className="panel" aria-label="등록">
        <h2>등록</h2>
        <div className="row">
          <label className="field" style={{ flex: 1 }}>
            공개키 (보유자의 지갑 주소)
            <input type="text" className="wide" value={pubkey} onChange={(e) => setPubkey(e.target.value)} data-testid="holder-pubkey-input" autoComplete="off" spellCheck={false} />
          </label>
          <label className="field">
            이름
            <input type="text" value={name} onChange={(e) => setName(e.target.value)} data-testid="holder-name-input" autoComplete="off" />
          </label>
        </div>
        <p className="muted small">
          체인에는 이름의 해시만 올라가고 이름은 서버에 둡니다. 시연용 보유자는 이름 앞에 "모의"를 붙입니다.
          {name.trim() && <> 이름 해시: <Addr value={toHex(nameHash(name))} kind="hash" /></>}
        </p>
        <button type="button" className="btn" onClick={register} disabled={reg.busy} data-testid="holder-register">등록하고 서명하기</button>
        <ErrorText text={formError} testId="holder-form-error" />
        <TxProgress state={reg.state} />
        {done && <p className="alert alert-ok" role="status" data-testid="holder-registered">{done}</p>}
        <ErrorText text={nameError} testId="holder-name-error" />
        {pendingName && <button type="button" className="btn btn-ghost" data-testid="holder-name-retry" onClick={() => void saveName(pendingName)}>이름 다시 넣기</button>}
      </section>

      <section className="panel" aria-label="해지">
        <h2>해지</h2>
        <p className="muted small">운영자가 서명하면 서명자 목록에서 빼기와 해지 시각·사유 적기가 한 거래로 실행됩니다. 그 보유자가 이미 올린 기록은 그대로 남습니다.</p>
        {active.length === 0 ? <p className="muted">해지할 수 있는 보유자가 없습니다.</p> : (
          <div className="row">
            <label className="field">
              대상
              <select value={revokeTarget} data-testid="revoke-target-select" onChange={(e) => { setRevokeTarget(e.target.value); setRevokeError(null); }}>
                <option value="">보유자 고르기</option>
                {active.map((r) => <option key={r.signer} value={r.signer}>{r.name ?? "이름 없음"} · {shorten(r.signer)}</option>)}
              </select>
            </label>
            <label className="field">
              사유
              <select value={revokeReason} data-testid="revoke-reason-select" onChange={(e) => { setRevokeReason(e.target.value); setRevokeError(null); }}>
                <option value="">사유 고르기</option>
                {[1, 2, 3].map((k) => <option key={k} value={String(k)}>{REVOKE_REASON_LABEL[k]}</option>)}
              </select>
            </label>
            <button type="button" className="btn btn-danger" data-testid="holder-revoke" disabled={rev.busy} onClick={() => void revoke()}><Ico icon={Ban} />해지하고 서명하기</button>
          </div>
        )}
        <ErrorText text={revokeError} testId="holder-revoke-error" />
        {revoking && rev.state.step !== "idle" && (
          <div><p className="small">해지 대상 <Addr value={revoking} /> · 이 보유자가 이미 올린 기록은 그대로 남습니다.</p><TxProgress state={rev.state} /></div>
        )}
      </section>
    </>
  );
}

