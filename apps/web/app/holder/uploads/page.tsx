'use client';
// 올린 문서(2판 M1, 캔버스 Upload-List). HolderShell 안. 모든 자산의 기록을 새것부터(시각 순만, 기록 많은 순 없음).
// - 줄: 문서 · 기간 / 자산 이름 / 지문 / 한국 시각 · 기록번호 / Solana에서 확인 ↗(우리 서비스 밖, 새 창). 고쳐 올린 기록은 "고쳐 올림 n".
// - 위쪽 칩으로 자산마다 거르기(전체 + 자산마다). 원본 줄에는 "고쳐 올리기"(문서 올리기 ?fix=<기록>, 정정은 한 기록에 3건까지).
// - 이름표: upload-list, upload-row(data-record, data-doc, data-correction), upload-filter(data-asset), upload-row-solana, upload-row-fix
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { COPY, t } from '../../../lib/copy';
import { WEB_CONFIG } from '../../../lib/config';
import { loadHolderAssets, uploadRows, type HolderAsset } from '../../../lib/holder';
import { HolderShell, type HolderCtx } from '../../../components/holder/HolderShell';
import { buttonClass } from '../../../components/ui/Button';

export default function UploadsPage() {
  return <HolderShell current="uploads">{(ctx) => <Uploads ctx={ctx} />}</HolderShell>;
}

function Uploads({ ctx }: { ctx: HolderCtx }) {
  const [assets, setAssets] = useState<HolderAsset[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [filter, setFilter] = useState<string>('all');
  useEffect(() => {
    let live = true;
    loadHolderAssets(ctx.signer.address).then((a) => { if (live) setAssets(a); }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [ctx.signer.address]);
  const rows = useMemo(() => uploadRows(assets ?? []).filter((r) => filter === 'all' || r.asset === filter), [assets, filter]);
  const local = WEB_CONFIG.addresses.cluster !== 'devnet';

  return (
    <>
      <div className="hv-head">
        <div>
          <h1>{COPY.holder.listTitle}</h1>
          <p className="hv-lead">{COPY.holder.listLead}</p>
        </div>
        <Link href="/holder/upload" className={buttonClass('primary')}>{COPY.holder.uploadCta}</Link>
      </div>
      <div className="hv-note">
        <span><strong>{COPY.holder.solanaStrong}</strong>{COPY.holder.solanaNote} {local ? COPY.holder.solanaLocal : COPY.holder.solanaDevnet}</span>
      </div>
      {failed && <p className="error-line" role="alert">{COPY.holder.loadFailed}</p>}
      {!assets && !failed && <p className="muted-line" role="status">{COPY.common.loading}</p>}
      {assets && assets.length > 1 && (
        <div className="hv-chips" role="group" aria-label={COPY.holder.filterLabel}>
          <button type="button" className="hv-chip" aria-pressed={filter === 'all'} data-testid="upload-filter" data-asset="all" onClick={() => setFilter('all')}>{COPY.holder.filterAll}</button>
          {assets.map((a) => (
            <button key={a.result.asset} type="button" className="hv-chip" aria-pressed={filter === a.result.asset} data-testid="upload-filter" data-asset={a.result.asset}
              onClick={() => setFilter(a.result.asset)}><span data-user-text="">{a.name}</span></button>
          ))}
        </div>
      )}
      {assets && (
        <section className="hv-panel" data-testid="upload-list">
          {rows.length === 0 ? <p className="hv-sub">{COPY.holder.listEmpty}</p> : (
            <ul className="hv-list">
              {rows.map((r) => (
                <li key={r.record} data-testid="upload-row" data-record={r.record} data-doc={r.docType} data-correction={r.correction}>
                  <span className="hv-list-main">
                    <span className="hv-list-doc">
                      <span data-user-text="">{r.doc}</span>
                      {r.period && <span>{` · ${r.period}`}</span>}
                      {r.correction > 0 && <span className="hv-badge">{t(COPY.holder.fixBadge, { n: r.correction })}</span>}
                    </span>
                    <span className="hv-sub" data-user-text="">{r.assetName}</span>
                    <span className="hv-sub">
                      <span className="hv-mono">{t(COPY.holder.listFp, { fp: r.fp })}</span>
                      {' · '}<span className="hv-num">{r.time}</span>
                      {' · '}<span className="hv-mono" title={r.record}>{t(COPY.market.code, { code: r.short })}</span>
                    </span>
                  </span>
                  <span className="hv-actions">
                    {r.correction === 0 && (
                      <Link href={`/holder/upload?fix=${r.record}`} className={buttonClass('quiet', 'sm')} data-testid="upload-row-fix"
                        aria-label={t(COPY.holder.fixAria, { doc: r.doc, seq: r.seq + 1 })}>{COPY.holder.fixAction}</Link>
                    )}
                    <a className="hv-sol" href={r.explorer} target="_blank" rel="noopener noreferrer" data-testid="upload-row-solana"
                      aria-label={t(COPY.holder.solanaAria, { doc: r.doc })}>{COPY.holder.solana} <span aria-hidden="true">↗</span></a>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </>
  );
}
