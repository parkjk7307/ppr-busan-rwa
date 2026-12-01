"use client";
// SCR-04 내 자산의 두 영역 (4번 탭 SCR-04 "내 자산" 줄).
// - 약속 변경 (W9-1, 3번 탭 AST-02, 7-1번 탭 4.2절 CH-05): 새 약속을 적고 서명. 보유자가 서명하고 수수료는 서버가 냄(5.3절 끝).
//   체인이 지금 판에 끝 시각을 적고 새 판을 덧붙인다. 옛 판과 옛 판의 기록은 바뀌지 않는다.
// - 소개 고치기 (W16-1, 3번 탭 CON-01, 7-1번 탭 14.5절): ① 표와 함께 API-03을 불러 지금 소개와 공개 여부를 보임 ② 고침 ③ API-10.
//   체인 거래는 없고 서버에만 저장된다.
import { useEffect, useState } from "react";
import Link from "next/link";
import type { Address } from "@solana/kit";
import { ITEM_LABEL, MAX_ITEMS, MAX_VERSIONS, type AssetAccount } from "@ppr/core";
import { api, withToken } from "@/lib/api";
import { readAsset } from "@/lib/chain";
import { checkItems, type CommitRow } from "@/lib/commit";
import { INTRO_MAX, charLen, contactErrorText } from "@/lib/contact";
import { formatPeriodSec } from "@/lib/format";
import { REGISTRY_ERRORS, say } from "@/lib/messages";
import { buildChangeCommitmentTx } from "@/lib/tx";
import type { WalletApi } from "@/lib/wallet";
import { ErrorText } from "@/components/ServerDown";
import { Time } from "@/components/Time";
import { TxProgress, useTx } from "@/components/TxProgress";

/** 4번 탭 SCR-04 약속 변경의 안내 */
export const COMMIT_CHANGE_NOTICE = "지금부터 적용되고 바꾸기 전에 올린 기록은 바꾸기 전의 약속으로 셉니다";

export function CommitmentChange({ wallet, asset, account, onDone }: { wallet: WalletApi; asset: Address; account: AssetAccount; onDone: () => void }) {
  const cur = account.versions[account.versions.length - 1];
  const [rows, setRows] = useState<CommitRow[]>(() => (cur?.items ?? []).map((i) => ({ code: String(i.code), periodSec: String(i.periodSec) })));
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const tx = useTx();
  const full = account.versions.length >= MAX_VERSIONS;

  const submit = async () => {
    setError(null); setDone(false);
    if (full) { setError(REGISTRY_ERRORS[6008]); return; }
    const checked = checkItems(rows);
    if ("error" in checked) { setError(checked.error); return; }
    const before = account.versions.length;
    const s = await tx.run({
      wallet, via: "relay", kind: "commitment",
      build: async () => buildChangeCommitmentTx({ holder: wallet.address, asset, items: checked.items }),
      // 서버의 답을 받지 못했으면 약속 판 수가 늘었는지 체인에서 직접 확인 (DECISIONS.md D-54와 같은 쪽)
      confirmCheck: async () => ((await readAsset(asset))?.versions.length ?? 0) > before,
    });
    if (s.step === "confirmed") { setDone(true); onDone(); }
  };

  return (
    <div className="panel reveal" aria-label="약속 변경" data-testid="commit-change-panel" data-asset={asset} style={{ marginTop: 12 }}>
      <h3>약속 변경 <span className="muted small"><code>{asset.slice(0, 4)}…{asset.slice(-4)}</code></span></h3>
      <table className="list small">
        <thead><tr><th>약속</th><th>적용 시작</th><th>끝</th><th>항목과 주기</th></tr></thead>
        <tbody>
          {account.versions.map((v, i) => (
            <tr key={i}>
              <td>{i + 1}판</td>
              <td><Time sec={v.startsAt} /></td>
              <td>{v.endsAt ? <Time sec={v.endsAt} /> : "지금 약속"}</td>
              <td>{v.items.map((it) => `${ITEM_LABEL[it.code] ?? it.code} ${formatPeriodSec(it.periodSec)}`).join(", ")}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="alert alert-warn" role="note"><strong>{COMMIT_CHANGE_NOTICE}.</strong> 바꾼 시각과 바꾸기 전의 약속은 체인에 이력으로 남고, 새 약속의 주기 번호는 0부터 다시 셉니다.</p>
      {full ? <p className="alert alert-error" role="alert">{REGISTRY_ERRORS[6008]}</p> : (
        <>
          <p className="muted small">새 약속: 항목마다 주기 길이를 초 단위로 적습니다(체인에 올라가는 값과 같음). 항목은 1~{MAX_ITEMS}개입니다.</p>
          <table className="list">
            <thead><tr><th>항목</th><th>주기 길이(초)</th><th /></tr></thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i} data-testid="commit-change-row">
                  <td>
                    <select value={r.code} data-testid="commit-change-item" onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, code: e.target.value } : x)))}>
                      <option value="">항목 고르기</option>
                      {Object.entries(ITEM_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                    </select>
                  </td>
                  <td>
                    <input type="number" min={1} step={1} value={r.periodSec} data-testid="commit-change-period"
                      onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, periodSec: e.target.value } : x)))} />
                    {Number(r.periodSec) > 0 && <span className="muted small"> {formatPeriodSec(Number(r.periodSec))}</span>}
                  </td>
                  <td><button type="button" className="btn btn-small btn-ghost" onClick={() => setRows(rows.filter((_, j) => j !== i))}>빼기</button></td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length < MAX_ITEMS && (
            <button type="button" className="btn btn-small btn-ghost" onClick={() => setRows([...rows, { code: "", periodSec: "60" }])}>항목 더하기</button>
          )}
          <div className="row" style={{ marginTop: 8 }}>
            <button type="button" className="btn" data-testid="commit-change-submit" onClick={submit} disabled={tx.busy}>약속 바꾸고 서명하기</button>
          </div>
        </>
      )}
      <ErrorText text={error} testId="commit-change-error" />
      <TxProgress state={tx.state} />
      {done && tx.state.step === "confirmed" && (
        <p className="alert alert-ok" role="status" data-testid="commit-change-done">
          약속을 바꿨습니다. <Link href={`/asset/${asset}`}>자산 상세</Link>의 주기 띠와 약속 이력에서 바꾸기 전과 바꾼 뒤의 주기를 볼 수 있습니다.
        </p>
      )}
    </div>
  );
}

