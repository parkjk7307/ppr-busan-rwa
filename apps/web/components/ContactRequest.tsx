"use client";
// SCR-02 접촉 요청 영역 (4번 탭 SCR-02, 3번 탭 CON-02, 7-1번 탭 14.3절 첫 줄·14.4절 "SCR-02 접촉 요청").
// 순서: ① 지갑을 연결하고 표를 받음 ② API-07(viewer)로 이 자산에 대기 중인 내 요청이 있는지 봄. 있으면 버튼 대신 "요청을 보냈습니다"
// ③ 메모(500자까지) ④ "원본을 전달함으로 받기"를 골랐으면 열쇠쌍 만들기 → 사본 내려받기(눌러야 다음으로) → 보관 → 공개키에 지갑 서명
// ⑤ API-06 ⑥ 성공하면 ②의 문구로 바꿈.
// - 화면을 열기만 해도 지갑 서명 창이 뜨지 않게, ②는 표를 이미 받아 둔 경우에만 화면을 열 때 하고, 아니면 "요청 보내기"를 누른 뒤에 한다(보고서 참고).
// - 접촉 요청은 열람자만 보낸다(3번 탭 2.2절). 열람자는 운영자도 보유자도 아닌 지갑이다(DECISIONS.md D-50).
// - 서버로 가는 것은 자산 주소, 메모, 암호화 공개키와 그 서명뿐이다. 개인키는 이 브라우저 밖으로 나가지 않는다(5번 탭 3.6절).
import { useEffect, useState } from "react";
import Link from "next/link";
import { createEncKeyPair, encKeyMessage, exportKeyBackup, loadEncKeyPair, storeEncKeyPair } from "@ppr/crypto";
import { api, bytesToBase64, hasToken, withToken, ApiError } from "@/lib/api";
import {
  KEY_BACKUP_NOTICE, MEMO_MAX, REQUEST_SENT, charLen, contactErrorText, viewerCanRequest,
} from "@/lib/contact";
import { ErrorText } from "./ServerDown";
import { useWallet } from "./WalletProvider";
import { Download, Ico, Send } from "./Icon";

type KeyState =
  | { kind: "none" }
  /** 이 브라우저에 이미 보관한 열쇠가 있음 (처음 고를 때만 새로 만듦, 14.3절) */
  | { kind: "stored"; pair: CryptoKeyPair }
  /** 새로 만들었고 사본을 아직 내려받지 않음 */
  | { kind: "created"; pair: CryptoKeyPair }
  /** 사본을 내려받았고 보관함 */
  | { kind: "backedUp"; pair: CryptoKeyPair; fileName: string };

