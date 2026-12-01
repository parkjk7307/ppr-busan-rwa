"use client";
// 7-1번 탭 9.2절 components/PeriodStrip: 주기 띠. periods를 받아 채운 칸과 테두리 칸을 그림 (4번 탭 SCR-02, 3.2절).
// 이미 끝난 주기만 그린다(판정기의 periods가 끝난 주기만 담음). 상태는 칸의 모양(채움/테두리)과 글자(기록됨/기록 없음)를 함께 쓴다.
// 약속을 바꾼 자산(AST-02, W9-1)은 바꾸기 전과 바꾼 뒤의 주기를 판마다 나눠 그리고, 판의 이름 옆에 적용 기간과 주기 길이를 적는다
// (6번 탭 TC-AST-03 "바꾸기 전과 후의 주기가 둘 다 보임", 7-2번 탭 5절 "약속"과 바뀐 시각). 새 판의 주기 번호는 0부터 다시 센다.
import Link from "next/link";
import type { PeriodRow } from "@ppr/judge";
import { ITEM_LABEL, type Commitment } from "@ppr/core";
import { formatKst, formatPeriodSec } from "@/lib/format";
import { FLAG_TEXT } from "@/lib/messages";
import { useSeenChange } from "@/lib/useSeenChange";

export const RECORDED = "기록됨";
export const NOT_RECORDED = "기록 없음";

/** 약속 판 이름: "약속 n판 (시작 ~ 끝, 주기 길이)". versions가 없으면 이름만 */
function versionLabel(v: number, item: number, versions?: Commitment[]): string {
  const c = versions?.[v];
  if (!c) return `약속 ${v + 1}판`;
  const sec = c.items.find((i) => i.code === item)?.periodSec;
  return `약속 ${v + 1}판 (${formatKst(c.startsAt)}부터${c.endsAt ? ` ${formatKst(c.endsAt)}까지` : ", 지금 약속"}${sec ? `, 주기 ${formatPeriodSec(sec)}` : ""})`;
}

/**
 * motionKey: 움직임(DESIGN.md 8절)에만 쓰는 자산 주소. 이 탭에서 지난번에 본 띠와 비교해 "기록 없음 → 기록됨"으로 바뀌었거나
 * 새로 채워진 채로 나타난 칸에만 짧은 채움 움직임(cell-new)을 붙인다. 글자, 상태, 칸의 순서는 그대로다.
 */
export function PeriodStrip({ item, periods, onEmpty, versions, motionKey }: { item: number; periods: PeriodRow[]; onEmpty: (p: PeriodRow) => void; versions?: Commitment[]; motionKey?: string }) {
  const filled = periods.filter((p) => p.record).length;
  const newlyFilled = useSeenChange(motionKey ? `strip:${motionKey}:${item}` : undefined, periods.filter((p) => p.record).map((p) => `${p.version}:${p.index}`));
  const shownVersions = [...new Set(periods.map((p) => p.version))];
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
          const label = `${shownVersions.length > 1 ? `약속 ${p.version + 1}판 ` : ""}주기 ${p.index} (${formatKst(p.endsAt)}에 끝남): ${status}${flags ? `, ${flags}` : ""}`;
          const versionBreak = shownVersions.length > 1 && (i === 0 || periods[i - 1].version !== p.version);
          const common = {
            className: `cell ${p.record ? "cell-filled" : "cell-outline"}${p.record && newlyFilled.has(`${p.version}:${p.index}`) ? " cell-new" : ""}`,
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
              {versionBreak && <span className="strip-version" data-testid="strip-version" data-version={p.version}>{versionLabel(p.version, p.item, versions)}</span>}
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
