/**
 * 화면 움직임의 한곳("세 칸 작업대", live-demo 브랜치, DECISIONS D-LIVE-23, 사용자 결정 2026-12-08: 시연한 움직임 그대로).
 * - 모두 한 번 하고 끝남(반복 없음). 사람이 누른 뒤나 자료가 바뀐 뒤에만 걸고, 첫 화면을 그릴 때는 걸지 않음
 *   (로그인 화면만 다름, D-LIVE-33: 들어올 때 한 번 걸고, 꾸밈 그림의 점 하나가 천천히 되풀이해 돎.
 *    증권사 둘러보기의 첫 칸도 다름, D-LIVE-38: 칸이 처음 보일 때 한 번 걸고, 머리의 점 하나가 천천히 오감)
 * - 줄이기 설정(prefers-reduced-motion: reduce)이면 걸지 않고 바로 끝 모습
 * - 화면을 잠그지 않음: 움직이는 동안에도 누를 수 있음
 * - CSS 전환은 240ms 이하(test/design-tokens.test.ts) 그대로. 그보다 긴 넷(노선 그리기, 날아가는 표시, 알림 수 튀어나옴, 종 흔들림)만 여기에서 걺
 */
export const EASE = 'cubic-bezier(.23,1,.32,1)';

/** 움직임 길이(ms). 시연에서 승인받은 값 */
export const MOTION = {
  /** 고른 자산 칸: 나가기 / 들어오기 */
  paneOut: 90,
  paneIn: 260,
  /** 노선: 선 그리기, 역 하나 채우기, 역 사이 늦춤, 첫 역 늦춤 */
  lineDraw: 520,
  stationFill: 300,
  stationStep: 34,
  stationLead: 60,
  /** 표 줄: 빠지기 / 자리 옮기기 / 들어오기 */
  rowOut: 120,
  rowMove: 300,
  rowIn: 240,
  rowInDelay: 60,
  /** 저장하기: 책갈피 튀기, 표시가 저장한 자산 칸으로 날아감, 칸의 줄이 늘어남, 수가 넘어감 */
  savePop: 240,
  saveFly: 420,
  railGrow: 280,
  railGrowDelay: 200,
  countTick: 300,
  /** 뜨는 상자(거르기 고르기), 비교함 띠 */
  menuIn: 190,
  trayIn: 240,
  /** 새 알림: 수 튀어나옴, 종 흔들림(한 번) */
  badgePop: 380,
  bellWiggle: 620,
  /**
   * 로그인 화면(D-LIVE-33, 사용자 요청 2026-12-09: 첫 화면이 심심함, 움직임으로 해 보고 싶게).
   * 들어올 때 한 번: 글과 칸이 떠오름(heroIn), 왼쪽 노선이 줄마다 차례로(heroLineStep), 오른쪽 노선도의 선이 그려짐(routeDraw, 선마다 routeStep 늦춤).
   * trainLoop만 되풀이함: 오른쪽 노선도 위를 천천히 도는 점(꾸밈 그림). 줄이기 설정이면 그리지 않음
   */
  heroIn: 420,
  heroLineStep: 90,
  routeDraw: 700,
  routeStep: 120,
  trainLoop: 9000,
  /**
   * 증권사 둘러보기의 첫 칸 "필수 문서를 모두 올린 곳"(D-LIVE-38, 사용자 요청 2026-12-09: 움직이는 강조).
   * 칸이 처음 보일 때 한 번: 머리의 노선이 그려지고 역이 차례로 채워짐(lineDraw·stationFill·stationStep 그대로), 줄이 위에서부터 차례로 들어옴(rowIn, 줄마다 stationStep 늦춤, introRows 줄까지만).
   * fullLoop만 되풀이함: 머리의 노선 위를 천천히 오가는 점(꾸밈 그림). 줄이기 설정이면 그리지 않음
   */
  fullLoop: 7000,
  introRows: 10,
} as const;

/** 줄이기 설정이거나 화면이 아니면 true */
export function calm(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return true;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** 요소에 한 번 하는 움직임을 걺. 줄이기 설정이거나 걸 수 없으면 null(끝 모습 그대로) */
export function play(el: Element | null | undefined, frames: Keyframe[], opts: KeyframeAnimationOptions): Animation | null {
  if (!el || calm() || typeof el.animate !== 'function') return null;
  return el.animate(frames, opts);
}

/** 저장한 자산 칸의 수 자리(날아가는 표시가 닿는 곳) */
export const FLY_TARGET = '[data-fly-target="saved"]';

/** 누른 단추에서 저장한 자산 칸으로 종류 표시가 날아감. 칸이 안 보이면(좁은 화면) 하지 않음 */
export function flyBadge(from: Element | null, glyph: string, colorVar: string): void {
  if (!from || calm() || typeof document === 'undefined') return;
  const to = document.querySelector<HTMLElement>(FLY_TARGET);
  if (!to || to.offsetParent === null) return;
  const f = from.getBoundingClientRect();
  const t = to.getBoundingClientRect();
  const g = document.createElement('span');
  g.className = 'bw-badge bw-fly';
  g.setAttribute('aria-hidden', 'true');
  g.style.setProperty('--c', colorVar);
  g.textContent = glyph;
  document.body.appendChild(g);
  const done = () => g.remove();
  const an = play(g, [
    { transform: `translate(${f.left + f.width / 2 - 15}px, ${f.top + f.height / 2 - 15}px) scale(1)`, opacity: 1 },
    { transform: `translate(${t.left - 8}px, ${t.top - 6}px) scale(.5)`, opacity: 0.15 },
  ], { duration: MOTION.saveFly, easing: 'cubic-bezier(.3,.7,.2,1)' });
  if (!an) { done(); return; }
  an.onfinish = done;
  an.oncancel = done;
}
