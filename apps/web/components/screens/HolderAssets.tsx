"use client";
// SCR-04 자산 등록 (4번 탭 SCR-04, 7-1번 탭 9.3절 "SCR-04 등록"). 시안이 없어 4번 탭 표의 위에서 아래 순서로 놓음:
// 자산 정보 → 약속 → 확인 → 내 자산.
// 실제 식별값은 이 브라우저에서 해시로 바꾸고, 체인과 서버에는 해시만 간다(AST-01 ②).
// 내 자산의 줄마다 "약속 변경"(W9-1, AST-02)과 "소개 고치기"(W16-1, CON-01) 단추. 누르면 표 아래에 그 영역이 열린다(HolderAssetTools.tsx).
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { Address } from "@solana/kit";
import { ASSET_SIZE, ASSET_TYPE_LABEL, ITEM_LABEL, MAX_ITEMS, assetPda, idHash, toHex, type AssetAccount } from "@ppr/core";
import { checkItems, type CommitRow } from "@/lib/commit";
import { CommitmentChange, IntroEdit } from "./HolderAssetTools";
import { PROGRAM_ID } from "@/lib/config";
import { accountBytes, listAssets, rentFor } from "@/lib/chain";
import { formatPeriodSec } from "@/lib/format";
import { say } from "@/lib/messages";
import { buildRegisterAssetTx } from "@/lib/tx";
import { Addr } from "@/components/Addr";
import { ErrorText } from "@/components/ServerDown";
import { Time } from "@/components/Time";
import { TxProgress, useTx } from "@/components/TxProgress";
import { useWallet } from "@/components/WalletProvider";

type Row = CommitRow;
/** 4번 탭 SCR-04 시연용 바로 넣기: 가동 1분, 입금 1분, 검증 5분 */
const DEMO_ROWS: Row[] = [{ code: "1", periodSec: "60" }, { code: "2", periodSec: "60" }, { code: "3", periodSec: "300" }];

