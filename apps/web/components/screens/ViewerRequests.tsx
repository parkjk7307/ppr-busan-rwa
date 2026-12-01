"use client";
// SCR-08 내 접촉 요청 (4번 탭 SCR-08, 3번 탭 CON-02·ENC-05, 7-1번 탭 14.3절 셋째 줄·14.4절). 시안이 없어 4번 탭 표의 위에서 아래 순서로 놓음:
// 요청 목록(상태, 연락 방법, 전달 상태) → 그 줄 안에 전달함에서 받기 → 내려받기와 대조 결과.
// - 목록: API-07(viewer). approved이면 contact를 보이고, null이면 "연락 방법은 승인 뒤 7일이 지나 지워졌습니다". 거절이면 "거절됨"만.
// - 전달함에서 받기(권장): 전달 상태가 "올림"인 요청에만. ① 이 브라우저에 개인키가 없으면 "이 브라우저에 열쇠가 없습니다. 열쇠 사본을 들여오세요"와
//   importKeyBackup ② API-05 → 보관한 개인키로 unwrapKey → decryptBundle → parseBundle이 되면 API-11(서버가 전달함을 비움)
//   ③ 묶음을 내 컴퓨터에 내려받게 함 ④ 15.3절의 방법(SCR-09와 같은 함수)으로 묶음을 대조해 결과를 보임.
//   풀리지 않으면 받았음을 알리지 않고 서버도 지우지 않는다(3번 탭 ENC-05).
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import type { Address } from "@solana/kit";
import { BundleError, bundleFileName, parseBundle, type ParsedBundle } from "@ppr/core";
import { decryptBundle, importKeyBackup, loadEncKeyPair, unwrapKey } from "@ppr/crypto";
import { api, withToken, ServerUnreachable } from "@/lib/api";
import { checkBundleOnChain, type BundleCheck } from "@/lib/bundleChain";
import { CONTACT_DELETED, NO_KEY_IN_BROWSER, contactErrorText, type ContactRequest } from "@/lib/contact";
import { downloadBytes } from "@/lib/download";
import { BUNDLE_NOTICE, say } from "@/lib/messages";
import type { WalletApi } from "@/lib/wallet";
import { Addr } from "@/components/Addr";
import { BundleResult } from "@/components/BundleResult";
import { ErrorText, ServerDown } from "@/components/ServerDown";
import { Time } from "@/components/Time";
import { useWallet } from "@/components/WalletProvider";
import { HandoffBadge, RequestStatusBadge } from "./HolderRequests";
import { Download, Ico, Inbox, Refresh } from "@/components/Icon";

