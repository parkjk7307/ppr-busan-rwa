/**
 * 시연 영상의 사람 속도(사용자 요청 2026-12-06 "AI가 움직인 티가 남"). `pnpm demo:video`(PPR_E2E_VIDEO=1)에서만 켬.
 * - 보이는 커서: 페이지에 커서 그림을 끼워 넣고, 누르기 전에 커서를 곡선으로 천천히 옮긴 뒤 잠깐 멈췄다가 누름.
 * - 입력: 글자를 한 글자씩 침. 결과가 fill과 다르면(입력칸이 글자를 바꾸는 경우) fill로 되돌려 시험의 값은 그대로.
 * - 파일 넣기: 보이는 넣는 곳(부모 칸)으로 커서를 옮기고 멈춘 뒤 넣음. 화면을 열거나 다시 열면 읽을 시간을 둠.
 * - 시험의 동작과 기대는 바꾸지 않음: 원래 메서드를 그대로 부르고 앞뒤에 움직임과 멈춤만 더함.
 *   humanize(page)로 등록한 창만 늦추고, 녹화하지 않는 창(운영자 승인 등)은 전과 같은 속도.
 * - 커서와 누름 표시는 닫힌 shadow root, aria-hidden, pointer-events: none이라 화면 글자·누르기에 섞이지 않음.
 */
import { readFileSync } from 'node:fs';
import { basename, extname } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { videoMode } from './mode';
import { recordFocus, recordWindow } from './timeline';

type Pt = { x: number; y: number };

/** 누르기 전 멈춤, 누른 뒤 멈춤, 화면을 연 뒤 멈춤, 한 글자 간격(ms) */
const HOVER_MS = 300;
const AFTER_MS = 350;
const NAV_MS = 800;
const TYPE_MS = 55;
const DROP_MS = 600;

/** 자막을 읽는 시간: 글자 수에 비례, 2초~4.5초(3분 안 영상에 맞춤, 2026-12-06) */
export function readMs(text: string): number {
  return Math.min(4_500, Math.max(2_000, 900 + text.length * 50));
}

/** 커서가 지나는 점들(끝점 포함). 가속·감속(ease-in-out)하고 가운데가 거리의 6%만큼 휨. 거리 18px에 한 걸음, 10~48걸음 */
export function cursorPath(from: Pt, to: Pt): Pt[] {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 1) return [{ ...to }];
  const steps = Math.min(48, Math.max(10, Math.round(dist / 18)));
  const nx = -dy / dist;
  const ny = dx / dist;
  const bend = dist * 0.06;
  const out: Pt[] = [];
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const e = t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
    const arc = Math.sin(Math.PI * t) * bend;
    out.push(i === steps ? { ...to } : { x: from.x + dx * e + nx * arc, y: from.y + dy * e + ny * arc });
  }
  return out;
}

const humanPages = new WeakSet<Page>();
const pageNames = new WeakMap<Page, string>();
/** humanize에 준 창 이름(page 고정물은 ''). 영상 모드가 아니면 '' */
export const nameOf = (page: Page): string => pageNames.get(page) ?? '';

const lastPos = new WeakMap<Page, Pt>();
let patched = false;

/** 페이지 안: 커서 그림과 누름 표시. 위치는 sessionStorage에 남겨 화면이 바뀌어도 같은 자리에서 시작 */
function cursorScript(): void {
  const KEY = '__ppr_cursor';
  const mount = () => {
    if ((window as unknown as { __pprCursor?: boolean }).__pprCursor) return;
    (window as unknown as { __pprCursor?: boolean }).__pprCursor = true;
    const host = document.createElement('div');
    host.setAttribute('aria-hidden', 'true');
    host.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;z-index:2147483600;pointer-events:none;';
    const root = host.attachShadow({ mode: 'closed' });
    const arrow = document.createElement('div');
    arrow.style.cssText = 'position:fixed;left:0;top:0;width:26px;height:26px;pointer-events:none;transform:translate(-2px,-2px);will-change:left,top;';
    arrow.innerHTML = '<svg width="26" height="26" viewBox="0 0 26 26"><path d="M3 2 L3 20 L8 15.5 L11.5 23 L14.6 21.6 L11.2 14.3 L18 14.3 Z" fill="black" stroke="white" stroke-width="1.6" stroke-linejoin="round"/></svg>';
    const ring = document.createElement('div');
    ring.style.cssText = 'position:fixed;left:0;top:0;width:34px;height:34px;margin:-17px 0 0 -17px;border-radius:50%;border:3px solid var(--accent);opacity:0;pointer-events:none;transition:transform .45s ease-out, opacity .45s ease-out;transform:scale(.4);';
    root.append(ring, arrow);
    document.documentElement.append(host);
    const place = (x: number, y: number) => {
      arrow.style.left = `${x}px`;
      arrow.style.top = `${y}px`;
      try { sessionStorage.setItem(KEY, `${x},${y}`); } catch { /* 저장 안 되면 다음 움직임에서 맞춤 */ }
    };
    try {
      const [x, y] = (sessionStorage.getItem(KEY) ?? '640,400').split(',').map(Number);
      place(x!, y!);
    } catch { place(640, 400); }
    document.addEventListener('mousemove', (e) => place(e.clientX, e.clientY), { capture: true, passive: true });
    document.addEventListener('mousedown', (e) => {
      ring.style.transition = 'none';
      ring.style.left = `${e.clientX}px`;
      ring.style.top = `${e.clientY}px`;
      ring.style.opacity = '0.9';
      ring.style.transform = 'scale(.4)';
      void ring.offsetWidth;
      ring.style.transition = 'transform .45s ease-out, opacity .45s ease-out';
      ring.style.transform = 'scale(1.3)';
      ring.style.opacity = '0';
    }, { capture: true, passive: true });
  };
  if (document.documentElement) mount();
  else document.addEventListener('DOMContentLoaded', mount, { once: true });
}

