'use client';
// 한눈에 비교하기(2판 S2, 캔버스 Shortlist, 설계서 6.2·6.3). 비교함(이 탭)에 담은 2~3곳을 담은 차례로 나란히 놓음. 사실만, 어느 쪽이 나은지 정하지 않음.
// - 줄: 지역, 기록한 날(첫 문서), 올린 문서(이번 달), 최근 올림, 필수 문서(N개 중 M개 + 문서마다 표시), 문서별로 올린 횟수, 문서 올린 기록(달 칸),
//   마지막으로 올린 문서. 빈 자리는 "한 곳 더 담을 수 있어요"(둘러보기로).
// - 캔버스의 "원본 받기"·"연락 요청" 줄은 S3(연락·꾸러미 서버) 뒤에 더함(DECISIONS D-S2-7)
// - "노선 색" 테마(D-LIVE-24): 칸 머리에 자산 종류의 노선 색 표시, 문서 올린 기록은 노선 위의 역(둘러보기와 같은 모양),
//   연락 전에 볼 서류 세 줄(D-LIVE-7의 판단 재료: 서류 유무와 날짜만), 칸 아래 "자세히 보기"
// - 와이어플로우 "증권사 4"(D-LIVE-29): 줄은 지역·기록한 날·최근 12달(점 열두 개)·필수 문서(점)·연락 전에 볼 서류 셋·"자세히 보기"만.
//   칸 머리는 종류 표시·"빼기"·이름. 올린 문서 수·최근 올림·문서별 횟수·마지막 문서 줄과 범례·저장 단추·"둘러보기로"는 뺌(자산 상세에 있음)
// - 승인된 증권사만(설계서 6.2). 그 밖은 안내 한 줄과 둘러보기 링크. 이름표 compare-table, compare-col(data-asset)
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import Plus from '@neaticons/react/sharp-stroke/plus';
import { COPY, t } from '../../lib/copy';
import { fetchMarket, type MarketEntry } from '../../lib/assets';
import { TRAY_MAX, clearTray, removeFromTray, useTray } from '../../lib/compare-tray';
import { actionsFor, categoryLabel, type MarketCard } from '../../lib/market-view';
import { toAssetDetail, type AssetDetailView } from '../../lib/asset-view';
import { LineBadge } from '../../components/market/LineMark';
import { lineStyle } from '../../lib/category-line';
import { factLines } from '../../lib/fact-lines';
import { lineStripOf } from '../../lib/line-strip';
import { mockHistoryFor } from '../../lib/mock-history';
import { useAccount } from '../../components/AccountProvider';

export default function ComparePage() {
  const { ready, account } = useAccount();
  const tray = useTray();
  const [entries, setEntries] = useState<MarketEntry[] | null>(null);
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
              <Table cols={cols} />
            </>
          )}
    </div>
  );
}

function Table({ cols }: { cols: AssetDetailView[] }) {
  const m = COPY.market;
  const empty = TRAY_MAX - cols.length;
  const cards = cols.map((c) => c.card);
  const F = m.facts;
  const facts = useMemo(() => new Map(cards.map((c) => [c.asset, factLines(c.category, c.docTimes, mockHistoryFor(c.name, c.now))])), [cards]);
  const lines = useMemo(() => new Map(cards.map((c) => [c.asset, lineStripOf(c)])), [cards]);
  const anyMock = [...facts.values()].some((f) => f.mock) || [...lines.values()].some((l) => l.mock);
  const row = (label: string, cell: (v: AssetDetailView, c: MarketCard) => ReactNode) => (
    <tr>
      <th scope="row">{label}</th>
      {cols.map((v) => <td key={v.card.asset} style={lineStyle(v.card.category)}>{cell(v, v.card)}</td>)}
      {Array.from({ length: empty }, (_, i) => <td key={`e${i}`} />)}
    </tr>
  );
  const fact = (label: string, pick: 'earns' | 'rights' | 'owner') => row(label, (_, c) => {
    const f = facts.get(c.asset)!;
    return <span className="num" data-has={f[pick].has ? 'true' : 'false'}>{f[pick].text}</span>;
  });
  return (
    <>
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
                    <span className="cmp-kicker">
                      <LineBadge category={c.category} />
                      <span>{categoryLabel(c.category)}</span>
                      <button type="button" className="mk-remove" aria-label={t(m.compareRemoveAria, { name: c.name })} onClick={() => removeFromTray(c.asset)}>
                        {m.cmpRemove}
                      </button>
                    </span>
                    <Link href={`/asset/${c.asset}`} className="mk-cmp-name" data-user-text="">{c.name}</Link>
                  </div>
                </th>
              ))}
              {Array.from({ length: empty }, (_, i) => (
                <td key={`e${i}`}>
                  <Link href="/" className="cmp-slot"><Plus size={16} aria-hidden="true" />{m.cmpSlot}</Link>
                </td>
              ))}
            </tr>
          </thead>
          <tbody>
            {row(m.cmpRowRegion, (_, c) => <span data-user-text="">{c.region}</span>)}
            {row(m.cmpRowDays, (_, c) => <span className="num">{t(m.cmpDays, { days: c.days.toLocaleString('ko-KR') })}</span>)}
            {row(m.cmpRowMonths, (_, c) => {
              const l = lines.get(c.asset)!;
              return (
                <>
                  <span className="cmp-dots" aria-hidden="true">
                    {l.cells.map((x) => <i key={`${x.y}-${x.m}`} className="bw-st" data-on={x.on ? 'true' : 'false'} title={t(x.mock ? m.browse.stationMock : x.on ? m.browse.stationOn : m.browse.stationOff, { month: x.m })} />)}
                  </span>
                  <span className="num mk-sub">{t(m.cmpMonthsOf, { months: l.cells.length, on: l.on })}</span>
                </>
              );
            })}
            {row(m.cmpRowReq, (v, c) => (
              <>
                <span className="cmp-dots" aria-hidden="true">
                  {v.required.map((r) => <i key={r.docType} className="bw-st" data-on={r.has ? 'true' : 'false'} title={`${r.label} · ${r.has ? m.reqOn : m.reqOff}`} />)}
                </span>
                <span className="num mk-sub">{t(m.reqCount, { total: c.reqTotal, done: c.reqDone })}</span>
                <span className="visually-hidden">{v.required.map((r) => `${r.label} ${r.has ? m.reqOn : m.reqOff}`).join(', ')}</span>
              </>
            ))}
            {fact(F.earnsLabel, 'earns')}
            {fact(F.rightsLabel, 'rights')}
            {fact(F.ownerLabel, 'owner')}
            <tr className="cmp-foot">
              <td />
              {cards.map((c) => (
                <td key={c.asset}><Link href={`/asset/${c.asset}`} className="mk-main-btn cmp-open">{m.browse.detail}</Link></td>
              ))}
              {Array.from({ length: empty }, (_, i) => <td key={`e${i}`} />)}
            </tr>
          </tbody>
        </table>
      </div>
      {anyMock && (
        <p className="mk-list-note" data-testid="compare-mock-note">
          <span className="mk-mock-mark" data-testid="mock-mark">{m.interest.mockTag}</span>
          {m.browse.mockFoot}
        </p>
      )}
    </>
  );
}
