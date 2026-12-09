'use client';
// 문서 한 건의 Solana 기록을 펼쳐 봄(live-demo 브랜치, DECISIONS D-LIVE-39, 사용자 요청 2026-12-09: "솔라나 익스플로러 같은 것으로 대조하는 것을 보여 주기").
// - 위: 이 브라우저가 만든 지문 ＝/≠ Solana 공개 장부에 남은 지문(64글자를 여덟 글자씩. 다른 묶음은 테두리 모양으로도 나타냄)
// - 아래: 펼칠 때 그 기록 계정을 Solana에서 다시 읽어(lib/ledger-proof.ts readProofAccount) 맡은 프로그램·자료 크기·읽은 장부 위치와
//   계정에 적힌 자료 그대로(16진수)를 보임. 지문이 적힌 32바이트에 테두리. Solana Explorer의 같은 계정과 똑같은 글자
// - 줄의 요약(지문 앞 4자…뒤 4자)은 그대로 두고, 펼친 곳에서만 지문 64글자를 모두 보임(견주려면 모든 글자가 보여야 해서, DECISIONS D-LIVE-39)
// - 판단 말 없음. 화면을 잠그지 않음(읽는 동안에도 접을 수 있음)
// - 이름표: proof-toggle, proof-panel(data-state), proof-hex, proof-mark, explorer-link
import { useEffect, useId, useState } from 'react';
import ChevronDown from '@neaticons/react/sharp-stroke/chevron-down';
import { SAS_PROGRAM_ADDRESS, fromHex } from '@ppr/core';
import { COPY, t } from '../lib/copy';
import { WEB_CONFIG } from '../lib/config';
import { webRpc } from '../lib/chain';
import { explorerUrl, shortAddr } from '../lib/format';
import { findBytes, hexGroups, hexRows, readProofAccount, type ProofAccount, type ProofRpc } from '../lib/ledger-proof';
import type { BundleRow } from '../lib/bundle-verify';
import { EqMark } from './ui/EqMark';

const P = COPY.receive.proof;
type Read = { kind: 'idle' } | { kind: 'reading' } | { kind: 'failed' } | { kind: 'done'; account: ProofAccount | null };

function Fingerprint({ label, hex, other }: { label: string; hex: string | null; other: string | null }) {
  const mine = hex ? hexGroups(hex) : [];
  const theirs = other ? hexGroups(other) : [];
  return (
    <div className="ck-fp">
      <span className="ck-fp-label">{label}</span>
      {hex
        ? <code className="ck-fp-hex mk-mono">{mine.map((g, i) => <span key={i} data-diff={theirs.length > 0 && theirs[i] !== g ? 'true' : undefined}>{g}</span>)}</code>
        : <span className="mk-sub">{P.none}</span>}
    </div>
  );
}

export function LedgerProof({ row, doc }: { row: BundleRow; doc: string }) {
  const [open, setOpen] = useState(false);
  const [read, setRead] = useState<Read>({ kind: 'idle' });
  const panelId = useId();
  const record = row.record;

  useEffect(() => {
    if (!open || !record) return;
    let live = true;
    setRead({ kind: 'reading' });
    readProofAccount(webRpc() as unknown as ProofRpc, record).then(
      (account) => { if (live) setRead({ kind: 'done', account }); },
      () => { if (live) setRead({ kind: 'failed' }); },
    );
    return () => { live = false; };
  }, [open, record]);

  const same = row.result === 'match';
  const account = read.kind === 'done' ? read.account : null;
  const at = account && row.recordedHash ? findBytes(account.bytes, fromHex(row.recordedHash)) : -1;
  const rows = account ? hexRows(account.bytes, at >= 0 ? { start: at, end: at + 32 } : null) : [];
  const explorer = record ? explorerUrl('address', record, WEB_CONFIG.addresses.cluster, WEB_CONFIG.rpcUrl) : null;

  return (
    <div className="ck-proof" data-open={open ? 'true' : 'false'}>
      <button type="button" className="ck-proof-toggle" data-testid="proof-toggle" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(!open)}>
        {open ? P.close : P.open}<ChevronDown size={15} aria-hidden="true" />
      </button>
      <div id={panelId}>
        {open && (
          <div className="ck-proof-panel" data-testid="proof-panel" data-state={read.kind}>
            <div className="ck-proof-fps">
              <Fingerprint label={P.mine} hex={row.computedHash} other={row.recordedHash} />
              <span className="ck-proof-eq"><EqMark same={row.recordedHash ? same : null} /><span>{!row.recordedHash ? P.none : same ? P.same : P.diff}</span></span>
              <Fingerprint label={P.chain} hex={row.recordedHash} other={row.computedHash} />
            </div>
            {record && explorer && (
              <div className="ck-proof-chain">
                <dl className="ck-facts">
                  <div><dt>{P.account}</dt><dd><span className="mk-mono" title={record}>{shortAddr(record)}</span></dd></div>
                  {account && (
                    <>
                      <div><dt>{P.owner}</dt><dd>{account.owner === SAS_PROGRAM_ADDRESS ? COPY.receive.trace.sas : <span className="mk-mono" title={account.owner}>{shortAddr(account.owner)}</span>}</dd></div>
                      <div><dt>{P.size}</dt><dd className="num">{t(P.sizeValue, { bytes: account.bytes.length })}</dd></div>
                      <div><dt>{P.slot}</dt><dd className="num">{account.slot.toLocaleString('ko-KR')}</dd></div>
                    </>
                  )}
                </dl>
                {read.kind === 'reading' && <p className="ck-wait-line" role="status"><span className="ck-wait" aria-hidden="true" />{P.reading}</p>}
                {(read.kind === 'failed' || (read.kind === 'done' && !account)) && <p className="error-line" role="alert">{P.readFailed}</p>}
                {account && (
                  <figure className="ck-hex">
                    <figcaption>{P.rawTitle}</figcaption>
                    <div className="ck-hex-scroll" data-testid="proof-hex" tabIndex={0} role="group" aria-label={P.rawTitle}>
                      {rows.map((r) => (
                        <div key={r.offset} className="ck-hex-row mk-mono">
                          <span className="ck-hex-off">{r.offset.toString(16).padStart(4, '0')}</span>
                          {r.cells.map((c, i) => <span key={i} data-testid={c.mark ? 'proof-mark' : undefined} data-mark={c.mark ? 'true' : undefined}>{c.hex}</span>)}
                        </div>
                      ))}
                    </div>
                    <p className="ck-small">{at >= 0 ? P.rawNote : P.rawNoMark}</p>
                  </figure>
                )}
                <a href={explorer} target="_blank" rel="noopener noreferrer" className="mk-line-btn ck-proof-link" data-testid="explorer-link" aria-label={t(P.explorerAria, { doc })}>
                  {P.explorer} <span aria-hidden="true">↗</span>
                </a>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
