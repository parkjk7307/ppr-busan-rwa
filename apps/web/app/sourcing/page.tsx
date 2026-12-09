'use client';
// 내 소싱(2판 S3, 캔버스 Sourcing, 설계서 6.3): 저장함 / 연락 중 / 지난 업체. 승인된 증권사만.
// - 저장함: 줄마다 새 문서 N건(자산 화면을 마지막으로 본 뒤)·마지막 올림·새 문서 알림 받기 스위치, 비교하려고 고르기(비교함, 2~3곳), 연락 요청하기·제외하기
// - 연락 중: 보냈어요 → 받아 줬어요 → 꾸러미 받았어요(글자 + 칸 모양), 수락 뒤 보유자의 연락 방법, "받은 꾸러미 열기"
// - 지난 업체: 제외한 자산 + 나만 보는 메모(고객사에게 알리지 않음, 다른 사람도 못 봄), 다시 보기(저장함으로)
// - 자료: 서버 줄(GET /api/sourcing) + 둘러보기 카드(lib/assets.ts) + 보낸 연락 요청(GET /api/contact-requests?role=viewer)
// - "노선 색" 테마(D-LIVE-24): 줄 머리에 자산 종류의 노선 색 표시, 연락 중은 세 역(보냈어요 → 받아 줬어요 → 꾸러미 받았어요)을 노선 위에 그림
//   (채운 역 = 지남, 빈 역 = 아직. 역마다 글과 시각을 함께 적음), 탭은 밑줄 탭 모양
// - 와이어플로우 "증권사 5"·"내 소싱 저장함"(D-LIVE-29): 저장함은 표 한 장(고르기·자산·최근 12달 점·새 문서·마지막 올림·알림·단추) + 아래 먹색 고른 곳 띠,
//   연락 중은 왼쪽 자산 줄(sourcing-pick) / 오른쪽 고른 자산의 진행 상황(sourcing-row). 안내 한 줄은 탭 아래로
// 이름표: sourcing-pick(연락 중 왼쪽 줄, data-asset), sourcing-steps(연락 중의 세 역), sourcing-tab-saved·contacting·past, sourcing-row(data-asset), sourcing-compare-pick, sourcing-compare-go, sourcing-alert-switch, sourcing-exclude, sourcing-restore, sourcing-memo, open-bundle
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import Package from '@neaticons/react/sharp-stroke/package';
import { COPY, t } from '../../lib/copy';
import type { ContactRequestRow } from '../../lib/api';
import { fetchMarket } from '../../lib/assets';
import { toggleTray, useTray } from '../../lib/compare-tray';
import { uiErrorText } from '../../lib/errors';
import { toCard, type MarketCard } from '../../lib/market-view';
import { pickText, toSourcingView, type ContactView, type PastView, type SavedView, type ChainRecords, type SourcingData, type SourcingView } from '../../lib/sourcing-view';
import { lineStyle } from '../../lib/category-line';
import { LineBadge } from '../../components/market/LineMark';
import { lineStripOf } from '../../lib/line-strip';
import { useAccount } from '../../components/AccountProvider';
import { useSourcing } from '../../components/useSourcing';

type Tab = 'saved' | 'contacting' | 'past';
type Loaded = { data: SourcingData; cards: MarketCard[]; requests: ContactRequestRow[]; records: ChainRecords };

export default function SourcingPage() {
  const { ready, account } = useAccount();
  const firm = !!account && account.role === 'firm' && account.kyc === 'approved';
  return (
    <div className="market-page sourcing-page">
      <header className="sg-head">
        <h1 className="page-title">{COPY.sourcing.title}</h1>
      </header>
      {!ready ? <p className="muted-line" role="status">{COPY.common.loading}</p>
        : !firm ? (
          <div className="mk-panel sg-gate" data-testid="sourcing-gate">
            <p>{COPY.sourcing.firmOnly}</p>
            {!account && <Link href="/login" className="mk-main-btn">{COPY.sourcing.firmOnlyLogin}</Link>}
          </div>
        ) : <Body />}
    </div>
  );
}

