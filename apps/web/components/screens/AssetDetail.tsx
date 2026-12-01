"use client";
// SCR-02 자산 상세 (4번 탭 SCR-02, 7-2번 탭 2절, 7-1번 탭 9.3절 "SCR-02 다시 계산").
// 영역 순서(7-2번 탭 V-02): 머리(오른쪽에 "체인에서 다시 계산") → 중복 표시 → 요약 카드 → 주기 띠 → 기록 이력 → 규칙 밖 기록 → 약속 이력.
// 자료는 API-03. 서버에 닿지 않으면 위쪽에 4번 탭 3.5절의 문구를 보이고 브라우저가 체인을 직접 읽어 계산한다(4번 탭 3.5절, 점검 보고서 A-26).
// 중복 표시 띠(W9-2, JDG-04)는 머리 아래(V-02). 7-2번 탭 시안에 자리가 없는 소개(W16), 접촉 요청(W13), 묶음 대조 링크(W15)는
// 4번 탭 SCR-02 표의 순서대로 약속 이력 아래에 둔다(점검 보고서 A-23, 보고서 참고).
// 소개는 API-03의 intro 칸이고 체인 자료가 아니라 "다시 계산"의 비교 대상이 아니다(5번 탭 2.3절). 서버에 닿지 않으면 소개는 보이지 않는다.
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { isAddress, type Address } from "@solana/kit";
import { ASSET_TYPE_LABEL, ITEM_LABEL, type AssetAccount } from "@ppr/core";
import type { JudgeResult, PeriodRow } from "@ppr/judge";
import { api, ApiError, ServerUnreachable } from "@/lib/api";
import { creationSignature, judgeFromChain, readAsset } from "@/lib/chain";
import { explorerAddress, explorerTx } from "@/lib/config";
import { formatKst, formatPeriodSec, periodDays } from "@/lib/format";
import { RULE_TEXT, say } from "@/lib/messages";
import { diffJudge, pickJudge, sameJudge } from "@/lib/recalc";
import { usePathAddress } from "@/lib/usePathAddress";
import { useSeenChange } from "@/lib/useSeenChange";
import { Addr } from "@/components/Addr";
import { ContactRequestArea } from "@/components/ContactRequest";
import { INTRO_DISCLAIMER } from "@/lib/contact";
import { PeriodStrip, StripLegend } from "@/components/PeriodStrip";
import { ErrorText, ServerDown } from "@/components/ServerDown";
import { FlagBadges, StatusBadge } from "@/components/Status";
import { Time } from "@/components/Time";
import { Copy, ExplorerLabel, Ico, Refresh } from "@/components/Icon";

type Source = "server" | "chain";
type Recalc = { state: "running" } | { state: "same" } | { state: "different"; diffs: string[] } | { state: "error"; text: string };