export function IntroEdit({ wallet, asset }: { wallet: WalletApi; asset: Address }) {
  const [loaded, setLoaded] = useState(false);
  const [intro, setIntro] = useState("");
  const [isPublic, setIsPublic] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ isPublic: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  // ① 표와 함께 API-03: 그 자산의 보유자면 비공개 소개와 공개 여부도 옴 (처음에는 소개가 없고 비공개, CON-01)
  useEffect(() => {
    let live = true;
    withToken(wallet, (t) => api.assetAsHolder(t, asset))
      .then((r) => {
        if (!live) return;
        setIntro(r.intro ?? "");
        setIsPublic(r.introPublic === true);
        setLoaded(true);
      })
      .catch((e) => { if (live) { setError(contactErrorText(e, "introLoad")); setLoaded(true); } });
    return () => { live = false; };
  }, [wallet, asset]);

  const save = async () => {
    setError(null); setSaved(null);
    if (charLen(intro) > INTRO_MAX) { setError(say("소개를 저장하지 않았습니다.", `소개가 ${INTRO_MAX}자를 넘습니다.`, "글을 줄인 뒤 다시 저장하세요.")); return; }
    setBusy(true);
    try {
      const r = await withToken(wallet, (t) => api.saveIntro(t, asset, intro, isPublic));
      setSaved({ isPublic: r.isPublic });
    } catch (e) {
      setError(contactErrorText(e, "intro"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="panel reveal" aria-label="소개 고치기" data-testid="intro-edit-panel" data-asset={asset} style={{ marginTop: 12 }}>
      <h3>소개 고치기 <span className="muted small"><code>{asset.slice(0, 4)}…{asset.slice(-4)}</code></span></h3>
      <p className="muted small">
        소개는 체인에 올라가지 않고 서버에만 저장됩니다. 공개로 두면 자산 목록(첫 줄)과 자산 상세에 보이고, 열람자에게는
        "보유자가 직접 적은 글이며 플랫폼이 확인한 내용이 아닙니다"가 함께 보입니다. 비공개면 이 화면에서만 보입니다.
      </p>
      {!loaded ? <p className="muted">지금 소개를 읽는 중… (지갑 서명으로 본인 확인)</p> : (
        <>
          <label className="field">
            소개 글 ({INTRO_MAX}자까지)
            <textarea value={intro} onChange={(e) => setIntro(e.target.value)} data-testid="intro-input" />
            <span className="counter">{charLen(intro)} / {INTRO_MAX}자</span>
          </label>
          <label className="row small">
            <input type="checkbox" checked={isPublic} onChange={(e) => setIsPublic(e.target.checked)} data-testid="intro-public" />
            공개 (자산 목록과 자산 상세에 보임)
          </label>
          <div className="row" style={{ marginTop: 8 }}>
            <button type="button" className="btn" data-testid="intro-save" onClick={save} disabled={busy}>저장하기</button>
            {busy && <span className="muted small">지갑 서명과 서버의 답을 기다리는 중…</span>}
          </div>
        </>
      )}
      <ErrorText text={error} testId="intro-error" />
      {saved && (
        <p className="alert alert-ok" role="status" data-testid="intro-saved" data-public={String(saved.isPublic)}>
          소개를 저장했습니다. 지금은 {saved.isPublic ? "공개" : "비공개"}입니다. <Link href={`/asset/${asset}`}>자산 상세 열기</Link>
        </p>
      )}
    </div>
  );
}