export function HolderAssets() {
  const { wallet, roles } = useWallet();
  const [type, setType] = useState("1");
  const [rawId, setRawId] = useState("");
  const [rows, setRows] = useState<Row[]>([{ code: "1", periodSec: "60" }]);
  const [rent, setRent] = useState<bigint | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [exists, setExists] = useState<Address | null>(null);
  const [registered, setRegistered] = useState<Address | null>(null);
  const [mine, setMine] = useState<{ address: Address; asset: AssetAccount }[] | null>(null);
  const [mineTick, setMineTick] = useState(0);
  const [tool, setTool] = useState<{ kind: "commit" | "intro"; asset: Address } | null>(null);
  const tx = useTx();

  // 입력하는 대로 식별값 해시를 보임 (계산은 core의 idHash)
  const hash = useMemo(() => (rawId.trim() ? idHash(Number(type), rawId) : null), [type, rawId]);

  useEffect(() => { rentFor(ASSET_SIZE).then(setRent).catch(() => setRent(null)); }, []);
  useEffect(() => {
    if (!wallet) { setMine(null); return; }
    let live = true;
    listAssets({ holder: wallet.address }).then((m) => { if (live) setMine(m.sort((a, b) => b.asset.registeredAt - a.asset.registeredAt)); }).catch(() => { if (live) setMine([]); });
    return () => { live = false; };
  }, [wallet, mineTick]);

  const register = async () => {
    setError(null); setExists(null); setRegistered(null);
    if (!wallet) return;
    if (!hash) { setError(say("등록하지 않았습니다.", "실제 식별값이 비어 있습니다.", "자산의 일련번호를 넣으세요.")); return; }
    const checked = checkItems(rows);
    if ("error" in checked) { setError(checked.error); return; }
    // 같은 보유자의 같은 식별값이면 서명 전에 막고 기존 자산으로 가는 링크 (4번 탭 SCR-04, 7-1번 탭 9.3절 ②)
    const pda = await assetPda(PROGRAM_ID, wallet.address, hash);
    if (await accountBytes(pda).catch(() => null)) {
      setExists(pda);
      return;
    }
    const s = await tx.run({
      wallet, via: "relay", kind: "asset", targetCreates: true,
      build: async () => {
        const b = await buildRegisterAssetTx({ holder: wallet.address, assetType: Number(type), idHash: hash, items: checked.items });
        return { wire: b.wire, target: b.asset };
      },
    });
    if (s.step === "confirmed") { setRegistered(pda); setMineTick((t) => t + 1); }
  };

  if (!wallet) {
    return (
      <>
        <h1>자산 등록</h1>
        <p className="alert alert-warn" role="alert">자산을 등록하려면 지갑이 필요합니다. 지금은 지갑이 연결돼 있지 않습니다. 위쪽의 "지갑 연결"을 누르세요.</p>
      </>
    );
  }
  return (
    <>
      <h1>자산 등록</h1>
      {roles && !roles.holder && (
        <p className="alert alert-warn" role="status">
          이 지갑은 아직 보유자로 등록돼 있지 않습니다. 자산은 등록할 수 있지만, 기록을 올리려면 운영자에게 등록을 요청해야 합니다.
        </p>
      )}

      <section className="panel" aria-label="자산 정보">
        <h2>자산 정보</h2>
        <div className="row">
          <label className="field">
            종류
            <select value={type} onChange={(e) => setType(e.target.value)} data-testid="asset-type-select">
              {Object.entries(ASSET_TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <label className="field" style={{ flex: 1 }}>
            실제 식별값 (일련번호)
            <input type="text" className="wide" value={rawId} onChange={(e) => setRawId(e.target.value)} data-testid="asset-id-input" autoComplete="off" />
          </label>
        </div>
        <p className="small">
          식별값 해시: {hash ? <span data-testid="asset-idhash" data-value={toHex(hash)}><Addr value={toHex(hash)} kind="hash" /></span> : <span className="muted">식별값을 넣으면 보입니다</span>}
          <br /><strong>체인에는 이 값만 올라갑니다.</strong> <span className="muted">식별값 자체는 이 브라우저 밖으로 나가지 않습니다.</span>
        </p>
      </section>

      <section className="panel" aria-label="약속">
        <div className="spread">
          <h2>약속</h2>
          <button type="button" className="btn btn-small btn-ghost" onClick={() => setRows(DEMO_ROWS)} data-testid="commit-demo-fill">
            시연용 바로 넣기 (가동 1분, 입금 1분, 검증 5분)
          </button>
        </div>
        <p className="muted small">항목마다 기록할 주기 길이를 초 단위로 적습니다. 체인에 올라가는 값과 같습니다. 항목은 1~4개입니다.</p>
        <table className="list">
          <thead><tr><th>항목</th><th>주기 길이(초)</th><th /></tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} data-testid="commit-row">
                <td>
                  <select value={r.code} data-testid="commit-item-select" onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, code: e.target.value } : x)))}>
                    <option value="">항목 고르기</option>
                    {Object.entries(ITEM_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                </td>
                <td>
                  <input type="number" min={1} step={1} value={r.periodSec} data-testid="commit-period-input"
                    onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, periodSec: e.target.value } : x)))} />
                  {Number(r.periodSec) > 0 && <span className="muted small"> {formatPeriodSec(Number(r.periodSec))}</span>}
                </td>
                <td><button type="button" className="btn btn-small btn-ghost" onClick={() => setRows(rows.filter((_, j) => j !== i))}>빼기</button></td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length < MAX_ITEMS && (
          <button type="button" className="btn btn-small btn-ghost" onClick={() => setRows([...rows, { code: "", periodSec: "60" }])} data-testid="commit-add-row">항목 더하기</button>
        )}
      </section>

      <section className="panel" aria-label="확인">
        <h2>확인</h2>
        <ul>
          <li>등록하면 체인에 자산 계정이 생깁니다. 계정을 만드는 데 맡겨 두는 SOL {rent !== null ? `약 ${(Number(rent) / 1e9).toFixed(4)} SOL` : "(읽는 중)"}은 서버가 냅니다.</li>
          <li>약속은 나중에 바꿀 수 있지만, 바꾼 시각과 바꾸기 전의 약속이 체인에 이력으로 남습니다.</li>
          <li>체인에 올라가는 것: 보유자 공개키, 종류, 식별값 해시, 약속(항목과 주기 길이). 등록 시각은 체인의 시계로 적힙니다.</li>
        </ul>
        <button type="button" className="btn" onClick={register} disabled={tx.busy} data-testid="asset-register">등록하고 서명하기</button>
        <ErrorText text={error} testId="asset-register-error" />
        {exists && (
          <p className="alert alert-error" role="alert" data-testid="asset-exists">
            등록하지 않았습니다. 이 지갑이 같은 식별값의 자산을 이미 등록했습니다. <Link href={`/asset/${exists}`}>기존 자산 열기</Link>
          </p>
        )}
        <TxProgress state={tx.state} />
        {registered && tx.state.step === "confirmed" && (
          <div className="alert alert-ok" role="status" data-testid="asset-registered">
            등록했습니다. 자산 주소 <Addr value={registered} testId="asset-registered-address" />{" "}
            <Link href={`/asset/${registered}`}>자산 상세 열기</Link>
            <p>이 주소 또는 식별값을 열람자에게 알려 주면 조회할 수 있습니다.</p>
            <p>아래 내 자산에서 "소개 고치기"로 소개를 적어 공개하면, 자산 목록에서 이 자산이 소개와 함께 보입니다.</p>
          </div>
        )}
      </section>

      <section className="panel" aria-label="내 자산">
        <h2>내 자산</h2>
        {mine === null ? <p className="muted">읽는 중…</p> : mine.length === 0 ? <p className="muted">이 지갑으로 등록한 자산이 없습니다.</p> : (
          <table className="list">
            <thead><tr><th>자산 주소</th><th>종류</th><th>등록 시각</th><th>지금 약속</th><th /></tr></thead>
            <tbody>
              {mine.map((m) => {
                const cur = m.asset.versions[m.asset.versions.length - 1];
                return (
                  <tr key={m.address} data-testid="my-asset-row" data-asset={m.address}>
                    <td><Link href={`/asset/${m.address}`}><code>{m.address.slice(0, 4)}…{m.address.slice(-4)}</code></Link> <Addr value={m.address} /></td>
                    <td>{ASSET_TYPE_LABEL[m.asset.assetType] ?? m.asset.assetType}</td>
                    <td><Time sec={m.asset.registeredAt} /></td>
                    <td>{cur?.items.map((i) => `${ITEM_LABEL[i.code] ?? i.code} ${formatPeriodSec(i.periodSec)}`).join(", ")} <span className="muted small">({m.asset.versions.length}판)</span></td>
                    <td>
                      <div className="row">
                        <button type="button" className="btn btn-small btn-ghost" data-testid="commit-change-button" aria-pressed={tool?.kind === "commit" && tool.asset === m.address}
                          onClick={() => setTool(tool?.kind === "commit" && tool.asset === m.address ? null : { kind: "commit", asset: m.address })}>약속 변경</button>
                        <button type="button" className="btn btn-small btn-ghost" data-testid="intro-edit-button" aria-pressed={tool?.kind === "intro" && tool.asset === m.address}
                          onClick={() => setTool(tool?.kind === "intro" && tool.asset === m.address ? null : { kind: "intro", asset: m.address })}>소개 고치기</button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {tool && mine?.find((m) => m.address === tool.asset) && (tool.kind === "commit"
          ? <CommitmentChange key={`c-${tool.asset}`} wallet={wallet} asset={tool.asset} account={mine.find((m) => m.address === tool.asset)!.asset} onDone={() => setMineTick((t) => t + 1)} />
          : <IntroEdit key={`i-${tool.asset}`} wallet={wallet} asset={tool.asset} />)}
      </section>
    </>
  );
}