export function AssetDetail() {
  const address = usePathAddress("asset");
  const [result, setResult] = useState<JudgeResult | null>(null);
  const [source, setSource] = useState<Source>("server");
  const [serverDown, setServerDown] = useState(false);
  const [asset, setAsset] = useState<AssetAccount | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [recalc, setRecalc] = useState<Recalc | null>(null);
  const [emptyMsg, setEmptyMsg] = useState<string | null>(null);
  /** 보유자가 공개한 소개 (API-03의 intro). 공개하지 않았거나 서버에 닿지 않으면 null */
  const [intro, setIntro] = useState<string | null>(null);

  useEffect(() => {
    if (!address) return;
    let live = true;
    setResult(null); setError(null); setRecalc(null); setIntro(null);
    if (!isAddress(address)) { setError(say("자산을 열지 않았습니다.", "주소의 형식이 틀립니다.", "자산 찾기에서 다시 찾으세요.")); return; }
    (async () => {
      try {
        const r = await api.asset(address);
        if (!live) return;
        setResult(pickJudge(r as unknown as Record<string, unknown>));
        setIntro(typeof r.intro === "string" && r.intro.trim() ? r.intro : null);
        setSource("server");
        setServerDown(false);
      } catch (e) {
        if (!live) return;
        if (e instanceof ApiError && e.code === "NOT_FOUND") {
          setError(say("자산을 열지 않았습니다.", "이 주소로 등록된 자산이 체인에 없습니다.", "주소가 맞는지 확인하고 자산 찾기에서 다시 찾으세요."));
          return;
        }
        if (!(e instanceof ServerUnreachable)) {
          setError(say("자산 상세를 받지 못했습니다.", `서버의 답: ${String((e as Error).message)}`, "잠시 뒤 새로 고치세요."));
          return;
        }
        // 서버에 닿지 않음: 체인에서 직접 읽어 계산 (받아 둔 응답이 없으니 방금 읽은 블록의 시각을 씀, 5번 탭 3.4절)
        setServerDown(true);
        try {
          const r = await judgeFromChain(address as Address);
          if (live) { setResult(r); setSource("chain"); }
        } catch (ce) {
          if (live) setError(say("자산 상세를 읽지 못했습니다.", `체인에서도 읽을 수 없습니다(${String((ce as Error).message).slice(0, 100)}).`, "주소를 확인하고 잠시 뒤 새로 고치세요."));
        }
      }
    })();
    // 약속 이력은 API-03에 없어 자산 계정을 체인에서 직접 읽음 (점검 보고서 A-14)
    readAsset(address as Address).then((a) => { if (live) setAsset(a); }).catch(() => {});
    return () => { live = false; };
  }, [address]);

  const runRecalc = useCallback(async () => {
    if (!result || !address) return;
    setRecalc({ state: "running" });
    try {
      // ① 받아 둔 응답의 computedAt을 now로 ② load로 체인을 읽고 now보다 뒤의 기록은 판정기가 뺌 ③ judgeAsset ④ 비교
      const mine = await judgeFromChain(address as Address, { computedAt: result.computedAt, slot: result.slot });
      const a = result as unknown as Record<string, unknown>, b = mine as unknown as Record<string, unknown>;
      setRecalc(sameJudge(a, b) ? { state: "same" } : { state: "different", diffs: diffJudge(a, b) });
    } catch (e) {
      setRecalc({ state: "error", text: say("다시 계산하지 못했습니다.", `체인을 읽을 수 없습니다(${String((e as Error).message).slice(0, 100)}).`, "잠시 뒤 다시 누르세요.") });
    }
  }, [result, address]);

  // SCR-03의 "자산 상세에서 보유자에게 접촉 요청하기"(#contact)로 왔으면, 자료를 읽어 접촉 요청 영역이 그려진 뒤 그 자리로 감 (4번 탭 SCR-03)
  const hasResult = result !== null;
  useEffect(() => {
    if (hasResult && window.location.hash === "#contact") document.getElementById("contact")?.scrollIntoView();
  }, [hasResult]);

  const byItem = useMemo(() => {
    const m = new Map<number, PeriodRow[]>();
    for (const p of result?.periods ?? []) m.set(p.item, [...(m.get(p.item) ?? []), p]);
    return m;
  }, [result]);

  if (!address) return <p className="muted">읽는 중…</p>;
  return (
    <>
      {serverDown && <ServerDown />}
      <ErrorText text={error} testId="asset-error" />
      {!result && !error && <p className="muted">체인의 기록을 읽는 중…</p>}
      {result && (
        <>
          {/* 머리 + 다시 계산 (V-02, V-06) */}
          <section className="panel spread" aria-label="머리">
            <div>
              <h1>자산 상세</h1>
              <dl className="kv">
                <dt>자산 주소</dt><dd><Addr value={result.asset} testId="asset-address" /></dd>
                <dt>종류</dt><dd>{ASSET_TYPE_LABEL[result.assetType] ?? `종류 ${result.assetType}`}</dd>
                <dt>등록 시각</dt><dd><Time sec={result.registeredAt} /></dd>
                <dt>실적 기간</dt><dd data-testid="asset-period-days">{periodDays(result.registeredAt, result.computedAt)}일 (등록부터 계산 시각까지)</dd>
                <dt>계산 시각</dt>
                <dd>
                  <Time sec={result.computedAt} />{" "}
                  <span className="muted small">{source === "server" ? "서버가 체인을 읽어 계산" : "이 브라우저가 체인을 직접 읽어 계산"} · 블록 {result.slot}</span>
                </dd>
              </dl>
            </div>
            <div className="recalc">
              <button type="button" className="btn" data-testid="recalc-button" onClick={runRecalc} disabled={recalc?.state === "running"}>
                <Ico icon={Refresh} />체인에서 다시 계산
              </button>
              <span className="muted small">이 브라우저가 체인을 직접 읽어 같은 계산 시각으로 다시 계산하고 화면의 값과 비교합니다</span>
              {recalc && (
                <div className="result-in" data-testid="recalc-result" data-result={recalc.state} aria-live="polite">
                  {recalc.state === "running" && <span className="muted">계산 중…</span>}
                  {recalc.state === "same" && <StatusBadge text="같음" shape="filled" value="same" />}
                  {recalc.state === "different" && (
                    <div className="alert alert-warn" role="alert">
                      <StatusBadge text="다름" shape="dashed" value="different" /> 화면의 값과 체인에서 다시 계산한 값이 다릅니다. 다른 칸(화면 / 다시 계산):
                      <ul className="small">{recalc.diffs.map((d) => <li key={d}><code>{d}</code></li>)}</ul>
                    </div>
                  )}
                  {recalc.state === "error" && <ErrorText text={recalc.text} />}
                </div>
              )}
            </div>
          </section>

          <DuplicateBand result={result} />

          <section aria-label="요약 카드">
            <div className="cards">
              {result.items.map((it) => (
                <div className="card" key={it.item} data-testid="summary-card" data-item={it.item}>
                  <h3>{ITEM_LABEL[it.item] ?? `항목 ${it.item}`}</h3>
                  <dl className="kv small">
                    <dt>약속한 주기</dt><dd>{formatPeriodSec(it.periodSec)}</dd>
                    <dt>끝난 주기</dt><dd><span data-testid="summary-ended">{it.due}</span>개</dd>
                    <dt>기록 수</dt><dd><SummaryCount asset={result.asset} item={it.item} value={it.records} />건</dd>
                    <dt>최근 기록</dt><dd><Time sec={it.lastRecordAt} /></dd>
                  </dl>
                </div>
              ))}
            </div>
          </section>

          <section className="panel" aria-label="주기 띠">
            <div className="spread"><h2>주기 띠</h2><StripLegend /></div>
            {result.items.map((it) => (
              <PeriodStrip key={it.item} item={it.item} periods={byItem.get(it.item) ?? []} versions={asset?.versions} motionKey={result.asset}
                onEmpty={(p) => setEmptyMsg(`${ITEM_LABEL[p.item] ?? p.item} 주기 ${p.index}: 이 주기에는 기록이 없습니다${p.flags.includes("closed") ? " (닫힌 기록)" : ""}`)} />
            ))}
            {emptyMsg && <p className="alert alert-warn" role="status" data-testid="period-empty-msg">{emptyMsg}</p>}
          </section>

          <HistoryTable result={result} />
          <OutOfRule result={result} />
          <CommitmentHistory asset={asset} />

          {/* 4번 탭 SCR-02 표의 순서: 소개(W16) → 접촉 요청(W13) → 묶음 대조(W15) */}
          {intro !== null && (
            <section className="panel" aria-label="소개" data-testid="intro-section">
              <h2>보유자의 소개</h2>
              {/* 글은 글자 그대로만 넣고 HTML이나 링크로 바꾸지 않음 (7-1번 탭 14.5절) */}
              <p className="intro-text" data-testid="intro-text">{intro}</p>
              <p className="disclaimer" data-testid="intro-disclaimer">{INTRO_DISCLAIMER}</p>
            </section>
          )}
          <ContactRequestArea asset={result.asset} holder={asset?.holder ?? null} serverDown={serverDown} />
          <section className="panel" aria-label="묶음 대조">
            <h2>묶음 대조</h2>
            <p>
              <Link href={`/verify?asset=${result.asset}`} data-testid="bundle-verify-link">받은 증빙 묶음으로 한 번에 대조</Link>
              <span className="muted small"> · 보유자에게서 받은 증빙 묶음 파일 하나로 이 자산의 기록 전체를 대조합니다. 파일은 서버로 가지 않습니다.</span>
            </p>
          </section>
        </>
      )}
    </>
  );
}

