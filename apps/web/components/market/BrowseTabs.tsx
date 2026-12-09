'use client';
// 둘러보기 표 위의 모아 보기 탭("세 칸 작업대", live-demo 브랜치, DECISIONS D-LIVE-23, 사용자 결정 2026-12-08).
// - "새로 올라온 기록" 칸의 묶음(D-LIVE-5·21·22)을 같은 표 위의 탭으로 옮김: 전체 / 이번 주 새 문서 / 필수 문서 1~2개 남음 / 꾸준히 올림 / 저장한 곳과 비슷
// - 탭은 조건으로 거르기만 함. 줄의 차례는 고른 정렬 그대로(점수·순위 없음). 옆의 수는 그 조건에 드는 자산 수
// - 모의 이력이 섞인 것은 표 아래 한 줄로 알림(와이어플로우처럼 탭에는 표시를 두지 않음, D-LIVE-26). 고른 탭 아래의 선이 옮겨 감(전환 240ms 이하)
// - 이름표: browse-tabs, browse-tab(data-tab), 묶음에서 물려받은 recent-new-bundle·steady-bundle·near-bundle·similar-bundle, mock-mark
import { useLayoutEffect, useRef, useState } from 'react';
import { COPY } from '../../lib/copy';
import { tabLabel, type BrowseTab, type TabView } from '../../lib/browse-tabs';

const LEGACY_ID: Partial<Record<BrowseTab, string>> = { week: "recent-new-bundle", steady: "steady-bundle", near: "near-bundle", similar: "similar-bundle" };

export function BrowseTabs({ keys, tabs, value, onChange, panelId }: {
  keys: BrowseTab[];
  tabs: Record<BrowseTab, TabView>;
  value: BrowseTab;
  onChange(key: BrowseTab): void;
  panelId: string;
}) {
  const root = useRef<HTMLDivElement | null>(null);
  const [bar, setBar] = useState<{ x: number; w: number } | null>(null);
  useLayoutEffect(() => {
    const place = () => {
      const on = root.current?.querySelector<HTMLElement>('[aria-selected="true"]');
      if (on) setBar({ x: on.offsetLeft, w: on.offsetWidth });
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [value, keys.length, tabs]);
  const move = (e: React.KeyboardEvent, i: number) => {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const next = keys[(i + d + keys.length) % keys.length]!;
    onChange(next);
    root.current?.querySelector<HTMLElement>(`[data-tab="${next}"]`)?.focus();
  };
  return (
    <div ref={root} className="bw-tabs" role="tablist" aria-label={COPY.market.browse.tabsLabel} data-testid="browse-tabs">
      {keys.map((k, i) => (
        <button
          key={k}
          type="button"
          role="tab"
          className="bw-tab"
          aria-selected={value === k}
          aria-controls={panelId}
          tabIndex={value === k ? 0 : -1}
          data-tab={k}
          data-testid={LEGACY_ID[k] ?? 'browse-tab'}
          onClick={() => onChange(k)}
          onKeyDown={(e) => move(e, i)}
        >
          {tabLabel(k)}
          <b className="num">{tabs[k].assets.size}</b>
        </button>
      ))}
      <span className="bw-tab-bar" aria-hidden="true" style={bar ? { transform: `translateX(${bar.x}px)`, width: `${bar.w}px` } : undefined} />
    </div>
  );
}
