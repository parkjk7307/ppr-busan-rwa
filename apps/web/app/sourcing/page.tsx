'use client';
// 내 소싱(2판 S3, 캔버스 Sourcing, 설계서 6.3): 저장함 / 연락 중 / 지난 업체. 승인된 증권사만.
// - 저장함: 줄마다 새 문서 N건(자산 화면을 마지막으로 본 뒤)·마지막 올림·새 문서 알림 받기 스위치, 비교하려고 고르기(비교함, 2~3곳), 연락 요청하기·제외하기
// - 연락 중: 보냈어요 → 받아 줬어요 → 꾸러미 받았어요(글자 + 칸 모양), 수락 뒤 보유자의 연락 방법, "받은 꾸러미 열기"
// - 지난 업체: 제외한 자산 + 나만 보는 메모(고객사에게 알리지 않음, 다른 사람도 못 봄), 다시 보기(저장함으로)
// - 자료: 서버 줄(GET /api/sourcing) + 둘러보기 카드(lib/assets.ts) + 보낸 연락 요청(GET /api/contact-requests?role=viewer)
// 이름표: sourcing-tab-saved·contacting·past, sourcing-row(data-asset), sourcing-compare-pick, sourcing-compare-go, sourcing-alert-switch, sourcing-exclude, sourcing-restore, sourcing-memo, open-bundle
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import Lock from '@neaticons/react/sharp-stroke/lock';
import Package from '@neaticons/react/sharp-stroke/package';
import { COPY, t } from '../../lib/copy';
import type { ContactRequestRow } from '../../lib/api';
import { fetchMarket } from '../../lib/assets';
import { toggleTray, useTray } from '../../lib/compare-tray';
import { uiErrorText } from '../../lib/errors';
import { toCard, type MarketCard } from '../../lib/market-view';
import { pickText, toSourcingView, type ContactView, type PastView, type SavedView, type ChainRecords, type SourcingData, type SourcingView } from '../../lib/sourcing-view';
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
        {firm && <p className="mk-sub num">{COPY.sourcing.lead}</p>}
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
          {tab === 'saved' && <Saved rows={view.saved} act={act} setNote={setNote} />}
          {tab === 'contacting' && <Contacting rows={view.contacts} act={act} />}
          {tab === 'past' && <Past rows={view.past} act={act} />}
        </>
      )}
    </>
  );
}

type Act = (fn: () => Promise<unknown>, after?: string) => Promise<void>;

function Head({ r }: { r: SavedView }) {
  return (
    <div className="sg-ident">
      <span className="sg-tags">
        <span className="mk-pill" title={r.asset}><i aria-hidden="true" /><span className="mk-mono">{r.short}</span></span>
        {r.type && <span className="mk-cat">{r.type}</span>}
      </span>
      <Link href={`/asset/${encodeURIComponent(r.asset)}`} className="sg-name" data-user-text="">{r.name}</Link>
      <span className="mk-sub" data-user-text="">{r.company}</span>
    </div>
  );
}

function News({ r }: { r: SavedView }) {
  return (
    <div className="sg-news">
      {r.hasNew
        ? <span className="sg-new num" data-testid="sourcing-new">{r.newText}</span>
        : <span className="sg-none" data-testid="sourcing-new">{r.newText}</span>}
      <span className="num mk-sub">{r.lastText}</span>
    </div>
  );
}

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