/**
 * 요약 카드의 기록 수. 이 탭에서 지난번에 본 값과 다르면 새 값이 아래에서 짧게 올라오며 나타난다(DESIGN.md 8절, 숫자를 세어 올리지 않음:
 * 중간의 틀린 숫자를 보이지 않으려고). key로 새로 붙여 CSS 움직임을 한 번 돌릴 뿐, 글자는 처음부터 새 값이다.
 */
function SummaryCount({ asset, item, value }: { asset: string; item: number; value: number }) {
  const changed = useSeenChange(`count:${asset}:${item}`, [String(value)]).size > 0;
  return <span key={changed ? `n${value}` : "n"} className={`big${changed ? " num-changed" : ""}`} data-testid="summary-count">{value}</span>;
}

/** 중복 표시 (4번 탭 SCR-02, 3번 탭 JDG-04): 같은 식별값의 다른 등록이 있으면 머리 아래에 띠. 어느 쪽이 진짜인지는 판정하지 않음 */
function DuplicateBand({ result }: { result: JudgeResult }) {
  if (result.duplicates.length === 0) return null;
  return (
    <section className="dup-band" role="note" aria-label="중복 표시" data-testid="duplicate-band" data-count={result.duplicates.length}>
      <strong><Ico icon={Copy} className="alert-icon" />같은 식별값으로 등록된 자산이 {result.duplicates.length}건 더 있습니다</strong>
      <ul className="small">
        {result.duplicates.map((d) => (
          <li key={d.asset} data-testid="duplicate-row" data-asset={d.asset}>
            <Addr value={d.asset} /> <Link href={`/asset/${d.asset}`}>자산 상세</Link> · 등록 시각 <Time sec={d.registeredAt} />
          </li>
        ))}
      </ul>
      <p className="muted small">어느 등록이 실제 자산의 것인지는 이 화면이 판단하지 않습니다. 등록 시각과 기록을 비교해 보세요.</p>
    </section>
  );
}