/** 커서를 to까지 사람처럼 옮김 */
export async function moveTo(page: Page, to: Pt): Promise<void> {
  const from = lastPos.get(page) ?? { x: 640, y: 420 };
  for (const p of cursorPath(from, to)) {
    await page.mouse.move(p.x, p.y);
    await page.waitForTimeout(14);
  }
  lastPos.set(page, to);
}

const vp = (page: Page) => page.viewportSize() ?? { width: 1280, height: 800 };

/** 요소가 위쪽 자막 띠나 아래쪽 모의 띠에 가려지면 휠로 조금씩 굴려 보이게 함. 보이는 상자(가운데 점)를 돌려줌 */
export async function bringIntoView(loc: Locator): Promise<{ x: number; y: number; width: number; height: number } | null> {
  const page = loc.page();
  let box = await loc.boundingBox({ timeout: 1_500 }).catch(() => null);
  if (!box || box.width < 1 || box.height < 1) return null;
  const { height } = vp(page);
  const top = 130;
  const bottom = height - 70;
  const center = box.y + box.height / 2;
  if (center < top || center > bottom) {
    const want = center < top ? center - top - 40 : center - bottom + 80;
    const at = lastPos.get(page) ?? { x: 640, y: 420 };
    await page.mouse.move(at.x, at.y);
    const n = Math.min(14, Math.max(3, Math.ceil(Math.abs(want) / 110)));
    for (let i = 0; i < n; i++) {
      await page.mouse.wheel(0, want / n);
      await page.waitForTimeout(40);
    }
    await page.waitForTimeout(300);
    box = await loc.boundingBox({ timeout: 1_500 }).catch(() => null);
    if (!box) return null;
    const c2 = box.y + box.height / 2;
    if (c2 < 0 || c2 > height) {
      await loc.scrollIntoViewIfNeeded({ timeout: 1_500 }).catch(() => undefined);
      box = await loc.boundingBox({ timeout: 1_500 }).catch(() => null);
    }
  }
  return box;
}

/** 파일 넣는 칸처럼 숨은 요소면 보이는 부모 칸의 상자 */
async function visibleArea(loc: Locator): Promise<{ x: number; y: number; width: number; height: number } | null> {
  const own = await bringIntoView(loc);
  if (own) return own;
  const r = await loc.evaluate((el) => {
    let e: Element | null = el;
    for (let i = 0; i < 6 && e; i++, e = e.parentElement) {
      const b = e.getBoundingClientRect();
      if (b.width > 24 && b.height > 24) return { x: b.x, y: b.y, width: b.width, height: b.height };
    }
    return null;
  }, undefined, { timeout: 1_500 }).catch(() => null);
  return r;
}

