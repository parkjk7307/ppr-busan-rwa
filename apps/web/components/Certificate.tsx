"use client";
// 대조 확인서 (3번 탭 VFY-03, 4번 탭 SCR-03·SCR-09, 7-1번 탭 15.4절).
// - 따로 주소를 두지 않고, 결과 아래의 "대조 확인서 뽑기"가 인쇄용 영역을 채운 뒤 window.print()를 부른다.
// - 인쇄용 영역은 화면에는 보이지 않고(@media screen), 인쇄할 때는 이 영역만 보인다(@media print, app/globals.css).
//   React portal로 body 바로 아래에 두어, 인쇄 때 나머지 화면을 통째로 숨길 수 있게 한다.
// - 인쇄물에는 모의 띠가 빠지므로(점검 보고서 A-19), 영역 맨 위와 맨 아래에 "모의 자료"와 4번 탭 3.6절의 띠 문구를 직접 넣는다.
// - 다시 대조할 수 있게 주소와 해시는 줄이지 않고 전체를 적는다(15.4절 "계산한 해시(16진수)"). 시각은 한국 시각으로 초까지.
// - 서버로 보내는 것은 없다(15.4절).
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ITEM_LABEL } from "@ppr/core";
import { chainNow } from "@/lib/chain";
import { explorerAddress } from "@/lib/config";
import { formatKst } from "@/lib/format";
import { MATCH_DISCLAIMER, MOCK_BANNER } from "@/lib/messages";
import { Ico, Printer } from "./Icon";

/** 4번 탭 SCR-09 대조 확인서의 맨 아래 문장 (점검 보고서 B-15: 4번 탭의 글자) */
export const CERT_FOOTER = "이 문서는 대조한 사람의 컴퓨터에서 만든 출력물이며, 같은 파일로 누구나 다시 대조할 수 있습니다";

export interface CertRow {
  record: string;
  item: number;
  version: number;
  period: number;
  correction: number;
  createdAt: number | null;
  fileName: string | null;
  /** 이 브라우저가 계산한 해시(16진수 64자). 파일이 없으면 null */
  computed: string | null;
  verdict: string;
}

export function CertificateButton({ asset, rows, totals }: { asset: string; rows: CertRow[]; totals?: Record<string, number> }) {
  const [made, setMade] = useState<{ browserAt: number; chainAt: number | null; slot: number | null } | null>(null);
  const [printTick, setPrintTick] = useState(0);
  const [busy, setBusy] = useState(false);

  // 결과가 바뀌면 이미 만든 확인서를 버림 (방금 낸 결과만 담음, VFY-03)
  const rowsKey = JSON.stringify(rows);
  useEffect(() => { setMade(null); }, [asset, rowsKey]);
  useEffect(() => {
    if (!printTick) return;
    const t = setTimeout(() => window.print(), 50);
    return () => clearTimeout(t);
  }, [printTick]);

  const make = async () => {
    setBusy(true);
    const browserAt = Math.floor(Date.now() / 1000);
    const c = await chainNow().catch(() => null);
    setMade({ browserAt, chainAt: c?.now ?? null, slot: c?.slot ?? null });
    setBusy(false);
    setPrintTick((n) => n + 1);
  };

  return (
    <>
      <div className="row">
        <button type="button" className="btn btn-ghost" data-testid="certificate-button" onClick={make} disabled={busy || rows.length === 0}>
          <Ico icon={Printer} />대조 확인서 뽑기
        </button>
        <span className="muted small">결과를 한 장으로 만들어 인쇄 창을 엽니다. 종이나 PDF로 뽑을 수 있고, 서버에는 저장하지 않습니다.</span>
      </div>
      {made && typeof document !== "undefined" && createPortal(
        <section className="print-area" data-testid="certificate" aria-hidden>
          <p className="cert-mock" data-testid="certificate-mock">◆ 모의 자료 · {MOCK_BANNER}</p>
          <h1>대조 확인서</h1>
          <dl className="kv">
            <dt>자산 주소</dt><dd><code data-testid="certificate-asset">{asset}</code></dd>
            <dt>대조한 시각</dt>
            <dd data-testid="certificate-time">
              브라우저 시각 {formatKst(made.browserAt)} (한국 시각)
              <br />체인에서 읽은 블록 시각 {made.chainAt !== null ? `${formatKst(made.chainAt)} (한국 시각, 블록 ${made.slot})` : "읽지 못함"}
            </dd>
            <dt>체인 탐색기</dt><dd><code>{explorerAddress(asset)}</code></dd>
          </dl>
          <table className="cert-table">
            <thead>
              <tr><th>기록 주소</th><th>항목</th><th>주기 번호</th><th>체인에 올라간 시각</th><th>파일 이름</th><th>계산한 해시</th><th>결과</th></tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.record} data-testid="certificate-row" data-record={r.record} data-result={r.verdict}>
                  <td><code>{r.record}</code></td>
                  <td>{ITEM_LABEL[r.item] ?? r.item}</td>
                  <td>약속 {r.version + 1}판 · 주기 {r.period}{r.correction > 0 ? ` · 정정 순번 ${r.correction}` : ""}</td>
                  <td>{r.createdAt !== null ? `${formatKst(r.createdAt)} (한국 시각)` : "-"}</td>
                  <td>{r.fileName ?? "-"}</td>
                  <td><code>{r.computed ?? "-"}</code></td>
                  <td><strong>{r.verdict}</strong></td>
                </tr>
              ))}
            </tbody>
          </table>
          {totals && (
            <p data-testid="certificate-totals">합계: {Object.entries(totals).map(([k, v]) => `${k} ${v}건`).join(", ")}</p>
          )}
          <p className="cert-note">{MATCH_DISCLAIMER}.</p>
          <p className="cert-footer" data-testid="certificate-footer">{CERT_FOOTER}.</p>
          <p className="cert-mock">◆ 모의 자료 · {MOCK_BANNER}</p>
        </section>,
        document.body,
      )}
    </>
  );
}