export function ContactRequestArea({ asset, holder, serverDown }: { asset: string; holder: string | null; serverDown: boolean }) {
  const { wallet, roles } = useWallet();
  const [memo, setMemo] = useState("");
  const [handoff, setHandoff] = useState(false);
  const [key, setKey] = useState<KeyState>({ kind: "none" });
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canRequest = viewerCanRequest(roles);

  // 지갑이 바뀌면 처음부터
  useEffect(() => { setSent(false); setKey({ kind: "none" }); setHandoff(false); setError(null); }, [wallet, asset]);

  // ② 표를 이미 받아 둔 경우에만 화면을 열 때 대기 중인 내 요청을 확인 (지갑 서명 창을 새로 띄우지 않음)
  useEffect(() => {
    if (!wallet || !canRequest || !hasToken(wallet.address)) return;
    let live = true;
    withToken(wallet, (t) => api.contactRequests(t, "viewer"))
      .then((r) => { if (live && r.requests.some((x) => x.asset === asset && x.status === "pending")) setSent(true); })
      .catch(() => { /* 확인하지 못해도 보낼 때 서버가 겹치는 요청을 막음 */ });
    return () => { live = false; };
  }, [wallet, canRequest, asset]);

  // ④ "원본을 전달함으로 받기"를 고르면: 보관한 열쇠가 있으면 그것을, 없으면 새로 만듦
  useEffect(() => {
    if (!handoff || !wallet) { setKey({ kind: "none" }); return; }
    let live = true;
    (async () => {
      const stored = await loadEncKeyPair(wallet.address).catch(() => null);
      if (!live) return;
      setKey(stored ? { kind: "stored", pair: stored } : { kind: "created", pair: await createEncKeyPair() });
    })().catch((e) => { if (live) setError(contactErrorText(new Error(`암호화 열쇠를 만들지 못했습니다(${(e as Error).message})`), "request")); });
    return () => { live = false; };
  }, [handoff, wallet]);

  const backup = async () => {
    if (!wallet || key.kind !== "created") return;
    setError(null);
    try {
      // ② 사본을 내려받게 함 ③ 꺼낼 수 없는 형태로 이 브라우저에 보관
      const { fileName } = await exportKeyBackup(key.pair, wallet.address);
      const stored = await storeEncKeyPair(key.pair, wallet.address);
      setKey({ kind: "backedUp", pair: stored, fileName });
    } catch (e) {
      setError(contactErrorText(new Error(`열쇠 사본을 만들거나 보관하지 못했습니다(${(e as Error).message})`), "request"));
    }
  };

  const send = async () => {
    if (!wallet) return;
    setError(null);
    if (charLen(memo) > MEMO_MAX) { setError(contactErrorText(new ApiError(400, "TOO_LONG", ""), "request")); return; }
    setBusy(true);
    try {
      await withToken(wallet, async (token) => {
        // ② 대기 중인 내 요청이 있으면 보내지 않음
        const mine = await api.contactRequests(token, "viewer");
        if (mine.requests.some((x) => x.asset === asset && x.status === "pending")) { setSent(true); return; }
        let encPubkey: string | undefined;
        let encPubkeySig: string | undefined;
        if (handoff) {
          if (key.kind !== "stored" && key.kind !== "backedUp") throw new Error("열쇠 사본을 먼저 내려받으세요");
          // ④ 공개키(spki)에 지갑으로 서명해 이 지갑의 열쇠임을 보임
          const spki = new Uint8Array(await crypto.subtle.exportKey("spki", key.pair.publicKey));
          const sig = await wallet.signMessage(encKeyMessage(spki));
          encPubkey = bytesToBase64(spki);
          encPubkeySig = bytesToBase64(sig);
        }
        // ⑤ API-06
        await api.createContactRequest(token, { asset, memo, encPubkey, encPubkeySig });
        setSent(true);
      });
    } catch (e) {
      if (e instanceof ApiError && e.code === "DUPLICATE_PENDING") setSent(true);
      else setError(contactErrorText(e, "request"));
    } finally {
      setBusy(false);
    }
  };

  const keyReady = !handoff || key.kind === "stored" || key.kind === "backedUp";
  return (
    <section className="panel" id="contact" aria-label="접촉 요청" data-testid="contact-request-area">
      <h2>접촉 요청</h2>
      <p className="muted small">보유자에게 연락을 요청합니다. 보유자가 승인하면 보유자가 적은 연락 방법이 내 접촉 요청에 보입니다. 거절하면 "거절됨"만 보입니다.</p>
      {serverDown ? (
        <p className="muted">서버에 연결할 수 없어 지금은 요청을 보낼 수 없습니다.</p>
      ) : !wallet ? (
        <>
          <button type="button" className="btn" data-testid="contact-request-button" disabled><Ico icon={Send} />접촉 요청</button>
          <p className="muted small">접촉을 요청하려면 지갑이 필요합니다. 위쪽의 "지갑 연결"을 누르세요.</p>
        </>
      ) : roles === null ? (
        <p className="muted">이 지갑의 역할을 체인에서 확인하는 중…</p>
      ) : !canRequest ? (
        <p className="muted" data-testid="contact-request-not-viewer">
          {holder === wallet.address ? "이 자산의 보유자 지갑입니다. 들어온 요청은 접촉 요청함에서 봅니다." : "접촉 요청은 열람자 지갑으로 보냅니다. 이 지갑은 보유자 또는 운영자로 등록돼 있습니다."}
        </p>
      ) : sent ? (
        <p className="alert alert-ok" role="status" data-testid="contact-request-sent">
          {REQUEST_SENT}. 상태는 <Link href="/viewer/requests">내 접촉 요청</Link>에서 봅니다.
        </p>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <label className="field">
            메모 (어느 회사가 무슨 일로 연락하려는지, {MEMO_MAX}자까지)
            <textarea value={memo} onChange={(e) => setMemo(e.target.value)} data-testid="contact-request-memo" />
            <span className="counter">{charLen(memo)} / {MEMO_MAX}자</span>
          </label>
          <label className="row small">
            <input type="checkbox" checked={handoff} onChange={(e) => setHandoff(e.target.checked)} data-testid="contact-request-handoff" />
            원본을 전달함으로 받기 (이 브라우저가 암호화 열쇠를 만들고 그 공개키를 요청에 넣습니다)
          </label>
          {handoff && (
            <div className="confirm-box" data-testid="contact-key-panel">
              {key.kind === "stored" && <p className="small">이 브라우저에 보관한 이 지갑의 암호화 열쇠를 씁니다.</p>}
              {key.kind === "created" && (
                <>
                  <p className="small"><strong>암호화 열쇠의 사본을 내려받아야 요청을 보낼 수 있습니다.</strong> {KEY_BACKUP_NOTICE} 플랫폼은 이 열쇠를 복구하지 못합니다.</p>
                  <button type="button" className="btn btn-ghost" onClick={backup} data-testid="contact-key-backup"><Ico icon={Download} />열쇠 사본 내려받기</button>
                </>
              )}
              {key.kind === "backedUp" && (
                <p className="small" data-testid="contact-key-backed-up">열쇠 사본({key.fileName})을 내려받게 했고, 열쇠를 이 브라우저에 보관했습니다. 사본은 다른 사람에게 주지 마세요.</p>
              )}
              {key.kind === "none" && <p className="muted small">열쇠를 준비하는 중…</p>}
            </div>
          )}
          <div className="row">
            <button type="button" className="btn" data-testid="contact-request-button" onClick={send} disabled={busy || !keyReady}><Ico icon={Send} />접촉 요청</button>
            {busy && <span className="muted small">지갑 서명과 서버의 답을 기다리는 중…</span>}
          </div>
        </div>
      )}
      <ErrorText text={error} testId="contact-request-error" />
    </section>
  );
}
