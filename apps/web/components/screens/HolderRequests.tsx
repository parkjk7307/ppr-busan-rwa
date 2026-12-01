"use client";
// SCR-06 접촉 요청함 (4번 탭 SCR-06, 3번 탭 CON-03·ENC-04, 7-1번 탭 14.3절 둘째 줄·14.4절). 시안이 없어 4번 탭 표의 위에서 아래 순서로 놓음:
// 요청 목록(줄마다 상태와 전달 상태) → 그 줄 안에 승인, 거절, 전달함에 올리기.
// - 목록: API-07(holder). 전달 상태는 handoff가 null이면 "올리지 않음", uploaded "올림", received "받음", expired "기한 지남".
// - 승인: 연락 방법(1~1,000자)을 적고 "승인하면 적은 연락 방법이 이 지갑의 주인에게 보입니다"를 보인 뒤 확인을 받고 API-08.
// - 거절: API-08. 요청자에게는 "거절됨"만 전달.
// - 전달함에 올리기(권장): approved이고 hasEncKey인 요청에만. ① 요청의 encPubkeySig가 encKeyMessage(encPubkey)에 대한 요청 지갑의
//   서명인지 이 브라우저가 검사(ed25519) ② 증빙 묶음을 parseBundle로 읽어 다른 자산의 건이 있으면 건수를 알리고 물음
//   ③ "올리면 이 지갑의 주인은 …"을 보이고 확인 ④ encryptBundle → wrapKey(파일 열쇠, encPubkey) → API-04 ⑤ 목록을 다시 읽음.
//   서버로 가는 것은 잠근 묶음(암호문)과 감싼 열쇠뿐이다. 원본과 묶음 자체는 보내지 않는다(CLAUDE.md 5절, REQ-F-21).
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { getPublicKeyFromAddress, verifySignature, type Address, type SignatureBytes } from "@solana/kit";
import { BundleError, parseBundle } from "@ppr/core";
import { encKeyMessage, encryptBundle, wrapKey } from "@ppr/crypto";
import { api, base64ToBytes, withToken, ServerUnreachable } from "@/lib/api";
import {
  APPROVE_NOTICE, CONTACT_MAX, HANDOFF_NOTICE, SIG_MISMATCH, charLen, contactErrorText, handoffStateText, requestStatusText,
  type ContactRequest,
} from "@/lib/contact";
import { formatBytes } from "@/lib/format";
import { say } from "@/lib/messages";
import { Addr } from "@/components/Addr";
import { ErrorText, ServerDown } from "@/components/ServerDown";
import { StatusBadge } from "@/components/Status";
import { Time } from "@/components/Time";
import { useWallet } from "@/components/WalletProvider";
import type { WalletApi } from "@/lib/wallet";
import { Check, Close, Ico, Refresh, Upload } from "@/components/Icon";

/** 상태 표시: 색만으로 구분하지 않고 모양도 (4번 탭 3.2절) */
export function RequestStatusBadge({ r }: { r: Pick<ContactRequest, "status"> }) {
  const shape = r.status === "approved" ? "filled" : r.status === "pending" ? "outline" : "dashed";
  return <span data-testid="request-status" data-status={r.status}><StatusBadge text={requestStatusText(r.status)} shape={shape} value={r.status} /></span>;
}

export function HandoffBadge({ r }: { r: Pick<ContactRequest, "handoff"> }) {
  return (
    <span data-testid="request-handoff-state" data-state={r.handoff?.state ?? "none"}>
      전달 상태: <StatusBadge text={handoffStateText(r.handoff)} shape={r.handoff?.state === "uploaded" ? "filled" : "outline"} value={r.handoff?.state ?? "none"} />
      {r.handoff?.state === "uploaded" && <span className="muted small"> (지워지는 시각 <Time sec={r.handoff.expiresAt} />)</span>}
    </span>
  );
}

