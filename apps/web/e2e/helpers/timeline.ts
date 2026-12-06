/**
 * 시연 영상의 장면 시간표(영상 모드에서만 씀): 장면마다 장면 카드가 뜬 때와, 그 장면의 창마다 녹화가 시작된 때(ms).
 * test-results/demo-video-timeline.json에 남기면 `pnpm demo:video`의 정리 단계(scripts/demo-video.ts)가
 * 장면 영상을 장면 카드부터 자르고(앞의 가입 준비를 뺌), 창이 둘인 장면의 두 창을 같은 때에 맞춤.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from '@playwright/test';

export const TIMELINE_FILE = join('test-results', 'demo-video-timeline.json');
export type SceneTimeline = { cardAt?: number; windows: Record<string, number>; focus?: { at: number; name: string }[]; idle?: [number, number][] };

/** 지금 도는 시험 제목의 장면 번호("E2E-01 장면 1. …" → 1) */
function sceneNow(): number | null {
  const m = /장면 (\d)/.exec(test.info().title);
  return m ? Number(m[1]) : null;
}

function update(fn: (t: SceneTimeline) => void): void {
  const scene = sceneNow();
  if (scene === null) return;
  const all = existsSync(TIMELINE_FILE) ? (JSON.parse(readFileSync(TIMELINE_FILE, 'utf8')) as Record<string, SceneTimeline>) : {};
  const t = all[String(scene)] ?? { windows: {} };
  fn(t);
  all[String(scene)] = t;
  writeFileSync(TIMELINE_FILE, JSON.stringify(all, null, 2));
}

/** 창 이름(page 고정물은 '')과 녹화가 시작된 때 */
export const recordWindow = (name: string): void => update((t) => { t.windows[name] = Date.now(); });
/** 장면 카드가 뜬 때(장면마다 처음 한 번) */
export const recordCard = (): void => update((t) => { t.cardAt ??= Date.now(); });
/** 지금 움직이는 창(동작·자막·강조가 일어난 창). 창이 둘인 장면에서 정리 단계가 이 창만 크게 이어 붙임 */
export const recordFocus = (name: string): void => update((t) => {
  t.focus ??= [];
  if (t.focus.at(-1)?.name !== name) t.focus.push({ at: Date.now(), name });
});
/** 화면에 보일 것이 없는 구간(스크립트를 기다림 등). 정리 단계가 영상에서 자름 */
export const recordIdle = (from: number, to: number): void => update((t) => { (t.idle ??= []).push([from, to]); });
