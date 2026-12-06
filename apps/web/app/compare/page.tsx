'use client';
// 한눈에 비교하기(2판 S2, 캔버스 Shortlist, 설계서 6.2·6.3). 비교함(이 탭)에 담은 2~3곳을 담은 차례로 나란히 놓음. 사실만, 어느 쪽이 나은지 정하지 않음.
// - 줄: 지역, 기록한 날(첫 문서), 올린 문서(이번 달), 최근 올림, 필수 문서(N개 중 M개 + 문서마다 표시), 문서별로 올린 횟수, 문서 올린 기록(달 칸),
//   마지막으로 올린 문서. 빈 자리는 "한 곳 더 담을 수 있어요"(둘러보기로).
// - 캔버스의 "원본 받기"·"연락 요청" 줄은 S3(연락·꾸러미 서버) 뒤에 더함(DECISIONS D-S2-7)
// - 승인된 증권사만(설계서 6.2). 그 밖은 안내 한 줄과 둘러보기 링크. 이름표 compare-table, compare-col(data-asset)
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import CheckIcon from '@neaticons/react/sharp-stroke/check';
import Close from '@neaticons/react/sharp-stroke/close';
import Plus from '@neaticons/react/sharp-stroke/plus';
import ChevronLeft from '@neaticons/react/sharp-stroke/chevron-left';
import { formatKst } from '@ppr/core';
import { COPY, t } from '../../lib/copy';
import { fetchMarket, type MarketEntry } from '../../lib/assets';
import { TRAY_MAX, clearTray, removeFromTray, useTray } from '../../lib/compare-tray';
import { actionsFor, agoText, categoryLabel, docLabel, stripHint, stripLabel, toCard, type MarketCard } from '../../lib/market-view';
import { toAssetDetail, type AssetDetailView } from '../../lib/asset-view';
import { MonthBars } from '../../components/market/MonthBars';
import { SaveButton } from '../../components/market/CardActions';
import { useAccount } from '../../components/AccountProvider';

const kstDate = (unix: number) => formatKst(unix).slice(0, 10);

export default function ComparePage() {
  const { ready, account } = useAccount();
  const tray = useTray();
  const [entries, setEntries] = useState<MarketEntry[] | null>(null);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    fetchMarket().then((e) => { if (alive) setEntries(e); }, () => { if (alive) setEntries([]); });
    return () => { alive = false; };
  }, []);
  const firm = actionsFor(account).includes('compare');
  const cols = useMemo(() => {
    if (!entries) return [];
    return tray.map((a) => entries.find((e) => e.result.asset === a)).filter((e): e is MarketEntry => !!e)
      .map((e) => toAssetDetail(e.result, e.meta, account));
  }, [entries, tray, account]);
  const m = COPY.market;

  return (
    <div className="market-page mk-compare">
      <nav aria-label={m.crumbLabel}>
        <Link href="/" className="mk-back"><ChevronLeft size={16} aria-hidden="true" />{m.cmpBack}</Link>
      </nav>
      <div className="mk-cmp-head">
        <div className="mk-cmp-head-text">
          <h1>{m.cmpTitle} <span className="num mk-h1-sub">{t(m.cmpCount, { count: cols.length })}</span></h1>
          <p>{m.cmpLead}</p>
        </div>
        {firm && (
          <div className="mk-cmp-head-acts">
            <button type="button" className="mk-line-btn" onClick={clearTray} disabled={tray.length === 0}>{m.cmpClear}</button>
            <Link href="/" className="mk-dark-btn">{m.cmpMore}</Link>
          </div>
        )}
      </div>

      {!ready || !entries ? <p className="muted-line" role="status">{COPY.common.loading}</p>
        : !firm ? <p className="mk-anon">{m.cmpFirmOnly} <Link href="/">{m.cmpBack}</Link></p>
          : cols.length === 0 ? (
            <div className="mk-empty">
              <p className="mk-empty-title">{m.cmpEmpty}</p>
              <p className="mk-sub">{m.cmpEmptyLead}</p>
              <Link href="/" className="mk-dark-btn">{m.cmpMore}</Link>
            </div>
          ) : (
            <>
              {note && <p className="mk-note" role="status">{note}</p>}
              <div className="mk-legend">
                <span><span className="mk-bar mk-bar-on mk-lg" aria-hidden="true" />{m.cmpLegendOn}</span>
                <span><span className="mk-bar mk-bar-off mk-lg" aria-hidden="true" />{m.cmpLegendOff}</span>
                <span><span className="mk-mark mk-mark-on" aria-hidden="true"><CheckIcon size={9} strokeWidth={3} /></span>{m.cmpLegendReqOn}</span>
                <span><span className="mk-mark mk-mark-off" aria-hidden="true" />{m.cmpLegendReqOff}</span>
              </div>
              <Table cols={cols} onNote={setNote} />
              <p className="mk-list-note">{m.cmpNote}</p>
            </>
          )}
    </div>
  );
}