async function approach(loc: Locator, area = false): Promise<boolean> {
  const page = loc.page();
  if (!humanPages.has(page)) return false;
  recordFocus(nameOf(page));
  const box = area ? await visibleArea(loc) : await bringIntoView(loc);
  if (!box) return false;
  await moveTo(page, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
  await page.waitForTimeout(HOVER_MS);
  return true;
}

const MIME: Record<string, string> = { '.pdf': 'application/pdf', '.zip': 'application/zip', '.txt': 'text/plain', '.json': 'application/json' };
/** 파일 경로(하나 또는 여럿)를 { name, mimeType, buffer }로. 이미 메모리 파일이면 그대로 */
export function toPayload(files: unknown): unknown {
  const one = (f: unknown) => typeof f === 'string'
    ? { name: basename(f), mimeType: MIME[extname(f).toLowerCase()] ?? 'application/octet-stream', buffer: readFileSync(f) }
    : f;
  return Array.isArray(files) ? files.map(one) : one(files);
}

function patch(sample: Page): void {
  if (patched) return;
  patched = true;
  const L = Object.getPrototypeOf(sample.locator('body')) as Record<string, (...a: unknown[]) => Promise<unknown>>;
  const P = Object.getPrototypeOf(sample) as Record<string, (...a: unknown[]) => Promise<unknown>>;
  const wrapPress = (name: string) => {
    const orig = L[name]!;
    L[name] = async function (this: Locator, ...a: unknown[]) {
      const on = await approach(this);
      const r = await orig.apply(this, a);
      if (on) await this.page().waitForTimeout(AFTER_MS);
      return r;
    };
  };
  for (const name of ['click', 'dblclick', 'check', 'uncheck', 'setChecked', 'selectOption', 'tap']) wrapPress(name);

  const origHover = L.hover!;
  L.hover = async function (this: Locator, ...a: unknown[]) {
    await approach(this);
    return origHover.apply(this, a);
  };

  const origFill = L.fill!;
  L.fill = async function (this: Locator, ...a: unknown[]) {
    const value = String(a[0] ?? '');
    const page = this.page();
    const typeable = humanPages.has(page) && value.length > 0 && value.length <= 90
      && await this.evaluate((el) => el instanceof HTMLTextAreaElement
        || (el instanceof HTMLInputElement && ['text', 'email', 'search', 'tel', 'url', 'password', ''].includes(el.type)), undefined, { timeout: 1_500 }).catch(() => false);
    if (!typeable) return origFill.apply(this, a);
    await approach(this);
    await origFill.call(this, '');
    await this.pressSequentially(value, { delay: TYPE_MS });
    if ((await this.inputValue().catch(() => value)) !== value) await origFill.apply(this, a);
    await page.waitForTimeout(AFTER_MS);
  };

  const origFiles = L.setInputFiles!;
  L.setInputFiles = async function (this: Locator, ...a: unknown[]) {
    const on = await approach(this, true);
    if (on) await this.page().waitForTimeout(DROP_MS);
    // 경로로 준 파일은 같은 이름·같은 바이트의 메모리 파일로 넘김: 녹화 환경의 브라우저가 한글 이름 경로를 조용히 무시한 일이 있음(2026-12-06)
    if (on) a[0] = toPayload(a[0]);
    const r = await origFiles.apply(this, a);
    if (on) await this.page().waitForTimeout(AFTER_MS);
    return r;
  };

  for (const name of ['goto', 'reload', 'goBack']) {
    const orig = P[name]!;
    P[name] = async function (this: Page, ...a: unknown[]) {
      const r = await orig.apply(this, a);
      if (humanPages.has(this)) await this.waitForTimeout(NAV_MS);
      return r;
    };
  }
}

/** 페이지 안: 왼쪽 아래(모의 띠 위)에 누구의 화면인지 붙임 */
function badgeScript(label: string): void {
  const mount = () => {
    if ((window as unknown as { __pprBadge?: boolean }).__pprBadge) return;
    (window as unknown as { __pprBadge?: boolean }).__pprBadge = true;
    const host = document.createElement('div');
    host.setAttribute('aria-hidden', 'true');
    host.style.cssText = 'position:fixed;left:14px;bottom:50px;z-index:2147483400;pointer-events:none;';
    const root = host.attachShadow({ mode: 'closed' });
    const b = document.createElement('div');
    b.style.cssText = 'background:var(--ink);color:var(--surface);border-radius:999px;padding:6px 14px;font:700 14px/1.2 var(--font-sans);box-shadow:var(--layer-shadow);opacity:.92;';
    b.textContent = label;
    root.append(b);
    document.documentElement.append(host);
  };
  if (document.documentElement) mount();
  else document.addEventListener('DOMContentLoaded', mount, { once: true });
}

/** 창 이름 → 화면에 붙일 이름 */
export const WINDOW_LABELS: Record<string, string> = { '고객사-창': '고객사 화면', '증권사-창': '증권사 화면' };

/** 이 창을 사람 속도로 움직이고 커서와 "누구의 화면" 표시를 보이게 함(영상 모드에서만). label을 주지 않으면 창 이름으로 정함 */
export async function humanize(page: Page, name = '', label?: string): Promise<void> {
  if (!videoMode()) return;
  patch(page);
  humanPages.add(page);
  pageNames.set(page, name);
  const text = label ?? WINDOW_LABELS[name];
  if (text) {
    await page.addInitScript(badgeScript, text);
    await page.evaluate(badgeScript, text).catch(() => undefined);
  }
  recordWindow(name); // 창을 연 때 ≈ 녹화가 시작된 때(장면 시간표)
  await page.addInitScript(cursorScript);
  await page.evaluate(cursorScript).catch(() => undefined);
}
