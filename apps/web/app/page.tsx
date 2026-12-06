'use client';
// 둘러보기(2판 S2, 캔버스 Main·Phone, 설계서 6.2·6.3, ADR-0008). 서비스의 첫 화면이고 로그인 없이 봄.
// - 위: "어떤 자산을 찾으세요?" + 찾기 칸(이름·회사·종류·지역·기록번호로 바로 거름), 이번 주 문서가 올라온 곳(넓은 화면만)
// - 왼쪽 필터(자산 종류·최근 올림·문서·지역, 옆의 수), 결과 수·정렬(최근 기록 순 / 기록한 기간 긴 순 — 기록 많은 순 없음), 카드 격자
// - 폰(759px 이하): 필터 칩 + 종류 칩 줄, 필터 시트(지역·최근 올림·문서), 카드 한 줄, 비교함 띠, 아래 탭(AppShell)
// - 저장하기·비교는 승인된 증권사만(카드의 actions). 로그인 안 함은 보기만 + 공개 대조 링크. 보유자는 자기 자산에 "내 자산"
// - 자료는 lib/assets.ts fetchMarket 한 곳(중계 서버 API-02 + 소개 칸 + 확인된 회사 이름, 2판 M0). 화면은 스스로 새로 읽지 않음
// - 이름표: search-input, sort-select, asset-row(data-asset), compare-tray, filter-sheet-open
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import Search from '@neaticons/react/sharp-stroke/search';
import Sliders from '@neaticons/react/sharp-stroke/sliders';
import { ASSET_CATEGORY } from '@ppr/core';
import { COPY, t } from '../lib/copy';
import { fetchMarket, type MarketEntry } from '../lib/assets';
import {
  EMPTY_FILTER, SORT_KEYS, activeFilterCount, badgeText, categoryLabel, filterCards, sortCards, thisWeekCards, toCard,
  type MarketFilter, type SortKey,
} from '../lib/market-view';
import { AssetCard } from '../components/market/AssetCard';
import { CompareTray, type TrayInfo } from '../components/market/CompareTray';
import { FilterFields } from '../components/market/FilterFields';
import { Sheet, useSheet } from '../components/ui/Sheet';
import { useAccount } from '../components/AccountProvider';

const SORT_LABEL: Record<SortKey, string> = { recent: COPY.market.sortRecent, registered: COPY.market.sortRegistered };