export function ViewerRequests() {
  const { wallet } = useWallet();
  const [rows, setRows] = useState<ContactRequest[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [serverDown, setServerDown] = useState(false);
  const [tick, setTick] = useState(0);
  /** 이 화면에서 받아 푼 요청: 목록을 다시 읽어 전달 상태가 "받음"이 돼도 받은 묶음과 대조 결과를 계속 보임 */
  const [kept, setKept] = useState<Set<number>>(new Set());

  // 지갑이 바뀌면 앞 지갑의 목록을 지움 (다시 읽기만 할 때는 표를 그대로 두고 바꿔 끼움)
  useEffect(() => { setRows(null); }, [wallet]);
  useEffect(() => {
    setError(null);
    if (!wallet) return;
    let live = true;
    withToken(wallet, (t) => api.contactRequests(t, "viewer"))
      .then((r) => { if (live) { setRows(r.requests); setServerDown(false); } })
      .catch((e) => { if (!live) return; if (e instanceof ServerUnreachable) setServerDown(true); else setError(contactErrorText(e, "list")); });
    return () => { live = false; };
  }, [wallet, tick]);
  const reload = useCallback(() => setTick((t) => t + 1), []);

  if (!wallet) {
    return (<><h1>내 접촉 요청</h1><p className="alert alert-warn" role="alert">내 접촉 요청을 보려면 지갑이 필요합니다. 지금은 지갑이 연결돼 있지 않습니다. 위쪽의 "지갑 연결"을 누르세요.</p></>);
  }
  return (
    <>
      <h1>내 접촉 요청</h1>
      {serverDown && <ServerDown />}
      <p className="muted small">내가 보낸 접촉 요청과 상태입니다. 요청은 자산 상세의 "접촉 요청"에서 보냅니다. 목록을 받으려면 지갑 서명으로 본인 확인을 합니다.</p>
      <div className="row"><button type="button" className="btn btn-small btn-ghost" onClick={reload} data-testid="requests-reload"><Ico icon={Refresh} />목록 새로 읽기</button></div>
      <ErrorText text={error} testId="request-error" />
      <section className="panel" aria-label="요청 목록">
        <h2>요청 목록</h2>
        {rows === null ? <p className="muted">{serverDown ? "서버에 연결할 수 없어 목록을 받지 못했습니다." : "읽는 중…"}</p> : rows.length === 0 ? (
          <p className="muted" data-testid="requests-empty">보낸 요청이 없습니다.</p>
        ) : (
          <table className="list">
            <thead><tr><th>대상 자산</th><th>메모</th><th>요청 시각</th><th>상태</th><th>연락 방법과 전달함</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} data-testid="request-row" data-request-id={r.id} data-status={r.status} data-asset={r.asset}>
                  <td><Addr value={r.asset} /> <Link href={`/asset/${r.asset}`}>자산 상세</Link></td>
                  <td><span className="intro-text small">{r.memo || <span className="muted">(메모 없음)</span>}</span></td>
                  <td><Time sec={r.createdAt} /></td>
                  <td><RequestStatusBadge r={r} />{r.decidedAt && <div className="muted small"><Time sec={r.decidedAt} /></div>}</td>
                  <td>
                    {r.status === "approved" && (
                      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                        <div>
                          <span className="muted small">보유자가 적은 연락 방법 (승인 뒤 7일 동안)</span>
                          {r.contact != null
                            ? <p className="intro-text" data-testid="request-contact">{r.contact}</p>
                            : <p className="muted" data-testid="request-contact-deleted">{CONTACT_DELETED}</p>}
                        </div>
                        {/* 승인된 요청에는 늘 전달 상태를 보임 (4번 탭 SCR-08). 전달함으로 받기를 고르지 않았으면 안내를 덧붙임 (SCR-06과 같게) */}
                        <div><HandoffBadge r={r} /></div>
                        {!r.hasEncKey && <span className="muted small">전달함으로 받기를 고르지 않은 요청입니다. 원본은 보유자에게서 직접 받습니다.</span>}
                        {(r.handoff?.state === "uploaded" || kept.has(r.id)) && (
                          <Receive wallet={wallet} r={r} onDone={() => { setKept((k) => new Set(k).add(r.id)); reload(); }} />
                        )}
                      </div>
                    )}
                    {r.status === "pending" && <span className="muted small">보유자가 아직 정하지 않았습니다.</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}

/** 전달함에서 받기 (14.4절 "SCR-08 전달함에서 받기") */
function Receive({ wallet, r, onDone }: { wallet: WalletApi; r: ContactRequest; onDone: () => void }) {
  const [needKey, setNeedKey] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [got, setGot] = useState<{ bytes: Uint8Array; name: string; parsed: ParsedBundle; notified: boolean } | null>(null);
  const [check, setCheck] = useState<BundleCheck | null>(null);
  const [checkError, setCheckError] = useState<string | null>(null);

  const receive = async () => {
    setError(null);
    // ① 이 브라우저에 개인키가 없으면 사본을 들여오게 함
    const pair = await loadEncKeyPair(wallet.address).catch(() => null);
    if (!pair) { setNeedKey(true); return; }
    setBusy(true);
    try {
      // ② API-05 → unwrapKey → decryptBundle → parseBundle
      const { blob, wrappedKey } = await withToken(wallet, (t) => api.downloadHandoff(t, r.id));
      let parsed: ParsedBundle;
      let bytes: Uint8Array;
      try {
        const fileKey = await unwrapKey(wrappedKey, pair.privateKey);
        bytes = await decryptBundle(blob, fileKey);
        fileKey.fill(0);
        parsed = parseBundle(bytes);
      } catch (e) {
        // 풀리지 않으면 받았음을 알리지 않고 서버도 지우지 않음 (3번 탭 ENC-05)
        setError(say("전달함에서 받지 않았습니다.", e instanceof BundleError ? `풀어 낸 파일이 증빙 묶음이 아닙니다(${e.message}).` : `이 브라우저의 열쇠로 풀 수 없습니다(${(e as Error).message}).`,
          "요청을 보낼 때 쓴 열쇠의 사본을 들여오거나, 보유자에게 다시 올려 달라고 하세요. 서버의 전달함은 그대로 있습니다."));
        return;
      }
      const name = bundleFileName(r.asset, new Date());
      // 풀렸으면 서버에 받았음을 알림 → 서버가 암호문과 감싼 열쇠를 지움
      let notified = true;
      try { await withToken(wallet, (t) => api.handoffReceived(t, r.id)); } catch { notified = false; }
      setGot({ bytes, name, parsed, notified });
      onDone();
      // ④ 체인 값과 대조 (SCR-09와 같은 함수)
      setCheck(null); setCheckError(null);
      checkBundleOnChain(r.asset as Address, parsed).then(setCheck)
        .catch((e) => setCheckError(say("대조하지 못했습니다.", `체인을 읽을 수 없습니다(${String((e as Error).message).slice(0, 100)}).`, "내려받은 묶음을 묶음 대조 화면에 넣어 다시 대조하세요.")));
    } catch (e) {
      setError(contactErrorText(e, "receive"));
    } finally {
      setBusy(false);
    }
  };

  const onKeyFile = async (f: File) => {
    setError(null);
    try {
      await importKeyBackup(f, wallet.address);
      setNeedKey(false);
    } catch (e) {
      setError(say("열쇠를 들여오지 않았습니다.", `${f.name}은(는) 열쇠 사본으로 읽을 수 없습니다(${(e as Error).message}).`, "요청을 보낼 때 내려받은 ppr-enc-key-….key 파일을 고르세요."));
    }
  };

  return (
    <div className="req-actions" data-testid="request-receive">
      {!got && (
        <button type="button" className="btn btn-small" data-testid="request-handoff-receive" onClick={receive} disabled={busy}><Ico icon={Inbox} />전달함에서 받기</button>
      )}
      {needKey && (
        <label className="field small confirm-box">
          <strong>{NO_KEY_IN_BROWSER}.</strong>
          <input type="file" accept=".key,application/octet-stream" data-testid="request-key-import" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void onKeyFile(f); }} />
        </label>
      )}
      {busy && <span className="muted small">받아서 이 브라우저의 열쇠로 푸는 중…</span>}
      <ErrorText text={error} testId="request-receive-error" />
      {got && (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <p className="alert alert-ok small" role="status" data-testid="request-received">
            받아서 풀었습니다. 묶음에 {got.parsed.manifest.entries.length}건이 들어 있습니다.
            {got.notified ? " 서버의 전달함은 비웠습니다." : " 서버에 받았음을 알리지 못했습니다(서버가 7일 뒤 지웁니다)."}
          </p>
          <div className="row">
            <button type="button" className="btn btn-small" data-testid="request-bundle-download" onClick={() => downloadBytes(got.bytes, got.name)}><Ico icon={Download} />증빙 묶음 내려받기</button>
            <span className="small"><strong>{BUNDLE_NOTICE}.</strong> 전달함은 비워져, 이 화면을 떠나면 다시 받을 수 없습니다.</span>
          </div>
          <ErrorText text={checkError} />
          {!check && !checkError && <p className="muted small">체인에서 이 자산의 기록을 읽어 대조하는 중…</p>}
          {check && (
            <BundleResult asset={r.asset} check={check} />
          )}
        </div>
      )}
    </div>
  );
}
