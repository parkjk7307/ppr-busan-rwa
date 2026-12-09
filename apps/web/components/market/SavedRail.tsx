'use client';
// 둘러보기의 오른쪽 칸: 저장한 자산("세 칸 작업대", live-demo 브랜치, DECISIONS D-LIVE-23, 사용자 결정 2026-12-08). 승인된 증권사에게만.
// - 넓은 화면(1181px 이상)의 둘러보기에서 날개 서랍(D-LIVE-19)을 대신해 늘 보임. 좁은 화면과 다른 화면에서는 날개 서랍 그대로
// - 목록은 기존 "저장하기" 모음(lib/saved-store.ts, 서버 값) 그대로, 최근에 저장한 것부터(순위 아님). 줄을 누르면 표의 그 자산을 고름
// - 저장하면 줄이 늘어나며 들어오고 수가 넘어감. 첫 화면에서는 움직이지 않음, 줄이기 설정이면 바로 바뀜
// - 이름표: saved-rail, saved-rail-row(data-asset), saved-rail-count
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { COPY, t } from '../../lib/copy';
import { loadSaved, savedCards, useSavedSet } from '../../lib/saved-store';
import { agoText, type MarketCard } from '../../lib/market-view';
import { EASE, MOTION, play } from '../../lib/motion';
import { useSourcing } from '../useSourcing';
import { LineBadge } from './LineMark';

const S = COPY.market.savedDrawer;
const B = COPY.market.browse;

export function SavedRail({ accountId, cards, onPick }: { accountId: string; cards: MarketCard[]; onPick(asset: string): void }) {
  const api = useSourcing();
  useEffect(() => { void loadSaved(api, accountId); }, [api, accountId]);
  const set = useSavedSet();
  const rows = useMemo(() => savedCards(cards, set), [cards, set]);
  const list = useRef<HTMLUListElement | null>(null);
  const count = useRef<HTMLSpanElement | null>(null);
  // 앞서 그린 줄(처음 읽어 온 목록에는 걸지 않음)
  const seen = useRef<Set<string> | null>(null);
  useLayoutEffect(() => {
    if (!set || cards.length === 0) return;
    const now = new Set(rows.map((c) => c.asset));
    const before = seen.current;
    seen.current = now;
    if (!before) return;
    for (const el of list.current?.querySelectorAll<HTMLElement>('[data-asset]') ?? []) {
      if (before.has(el.dataset.asset ?? '')) continue;
      play(el, [{ height: '0px', opacity: 0 }, { height: `${el.offsetHeight}px`, opacity: 1 }], { duration: MOTION.railGrow, delay: MOTION.railGrowDelay, easing: EASE, fill: 'backwards' });
    }
    if (before.size !== now.size) {
      play(count.current, [
        { transform: 'translateY(0)', opacity: 1 }, { transform: 'translateY(-55%)', opacity: 0, offset: 0.45 },
        { transform: 'translateY(55%)', opacity: 0, offset: 0.5 }, { transform: 'translateY(0)', opacity: 1 },
      ], { duration: MOTION.countTick, easing: EASE });
    }
  }, [rows, set, cards.length]);

  return (
    <aside className="bw-rail" aria-labelledby="bw-rail-h" data-testid="saved-rail">
      <h2 id="bw-rail-h" className="bw-rail-h">
        {S.title}
        <span ref={count} className="bw-rail-count num" data-testid="saved-rail-count" data-fly-target="saved">{set?.size ?? 0}</span>
      </h2>
      <ul ref={list} className="bw-rail-list">
        {rows.map((c) => (
          <li key={c.asset} data-testid="saved-rail-row" data-asset={c.asset}>
            <button type="button" className="bw-rail-item" onClick={() => onPick(c.asset)}>
              <LineBadge category={c.category} size="sm" />
              <span className="bw-rail-text">
                <span className="bw-rail-name" data-user-text="">{c.name}</span>
                <span className="bw-rail-sub num">{c.lastAt === null ? B.railNone : t(B.railAgo, { ago: agoText(c.lastAt, c.now) })}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      <p className="bw-rail-empty">{B.railHint}</p>
    </aside>
  );
}