function Table({ cols, onNote }: { cols: AssetDetailView[]; onNote(t: string): void }) {
  const m = COPY.market;
  const empty = TRAY_MAX - cols.length;
  const cards = cols.map((c) => c.card);
  const row = (label: string, cell: (v: AssetDetailView, c: MarketCard) => ReactNode) => (
    <tr>
      <th scope="row">{label}</th>
      {cols.map((v) => <td key={v.card.asset}>{cell(v, v.card)}</td>)}
      {Array.from({ length: empty }, (_, i) => <td key={`e${i}`} />)}
    </tr>
  );
  return (
    <div className="mk-panel mk-cmp-scroll">
      <table className="mk-cmp-table" data-testid="compare-table">
        <caption className="visually-hidden">{t(m.cmpCaption, { count: cols.length })}</caption>
        <colgroup><col className="mk-cmp-rowhead" />{Array.from({ length: TRAY_MAX }, (_, i) => <col key={i} />)}</colgroup>
        <thead>
          <tr>
            <td className="mk-cmp-corner" />
            {cards.map((c) => (
              <th key={c.asset} scope="col" data-testid="compare-col" data-asset={c.asset}>
                <div className="mk-cmp-colhead">
                  <span className="mk-pill" title={c.asset}><i aria-hidden="true" /><span className="mk-mono">{t(m.code, { code: c.short })}</span></span>
                  <span className="mk-cat">{categoryLabel(c.category)}</span>
                  <Link href={`/asset/${c.asset}`} className="mk-cmp-name" data-user-text="">{c.name}</Link>
                  <span className="mk-sub" data-user-text="">{c.holderName ?? m.holderUnknown}</span>
                  <span className="mk-cmp-acts">
                    <SaveButton asset={c.asset} name={c.name} onNote={onNote} />
                    <button type="button" className="mk-remove" aria-label={t(m.compareRemoveAria, { name: c.name })} onClick={() => removeFromTray(c.asset)}>
                      <Close size={12} aria-hidden="true" />{m.cmpRemove}
                    </button>
                  </span>
                </div>
              </th>
            ))}
            {Array.from({ length: empty }, (_, i) => (
              <td key={`e${i}`}>
                <Link href="/" className="mk-cmp-slot"><Plus size={20} aria-hidden="true" />{m.cmpSlot}</Link>
              </td>
            ))}
          </tr>
        </thead>
        <tbody>
          {row(m.cmpRowRegion, (_, c) => <span data-user-text="">{c.region}</span>)}
          {row(m.cmpRowDays, (v, c) => (
            <span className="num">
              <strong>{t(m.cmpDays, { days: c.days.toLocaleString('ko-KR') })}</strong>
              {v.records.length > 0 && <><br /><span className="mk-sub">{t(m.cmpFirst, { date: kstDate(v.records.at(-1)!.createdAt) })}</span></>}
            </span>
          ))}
          {row(m.cmpRowTotal, (_, c) => (
            <span className="num"><strong>{t(m.cmpTotal, { count: c.total })}</strong><br /><span className="mk-sub">{t(m.cmpMonth, { count: c.thisMonth })}</span></span>
          ))}
          {row(m.cmpRowLatest, (_, c) => (c.lastAt === null ? m.factLatestNone : (
            <span className="num">{agoText(c.lastAt, c.now)}<br /><span className="mk-sub">{formatKst(c.lastAt)}</span></span>
          )))}
          {row(m.cmpRowReq, (v, c) => (
            <>
              <p className="num mk-strong mk-cmp-reqline">{t(m.reqCount, { total: c.reqTotal, done: c.reqDone })}</p>
              <ul className="mk-cmp-lines">
                {v.required.map((r) => (
                  <li key={r.docType} className="mk-cmp-mk">
                    {r.has
                      ? <span className="mk-mark mk-mark-on" aria-hidden="true"><CheckIcon size={9} strokeWidth={3} /></span>
                      : <span className="mk-mark mk-mark-off" aria-hidden="true" />}
                    {r.label}
                    <span className="visually-hidden">{r.has ? m.reqOn : m.reqOff}</span>
                  </li>
                ))}
              </ul>
            </>
          ))}
          {row(m.cmpRowPerDoc, (v) => (
            <ul className="mk-cmp-lines num">
              {v.docRows.map((d) => <li key={d.docType}>{t(m.cmpPerDoc, { doc: d.label, count: d.count })}</li>)}
            </ul>
          ))}
          {row(m.cmpRowStrip, (_, c) => (
            <>
              <p className="mk-sub mk-cmp-stripsub">{t(m.cmpStripSub, { months: c.strip.cells.length })}</p>
              <MonthBars strip={c.strip} label={stripLabel(c.strip)} />
              <p className="num mk-cmp-hint">{stripHint(c.strip)}</p>
            </>
          ))}
          {row(m.cmpRowLast, (v) => (v.records.length === 0 ? m.factLatestNone : (
            <span className="num">{docLabel(v.records[0]!.docType)}<br /><span className="mk-sub">{formatKst(v.records[0]!.createdAt)}</span></span>
          )))}
        </tbody>
      </table>
    </div>
  );
}
