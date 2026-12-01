"use client";
// 7-1번 탭 9.2절 components/Addr: 앞 4자와 뒤 4자로 줄이기, 누르면 전체 복사, 옆의 단추로 체인 탐색기 (4번 탭 3.4절)
import { useState } from "react";
import { explorerAddress, explorerTx } from "@/lib/config";
import { shorten } from "@/lib/format";
import { Check, ExplorerLabel, Ico } from "./Icon";

export function Addr({ value, kind = "address", explorer = true, testId, explorerTestId }: {
  value: string;
  /** address: 주소(탐색기의 주소 쪽), tx: 거래 번호, hash: 해시(탐색기 없음) */
  kind?: "address" | "tx" | "hash";
  explorer?: boolean;
  testId?: string;
  explorerTestId?: string;
}) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch { /* 복사를 막은 브라우저 */ }
  };
  const href = kind === "tx" ? explorerTx(value) : explorerAddress(value);
  return (
    <span className="addr" data-testid={testId} data-full={value}>
      <button type="button" className="addr-copy" onClick={copy} title={`${value} (누르면 전체 복사)`}>
        <code>{shorten(value)}</code>
      </button>
      {copied && <span className="addr-copied" role="status"><Ico icon={Check} />복사함</span>}
      {explorer && kind !== "hash" && (
        <a className="addr-explorer" href={href} target="_blank" rel="noreferrer" data-testid={explorerTestId} title="체인 탐색기에서 열기">
          <ExplorerLabel />
        </a>
      )}
    </span>
  );
}