function Body() {
  const api = useSourcing();
  const { account } = useAccount();
  const [tab, setTab] = useState<Tab>('saved');
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [data, entries, requests] = await Promise.all([api.sourcing(), fetchMarket(), api.myRequests()]);
      // 새 문서 수·마지막 올림은 공개 장부의 기록으로 셈(최종 검토 Minor 7)
      const records = new Map(entries.map((e) => [e.result.asset, e.result.records.map((x) => ({ createdAt: x.createdAt, correction: x.correction }))]));
      setLoaded({ data, cards: entries.map((e) => toCard(e.result, e.meta, account)), requests, records });
      setError(null);
    } catch {
      setError(COPY.sourcing.loadFailed);
    }
  }, [api, account]);
  useEffect(() => { void load(); }, [load]);

  const view: SourcingView | null = useMemo(() => (loaded ? toSourcingView(loaded) : null), [loaded]);
  const cardOf = useMemo(() => new Map((loaded?.cards ?? []).map((c) => [c.asset as string, c])), [loaded]);
  const act = async (fn: () => Promise<unknown>, after?: string) => {
    try {
      await fn();
      await load();
      setNote(after ?? null);
    } catch (e) {
      setNote(uiErrorText(e) || COPY.sourcing.actionFailed);
    }
  };

  return (
    <>
      {error && <p className="error-line" role="alert">{error}</p>}
      {!view && !error && <p className="muted-line" role="status">{COPY.common.loading}</p>}
      {view && (
        <>
          <div className="mk-seg" role="group" aria-label={COPY.sourcing.viewLabel}>
            {([['saved', COPY.sourcing.tabSaved, view.counts.saved], ['contacting', COPY.sourcing.tabContacting, view.counts.contacting], ['past', COPY.sourcing.tabPast, view.counts.past]] as const).map(([k, label, n]) => (
              <button key={k} type="button" className="mk-seg-btn" aria-pressed={tab === k} data-testid={`sourcing-tab-${k}`} onClick={() => setTab(k)}>
                {label} <span className="num mk-sub">{n}</span>
              </button>
            ))}
          </div>
          {note && <p className="mk-note" role="status">{note}</p>}
          {tab === 'saved' && <Saved rows={view.saved} act={act} setNote={setNote} cardOf={cardOf} />}
          {tab === 'contacting' && <Contacting rows={view.contacts} act={act} cardOf={cardOf} />}
          {tab === 'past' && <Past rows={view.past} act={act} cardOf={cardOf} />}
        </>
      )}
    </>
  );
}

type Act = (fn: () => Promise<unknown>, after?: string) => Promise<void>;

function AlertSwitch({ r, act }: { r: SavedView; act: Act }) {
  const api = useSourcing();
  return (
    <button
      type="button"
      className="sg-switch"
      role="switch"
      aria-checked={r.watching}
      data-testid="sourcing-alert-switch"
      onClick={() => act(() => api.setWatch(r.asset, !r.watching))}
    >
      <span className="sg-track" aria-hidden="true"><i /></span>
      {COPY.sourcing.alertLabel} <span className="sg-switch-state">{r.alertText}</span>
    </button>
  );
}

type CardOf = Map<string, MarketCard>;

/** 줄의 작은 글: 자산 종류 · 지역(와이어플로우). 카드를 못 찾으면 종류만 */
function Sub({ r, card }: { r: SavedView; card: MarketCard | undefined }) {
  return (
    <span className="mk-sub sg-ident-sub">
      {r.type && <span>{r.type}</span>}
      {card && <span data-user-text="">{card.region}</span>}
    </span>
  );
}