function Saved({ rows, act, setNote }: { rows: SavedView[]; act: Act; setNote(t: string | null): void }) {
  const api = useSourcing();
  const tray = useTray();
  const picked = rows.filter((r) => tray.includes(r.asset)).length;
  const can = picked >= 2 && picked <= 3;
  return (
    <section aria-label={COPY.sourcing.tabSaved} className="sg-section">
      <div className="mk-panel sg-pickbar">
        <span className="num sg-pick-text" data-testid="sourcing-pick-text">{pickText(tray.length)}</span>
        {can
          ? <Link href="/compare" className="mk-main-btn" data-testid="sourcing-compare-go">{COPY.sourcing.compareGo}</Link>
          : <button type="button" className="sg-off" disabled data-testid="sourcing-compare-go">{COPY.sourcing.compareGo}</button>}
      </div>
      {rows.length === 0 && <p className="mk-panel sg-empty">{COPY.sourcing.savedEmpty}</p>}
      <ul className="sg-list">
        {rows.map((r) => (
          <li key={r.asset} className="mk-panel sg-row" data-testid="sourcing-row" data-asset={r.asset}>
            <label className="sg-pick">
              <input
                type="checkbox"
                checked={tray.includes(r.asset)}
                data-testid="sourcing-compare-pick"
                onChange={() => { if (toggleTray(r.asset) === 'full') setNote(COPY.sourcing.pickFull); }}
              />
              <span className="visually-hidden">{t(COPY.sourcing.pickAria, { name: r.name })}</span>
            </label>
            <Head r={r} />
            <News r={r} />
            <AlertSwitch r={r} act={act} />
            <span className="sg-acts">
              <Link href={`/asset/${encodeURIComponent(r.asset)}#contact`} className="mk-line-btn">{COPY.sourcing.contactAgain}</Link>
              <button type="button" className="mk-line-btn" data-testid="sourcing-exclude" onClick={() => act(() => api.exclude(r.asset))}>{COPY.sourcing.exclude}</button>
            </span>
          </li>
        ))}
      </ul>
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

function Contacting({ rows, act }: { rows: ContactView[]; act: Act }) {
  return (
    <section aria-label={COPY.sourcing.tabContacting} className="sg-section">
      <div className="sg-legend mk-sub">
        {(['sent', 'accepted', 'bundle'] as const).map((s) => (
          <span key={s} className="sg-legend-item"><StateMark state={s} /></span>
        ))}
      </div>
      {rows.length === 0 && <p className="mk-panel sg-empty">{COPY.sourcing.contactingEmpty}</p>}
      <ul className="sg-list">
        {rows.map((r) => (
          <li key={r.asset} className="mk-panel sg-row sg-row-top" data-testid="sourcing-row" data-asset={r.asset} data-contact={r.state}>
            <div className="sg-id sg-id-wide">
              <StateMark state={r.state} />
              <Head r={r} />
              <span className="num mk-sub" data-testid="sourcing-timeline">{r.timeline}</span>
              {r.contactText !== null && <span className="sg-contact num" data-testid="sourcing-contact" data-user-text="">{r.contactText}</span>}
              {r.state === 'bundle' && r.requestId !== null && (
                // 받은 꾸러미(2판 M2): 열자마자 받아서 이 브라우저에서 공개 장부와 맞춰 봄
                <Link href={`/sourcing/receive?id=${r.requestId}`} className="mk-main-btn mk-self-start" data-testid="open-bundle">{COPY.sourcing.openBundle}</Link>
              )}
            </div>
            <div className="sg-side">
              <News r={r} />
              <AlertSwitch r={r} act={act} />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function PastRow({ r, act }: { r: PastView; act: Act }) {
  const api = useSourcing();
  const [memo, setMemo] = useState(r.memo);
  const id = `memo-${r.asset}`;
  return (
    <li className="mk-panel sg-row sg-row-top" data-testid="sourcing-row" data-asset={r.asset}>
      <div className="sg-id">
        <Head r={r} />
        <span className="num mk-sub">{r.outAtText}</span>
      </div>
      <div className="sg-memo">
        <label htmlFor={id}>{COPY.sourcing.memoLabel} <span className="mk-sub">{COPY.sourcing.memoOptional}</span></label>
        <textarea
          id={id}
          rows={2}
          value={memo}
          placeholder={COPY.sourcing.memoPlaceholder}
          data-testid="sourcing-memo"
          data-user-text=""
          onChange={(e) => setMemo(e.target.value)}
          onBlur={() => { if (memo !== r.memo) void act(() => api.exclude(r.asset, memo), COPY.sourcing.memoSaved); }}
        />
      </div>
      <button type="button" className="mk-line-btn" data-testid="sourcing-restore" onClick={() => act(() => api.restore(r.asset))}>{COPY.sourcing.restore}</button>
    </li>
  );
}

function Past({ rows, act }: { rows: PastView[]; act: Act }) {
  return (
    <section aria-label={COPY.sourcing.tabPast} className="sg-section">
      <div className="sg-private" data-testid="sourcing-private-note">
        <Lock size={22} aria-hidden="true" />
        <p><strong>{COPY.sourcing.pastNoteStrong}</strong>{COPY.sourcing.pastNote}</p>
      </div>
      {rows.length === 0 && <p className="mk-panel sg-empty">{COPY.sourcing.pastEmpty}</p>}
      <ul className="sg-list">{rows.map((r) => <PastRow key={r.asset} r={r} act={act} />)}</ul>
      <p className="mk-sub">{COPY.sourcing.restoreNote}</p>
    </section>
  );
}
