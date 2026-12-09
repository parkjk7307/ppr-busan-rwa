'use client';
// 자산 종류의 둥근 표시와 노선("노선 색" 테마, live-demo 브랜치, DECISIONS D-LIVE-23, 사용자 결정 2026-12-08).
// - LineBadge: 종류의 노선 색 바탕 + 종류 이름의 첫 글자. 꾸밈(aria-hidden)이라 옆에 종류 이름을 늘 함께 적음
// - StationLine: 달마다 역 하나. 채운 역 = 그달에 문서를 올림, 빈 역(테두리만) = 올림 없음. 색만으로 나타내지 않음(모양 + 읽개 글)
// - 모의 역(D-LIVE-25): 모의 이력만 있는 달은 점선 테두리 + 옅은 채움, 마우스 올림 글과 읽개 글에 "모의 이력". 줄 옆이나 표 머리에 "모의" 글을 함께 둠
//   playKey가 바뀌면(사람이 다른 자산을 고르면) 선이 그려지고 역이 차례로 채워짐. 첫 화면에서는 움직이지 않음, 줄이기 설정이면 끝 모습 그대로
// - 색 값은 styles/tokens.css의 --cat-번호(lib/category-line.ts가 --c로 넘김)
import { useEffect, useRef } from 'react';
import { COPY, t } from '../../lib/copy';
import { categoryLine, lineStyle, stationCells } from '../../lib/category-line';
import { stripLabel, type MonthStrip } from '../../lib/market-view';
import type { LineStrip } from '../../lib/line-strip';
import { MOTION, EASE, play } from '../../lib/motion';

export function LineBadge({ category, size = 'md' }: { category: number; size?: 'sm' | 'md' }) {
  return <span className="bw-badge" data-size={size} style={lineStyle(category)} aria-hidden="true">{categoryLine(category).glyph}</span>;
}

export function StationLine({ category, strip, big = false, playKey }: { category: number; strip: MonthStrip | LineStrip; big?: boolean; playKey?: string }) {
  const root = useRef<HTMLSpanElement | null>(null);
  const first = useRef(true);
  useEffect(() => {
    // 첫 화면에서는 걸지 않음. 고른 자산이 바뀐 뒤에만
    if (first.current) { first.current = false; return; }
    const el = root.current;
    if (!el || playKey === undefined) return;
    play(el.querySelector('.bw-track'), [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], { duration: MOTION.lineDraw, easing: EASE });
    const blank = getComputedStyle(el).getPropertyValue('--surface').trim() || 'transparent';
    el.querySelectorAll<HTMLElement>('.bw-st[data-on="true"]').forEach((st) => {
      const i = Number(st.dataset.i ?? 0);
      play(st, [{ backgroundColor: blank, transform: 'scale(.55)' }, {}], {
        duration: MOTION.stationFill, delay: MOTION.stationLead + i * MOTION.stationStep, easing: EASE, fill: 'backwards',
      });
    });
  }, [playKey]);
  const cells = stationCells(strip);
  const B = COPY.market.browse;
  const anyMock = cells.some((c) => c.mock);
  return (
    <span
      ref={root}
      className="bw-line"
      data-big={big ? 'true' : 'false'}
      style={lineStyle(category)}
      role="img"
      aria-label={anyMock ? `${stripLabel(strip)} ${COPY.market.interest.mockNote}` : stripLabel(strip)}
    >
      <i className="bw-track" aria-hidden="true" />
      {cells.map((c) => (
        <i
          key={`${c.y}-${c.m}`}
          className="bw-st"
          data-on={c.on ? 'true' : 'false'}
          data-mock={c.mock ? 'true' : undefined}
          data-i={c.i}
          title={t(c.mock ? B.stationMock : c.on ? B.stationOn : B.stationOff, { month: c.m })}
          aria-hidden="true"
        />
      ))}
    </span>
  );
}

/** 노선 아래 달 이름: 처음·끝과 석 달마다 */
export function StationMonths({ strip }: { strip: MonthStrip | LineStrip }) {
  const last = strip.cells.length - 1;
  return (
    <span className="bw-months num" aria-hidden="true">
      {strip.cells.map((c, i) => (
        <span key={`${c.y}-${c.m}`}>{i === 0 || i === last || (i % 3 === 0 && last - i > 1) ? t(COPY.market.grass.monthLabel, { month: c.m }) : ''}</span>
      ))}
    </span>
  );
}

/** 노선 아래 범례: 채운 역 / 빈 역, 모의 역이 있으면 그것도 */
export function StationLegend({ mock }: { mock: boolean }) {
  const B = COPY.market.browse;
  return (
    <p className="bw-legend">
      <span><i className="bw-st" data-on="true" aria-hidden="true" />{B.legendOn}</span>
      <span><i className="bw-st" data-on="false" aria-hidden="true" />{B.legendOff}</span>
      {mock && <span><i className="bw-st" data-on="true" data-mock="true" aria-hidden="true" />{B.legendMock}</span>}
    </p>
  );
}