function Saved({ rows, act, setNote, cardOf }: { rows: SavedView[]; act: Act; setNote(t: string | null): void; cardOf: CardOf }) {
  const api = useSourcing();
  const tray = useTray();
  const pickedRows = rows.filter((r) => tray.includes(r.asset));
  const can = pickedRows.length >= 2 && pickedRows.length <= 3;
  return (
    <section aria-label={COPY.sourcing.tabSaved} className="sg-section">
      <p className="mk-sub num sg-lead">{COPY.sourcing.lead}</p>
      {rows.length === 0 ? <p className="mk-panel sg-empty">{COPY.sourcing.savedEmpty}</p> : (
        <div className="mk-panel sg-table">
          <div className="sg-table-head">
            <h2 className="num">{t(COPY.sourcing.savedCount, { count: rows.length })}</h2>
            <span className="mk-sub">{COPY.sourcing.pickHint}</span>
          </div>
          <ul className="sg-rows">
            {rows.map((r) => {
              const card = cardOf.get(r.asset);
              const line = card ? lineStripOf(card) : null;
              return (
                <li key={r.asset} className="sg-trow" data-testid="sourcing-row" data-asset={r.asset} style={r.category !== null ? lineStyle(r.category) : undefined}>
                  <label className="sg-pick">
                    <input
                      type="checkbox"
                      checked={tray.includes(r.asset)}
                      data-testid="sourcing-compare-pick"
                      onChange={() => { if (toggleTray(r.asset) === 'full') setNote(COPY.sourcing.pickFull); }}
                    />
                    <span className="visually-hidden">{t(COPY.sourcing.pickAria, { name: r.name })}</span>
                  </label>
                  <div className="sg-ident">
                    {r.category !== null && <LineBadge category={r.category} />}
                    <span className="sg-ident-text">
                      <Link href={`/asset/${encodeURIComponent(r.asset)}`} className="sg-name" data-user-text="">{r.name}</Link>
                      <Sub r={r} card={card} />
                    </span>
                  </div>
                  <span className="cmp-dots" aria-hidden="true">
                    {line?.cells.map((x) => <i key={`${x.y}-${x.m}`} className="bw-st" data-on={x.on ? 'true' : 'false'} />)}
                  </span>
                  {r.hasNew
                    ? <span className="sg-new num" data-testid="sourcing-new">{r.newText}</span>
                    : <span className="sg-none" data-testid="sourcing-new">{r.newText}</span>}
                  <span className="num mk-sub">{r.lastText}</span>
                  <AlertSwitch r={r} act={act} />
                  <span className="sg-acts">
                    <Link href={`/asset/${encodeURIComponent(r.asset)}#contact`} className="mk-line-btn">{COPY.sourcing.contactAgain}</Link>
                    <button type="button" className="mk-line-btn" data-testid="sourcing-exclude" onClick={() => act(() => api.exclude(r.asset))}>{COPY.sourcing.exclude}</button>
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      <div className="sg-pickbar" data-on={pickedRows.length > 0 ? 'true' : 'false'}>
        <strong className="num sg-pick-text" data-testid="sourcing-pick-text">{pickText(tray.length)}</strong>
        <span className="sg-pick-names" data-user-text="">{pickedRows.map((r) => r.name).join(' · ')}</span>
        {can
          ? <Link href="/compare" className="sg-pick-go" data-testid="sourcing-compare-go">{COPY.sourcing.compareGo}</Link>
          : <button type="button" className="sg-pick-go" disabled data-testid="sourcing-compare-go">{COPY.sourcing.compareGo}</button>}
      </div>
      <p className="mk-sub">{COPY.sourcing.savedHint}</p>
    </section>
  );
}

function StateMark({ state }: { state: ContactView['state'] }) {
  // 글자 + 모양: 보냈어요 = 테두리 원, 받아 줬어요 = 채운 원, 꾸러미 받았어요 = 꾸러미 모양
  return (
    <span className="sg-state" data-state={state}>
      {state === 'bundle' ? <Package size={14} aria-hidden="true" /> : <span className={state === 'accepted' ? 'sg-dot-fill' : 'sg-dot-ring'} aria-hidden="true" />}
      {COPY.sourcing.contactStatus[state]}
    </span>
  );
}

/** 연락 중(와이어플로우 "증권사 5"): 왼쪽에 연락 요청을 보낸 자산 줄, 오른쪽에 고른 자산의 진행 상황 */
function Contacting({ rows, act, cardOf }: { rows: ContactView[]; act: Act; cardOf: CardOf }) {
  const api = useSourcing();
  const [picked, setPicked] = useState<string | null>(null);
  const cur = rows.find((r) => r.asset === picked) ?? rows[0] ?? null;
  if (rows.length === 0) {
    return (
      <section aria-label={COPY.sourcing.tabContacting} className="sg-section">
        <p className="mk-panel sg-empty">{COPY.sourcing.contactingEmpty}</p>
      </section>
    );
  }
  const card = cur ? cardOf.get(cur.asset) : undefined;
  return (
    <section aria-label={COPY.sourcing.tabContacting} className="sg-md">
      <div className="sg-md-side">
        <ul className="sg-md-list">
          {rows.map((r) => (
            <li key={r.asset}>
              <button
                type="button" className="sg-md-item" aria-pressed={cur?.asset === r.asset}
                data-testid="sourcing-pick" data-asset={r.asset} data-contact={r.state}
                onClick={() => setPicked(r.asset)}
              >
                {r.category !== null && <LineBadge category={r.category} />}
                <span className="sg-ident-text">
                  <strong data-user-text="">{r.name}</strong>
                  <Sub r={r} card={cardOf.get(r.asset)} />
                </span>
                <StateMark state={r.state} />
              </button>
            </li>
          ))}
        </ul>
        <p className="mk-sub">{COPY.sourcing.contactingHint}</p>
      </div>
      {cur && (
        <article
          className="mk-panel sg-md-detail" data-testid="sourcing-row" data-asset={cur.asset} data-contact={cur.state}
          style={cur.category !== null ? lineStyle(cur.category) : undefined}
        >
          <p className="dv-kicker">
            {cur.category !== null && <LineBadge category={cur.category} />}
            <strong>{cur.type}</strong>
            <span className="dv-kicker-meta">
              {card && <><span data-user-text="">{card.region}</span> · </>}<span data-user-text="">{cur.company}</span>
            </span>
          </p>
          <h2 className="sg-md-name" data-user-text="">{cur.name}</h2>
          <ol className="sg-steps num" data-testid="sourcing-steps">
            {cur.steps.map((x) => (
              <li key={x.key} data-done={x.done ? 'true' : 'false'}>
                <i className="bw-st" data-on={x.done ? 'true' : 'false'} aria-hidden="true" />
                <strong>{x.label}</strong>
                <span className="mk-sub">{x.text}</span>
              </li>
            ))}
          </ol>
          {cur.contactText !== null && (
            <div className="sg-md-contact">
              <span className="mk-sub">{COPY.sourcing.contactBoxTitle}</span>
              <span className="num" data-testid="sourcing-contact" data-user-text="">{cur.contactText}</span>
              <span className="mk-sub">{COPY.scr06.contactExpiry}</span>
            </div>
          )}
          <div className="sg-md-acts">
            {cur.state === 'bundle' && cur.requestId !== null && (
              // 받은 꾸러미(2판 M2): 열자마자 받아서 이 브라우저에서 공개 장부와 맞춰 봄
              <Link href={`/sourcing/receive?id=${cur.requestId}`} className="mk-main-btn" data-testid="open-bundle">{COPY.sourcing.openBundle}</Link>
            )}
            <Link href={`/asset/${encodeURIComponent(cur.asset)}`} className="mk-line-btn">{COPY.sourcing.viewAsset}</Link>
            <AlertSwitch r={cur} act={act} />
            <button type="button" className="mk-line-btn sg-md-out" data-testid="sourcing-exclude" onClick={() => act(() => api.exclude(cur.asset))}>{COPY.sourcing.exclude}</button>
          </div>
        </article>
      )}
    </section>
  );
}

function PastRow({ r, act, card }: { r: PastView; act: Act; card: MarketCard | undefined }) {
  const api = useSourcing();
  const [memo, setMemo] = useState(r.memo);
  const id = `memo-${r.asset}`;
  return (
    <li className="mk-panel sg-past" data-testid="sourcing-row" data-asset={r.asset} style={r.category !== null ? lineStyle(r.category) : undefined}>
      <div className="sg-past-main">
        <p className="dv-kicker">
          {r.category !== null && <LineBadge category={r.category} />}
          <strong>{r.type}</strong>
          <span className="dv-kicker-meta">
            {card && <><span data-user-text="">{card.region}</span> · </>}<span data-user-text="">{r.company}</span>
          </span>
        </p>
        <h2 className="sg-md-name" data-user-text="">{r.name}</h2>
        <span className="num mk-sub">{r.outAtText}</span>
        <div className="sg-md-acts">
          <button type="button" className="mk-main-btn" data-testid="sourcing-restore" onClick={() => act(() => api.restore(r.asset))}>{COPY.sourcing.restore}</button>
          <Link href={`/asset/${encodeURIComponent(r.asset)}`} className="mk-line-btn">{COPY.sourcing.viewAsset}</Link>
        </div>
        <span className="mk-sub">{COPY.sourcing.restoreNote}</span>
      </div>
      <div className="sg-memo">
        <label htmlFor={id}>{COPY.sourcing.memoLabel} <span className="mk-sub">{COPY.sourcing.memoOptional}</span></label>
        <textarea
          id={id}
          rows={3}
          value={memo}
          placeholder={COPY.sourcing.memoPlaceholder}
          data-testid="sourcing-memo"
          data-user-text=""
          onChange={(e) => setMemo(e.target.value)}
          onBlur={() => { if (memo !== r.memo) void act(() => api.exclude(r.asset, memo), COPY.sourcing.memoSaved); }}
        />
      </div>
    </li>
  );
}

function Past({ rows, act, cardOf }: { rows: PastView[]; act: Act; cardOf: CardOf }) {
  return (
    <section aria-label={COPY.sourcing.tabPast} className="sg-section">
      <p className="sg-private-line" data-testid="sourcing-private-note"><strong>{COPY.sourcing.pastNoteStrong}</strong>{COPY.sourcing.pastNote}</p>
      {rows.length === 0 && <p className="mk-panel sg-empty">{COPY.sourcing.pastEmpty}</p>}
      <ul className="sg-list">{rows.map((r) => <PastRow key={r.asset} r={r} act={act} card={cardOf.get(r.asset)} />)}</ul>
    </section>
  );
}
