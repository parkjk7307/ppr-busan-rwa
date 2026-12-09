'use client';
// 둘러보기의 거르기 칸(캔버스 Main의 왼쪽 필터, Phone의 필터 시트). 자산 종류(여럿 고름, 옆의 수), 최근 올림(하나), 문서(필수 문서를 모두 올린 곳),
// 지역(여럿, 옆의 수). 옆의 수 = 다른 거르기는 그대로 두고 그 칸을 켰을 때 남을 곳(passes의 skip). groups로 보일 묶음을 고름
import { ASSET_CATEGORY } from '@ppr/core';
import { COPY } from '../../lib/copy';
import { LineBadge } from './LineMark';
import { AREA_KEYS, RECENT_KEYS, categoryLabel, passes, type AreaKey, type MarketCard, type MarketFilter, type RecentKey } from '../../lib/market-view';

const RECENT_LABEL: Record<RecentKey, string> = { all: COPY.market.recent.all, 7: COPY.market.recent.d7, 30: COPY.market.recent.d30, 90: COPY.market.recent.d90 };
type Group = 'category' | 'recent' | 'docs' | 'area';

export function FilterFields({ cards, filter, onChange, groups = ['category', 'recent', 'docs', 'area'], idPrefix, badges = false }: {
  cards: MarketCard[];
  filter: MarketFilter;
  onChange(f: MarketFilter): void;
  groups?: Group[];
  idPrefix: string;
  /** 자산 종류 이름 앞에 노선 색 표시를 붙임(둘러보기 거르기 단추, D-LIVE-23) */
  badges?: boolean;
}) {
  const toggle = <T,>(list: T[], v: T): T[] => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  return (
    <>
      {groups.includes('category') && (
        <fieldset className="mk-grp">
          <legend>{COPY.market.filterCategory}</legend>
          {ASSET_CATEGORY.map((c) => {
            const n = cards.filter((x) => x.category === c.code && passes(x, filter, 'categories')).length;
            return (
              <label key={c.code} className="mk-ck">
                <input type="checkbox" checked={filter.categories.includes(c.code)} onChange={() => onChange({ ...filter, categories: toggle(filter.categories, c.code) })} />
                {badges && <LineBadge category={c.code} size="sm" />}
                <span className="mk-ck-label">{categoryLabel(c.code)}</span>
                <span className="num mk-cnt">{n}</span>
              </label>
            );
          })}
        </fieldset>
      )}
      {groups.includes('recent') && (
        <fieldset className="mk-grp">
          <legend>{COPY.market.filterRecent}</legend>
          {RECENT_KEYS.map((k) => (
            <label key={k} className="mk-ck">
              <input type="radio" name={`${idPrefix}-recent`} checked={filter.recent === k} onChange={() => onChange({ ...filter, recent: k })} />
              <span className="mk-ck-label">{RECENT_LABEL[k]}</span>
            </label>
          ))}
        </fieldset>
      )}
      {groups.includes('docs') && (
        <fieldset className="mk-grp">
          <legend>{COPY.market.filterDocs}</legend>
          <label className="mk-ck">
            <input type="checkbox" checked={filter.fullDocs} onChange={(e) => onChange({ ...filter, fullDocs: e.target.checked })} />
            <span className="mk-ck-label">{COPY.market.filterFullDocs}</span>
          </label>
        </fieldset>
      )}
      {groups.includes('area') && (
        <fieldset className="mk-grp">
          <legend>{COPY.market.filterArea}</legend>
          {AREA_KEYS.map((a: AreaKey) => {
            const n = cards.filter((x) => x.area === a && passes(x, filter, 'areas')).length;
            return (
              <label key={a} className="mk-ck">
                <input type="checkbox" checked={filter.areas.includes(a)} onChange={() => onChange({ ...filter, areas: toggle(filter.areas, a) })} />
                <span className="mk-ck-label">{COPY.market.areas[a]}</span>
                <span className="num mk-cnt">{n}</span>
              </label>
            );
          })}
        </fieldset>
      )}
    </>
  );
}
