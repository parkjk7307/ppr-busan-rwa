'use client';
// 문서별로 맞춰 본 결과의 줄(2판 M2, 캔버스 Receive·Verify의 .row). 받은 꾸러미와 공개 대조가 같이 씀.
// - 줄마다 ＝/≠ 표시(EqMark: 채운 원 + ＝ / 테두리 원 + ≠, 색만으로 나타내지 않음) + 문서 · 기간 + 상태 글 + 지문(앞 4자…뒤 4자) + Solana에서 확인 ↗.
// - 판단 말 없이 사실만. 다름·공개 장부에 없음은 같은 중립 표시(≠)와 글.
// - 줄마다 "Solana 기록 펼쳐 보기"(components/LedgerProof, D-LIVE-39): 만든 지문과 장부의 지문, 기록 계정에 적힌 자료 그대로
// - 이름표: check-row(data-result, data-record), explorer-link
import { formatKst } from '@ppr/core';
import { COPY, t } from '../lib/copy';
import { WEB_CONFIG } from '../lib/config';
import { explorerUrl, shortAddr } from '../lib/format';
import { periodText, rowDocName, shortFp } from '../lib/check-view';
import type { BundleRow } from '../lib/bundle-verify';
import { EqMark } from './ui/EqMark';
import { LedgerProof } from './LedgerProof';
import { fill } from './ui/fill';

export type LabelMap = Record<string, Record<number, string>>;

export function CheckRows({ rows, labels, variant }: { rows: BundleRow[]; labels: LabelMap; variant: 'receive' | 'check' }) {
  const env = { cluster: WEB_CONFIG.addresses.cluster, rpcUrl: WEB_CONFIG.rpcUrl };
  return (
    <ol className="ck-rows">
      {rows.map((r, i) => {
        const doc = rowDocName(r.docType, labels[r.asset]);
        const same = r.result === 'match';
        const state = variant === 'check'
          ? (same && r.record && r.createdAt !== null ? fill(t(COPY.check.rowSame, { time: formatKst(r.createdAt) }), { code: <span className="mk-mono">{shortAddr(r.record)}</span> })
            : r.result === 'mismatch' ? COPY.check.rowDiff : COPY.check.rowMissing)
          : (same ? COPY.receive.same : r.result === 'mismatch' ? COPY.receive.diff : COPY.receive.missing)
            + (r.createdAt !== null ? ` · ${t(COPY.receive.recordedAt, { time: formatKst(r.createdAt) })}` : '');
        const notes = [
          ...(r.correction > 0 ? [COPY.receive.fixedCopy] : []),
          ...(r.corrected ? [COPY.receive.laterFix] : []),
        ];
        const link = r.record && (
          <a
            href={explorerUrl('address', r.record, env.cluster, env.rpcUrl)} target="_blank" rel="noopener noreferrer" className="mk-sol"
            data-testid="explorer-link" aria-label={t(COPY.market.solanaAria, { doc, seq: r.seq + 1 })}
          >
            {COPY.market.solana} <span aria-hidden="true">↗</span>
          </a>
        );
        const key = `${r.asset}:${r.docType}:${r.seq}:${r.correction}:${i}`;
        if (variant === 'receive') {
          // 받은 꾸러미(와이어플로우 "증권사 6", D-LIVE-29): 표의 한 줄. 문서 · 기간 · 지문 · 공개 장부에 남은 때 · Solana 링크 · 결과 글
          return (
            <li key={key} className="ck-row ck-trow" data-testid="check-row" data-result={r.result} data-record={r.record ?? ''}>
              <EqMark same={same} />
              <span className="ck-row-title">
                <span data-user-text="">{doc}</span>
                {notes.length > 0 && <span className="ck-row-sub">{notes.join(' · ')}</span>}
              </span>
              <span className="mk-sub num">{periodText(r.period)}</span>
              <span className="mk-mono mk-sub" title={r.computedHash}>{t(COPY.receive.fp, { fp: shortFp(r.computedHash) })}</span>
              <span className="mk-sub num">{r.createdAt !== null ? t(COPY.receive.recordedAt, { time: formatKst(r.createdAt) }) : COPY.receive.missing}</span>
              <span className="ck-trow-link">{link}</span>
              <span className="ck-pill" data-same={same ? 'true' : 'false'}>{same ? COPY.receive.same : r.result === 'mismatch' ? COPY.receive.diff : COPY.receive.missing}</span>
              {r.result !== 'match' && <span className="ck-row-help">{r.result === 'mismatch' ? COPY.receive.diffHelp : COPY.receive.missingHelp}</span>}
              <LedgerProof row={r} doc={doc} />
            </li>
          );
        }
        return (
          <li key={key} className="ck-row" data-testid="check-row" data-result={r.result} data-record={r.record ?? ''}>
            <EqMark same={same} />
            <div className="ck-row-main">
              <span className="ck-row-title">
                <span data-user-text="">{doc}</span> <span className="ck-row-period">· {periodText(r.period)}</span>
              </span>
              <span className="num ck-row-sub">{state}</span>
              <span className="ck-row-sub" data-user-text="">{r.fileName}</span>
              {notes.length > 0 && <span className="ck-row-sub">{notes.join(' · ')}</span>}
            </div>
            <span className="mk-mono ck-row-fp" title={r.computedHash}>{t(COPY.receive.fp, { fp: shortFp(r.computedHash) })}</span>
            {link}
            <LedgerProof row={r} doc={doc} />
          </li>
        );
      })}
    </ol>
  );
}

/** "Solana에서 확인 ↗"이 무엇인지(우리 밖의 공개 기록 화면, 시연은 devnet) */
export function SolanaNote() {
  return (
    <p className="ck-small">
      <strong>{COPY.receive.solanaStrong}</strong>{COPY.receive.solanaNote}{' '}
      {WEB_CONFIG.addresses.cluster === 'devnet' ? COPY.market.ledgerDevnet : COPY.market.ledgerLocal}
    </p>
  );
}
