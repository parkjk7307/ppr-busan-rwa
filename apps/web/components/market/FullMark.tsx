'use client';
// 증권사 둘러보기 첫 칸 "필수 문서를 모두 올린 곳" 머리의 꾸밈 그림(live-demo 브랜치, DECISIONS D-LIVE-38, 사용자 요청 2026-12-09: 움직이는 강조).
// - 모든 역이 채워진 짧은 노선(채운 역 = 올림, 둘러보기 표의 노선과 같은 말). 표시·점수·순위가 아니고 글자도 없음(aria-hidden)
// - 처음 보일 때 한 번: 선이 그려지고 역이 왼쪽부터 채워짐. 그 뒤 점 하나가 노선 위를 천천히 오감(MOTION.fullLoop)
// - 줄이기 설정이면 움직이지 않고 끝 모습 그대로(점은 그리지 않음)
import { useEffect, useRef, useState } from 'react';
import { EASE, MOTION, calm, play } from '../../lib/motion';

/** 역의 수(꾸밈: 자산 종류마다 필수 문서 수가 달라 실제 수를 뜻하지 않음) */
const STATIONS = 7;
const GAP = 26;
const X0 = 10;
const Y = 10;
const X1 = X0 + (STATIONS - 1) * GAP;

export function FullMark() {
  const root = useRef<SVGSVGElement | null>(null);
  const [alive, setAlive] = useState(false);
  useEffect(() => {
    if (calm()) return;
    setAlive(true);
    const svg = root.current;
    if (!svg) return;
    play(svg.querySelector('.fm-line'), [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: MOTION.lineDraw, easing: EASE, fill: 'backwards' });
    svg.querySelectorAll<SVGCircleElement>('.fm-st').forEach((c, i) => {
      play(c, [{ opacity: 0, transform: 'scale(.4)' }, { opacity: 1, transform: 'none' }], { duration: MOTION.stationFill, delay: MOTION.stationLead + i * MOTION.stationStep, easing: EASE, fill: 'backwards' });
    });
  }, []);
  return (
    <svg ref={root} className="bw-fullmark" viewBox={`0 0 ${X1 + X0} ${Y * 2}`} width={X1 + X0} height={Y * 2} aria-hidden="true" focusable="false">
      <path className="fm-line" d={`M${X0} ${Y}H${X1}`} pathLength={1} />
      {Array.from({ length: STATIONS }, (_, i) => <circle key={i} className="fm-st" cx={X0 + i * GAP} cy={Y} r={4.5} />)}
      {alive && (
        <circle className="fm-train" r={6.5}>
          <animateMotion dur={`${MOTION.fullLoop / 1000}s`} repeatCount="indefinite" path={`M${X0} ${Y}H${X1}H${X0}`} />
        </circle>
      )}
    </svg>
  );
}
