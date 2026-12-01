"use client";
// 묶음 대조 결과 (4번 탭 SCR-09 결과 표·합계·다른 자산의 것·대조 확인서, 7-1번 탭 15.3절 ⑤, 15.4절).
// SCR-09와 SCR-08(전달함에서 받은 묶음의 대조, 14.4절 ④)이 같이 쓴다.
// "일치"의 뜻은 결과 표 위에 늘 보인다(4번 탭 SCR-09, CLAUDE.md 6절).
// 움직임(DESIGN.md 8절): 합계와 결과 표의 상태 표시만 짧게 나타나고(result-in), 안내 문장은 움직이지 않아 결과와 같은 때에 보인다.
import { useMemo } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ITEM_LABEL, type BundleEntryMeta } from "@ppr/core";
import type { BundleCheck } from "@/lib/bundleChain";
import { VERDICTS, VERDICT_MEANING, type BundleVerdict } from "@/lib/bundleVerify";
import { MATCH_DISCLAIMER, RULE_TEXT } from "@/lib/messages";
import { Addr } from "./Addr";
import { CertificateButton, type CertRow } from "./Certificate";
import { FlagBadges, StatusBadge, type Shape } from "./Status";
import { Time } from "./Time";

const VERDICT_SHAPE: Record<BundleVerdict, Shape> = { 일치: "filled", 불일치: "dashed", "원본 못 받음": "outline", "원본 없음": "diamond" };

export function VerdictBadge({ v }: { v: BundleVerdict }) {
  return <StatusBadge text={v} shape={VERDICT_SHAPE[v]} value={v} />;
}

function EntryList({ title, testId, entries, note }: { title: string; testId: string; entries: BundleEntryMeta[]; note: string }) {
  if (entries.length === 0) return null;
  return (
    <section className="panel" aria-label={title} data-testid={testId} data-count={entries.length}>
      <h3>{title} ({entries.length}건)</h3>
      <p className="muted small">{note}</p>
      <table className="list small">
        <thead><tr><th>자산</th><th>항목</th><th>주기</th><th>정정 순번</th><th>파일 이름</th></tr></thead>
        <tbody>
          {entries.map((e) => (
            <tr key={e.nonce} data-testid={`${testId}-row`}>
              <td><Addr value={e.asset} /></td>
              <td>{ITEM_LABEL[e.item] ?? e.item}</td>
              <td>약속 {e.commitmentVersion + 1}판 · 주기 {e.period}</td>
              <td>{e.amendSeq}</td>
              <td>{e.fileName}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

export function BundleResult({ asset, check }: { asset: string; check: BundleCheck }) {
  const { compare } = check;
  const router = useRouter();
  const certRows: CertRow[] = useMemo(() => compare.rows.map((r) => ({
    record: r.record.address, item: r.record.item, version: r.record.version, period: r.record.period, correction: r.record.correction,
    createdAt: r.record.createdAt, fileName: r.fileName, computed: r.computed, verdict: r.verdict,
  })), [compare]);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }} data-testid="bundle-result">
      {/* 4번 탭 SCR-09 표의 순서: 결과 표 → 합계 → 다른 자산의 것 → 대조 확인서. "일치"의 뜻은 결과 표 위에 늘 보임 */}
      <p className="disclaimer" data-testid="match-disclaimer">"일치"는 {MATCH_DISCLAIMER}.</p>
      <section className="panel result-in" aria-label="결과 표">
        <h3>결과 표 (기록마다 한 줄)</h3>
        {compare.rows.length === 0 ? <p className="muted">이 자산에는 체인에 올라간 기록이 없습니다.</p> : (
          <table className="list">
            <thead><tr><th>주기</th><th>항목</th><th>올라간 시각</th><th>상태</th><th>파일 이름</th><th>결과</th></tr></thead>
            <tbody>
              {compare.rows.map((r) => {
                const st = check.status.get(r.record.address);
                const href = `/record/${r.record.address}`;
                return (
                  // 줄을 누르면 그 기록의 SCR-03 (4번 탭 SCR-09, SCR-01의 tr.clickable과 같은 방법). 첫 칸의 링크는 키보드로도 갈 수 있게 둠
                  <tr key={r.record.address} className="clickable" data-testid="bundle-result-row" data-record={r.record.address} data-result={r.verdict}
                    onClick={() => router.push(href)}>
                    <td><Link href={href} onClick={(e) => e.stopPropagation()}>약속 {r.record.version + 1}판 · 주기 {r.record.period}{r.record.correction > 0 ? ` · 정정 순번 ${r.record.correction}` : ""}</Link></td>
                    <td>{ITEM_LABEL[r.record.item] ?? `항목 ${r.record.item}`}</td>
                    <td><Time sec={r.record.createdAt} /></td>
                    <td>
                      {st?.kind === "out" ? <><StatusBadge text={`규칙 밖 (${st.rule})`} shape="dashed" value={st.rule} /><br /><span className="small">{RULE_TEXT[st.rule]}</span></>
                        : st?.kind === "corrected" ? <StatusBadge text="정정됨" shape="filled" value="corrected" /> : <StatusBadge text="유효" shape="filled" value="valid" />}
                      <FlagBadges flags={check.flags.get(r.record.address) ?? []} />
                    </td>
                    <td>{r.fileName ?? <span className="muted">-</span>}</td>
                    <td><VerdictBadge v={r.verdict} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
      <section className="panel result-in" aria-label="합계" data-testid="bundle-summary">
        <h3>합계</h3>
        <div className="row">
          {VERDICTS.map((v) => (
            <span key={v} data-testid="bundle-total" data-result={v} data-count={compare.totals[v]}><VerdictBadge v={v} /> {compare.totals[v]}건</span>
          ))}
        </div>
        <ul className="muted small">
          {VERDICTS.map((v) => <li key={v}>{v}: {VERDICT_MEANING[v]}</li>)}
        </ul>
      </section>
      <EntryList title="다른 자산의 것" testId="bundle-other-asset" entries={compare.otherAsset}
        note="묶음에 든 건 가운데 이 자산의 기록이 아닌 것입니다. 대조하지 않았습니다." />
      <EntryList title="체인에 없는 기록" testId="bundle-not-on-chain" entries={compare.notOnChain}
        note="이 자산의 건이지만 그 기록이 지금 체인에 없습니다. 대조하지 않았습니다." />
      <CertificateButton asset={asset} rows={certRows} totals={compare.totals} />
    </div>
  );
}