export function HolderRequests() {
  const { wallet } = useWallet();
  const [rows, setRows] = useState<ContactRequest[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [serverDown, setServerDown] = useState(false);
  const [tick, setTick] = useState(0);

  // 지갑이 바뀌면 앞 지갑의 목록을 지움 (다시 읽기만 할 때는 표를 그대로 두고 바꿔 끼움)
  useEffect(() => { setRows(null); }, [wallet]);
  useEffect(() => {
    setError(null);
    if (!wallet) return;
    let live = true;
    withToken(wallet, (t) => api.contactRequests(t, "holder"))
      .then((r) => { if (live) { setRows(r.requests); setServerDown(false); } })
      .catch((e) => { if (!live) return; if (e instanceof ServerUnreachable) setServerDown(true); else setError(contactErrorText(e, "list")); });
    return () => { live = false; };
  }, [wallet, tick]);

  const reload = useCallback(() => setTick((t) => t + 1), []);

  if (!wallet) {
    return (<><h1>접촉 요청함</h1><p className="alert alert-warn" role="alert">접촉 요청함을 보려면 지갑이 필요합니다. 지금은 지갑이 연결돼 있지 않습니다. 위쪽의 "지갑 연결"을 누르세요.</p></>);
  }
  return (
    <>
      <h1>접촉 요청함</h1>
      {serverDown && <ServerDown />}
      <p className="muted small">내 자산에 들어온 접촉 요청입니다. 메일 같은 별도 알림은 없으니 이 화면에서 확인하세요. 목록을 받으려면 지갑 서명으로 본인 확인을 합니다.</p>
      <div className="row"><button type="button" className="btn btn-small btn-ghost" onClick={reload} data-testid="requests-reload"><Ico icon={Refresh} />목록 새로 읽기</button></div>
      <ErrorText text={error} testId="request-error" />
      <section className="panel" aria-label="요청 목록">
        <h2>요청 목록</h2>
        {rows === null ? <p className="muted">{serverDown ? "서버에 연결할 수 없어 목록을 받지 못했습니다." : "읽는 중…"}</p> : rows.length === 0 ? (
          <p className="muted" data-testid="requests-empty">들어온 요청이 없습니다.</p>
        ) : (
          <table className="list">
            <thead><tr><th>요청한 지갑</th><th>대상 자산</th><th>메모</th><th>요청 시각</th><th>상태</th><th>할 일</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} data-testid="request-row" data-request-id={r.id} data-status={r.status} data-requester={r.requester} data-asset={r.asset}>
                  <td><Addr value={r.requester} testId="request-requester" /></td>
                  <td><Link href={`/asset/${r.asset}`}><code>{r.asset.slice(0, 4)}…{r.asset.slice(-4)}</code></Link></td>
                  <td><span className="intro-text small" data-testid="request-memo">{r.memo || <span className="muted">(메모 없음)</span>}</span></td>
                  <td><Time sec={r.createdAt} /></td>
                  <td>
                    <RequestStatusBadge r={r} />
                    {r.decidedAt && <div className="muted small">정한 시각 <Time sec={r.decidedAt} /></div>}
                    {r.status === "approved" && <div><HandoffBadge r={r} /></div>}
                    {r.status === "approved" && !r.hasEncKey && <div className="muted small">전달함으로 받기를 고르지 않은 요청입니다. 원본은 직접 건넵니다.</div>}
                  </td>
                  <td>
                    {r.status === "pending" && <Decide wallet={wallet} r={r} onDone={reload} />}
                    {r.status === "approved" && r.hasEncKey && <Handoff wallet={wallet} r={r} onDone={reload} />}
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

/** 승인과 거절 (14.4절 "SCR-06 승인과 거절") */
function Decide({ wallet, r, onDone }: { wallet: WalletApi; r: ContactRequest; onDone: () => void }) {
  const [contact, setContact] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const decide = async (approve: boolean) => {
    setError(null);
    if (approve) {
      // ① 연락 방법 1~1,000자
      if (!contact.trim()) { setError(say("승인하지 않았습니다.", "연락 방법이 비어 있습니다.", "담당 부서, 메일, 전화처럼 연락할 방법을 적으세요.")); setConfirming(false); return; }
      if (charLen(contact) > CONTACT_MAX) { setError(say("승인하지 않았습니다.", `연락 방법이 ${CONTACT_MAX}자를 넘습니다.`, "글을 줄인 뒤 다시 승인하세요.")); setConfirming(false); return; }
    }
    setBusy(true);
    try {
      await withToken(wallet, (t) => api.decideContactRequest(t, r.id, approve, approve ? contact : undefined));
      onDone();
    } catch (e) {
      setError(contactErrorText(e, "decide"));
    } finally {
      setBusy(false); setConfirming(false);
    }
  };

  return (
    <div className="req-actions">
      <label className="field small">
        연락 방법 (담당 부서, 메일, 전화처럼 보유자가 정하는 글, {CONTACT_MAX}자까지)
        <textarea value={contact} onChange={(e) => { setContact(e.target.value); setConfirming(false); }} data-testid="request-contact-input" />
        <span className="counter">{charLen(contact)} / {CONTACT_MAX}자 · 승인한 지 7일 뒤 서버에서 지워집니다</span>
      </label>
      <p className="small"><strong>{APPROVE_NOTICE}.</strong></p>
      {!confirming ? (
        <div className="row">
          <button type="button" className="btn btn-small" data-testid="request-approve" disabled={busy} onClick={() => { setError(null); setConfirming(true); }}><Ico icon={Check} />승인</button>
          <button type="button" className="btn btn-small btn-ghost" data-testid="request-reject" disabled={busy} onClick={() => decide(false)}><Ico icon={Close} />거절</button>
        </div>
      ) : (
        <div className="confirm-box" role="alertdialog" aria-label="승인 확인">
          <span className="small">{APPROVE_NOTICE}. 이 요청을 승인할까요?</span>
          <div className="row">
            <button type="button" className="btn btn-small" data-testid="request-approve-confirm" disabled={busy} onClick={() => decide(true)}><Ico icon={Check} />확인하고 승인</button>
            <button type="button" className="btn btn-small btn-ghost" onClick={() => setConfirming(false)} disabled={busy}>그만두기</button>
          </div>
        </div>
      )}
      {busy && <span className="muted small">지갑 서명과 서버의 답을 기다리는 중…</span>}
      <ErrorText text={error} testId="request-decide-error" />
    </div>
  );
}

type HandoffStep =
  | { kind: "idle" }
  | { kind: "checking" }
  /** ① 서명이 맞음: 묶음 파일 고르기 */
  | { kind: "pick" }
  /** ② 다른 자산의 건이 있음: 계속할지 물음 */
  | { kind: "other"; bytes: Uint8Array; name: string; total: number; other: number }
  /** ③ 되돌릴 수 없다는 안내와 확인 */
  | { kind: "confirm"; bytes: Uint8Array; name: string; total: number }
  | { kind: "uploading" }
  | { kind: "done"; uploadedAt: number; expiresAt: number };

/** ① 요청의 encPubkeySig가 encKeyMessage(encPubkey)에 대한 요청 지갑의 서명인가 (ed25519, 14.3절 둘째 줄 ①) */
export async function encKeySigOk(r: Pick<ContactRequest, "requester" | "encPubkey" | "encPubkeySig">): Promise<boolean> {
  if (!r.encPubkey || !r.encPubkeySig) return false;
  try {
    const spki = base64ToBytes(r.encPubkey);
    const sig = base64ToBytes(r.encPubkeySig);
    if (sig.length !== 64) return false;
    const key = await getPublicKeyFromAddress(r.requester as Address);
    return await verifySignature(key, sig as SignatureBytes, encKeyMessage(spki));
  } catch {
    return false;
  }
}

/** 전달함에 올리기 (14.4절 "SCR-06 전달함에 올리기") */
function Handoff({ wallet, r, onDone }: { wallet: WalletApi; r: ContactRequest; onDone: () => void }) {
  const [step, setStep] = useState<HandoffStep>({ kind: "idle" });
  const [error, setError] = useState<string | null>(null);

  const start = async () => {
    setError(null);
    setStep({ kind: "checking" });
    // ① 맞지 않으면 멈춤
    if (!(await encKeySigOk(r))) { setStep({ kind: "idle" }); setError(SIG_MISMATCH); return; }
    setStep({ kind: "pick" });
  };

  const onFile = async (f: File) => {
    setError(null);
    const bytes = new Uint8Array(await f.arrayBuffer());
    try {
      // ② 묶음으로 읽히는지, 요청의 자산과 다른 자산의 건이 있는지
      const parsed = parseBundle(bytes);
      const total = parsed.manifest.entries.length;
      const other = parsed.manifest.entries.filter((e) => e.asset !== r.asset).length;
      setStep(other > 0 ? { kind: "other", bytes, name: f.name, total, other } : { kind: "confirm", bytes, name: f.name, total });
    } catch (e) {
      setError(e instanceof BundleError
        ? say("전달함에 올리지 않았습니다.", `${f.name}은(는) 증빙 묶음으로 읽을 수 없는 파일입니다(${e.message}).`, "기록을 올릴 때 내려받은 묶음이나 합친 묶음(.zip)을 고르세요.")
        : say("전달함에 올리지 않았습니다.", "파일을 읽지 못했습니다.", "다른 파일을 고르세요."));
    }
  };

  const upload = async (bytes: Uint8Array) => {
    setError(null);
    setStep({ kind: "uploading" });
    try {
      // ④ 이 브라우저 안에서 잠그고(AES-256-GCM), 파일 열쇠를 요청자의 공개키로 감쌈. 서버로는 이 둘만 감
      const { blob, fileKey } = await encryptBundle(bytes);
      const wrapped = await wrapKey(fileKey, base64ToBytes(r.encPubkey!));
      fileKey.fill(0);
      const res = await withToken(wallet, (t) => api.uploadHandoff(t, r.id, blob, wrapped));
      setStep({ kind: "done", uploadedAt: res.uploadedAt, expiresAt: res.expiresAt });
      onDone();
    } catch (e) {
      setStep({ kind: "idle" });
      setError(contactErrorText(e, "handoff"));
    }
  };

  return (
    <div className="req-actions" data-testid="request-handoff">
      {(step.kind === "idle" || step.kind === "checking") && (
        <button type="button" className="btn btn-small" data-testid="request-handoff-start" onClick={start} disabled={step.kind === "checking"}>
          <Ico icon={Upload} />{r.handoff?.state === "uploaded" ? "전달함에 다시 올리기 (앞의 것을 바꿈)" : "전달함에 올리기"}
        </button>
      )}
      {step.kind === "pick" && (
        <label className="field small">
          요청한 지갑의 열쇠 서명을 확인했습니다. 보낼 증빙 묶음 파일을 고르세요(이 브라우저가 요청자의 공개키로 잠가 올립니다)
          <input type="file" accept=".zip,application/zip" data-testid="request-handoff-file" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void onFile(f); }} />
        </label>
      )}
      {step.kind === "other" && (
        <div className="confirm-box" role="alertdialog">
          <span className="small">이 묶음 {step.name}의 {step.total}건 가운데 {step.other}건은 요청한 자산이 아닌 다른 자산의 것입니다. 그대로 올리면 다른 자산의 원본도 요청자에게 갑니다. 계속할까요?</span>
          <div className="row">
            <button type="button" className="btn btn-small" data-testid="request-handoff-other-continue" onClick={() => setStep({ kind: "confirm", bytes: step.bytes, name: step.name, total: step.total })}>계속</button>
            <button type="button" className="btn btn-small btn-ghost" onClick={() => setStep({ kind: "pick" })}>다른 파일 고르기</button>
          </div>
        </div>
      )}
      {step.kind === "confirm" && (
        <div className="confirm-box" role="alertdialog">
          <span className="small"><strong>{HANDOFF_NOTICE}.</strong> 파일: {step.name} ({formatBytes(step.bytes.length)}, {step.total}건)</span>
          <div className="row">
            <button type="button" className="btn btn-small" data-testid="request-handoff-confirm" onClick={() => upload(step.bytes)}><Ico icon={Upload} />확인하고 올리기</button>
            <button type="button" className="btn btn-small btn-ghost" onClick={() => setStep({ kind: "idle" })}>그만두기</button>
          </div>
        </div>
      )}
      {step.kind === "uploading" && <span className="muted small">잠그고 올리는 중…</span>}
      {step.kind === "done" && (
        <p className="alert alert-ok small" role="status" data-testid="request-handoff-done">
          전달함에 올렸습니다(<Time sec={step.uploadedAt} />). 요청자가 받으면 지워지고, 받지 않아도 <Time sec={step.expiresAt} />에 지워집니다.
        </p>
      )}
      <ErrorText text={error} testId="request-handoff-error" />
    </div>
  );
}
