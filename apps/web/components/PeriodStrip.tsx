"use client";
// 7-1번 탭 9.2절 components/PeriodStrip: 주기 띠. periods를 받아 채운 칸과 테두리 칸을 그림 (4번 탭 SCR-02, 3.2절).
// 이미 끝난 주기만 그린다(판정기의 periods가 끝난 주기만 담음). 상태는 칸의 모양(채움/테두리)과 글자(기록됨/기록 없음)를 함께 쓴다.
import Link from "next/link";
import type { PeriodRow } from "@ppr/judge";
import { ITEM_LABEL } from "@ppr/core";
import { formatKst } from "@/lib/format";
import { FLAG_TEXT } from "@/lib/messages";

export const RECORDED = "기록됨";
export const NOT_RECORDED = "기록 없음";

export function PeriodStrip({ item, periods, onEmpty }: { item: number; periods: PeriodRow[]; onEmpty: (p: PeriodRow) => void }) {
  const filled = periods.filter((p) => p.record).length;
  const versions = [...new Set(periods.map((p) => p.version))];
  return (
    <div className="strip" data-testid="period-strip" data-item={item}>
      <div className="row small">
        <strong>{ITEM_LABEL[item] ?? `항목 ${item}`}</strong>
        <span className="muted">끝난 주기 {periods.length}칸 가운데 {RECORDED} {filled}칸, {NOT_RECORDED} {periods.length - filled}칸</span>
      </div>
      <div className="strip-cells" role="list">
        {periods.map((p, i) => {
          const status = p.record ? RECORDED : NOT_RECORDED;
          const flags = p.flags.map((f) => FLAG_TEXT[f] ?? f).join(", ");
          const label = `${versions.length > 1 ? `약속 ${p.version + 1}판 ` : ""}주기 ${p.index} (${formatKst(p.endsAt)}에 끝남): ${status}${flags ? `, ${flags}` : ""}`;
          const versionBreak = versions.length > 1 && (i === 0 || periods[i - 1].version !== p.version);
          const common = {
            className: `cell ${p.record ? "cell-filled" : "cell-outline"}`,
            "data-testid": "period-cell",
            "data-item": p.item,
            "data-version": p.version,
            "data-period": p.index,
            "data-status": status,
            title: label,
            "aria-label": label,
            role: "listitem",
          } as const;
          return (
            <span key={`${p.version}:${p.index}`} style={{ display: "contents" }}>
              {versionBreak && <span className="strip-version">약속 {p.version + 1}판</span>}
              {p.record ? (
                <Link href={`/record/${p.record}`} {...common}><span className="sr-only">{status}</span></Link>
              ) : (
                <button type="button" onClick={() => onEmpty(p)} {...common}><span className="sr-only">{status}</span></button>
              )}
            </span>
          );
        })}
      </div>
    </div>
  );
}

export function StripLegend() {
  return (
    <div className="legend" aria-label="주기 띠 읽는 법">
      <span><i className="l-filled" aria-hidden /> 채운 칸: {RECORDED}</span>
      <span><i className="l-outline" aria-hidden /> 테두리만 있는 칸: {NOT_RECORDED}</span>
      <span>아직 끝나지 않은 주기는 그리지 않습니다</span>
    </div>
  );
}
