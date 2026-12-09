'use client';
// 둘러보기 표 위의 거르기 단추 줄("세 칸 작업대", live-demo 브랜치, DECISIONS D-LIVE-23, 사용자 결정 2026-12-08). 넓은 화면에서 왼쪽 필터 칸을 대신함.
// - 자산 종류·지역·최근 올림은 단추를 누르면 아래에 고르는 상자가 뜸(칸의 내용은 기존 FilterFields 그대로, 옆의 수 포함). 바깥을 누르거나 Esc로 닫음
// - "필수 문서를 모두 올린 곳"은 켜고 끄는 단추. 고른 것이 있으면 단추가 먹색으로 바뀌고 고른 수·값을 글로 적음(색만으로 나타내지 않음)
// - 화면을 잠그지 않음(덮개 없음). 폰(759px 이하)은 기존 필터 시트를 씀
// - 이름표: filter-chip(data-group), filter-menu, filter-full-docs(옛 interest-full-only를 대신함), filter-reset
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import ChevronDown from '@neaticons/react/sharp-stroke/chevron-down';
import Check from '@neaticons/react/sharp-stroke/check';
import { COPY, t } from '../../lib/copy';
import { activeFilterCount, type MarketCard, type MarketFilter } from '../../lib/market-view';
import { EASE, MOTION, play } from '../../lib/motion';
import { FilterFields } from './FilterFields';

type Group = 'category' | 'area' | 'recent';
const B = COPY.market.browse;
const RECENT_TEXT: Record<string, string> = { 7: COPY.market.recent.d7, 30: COPY.market.recent.d30, 90: COPY.market.recent.d90 };

export function FilterChips({ cards, filter, onChange, onReset }: { cards: MarketCard[]; filter: MarketFilter; onChange(f: MarketFilter): void; onReset(): void }) {
  const [open, setOpen] = useState<Group | null>(null);
  const root = useRef<HTMLDivElement | null>(null);
  const menu = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (root.current && !root.current.contains(e.target as Node)) setOpen(null); };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(null);
      root.current?.querySelector<HTMLElement>(`[data-group="${open}"]`)?.focus();
    };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, [open]);
  useLayoutEffect(() => {
    if (!open) return;
    play(menu.current, [{ opacity: 0, transform: 'scale(.95) translateY(-6px)' }, { opacity: 1, transform: 'none' }], { duration: MOTION.menuIn, easing: EASE });
  }, [open]);

  const chips: { group: Group; label: string; text: string; on: boolean }[] = [
    { group: 'category', label: COPY.market.filterCategory, on: filter.categories.length > 0,
      text: filter.categories.length ? t(B.chipCount, { label: COPY.market.filterCategory, count: filter.categories.length }) : COPY.market.filterCategory },
    { group: 'area', label: COPY.market.filterArea, on: filter.areas.length > 0,
      text: filter.areas.length ? t(B.chipCount, { label: COPY.market.filterArea, count: filter.areas.length }) : COPY.market.filterArea },
    { group: 'recent', label: COPY.market.filterRecent, on: filter.recent !== 'all',
      text: filter.recent !== 'all' ? t(B.chipValue, { label: COPY.market.filterRecent, value: RECENT_TEXT[filter.recent] ?? '' }) : COPY.market.filterRecent },
  ];
  return (
    <div ref={root} className="bw-filters" role="group" aria-label={COPY.market.filterTitle}>
      <button
        type="button"
        className="bw-chip"
        data-testid="filter-all-kinds"
        data-on={filter.categories.length === 0 ? 'true' : 'false'}
        aria-pressed={filter.categories.length === 0}
        onClick={() => onChange({ ...filter, categories: [] })}
      >
        {B.allKinds}
      </button>
      {chips.map((c) => (
        <span key={c.group} className="bw-chip-wrap">
          <button
            type="button"
            className="bw-chip"
            data-testid="filter-chip"
            data-group={c.group}
            data-on={c.on ? 'true' : 'false'}
            aria-haspopup="true"
            aria-expanded={open === c.group}
            onClick={() => setOpen(open === c.group ? null : c.group)}
          >
            {c.text}
            <ChevronDown size={14} aria-hidden="true" />
          </button>
          {open === c.group && (
            <div ref={menu} className="bw-menu" data-testid="filter-menu" data-group={c.group}>
              <FilterFields cards={cards} filter={filter} onChange={onChange} groups={[c.group]} idPrefix="chip" badges />
            </div>
          )}
        </span>
      ))}
      <button
        type="button"
        className="bw-chip"
        data-testid="filter-full-docs"
        data-on={filter.fullDocs ? 'true' : 'false'}
        aria-pressed={filter.fullDocs}
        onClick={() => onChange({ ...filter, fullDocs: !filter.fullDocs })}
      >
        {filter.fullDocs && <Check size={14} aria-hidden="true" />}
        {COPY.market.filterFullDocs}
      </button>
      {activeFilterCount(filter) > 0 && (
        <button type="button" className="mk-link-btn bw-reset" data-testid="filter-reset" onClick={onReset}>{COPY.market.filterReset}</button>
      )}
    </div>
  );
}
