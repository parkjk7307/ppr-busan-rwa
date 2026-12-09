'use client';
// 로그인 화면 오른쪽의 꾸밈 그림(live-demo, DECISIONS D-LIVE-33, 사용자 요청 2026-12-09: "오른쪽에 우리 플랫폼과 관련된 배경").
// - 자산 종류마다 노선 색 하나인 노선도: 선 = 자산 하나의 기록, 역 = 문서를 올린 달(채운 역)과 안 올린 달(빈 역). 둘러보기의 노선과 같은 말
// - 실제 자산의 기록이 아님(꾸밈). 글자가 없고 aria-hidden. 화면 아래 모의 띠는 그대로
// - 들어올 때 선이 한 번 그려지고(lib/motion.ts routeDraw), 점 둘이 선 위를 천천히 돎(trainLoop). 줄이기 설정이면 움직이지 않고 점도 그리지 않음
import { useEffect, useRef, useState } from 'react';
import { EASE, MOTION, calm, play } from '../lib/motion';

type Route = { cat: number; d: string; stations: [number, number, 0 | 1][]; train?: boolean };

const ROUTES: Route[] = [
  { cat: 6, train: true, d: 'M -40 150 H 250 L 370 270 H 700 L 820 150 H 1240',
    stations: [[70, 150, 1], [180, 150, 1], [310, 210, 1], [430, 270, 0], [560, 270, 1], [700, 270, 1], [760, 210, 1], [900, 150, 1], [1010, 150, 0], [1120, 150, 1]] },
  { cat: 2, train: true, d: 'M 1240 860 H 880 L 760 760 H 400 L 300 860 H -40',
    stations: [[1130, 860, 1], [1010, 860, 1], [880, 860, 0], [820, 810, 1], [700, 760, 1], [580, 760, 1], [460, 760, 0], [350, 810, 1], [220, 860, 1], [90, 860, 1]] },
  { cat: 7, d: 'M 150 -40 V 330 L 250 430 V 700 L 130 820 V 1040',
    stations: [[150, 60, 0], [150, 240, 1], [200, 380, 0], [250, 500, 0], [250, 620, 1], [190, 760, 0], [130, 940, 1]] },
  { cat: 5, d: 'M 1060 -40 V 260 L 960 360 V 640 L 1080 760 V 1040',
    stations: [[1060, 50, 1], [1060, 250, 1], [1010, 310, 0], [960, 440, 1], [960, 560, 1], [1020, 700, 1], [1080, 940, 0]] },
  { cat: 1, d: 'M 520 1040 V 950 L 600 870 H 700',
    stations: [[520, 990, 1], [560, 910, 0], [700, 870, 1]] },
];

export function LoginMap() {
  const root = useRef<SVGSVGElement | null>(null);
  // 점은 줄이기 설정이 아닐 때만 그림(서버에서 그린 것과 어긋나지 않게 화면에서 켬)
  const [alive, setAlive] = useState(false);
  useEffect(() => {
    if (calm()) return;
    setAlive(true);
    const svg = root.current;
    if (!svg) return;
    svg.querySelectorAll<SVGPathElement>('.lm-route').forEach((p, i) => {
      play(p, [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: MOTION.routeDraw, delay: i * MOTION.routeStep, easing: EASE, fill: 'backwards' });
    });
    svg.querySelectorAll<SVGCircleElement>('.lm-st').forEach((c) => {
      const at = Number(c.dataset.i ?? 0);
      play(c, [{ opacity: 0 }, { opacity: 1 }], { duration: MOTION.stationFill, delay: MOTION.routeDraw * 0.45 + at * MOTION.stationStep, easing: EASE, fill: 'backwards' });
    });
  }, []);
  return (
    <svg ref={root} className="login-map" viewBox="0 0 1200 1000" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
      {ROUTES.map((r) => (
        <g key={r.cat} className="lm-line" style={{ ['--c' as string]: `var(--cat-${r.cat})` }}>
          <path className="lm-route" d={r.d} pathLength={1} />
          {r.stations.map(([x, y, on], k) => <circle key={k} className="lm-st" data-on={on ? 'true' : 'false'} data-i={k} cx={x} cy={y} r={9} />)}
          {alive && r.train && (
            <circle className="lm-train" r={8}>
              <animateMotion dur={`${MOTION.trainLoop / 1000}s`} repeatCount="indefinite" path={r.d} />
            </circle>
          )}
        </g>
      ))}
    </svg>
  );
}
