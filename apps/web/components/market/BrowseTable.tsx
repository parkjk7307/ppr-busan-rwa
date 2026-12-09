'use client';
// 둘러보기의 표("세 칸 작업대"의 왼쪽 칸, live-demo 브랜치, DECISIONS D-LIVE-23, 사용자 결정 2026-12-08). 자산 한 곳이 한 줄.
// - 줄: 책갈피(저장하기, 승인된 증권사만) / 종류 표시 + 이름 + 종류·지역 / 달마다 올린 기록(노선) / 필수 문서 올라온 수 / 마지막 올림
// - 줄을 누르면 가운데 칸에서 그 자산을 살펴봄(넓은 화면). 좁은 화면(820px 이하)은 가운데 칸이 없어 바로 자산 상세로 감. 이름은 자산 상세 링크 그대로
// - 차례는 받은 그대로(고른 정렬). 기록 수로 정렬하지 않음. 점수·순위·표시 없음
// - 증권사의 첫 칸(intro)은 처음 그릴 때 줄이 위에서부터 차례로 들어옴(D-LIVE-38). 그 밖의 표는 첫 화면에서 움직이지 않음
// - 탭·거르기·정렬이 바뀌면 빠질 줄이 먼저 옅어지고, 남은 줄이 제자리로 옮겨 가고, 새 줄이 들어옴. 화면을 잠그지 않음, 줄이기 설정이면 바로 바뀜
// - 이름표: asset-row(data-asset, 7-3번 4절), mine-mark, mock-mark, save-button. 필수 문서 칸은 옛 카드와 같은 .mk-req
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { formatKst } from '@ppr/core';
import { COPY, t } from '../../lib/copy';
import { agoText, categoryLabel, type MarketCard } from '../../lib/market-view';
import { EASE, MOTION, calm, play } from '../../lib/motion';
import { SaveButton } from './CardActions';
import { LineBadge, StationLine } from './LineMark';
import { lineStripOf } from '../../lib/line-strip';

const B = COPY.market.browse;
/** 가운데 칸이 옆에 보이는 폭(styles/screens/browse.css의 821px과 같음) */
export const PANE_QUERY = '(min-width: 821px)';
const sameOrder = (a: MarketCard[], b: MarketCard[]) => a.length === b.length && a.every((c, i) => c.asset === b[i]!.asset);