/** 기록 이력: 주기, 항목, 올라간 시각, 상태(유효, 정정됨), 원본 있음 여부 (4번 탭 SCR-02). 기록마다 탐색기 링크(QRY-02 ③) */
function HistoryTable({ result }: { result: JudgeResult }) {
  const rows = useMemo(
    () => result.periods.filter((p) => p.record || p.flags.length).sort((a, b) => b.endsAt - a.endsAt || a.item - b.item),
    [result],
  );
  // 거래 번호는 API-03에 없어 기록 주소의 거래 이력을 체인에서 직접 읽음 (점검 보고서 A-14). 읽기 전에는 기록 계정으로 링크
  const [sigs, setSigs] = useState<Record<string, string>>({});
  useEffect(() => {
    let live = true;
    const todo = rows.filter((r) => r.record).slice(0, 60).map((r) => r.record as Address);
    (async () => {
      for (let i = 0; i < todo.length && live; i += 4) {
        const part = await Promise.all(todo.slice(i, i + 4).map(async (a) => [a, await creationSignature(a).catch(() => null)] as const));
        if (live) setSigs((s) => { const n = { ...s }; for (const [a, sig] of part) if (sig) n[a] = sig; return n; });
      }
    })();
    return () => { live = false; };
  }, [rows]);
  const multiVersion = new Set(result.periods.map((p) => p.version)).size > 1;
  return (
    <section className="panel" aria-label="기록 이력">
      <h2>기록 이력</h2>
      {rows.length === 0 ? <p className="muted">아직 기록이 없습니다.</p> : (
        <table className="list">
          <thead><tr><th>주기</th><th>항목</th><th>올라간 시각</th><th>상태</th><th>원본</th><th>기록</th></tr></thead>
          <tbody>
            {rows.map((p) => (
              <tr key={`${p.item}:${p.version}:${p.index}`} data-testid="history-row" data-item={p.item} data-period={p.index}>
                <td>{multiVersion ? `약속 ${p.version + 1}판 · ` : ""}주기 {p.index}<br /><span className="muted small">{formatKst(p.endsAt)}에 끝남</span></td>
                <td>{ITEM_LABEL[p.item] ?? p.item}</td>
                <td><Time sec={p.createdAt} /></td>
                <td>
                  {p.record
                    ? (p.corrected
                      ? <Link href={`/record/${p.record}`} title="누르면 정정 전 값과 사유를 봅니다" data-testid="history-corrected"><StatusBadge text="정정됨" shape="filled" value="corrected" /></Link>
                      : <StatusBadge text="유효" shape="filled" value="valid" />)
                    : <StatusBadge text="기록 없음" shape="outline" value="none" />}
                  <FlagBadges flags={p.flags} />
                </td>
                <td>{p.record ? (p.hasDoc ? "있음" : "없음") : "-"}</td>
                <td>
                  {p.record && (
                    <>
                      <Link href={`/record/${p.record}`}>기록 상세</Link>{" · "}
                      <a href={sigs[p.record] ? explorerTx(sigs[p.record]) : explorerAddress(p.record)} target="_blank" rel="noreferrer" data-testid="history-explorer-link">
                        <ExplorerLabel />
                      </a>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

/** 규칙 밖 기록: 접힌 영역, 제목에 건수(V-07), 어긴 규칙 번호와 뜻 */
function OutOfRule({ result }: { result: JudgeResult }) {
  return (
    <section className="panel" aria-label="규칙 밖 기록">
      <details className="out-of-rule" data-testid="out-of-rule-section">
        <summary data-testid="out-of-rule-summary">규칙 밖 기록 ({result.outOfRule}건)</summary>
        <p className="muted small">체인에는 있지만 인정 규칙에 어긋나 기록 수와 주기 띠에 넣지 않은 기록입니다. 숨기지 않고 여기에 모두 보입니다.</p>
        {result.outOfRuleRecords.length === 0 ? <p className="muted">없습니다.</p> : (
          <table className="list">
            <thead><tr><th>어긴 규칙</th><th>항목</th><th>주기</th><th>서명자</th><th>올라간 시각</th><th>기록</th></tr></thead>
            <tbody>
              {result.outOfRuleRecords.map((r) => (
                <tr key={r.record} data-testid="out-of-rule" data-rule={r.rule}>
                  <td><StatusBadge text={`규칙 밖 (${r.rule})`} shape="dashed" value={r.rule} /><br /><span className="small">{RULE_TEXT[r.rule] ?? ""}</span></td>
                  <td>{ITEM_LABEL[r.item] ?? `항목 ${r.item}`}</td>
                  <td>약속 {r.version + 1}판 · 주기 {r.index}</td>
                  <td><Addr value={r.signer} /></td>
                  <td><Time sec={r.createdAt} /></td>
                  <td><Link href={`/record/${r.record}`}>기록 상세</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </details>
    </section>
  );
}

/** 약속 이력: 약속이 바뀐 적이 있으면 언제 무엇에서 무엇으로 (4번 탭 SCR-02). 자산 계정에서 직접 읽음 */
function CommitmentHistory({ asset }: { asset: AssetAccount | null }) {
  if (!asset || asset.versions.length < 2) return null;
  const desc = (items: { code: number; periodSec: number }[]) => items.map((i) => `${ITEM_LABEL[i.code] ?? i.code} ${formatPeriodSec(i.periodSec)}`).join(", ");
  return (
    <section className="panel" aria-label="약속 이력" data-testid="commitment-history">
      <h2>약속 이력</h2>
      <table className="list">
        <thead><tr><th>약속</th><th>적용 시작</th><th>끝</th><th>항목과 주기</th></tr></thead>
        <tbody>
          {asset.versions.map((v, i) => (
            <tr key={i}>
              <td>{i + 1}판</td>
              <td><Time sec={v.startsAt} /></td>
              <td>{v.endsAt ? <Time sec={v.endsAt} /> : "지금 약속"}</td>
              <td>{desc(v.items)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
