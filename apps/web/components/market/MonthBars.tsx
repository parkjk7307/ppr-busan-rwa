// 달 칸(캔버스 Main·Asset·Shortlist의 .bar): 칸 하나가 한 달, 채운 칸 = 그달에 문서를 올림, 빈 칸 = 안 올림.
// 색만으로 나타내지 않음: 채운 칸은 메운 사각형, 빈 칸은 테두리만(모양). 읽개에는 role="img" + 글(몇 달 중 몇 달)
import type { MonthStrip } from '../../lib/market-view';

export function MonthBars({ strip, label, size = 'md' }: { strip: MonthStrip; label: string; size?: 'md' | 'lg' }) {
  return (
    <div className={`mk-bars mk-bars-${size}`} role="img" aria-label={label}>
      {strip.cells.map((c) => (
        <span key={`${c.y}-${c.m}`} className={c.on ? 'mk-bar mk-bar-on' : 'mk-bar mk-bar-off'} />
      ))}
    </div>
  );
}