export function BrowseTable({ rows, selected, onSelect, onNote, head = true, intro = false }: {
  /** 처음 그릴 때 줄이 위에서부터 차례로 들어옴(증권사의 첫 칸만, D-LIVE-38). 주지 않으면 첫 화면에서는 움직이지 않음 */
  intro?: boolean;
  /** 표 머리(칸 이름)를 그릴지. 한 화면의 둘째 표(증권사의 "아직 남은 곳" 칸, D-LIVE-37)는 그리지 않음 */
  head?: boolean;
  rows: MarketCard[];
  selected: string | null;
  onSelect(asset: string): void;
  onNote(text: string): void;
}) {
  const list = useRef<HTMLUListElement | null>(null);
  // 화면에 그린 줄. 빠질 줄이 옅어진 뒤에 새 차례로 바꿈
  const [shown, setShown] = useState(rows);
  const tops = useRef(new Map<string, number>());
  const turn = useRef(0);

  useEffect(() => {
    if (sameOrder(shown, rows)) { if (shown !== rows) setShown(rows); return; }
    const keep = new Set(rows.map((c) => c.asset));
    const leaving = [...(list.current?.querySelectorAll<HTMLElement>('[data-asset]') ?? [])].filter((el) => !keep.has(el.dataset.asset ?? ''));
    const my = ++turn.current;
    const settle = () => { if (my === turn.current) setShown(rows); };
    if (calm() || leaving.length === 0) { settle(); return; }
    let left = leaving.length;
    for (const el of leaving) {
      const an = play(el, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(.985)' }], { duration: MOTION.rowOut, easing: 'ease-out', fill: 'forwards' });
      if (!an) { settle(); return; }
      const done = () => { if (--left === 0) settle(); };
      an.onfinish = done;
      an.oncancel = done;
    }
  }, [rows, shown]);

  // 바뀐 뒤: 남은 줄은 옛 자리에서 새 자리로, 새 줄은 들어옴. 첫 화면에서는 걸지 않음
  useLayoutEffect(() => {
    const prev = tops.current;
    const next = new Map<string, number>();
    const first = prev.size === 0;
    let i = 0;
    for (const el of list.current?.querySelectorAll<HTMLElement>('[data-asset]') ?? []) {
      const key = el.dataset.asset ?? '';
      next.set(key, el.offsetTop);
      if (first) {
        if (intro) {
          play(el, [{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], {
            duration: MOTION.rowIn, delay: MOTION.rowInDelay + Math.min(i, MOTION.introRows) * MOTION.stationStep, easing: EASE, fill: 'backwards',
          });
        }
        i++;
        continue;
      }
      const was = prev.get(key);
      if (was === undefined) {
        play(el, [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: MOTION.rowIn, delay: MOTION.rowInDelay, easing: EASE, fill: 'backwards' });
      } else if (Math.abs(was - el.offsetTop) > 1) {
        play(el, [{ transform: `translateY(${was - el.offsetTop}px)` }, { transform: 'none' }], { duration: MOTION.rowMove, easing: EASE });
      }
    }
    tops.current = next;
    // intro는 처음 그릴 때만 봄(바뀌어도 다시 걸지 않음)
  }, [shown]);

  const pick = (e: React.MouseEvent, asset: string) => {
    // 넓은 화면: 가운데 칸에서 살펴봄. 좁은 화면·새 창 열기(보조 단추·조합 글쇠)는 링크 그대로 자산 상세로
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    if (typeof window.matchMedia !== 'function' || !window.matchMedia(PANE_QUERY).matches) return;
    e.preventDefault();
    onSelect(asset);
  };
  const arrows = (e: React.KeyboardEvent) => {
    const d = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    if (!d) return;
    const links = [...(list.current?.querySelectorAll<HTMLAnchorElement>('.mk-card-link') ?? [])];
    const i = links.indexOf(document.activeElement as HTMLAnchorElement);
    const to = links[i + d];
    if (i < 0 || !to) return;
    e.preventDefault();
    to.focus();
    const asset = to.closest<HTMLElement>('[data-asset]')?.dataset.asset;
    if (asset && window.matchMedia?.(PANE_QUERY).matches) onSelect(asset);
  };

  // 표 머리의 달 범위(모든 줄이 같은 열두 달)
  const cells0 = shown[0] ? lineStripOf(shown[0]).cells : null;
  const range = cells0 ? { from: cells0[0]!.m, to: cells0[cells0.length - 1]!.m } : null;
  return (
    <div className="bw-table">
      {head && (
        <div className="bw-th" aria-hidden="true">
          <span />
          <span>{B.colAsset}</span>
          <span className="bw-c-line">{range ? t(B.colMonthsRange, range) : B.colMonths}</span>
          <span>{B.colDocs}</span>
          <span className="bw-c-last">{B.colLast}</span>
        </div>
      )}
      <ul ref={list} className="bw-rows" onKeyDown={arrows}>
        {shown.map((c) => {
          return (
            <li key={c.asset} className="bw-row" data-testid="asset-row" data-asset={c.asset} data-mine={c.mine ? 'true' : undefined} aria-current={selected === c.asset ? 'true' : undefined}>
              <span className="bw-c-save">
                {c.actions.includes('save') && <SaveButton asset={c.asset} name={c.name} onNote={onNote} icon category={c.category} />}
              </span>
              <span className="bw-name">
                <LineBadge category={c.category} />
                <span className="bw-name-text">
                  <Link href={`/asset/${c.asset}`} className="mk-card-link bw-title" data-user-text="" title={c.name} onClick={(e) => pick(e, c.asset)}>{c.name}</Link>
                  <span className="bw-sub">
                    {c.mine && <span className="mk-mine" data-testid="mine-mark">{COPY.market.mine}</span>}
                    <span>{categoryLabel(c.category)} · <span data-user-text="">{c.region}</span></span>
                  </span>
                </span>
              </span>
              <span className="bw-c-line"><StationLine category={c.category} strip={lineStripOf(c)} /></span>
              <span className="bw-c-docs mk-req num">
                <span aria-hidden="true"><b>{c.reqDone}</b> / {c.reqTotal}</span>
                <span className="visually-hidden">{t(COPY.market.reqLine, { total: c.reqTotal, done: c.reqDone })}</span>
              </span>
              <span className="bw-c-last num">
                {c.lastAt === null ? <span>{B.lastNone}</span> : (
                  <>
                    <b>{agoText(c.lastAt, c.now)}</b>
                    <span>{formatKst(c.lastAt).slice(5)}</span>
                  </>
                )}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
