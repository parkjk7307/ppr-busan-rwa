'use client';
// 둘러보기(2판 S2, 설계서 6.2·6.3, ADR-0008). 서비스의 첫 화면이고 로그인 없이 봄.
// "세 칸 작업대"(live-demo 브랜치, DECISIONS D-LIVE-23, 사용자 결정 2026-12-08: 캔버스 Main의 카드 격자를 대신함)
// - 와이어플로우 "증권사 2 둘러보기"에 맞춤(D-LIVE-26): 찾기 칸은 위쪽 틀로(components/TopSearch), 제목 옆에는 정렬만. 소개 글·시연 자산 단추·"지난번 들어온 뒤" 줄은 뺌
// - 왼쪽: 제목·정렬, 모아 보기 탭, 거르기 단추 줄, 표(자산 한 곳이 한 줄). 정렬은 최근 기록 순 / 기록한 기간 긴 순뿐(기록 많은 순 없음)
// - 가운데: 표에서 고른 자산(components/market/AssetPreview). 820px 이하에서는 없고, 줄을 누르면 자산 상세로 감
// - 오른쪽: 저장한 자산(components/market/SavedRail, 승인된 증권사만, 1181px 이상). 그보다 좁으면 날개 서랍(D-LIVE-19)
// - 폰(759px 이하): 필터 칩 + 종류 칩 줄, 필터 시트(지역·최근 올림·문서), 비교함 띠, 아래 탭(AppShell)
// - 저장하기·비교는 승인된 증권사만(카드의 actions). 로그인 안 함은 보기만 + 공개 대조 링크. 보유자는 자기 자산에 "내 자산"
// - 자료는 lib/assets.ts fetchMarket 한 곳(중계 서버 API-02 + 소개 칸 + 확인된 회사 이름, 2판 M0). 화면은 스스로 새로 읽지 않음
// - 증권사에게: 남은 필수 문서가 올라온 곳 알림(D-LIVE-22)을 탭 위에(있을 때만). "지난번 들어온 뒤 새로 올라온 것"(D-LIVE-11) 줄은 와이어플로우에 없어 뺌(D-LIVE-26)
// - 데모 모드(D-LIVE-25): 로그인하지 않은 사람은 로그인 화면으로 보냄("로그인 없이 둘러보기"를 고른 탭은 그대로 봄, lib/first-screen.ts).
//   시연 자산의 달마다 올린 기록은 모의 이력을 모의 역으로 겹쳐 열두 달(lib/line-strip.ts). 표 위에 모의 안내 한 줄
// - 증권사에게(D-LIVE-37, 사용자 결정 2026-12-09): ① 표를 두 칸으로 나눔 — 필수 문서를 모두 올린 곳만 먼저 보이고, 아직 남은 곳은 아래 칸에서 펼쳐 봄(lib/browse-sections.ts).
//   첫 칸의 머리는 짙은 띠와 움직이는 노선 그림으로 강조하고 줄이 차례로 들어옴(D-LIVE-38, components/market/FullMark)
//   ② "비슷한 곳" 줄을 탭을 누르지 않아도 표 위에 보임(components/market/SimilarStrip, 저장한 자산이 없으면 지금 고른 자산 기준)
// - 이름표: browse-section-full, browse-section-rest(data-open), browse-rest-toggle, similar-strip, sort-select, asset-row(data-asset), compare-tray, filter-sheet-open, near-alert, browse-note, browse-mock-note, browse-empty(찾기 칸 search-input은 위쪽 틀)
import { useEffect, useId, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import ChevronDown from '@neaticons/react/sharp-stroke/chevron-down';
import Sliders from '@neaticons/react/sharp-stroke/sliders';
import { ASSET_CATEGORY } from '@ppr/core';
import { COPY, t } from '../lib/copy';
import { fetchMarket, type MarketEntry } from '../lib/assets';
import {
  EMPTY_FILTER, SORT_KEYS, activeFilterCount, categoryLabel, docLabel, filterCards, sortCards, toCard,
  type MarketFilter, type SortKey,
} from '../lib/market-view';
import { browseSections, restOpen } from '../lib/browse-sections';
import { browseTabs, tabKeysFor, tabRows, type BrowseTab } from '../lib/browse-tabs';
import { similarStrip } from '../lib/similar';
import { ON_TIME_DAYS, RECENT_NEW_DAYS, STEADY_MONTHS } from '../lib/interest';
import { useNearAlerts } from '../lib/near-complete';
import { useSavedSet } from '../lib/saved-store';
import { AssetPreview } from '../components/market/AssetPreview';
import { BrowseTable } from '../components/market/BrowseTable';
import { BrowseTabs } from '../components/market/BrowseTabs';
import { CompareTray, type TrayInfo } from '../components/market/CompareTray';
import { FilterChips } from '../components/market/FilterChips';
import { FullMark } from '../components/market/FullMark';
import { FilterFields } from '../components/market/FilterFields';
import { SavedRail } from '../components/market/SavedRail';
import { SimilarStrip } from '../components/market/SimilarStrip';
import { Sheet, useSheet } from '../components/ui/Sheet';
import { useAccount } from '../components/AccountProvider';
import { WEB_CONFIG } from '../lib/config';
import { demoAssetOf } from '../lib/demo-login';
import { readChoseAnon, startsAtLogin } from '../lib/first-screen';
import { lineStripOf } from '../lib/line-strip';
import { setSearchQuery, useSearchQuery } from '../lib/search-store';

const M = COPY.market;
const SORT_LABEL: Record<SortKey, string> = { recent: M.sortRecent, registered: M.sortRegistered };
/** 알려 주는 말이 떠 있는 시간(ms) */
const NOTE_MS = 2600;

export default function BrowsePage() {
  const { ready, account } = useAccount();
  const router = useRouter();
  // 데모 모드: 로그인하지 않았고 "로그인 없이 둘러보기"를 고르지 않은 탭이면 로그인 화면으로(D-LIVE-25)
  const [choseAnon, setChoseAnon] = useState<boolean | null>(null);
  useEffect(() => { setChoseAnon(readChoseAnon()); }, []);
  const toLogin = choseAnon !== null && startsAtLogin({ demoLogin: WEB_CONFIG.demoLogin, ready, signedIn: !!account, choseAnon });
  useEffect(() => { if (toLogin) router.replace('/login'); }, [toLogin, router]);
  const [entries, setEntries] = useState<MarketEntry[] | null>(null);
  const [failed, setFailed] = useState(false);
  // 찾는 말은 위쪽 틀의 찾기 칸과 함께 씀(lib/search-store.ts, D-LIVE-26). 나머지 거르기는 이 화면의 것
  const [picks, setPicks] = useState<MarketFilter>(EMPTY_FILTER);
  const query = useSearchQuery();
  const filter = useMemo<MarketFilter>(() => ({ ...picks, query }), [picks, query]);
  const setFilter = (f: MarketFilter) => { setPicks({ ...f, query: '' }); if (f.query !== query) setSearchQuery(f.query); };
  const [sort, setSort] = useState<SortKey>('recent');
  const [tab, setTab] = useState<BrowseTab>('all');
  const [picked, setPicked] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [full, setFull] = useState(false);
  // 증권사의 "아직 남은 곳" 칸: 사람이 펼치거나 접은 것(고르지 않았으면 null)
  const [restChoice, setRestChoice] = useState<boolean | null>(null);
  const restId = useId();
  const sheet = useSheet('market-filter');
  const panelId = useId();

  useEffect(() => {
    let alive = true;
    fetchMarket().then((e) => { if (alive) setEntries(e); }, () => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, []);
  useEffect(() => {
    if (!note) return;
    const id = setTimeout(() => setNote(null), NOTE_MS);
    return () => clearTimeout(id);
  }, [note]);

  const firm = !!account && account.role === 'firm' && account.kyc === 'approved';
  const holder = !!account && account.role === 'holder';
  const cards = useMemo(() => (entries ?? []).map((e) => toCard(e.result, e.meta, account)), [entries, account]);
  const saved = useSavedSet();
  const tabs = useMemo(() => browseTabs(cards, firm ? saved : null), [cards, saved, firm]);
  const keys = useMemo(() => tabKeysFor(firm), [firm]);
  const onTab = keys.includes(tab) ? tab : 'all';
  const rows = useMemo(() => tabRows(sortCards(filterCards(cards, filter), sort), tabs[onTab]), [cards, filter, sort, tabs, onTab]);
  const trayInfo = useMemo(() => new Map<string, TrayInfo>(cards.map((c) => [c.asset, { short: c.short, holderName: c.holderName, name: c.name }])), [cards]);
  const canCompare = cards.some((c) => c.actions.includes('compare'));
  const nActive = activeFilterCount(filter);
  // 시연 자산 먼저 보기(데모 모드에만, D-LIVE-15). 목록 정렬은 그대로
  const demoAsset = WEB_CONFIG.demoLogin ? demoAssetOf(cards) : null;
  // 가운데 칸: 사람이 고른 자산, 없으면 시연 자산(데모 모드)이나 표의 첫 줄
  // 증권사에게는 필수 문서를 모두 올린 곳 / 아직 남은 곳으로 나눔(D-LIVE-37). 그 밖에는 나누지 않음
  const sections = useMemo(() => browseSections(rows, firm), [rows, firm]);
  const showRest = restOpen(restChoice, sections);
  const chosen = useMemo(
    () => cards.find((c) => c.asset === picked) ?? cards.find((c) => c.asset === demoAsset) ?? sections.full[0] ?? rows[0] ?? null,
    [cards, picked, demoAsset, sections, rows],
  );
  // 비슷한 곳 줄: 승인된 증권사에게, "전체" 탭에서만(다른 탭은 그 조건의 줄만 보임)
  const strip = useMemo(
    () => (firm && onTab === 'all' ? similarStrip(cards, saved, chosen?.asset ?? null) : null),
    [firm, onTab, cards, saved, chosen],
  );
  // 남은 필수 문서가 올라온 곳 알림(D-LIVE-22): 승인된 증권사에게만
  const filled = useNearAlerts(firm && account ? account.id : '', firm ? cards : []);

  const reset = () => setFilter({ ...EMPTY_FILTER, query: filter.query });
  const toggleCategory = (code: number) =>
    setFilter({ ...filter, categories: filter.categories.includes(code) ? filter.categories.filter((c) => c !== code) : [...filter.categories, code] });
  const emptyText: Record<BrowseTab, string> = {
    all: M.emptyLead,
    week: t(M.interest.recentEmpty, { days: RECENT_NEW_DAYS }),
    near: M.near.empty,
    steady: t(M.interest.steadyEmpty, { months: STEADY_MONTHS, days: ON_TIME_DAYS }),
    similar: saved && saved.size > 0 ? M.similar.none : M.similar.empty,
  };
  const narrowed = nActive > 0 || filter.query.trim() !== '';
  const lineMock = useMemo(() => rows.some((c) => lineStripOf(c).mock), [rows]);

  // 로그인 화면으로 가는 동안에는 둘러보기를 그리지 않음(잠깐 보였다 사라지지 않게)
  if (WEB_CONFIG.demoLogin && (!ready || choseAnon === null || toLogin)) {
    return <div className="market-page"><p className="muted-line" role="status">{COPY.common.loading}</p></div>;
  }

  return (
    <div className="market-page bw" data-rail={firm ? 'true' : 'false'}>
      <section className="bw-list" aria-labelledby="bw-h">
        <div className="bw-head">
          <h1 id="bw-h">{M.browse.title}</h1>
          <label className="mk-sort bw-sort">
            <span className="visually-hidden">{M.sortLabel}</span>
            <select data-testid="sort-select" value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
              {SORT_KEYS.map((k) => <option key={k} value={k}>{SORT_LABEL[k]}</option>)}
            </select>
          </label>
        </div>

        {(!firm && !holder) || filled.length > 0 ? (
          <div className="bw-lines">
            {!firm && !holder && (
              <p className="mk-anon">{M.anonNote} <Link href="/verify">{M.verifyTitle}</Link></p>
            )}
            {filled.length > 0 && (
              <div className="bw-alert" role="status" data-testid="near-alert">
                <strong>{M.near.alertTitle}</strong>
                <ul>
                  {filled.map((f) => (
                    <li key={f.card.asset}>
                      <Link href={`/asset/${f.card.asset}`} data-user-text="">{t(M.near.alertRow, { name: f.card.name, docs: f.docs.map(docLabel).join(M.listJoin) })}</Link>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        ) : null}

        <BrowseTabs keys={keys} tabs={tabs} value={onTab} onChange={setTab} panelId={panelId} />
        <FilterChips cards={cards} filter={filter} onChange={setFilter} onReset={reset} />
        <div className="mk-chips" role="group" aria-label={M.filterCategory}>
          <button type="button" className="mk-chip mk-chip-filter" data-testid="filter-sheet-open" {...sheet.openerProps}>
            <Sliders size={15} aria-hidden="true" />{M.phoneFilter} <span className="num">{nActive}</span>
          </button>
          {ASSET_CATEGORY.map((c) => (
            <button key={c.code} type="button" className="mk-chip" aria-pressed={filter.categories.includes(c.code)} onClick={() => toggleCategory(c.code)}>
              {categoryLabel(c.code)}
            </button>
          ))}
        </div>
        {strip && <SimilarStrip strip={strip} total={tabs.similar.assets.size} onSelect={setPicked} onMore={() => setTab('similar')} />}
        {onTab === 'near' && (
          <p className="bw-tabnote" data-testid="browse-note"><span className="mk-premium">{M.near.premium}</span></p>
        )}

        <div id={panelId} role="tabpanel" aria-labelledby="bw-h">
          <div aria-live="polite">
            {!entries && !failed && <p className="muted-line" role="status">{COPY.common.loading}</p>}
            {failed && <p className="error-line" role="alert">{COPY.errors.unknown}</p>}
            {entries && cards.length === 0 && <p className="mk-sub">{M.noAssets}</p>}
            {entries && cards.length > 0 && rows.length === 0 && (
              <div className="bw-none" data-testid="browse-empty">
                <span className="bw-none-line" aria-hidden="true">{[0, 1, 2, 3, 4].map((i) => <i key={i} className="bw-st" data-on="false" />)}</span>
                {narrowed ? (
                  <>
                    <p className="mk-empty-title">{M.emptyTitle}</p>
                    <p className="mk-sub">{M.emptyLead}</p>
                    <div className="bw-none-acts">
                      <button type="button" className="mk-dark-btn" onClick={() => setFilter(EMPTY_FILTER)}>{M.emptyReset}</button>
                      <button type="button" className="mk-line-btn" data-testid="browse-empty-all" onClick={() => { setFilter(EMPTY_FILTER); setSearchQuery(''); setTab('all'); }}>
                        {t(M.emptyAll, { count: cards.length })}
                      </button>
                    </div>
                  </>
                ) : <p className="mk-sub">{emptyText[onTab]}</p>}
              </div>
            )}
          </div>
          {/* 줄이 없으면 표 머리도 그리지 않음(와이어플로우 "둘러보기 결과 없음", D-LIVE-30) */}
          {cards.length > 0 && rows.length > 0 && !sections.split && (
            <BrowseTable rows={rows} selected={chosen?.asset ?? null} onSelect={setPicked} onNote={setNote} />
          )}
          {cards.length > 0 && rows.length > 0 && sections.split && (
            <>
              <div className="bw-grp" data-testid="browse-section-full">
                {/* 첫 칸의 머리는 짙은 띠 + 모든 역이 채워진 노선(꾸밈, 움직이는 강조. D-LIVE-38) */}
                <div className="bw-grp-band">
                  <h2 className="bw-grp-h">{M.browse.sectionFull}<b className="num">{t(M.browse.sectionCount, { count: sections.full.length })}</b></h2>
                  <FullMark />
                </div>
                {sections.full.length > 0
                  ? <BrowseTable rows={sections.full} selected={chosen?.asset ?? null} onSelect={setPicked} onNote={setNote} intro />
                  : <p className="mk-sub bw-grp-none">{M.browse.fullNone}</p>}
              </div>
              {sections.rest.length > 0 && (
                <div className="bw-grp bw-grp-rest" data-testid="browse-section-rest" data-open={showRest ? 'true' : 'false'}>
                  <h2 className="bw-grp-h">
                    <button type="button" className="bw-grp-toggle" data-testid="browse-rest-toggle" aria-expanded={showRest} aria-controls={restId} onClick={() => setRestChoice(!showRest)}>
                      {M.browse.sectionRest}<b className="num">{t(M.browse.sectionCount, { count: sections.rest.length })}</b>
                      <span className="bw-grp-act">{showRest ? M.browse.restHide : M.browse.restShow}<ChevronDown size={16} aria-hidden="true" /></span>
                    </button>
                  </h2>
                  <p className="bw-grp-note">{M.browse.sectionNote}</p>
                  <div id={restId}>
                    {showRest && <BrowseTable rows={sections.rest} selected={chosen?.asset ?? null} onSelect={setPicked} onNote={setNote} head={sections.full.length === 0} />}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
        {(tabs[onTab].mock || lineMock) && (
          <p className="mk-list-note" data-testid="browse-mock-note"><span className="mk-mock-mark">{M.interest.mockTag}</span>{M.browse.mockFoot}</p>
        )}
        <p className="mk-list-note">{M.listNote}</p>
        <p className="mk-list-note" data-testid="doc-source-help">{M.docSource.help}</p>
      </section>

      <AssetPreview card={rows.length === 0 ? null : chosen} note={chosen && rows.length > 0 ? tabs[onTab].notes.get(chosen.asset) : undefined} onNote={setNote} onFull={() => setFull(true)} />
      {firm && account && <SavedRail accountId={account.id} cards={cards} onPick={setPicked} />}

      <Sheet name="market-filter" open={sheet.open} onClose={sheet.hide} title={M.filterTitle}>
        <div className="mk-sheet-body">
          <FilterFields cards={cards} filter={filter} onChange={setFilter} groups={['area', 'recent', 'docs']} idPrefix="sheet" />
          <div className="mk-sheet-acts">
            <button type="button" className="mk-line-btn" onClick={reset}>{M.emptyReset}</button>
            <button type="button" className="mk-main-btn" onClick={sheet.hide}>{t(M.phoneShow, { count: rows.length })}</button>
          </div>
        </div>
      </Sheet>

      {note && <p className="bw-toast" role="status">{note}</p>}
      {canCompare && <CompareTray info={trayInfo} full={full} onDismissFull={() => setFull(false)} />}
    </div>
  );
}
