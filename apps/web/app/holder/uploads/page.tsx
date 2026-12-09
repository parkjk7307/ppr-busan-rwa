'use client';
// 올린 문서(2판 M1, 캔버스 Upload-List). HolderShell 안. 모든 자산의 기록을 새것부터(시각 순만, 기록 많은 순 없음).
// - 줄: 문서 · 기간 / 자산 이름 / 지문 / 한국 시각 · 기록번호 / Solana에서 확인 ↗(우리 서비스 밖, 새 창). 고쳐 올린 기록은 "고쳐 올림 n".
// - 위쪽 칩으로 자산마다 거르기(전체 + 자산마다). 원본 줄에는 "고쳐 올리기"(문서 올리기 ?fix=<기록>, 정정은 한 기록에 3건까지).
// - 배치는 와이어플로우 "고객사 올린 문서"(D-LIVE-28): 머리 오른쪽에 자산 고르기(select)와 "문서 올리기", 표(문서·기간·지문·공개 장부에 남은 때·단추), 아래에 "N건 보임 · 모두 M건".
//   와이어플로우의 "꾸러미 사본 받기"는 만들지 않음(꾸러미는 올릴 때 이 기기에 저장한 것뿐이라 다시 만들 수 없음). 그 자리에 "Solana에서 확인"
// - 이름표: upload-list, upload-row(data-record, data-doc, data-correction), upload-filter(data-asset), upload-row-solana, upload-row-fix
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { COPY, t } from '../../../lib/copy';
import { WEB_CONFIG } from '../../../lib/config';
import { loadHolderAssets, uploadRows, type HolderAsset } from '../../../lib/holder';
import { HolderShell, type HolderCtx } from '../../../components/holder/HolderShell';
import { buttonClass } from '../../../components/ui/Button';
import { LineBadge } from '../../../components/market/LineMark';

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

  const categoryOf = useMemo(() => new Map((assets ?? []).map((a) => [a.result.asset, a.result.assetType])), [assets]);
  const total = useMemo(() => uploadRows(assets ?? []).length, [assets]);

  return (
    <>
      <div className="hv-head">
        <div>
          <h1>{COPY.holder.listTitle}</h1>
          <p className="hv-lead">{COPY.holder.listLead}</p>
        </div>
        <div className="hv-actions">
          {assets && assets.length > 1 && (
            <select className="hv-input ul-filter" data-testid="upload-filter" aria-label={COPY.holder.filterLabel} value={filter} onChange={(e) => setFilter(e.target.value)}>
              <option value="all">{COPY.holder.filterAll}</option>
              {assets.map((a) => <option key={a.result.asset} value={a.result.asset}>{a.name}</option>)}
            </select>
          )}
          <Link href="/holder/upload" className={buttonClass('primary')}>{COPY.holder.uploadCta}</Link>
        </div>
      </div>
      {failed && <p className="error-line" role="alert">{COPY.holder.loadFailed}</p>}
      {!assets && !failed && <p className="muted-line" role="status">{COPY.common.loading}</p>}
      {assets && (
        <section className="hv-panel ul-card" data-testid="upload-list">
          {rows.length === 0 ? <p className="hv-sub">{COPY.holder.listEmpty}</p> : (
            <>
              <div className="ul-row ul-head" aria-hidden="true">
                <span />
                <span>{COPY.holder.listColDoc}</span>
                <span>{COPY.holder.listColPeriod}</span>
                <span>{COPY.holder.listColFp}</span>
                <span>{COPY.holder.listColTime}</span>
                <span />
              </div>
              <ul className="ul-rows">
                {rows.map((r) => (
                  <li key={r.record} className="ul-row" data-testid="upload-row" data-record={r.record} data-doc={r.docType} data-correction={r.correction}>
                    <LineBadge category={categoryOf.get(r.asset) ?? 10} />
                    <span className="ul-doc">
                      <strong data-user-text="">{r.doc}</strong>
                      {r.correction > 0 && <span className="hv-badge">{t(COPY.holder.fixBadge, { n: r.correction })}</span>}
                      {filter === 'all' && assets.length > 1 && <span className="hv-sub" data-user-text="">{r.assetName}</span>}
                    </span>
                    <span className="hv-sub hv-num" data-label={COPY.holder.listColPeriod}>{r.period}</span>
                    <span className="hv-mono hv-sub" title={r.record} data-label={COPY.holder.listColFp}>{r.fp}</span>
                    <span className="hv-num" data-label={COPY.holder.listColTime}>{r.time}</span>
                    <span className="ul-acts">
                      <a className={buttonClass('line', 'sm')} href={r.explorer} target="_blank" rel="noopener noreferrer" data-testid="upload-row-solana"
                        aria-label={t(COPY.holder.solanaAria, { doc: r.doc })}>{COPY.holder.solana} <span aria-hidden="true">↗</span></a>
                      {r.correction === 0 && (
                        <Link href={`/holder/upload?fix=${r.record}`} className={buttonClass('line', 'sm')} data-testid="upload-row-fix"
                          aria-label={t(COPY.holder.fixAria, { doc: r.doc, seq: r.seq + 1 })}>{COPY.holder.fixAction}</Link>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      )}
      {assets && rows.length > 0 && (
        <p className="hv-sub hv-num ul-foot">
          {t(COPY.holder.listShown, { shown: rows.length, total })}
          {' · '}<strong>{COPY.holder.solanaStrong}</strong>{COPY.holder.solanaNote} {local ? COPY.holder.solanaLocal : COPY.holder.solanaDevnet}
        </p>
      )}
    </>
  );
}