export default function BrowsePage() {
  const { account } = useAccount();
  const [entries, setEntries] = useState<MarketEntry[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [filter, setFilter] = useState<MarketFilter>(EMPTY_FILTER);
  const [sort, setSort] = useState<SortKey>('recent');
  const [note, setNote] = useState<string | null>(null);
  const [full, setFull] = useState(false);
  const sheet = useSheet('market-filter');

  useEffect(() => {
    let alive = true;
    fetchMarket().then((e) => { if (alive) setEntries(e); }, () => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, []);

  const cards = useMemo(() => (entries ?? []).map((e) => toCard(e.result, e.meta, account)), [entries, account]);
  const shown = useMemo(() => sortCards(filterCards(cards, filter), sort), [cards, filter, sort]);
  const week = useMemo(() => thisWeekCards(cards), [cards]);
  const trayInfo = useMemo(() => new Map<string, TrayInfo>(cards.map((c) => [c.asset, { short: c.short, holderName: c.holderName, name: c.name }])), [cards]);
  const canCompare = cards.some((c) => c.actions.includes('compare'));
  const firm = !!account && account.role === 'firm' && account.kyc === 'approved';
  const holder = !!account && account.role === 'holder';
  const nActive = activeFilterCount(filter);
  const reset = () => setFilter({ ...EMPTY_FILTER, query: filter.query });
  const toggleCategory = (code: number) =>
    setFilter({ ...filter, categories: filter.categories.includes(code) ? filter.categories.filter((c) => c !== code) : [...filter.categories, code] });

  return (
    <div className="market-page mk-browse">
      <section className="mk-hero" aria-labelledby="mk-hero-h">
        <div className="mk-hero-text">
          <h1 id="mk-hero-h">{COPY.market.heroTitle}</h1>
          <p>{COPY.market.heroLead}</p>
        </div>
        <form className="mk-search" role="search" onSubmit={(e) => e.preventDefault()}>
          <label htmlFor="mk-q" className="visually-hidden">{COPY.market.searchLabel}</label>
          <Search size={18} aria-hidden="true" className="mk-search-icon" />
          <input
            id="mk-q"
            type="search"
            data-testid="search-input"
            value={filter.query}
            onChange={(e) => setFilter({ ...filter, query: e.target.value })}
            placeholder={COPY.market.searchPlaceholder}
            autoComplete="off"
            spellCheck={false}
          />
        </form>
      </section>

      {!firm && !holder && (
        <p className="mk-anon">
          {COPY.market.anonNote} <Link href="/verify">{COPY.market.verifyTitle}</Link>
        </p>
      )}

      {entries && (
        <section className="mk-shelf" aria-labelledby="mk-shelf-h">
          <div className="mk-shelf-head">
            <h2 id="mk-shelf-h">{COPY.market.shelfTitle}</h2>
            <p>{t(COPY.market.shelfSince, week.since)}</p>
          </div>
          {week.cards.length === 0 ? <p className="mk-sub">{COPY.market.shelfEmpty}</p> : (
            <ul className="mk-shelf-list">
              {week.cards.map((c) => (
                <li key={c.asset}>
                  <Link href={`/asset/${c.asset}`} className="mk-shelf-card">
                    <span className="mk-shelf-top">
                      <span className="mk-pill"><i aria-hidden="true" /><span className="mk-mono">{c.short}</span></span>
                      <span className="mk-sub">{categoryLabel(c.category)}</span>
                    </span>
                    <span className="mk-shelf-name" data-user-text="">{c.name}</span>
                    <span className="num mk-shelf-meta">{badgeText(c)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <div className="mk-layout">
        <aside className="mk-rail" aria-labelledby="mk-filter-h">
          <div className="mk-rail-head">
            <h2 id="mk-filter-h"><Sliders size={17} aria-hidden="true" />{COPY.market.filterTitle}</h2>
            <button type="button" className="mk-link-btn" onClick={reset}>{COPY.market.filterReset}</button>
          </div>
          <FilterFields cards={cards} filter={filter} onChange={setFilter} idPrefix="rail" />
          <p className="mk-rail-note">{COPY.market.filterNote}</p>
        </aside>

        <section className="mk-results" aria-labelledby="mk-all-h">
          <div className="mk-chips" role="group" aria-label={COPY.market.filterCategory}>
            <button type="button" className="mk-chip mk-chip-filter" data-testid="filter-sheet-open" {...sheet.openerProps}>
              <Sliders size={15} aria-hidden="true" />{COPY.market.phoneFilter} <span className="num">{nActive}</span>
            </button>
            {ASSET_CATEGORY.map((c) => (
              <button key={c.code} type="button" className="mk-chip" aria-pressed={filter.categories.includes(c.code)} onClick={() => toggleCategory(c.code)}>
                {categoryLabel(c.code)}
              </button>
            ))}
          </div>

          <div className="mk-toolbar">
            <h2 id="mk-all-h">
              {COPY.market.countLabel} <strong className="num">{t(COPY.market.countValue, { count: shown.length })}</strong>
              {nActive > 0 && <span className="mk-active"> {t(COPY.market.activeFilters, { count: nActive })}</span>}
            </h2>
            <label className="mk-sort">
              <span className="mk-sort-label">{COPY.market.sortLabel}</span>
              <select data-testid="sort-select" value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
                {SORT_KEYS.map((k) => <option key={k} value={k}>{SORT_LABEL[k]}</option>)}
              </select>
            </label>
          </div>

          {note && <p className="mk-note" role="status">{note}</p>}

          <div aria-live="polite">
            {!entries && !failed && <p className="muted-line" role="status">{COPY.common.loading}</p>}
            {failed && <p className="error-line" role="alert">{COPY.errors.unknown}</p>}
            {entries && cards.length === 0 && <p className="mk-sub">{COPY.market.noAssets}</p>}
            {entries && cards.length > 0 && shown.length === 0 && (
              <div className="mk-empty">
                <p className="mk-empty-title">{COPY.market.emptyTitle}</p>
                <p className="mk-sub">{COPY.market.emptyLead}</p>
                <button type="button" className="mk-dark-btn" onClick={reset}>{COPY.market.emptyReset}</button>
              </div>
            )}
          </div>

          {shown.length > 0 && (
            <div className="mk-grid">
              {shown.map((c) => <AssetCard key={c.asset} card={c} onNote={setNote} onFull={() => setFull(true)} />)}
            </div>
          )}
          <p className="mk-list-note">{COPY.market.listNote}</p>
        </section>
      </div>

      <Sheet name="market-filter" open={sheet.open} onClose={sheet.hide} title={COPY.market.filterTitle}>
        <div className="mk-sheet-body">
          <FilterFields cards={cards} filter={filter} onChange={setFilter} groups={['area', 'recent', 'docs']} idPrefix="sheet" />
          <div className="mk-sheet-acts">
            <button type="button" className="mk-line-btn" onClick={reset}>{COPY.market.emptyReset}</button>
            <button type="button" className="mk-main-btn" onClick={sheet.hide}>{t(COPY.market.phoneShow, { count: shown.length })}</button>
          </div>
        </div>
      </Sheet>

      {canCompare && <CompareTray info={trayInfo} full={full} onDismissFull={() => setFull(false)} />}
    </div>
  );
}
