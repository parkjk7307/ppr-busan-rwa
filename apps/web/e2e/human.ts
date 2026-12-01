// 사람 속도 녹화 모드(발표 영상용). 켜는 법: E2E_HUMAN=1 (저장소 맨 위에서 `pnpm demo:video`).
// 보통의 `pnpm e2e`(E2E_HUMAN 없음)에서는 이 파일의 도구가 예전과 똑같이 바로 누르고 바로 채운다(click, fill, selectOption, setInputFiles).
// 사람 속도 모드에서 바뀌는 것은 "보이는 모습과 빠르기"뿐이다. 시험이 확인하는 것(expect)은 두 모드에서 같고, 이 파일은 확인을 빼거나 늦추지 않는다.
//
//  - 마우스 표시: 녹화되는 화면에는 운영체제의 마우스가 찍히지 않으므로, 시험 쪽에서만(context.addInitScript, 제품 코드 아님) 화살표 하나를 얹는다.
//    실제 마우스 사건(mousemove, mousedown, mouseup)을 따라 움직이고, 누를 때 짧은 주황 물결(흰 테두리, 파란 단추 위에서도 보이게)이 퍼진다. pointer-events: none이라 누름을 가로채지 않고,
//    글자가 없는 그림(SVG)이라 화면 글자 검사(쓰지 않는 말, 모의 띠)에 끼지 않는다. 쉴 때는 아래쪽 모의 띠 위에 머물지 않게 위로 비켜 둔다.
//  - 누르기: 보여 줄 것을 화면 가운데로 부드럽게 내리고(center, D-80), 마우스를 0.4~0.9초 동안 곡선으로 옮긴 뒤 잠깐 멈추고 누른다.
//    누름 자체는 Playwright의 locator.click(그 자리를 position으로)이라, 보이는가·켜졌는가·가려지지 않았는가를 보통 모드와 똑같이 기다린다.
//  - 글자 넣기: 한 글자에 70~130ms(조금씩 다르게). 긴 주소와 소금(64자)은 사람이 붙여 넣는 것처럼 칸을 누르고 한 번에 넣는다.
//  - 파일 고르기: 파일 창은 녹화에 찍히지 않으므로 마우스를 파일 칸으로 옮겨 누르는 모습만 보이고(실제로 누르지는 않음) 파일을 넣는다.
//  - 고르기 칸(select): 펼친 목록은 녹화에 찍히지 않으므로 칸을 누르는 모습을 보인 뒤 값을 고른다.
//  - 멈춤: 결과 위에 마우스를 올려 두고 발표자가 대본 한 줄을 말할 만큼 기다린다(narration.ts의 holdMs).
// 마우스의 길과 글자 사이 간격은 고정된 씨앗의 의사 난수라 돌릴 때마다 같다.
import type { BrowserContext, Locator, Page } from "@playwright/test";

/** 사람 속도 녹화 모드인가 */
export const HUMAN = process.env.E2E_HUMAN === "1";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** 고정 씨앗의 의사 난수 (mulberry32) */
let seed = 0x5eed1234;
function rand(): number {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const between = (lo: number, hi: number) => lo + (hi - lo) * rand();

// ───────────── 마우스 표시 (녹화 화면에만, 시험 코드에서만 넣음) ─────────────

/** 페이지 안에서 도는 스크립트. 시험 도구(tsx, esbuild 등)가 함수에 이름 도우미(__name)를 끼워 넣어도 깨지지 않게 글자 그대로 넣는다 */
const CURSOR_OVERLAY = String.raw`(() => {
  if (window.top !== window) return;
  var KEY = "__e2e_cursor_pos";
  var host = null, arrow = null, root = null, x = -100, y = -100, pressedUntil = 0;
  function ensure() {
    if (!document.body) return false;
    if (!host) {
      host = document.createElement("div");
      host.setAttribute("aria-hidden", "true");
      host.setAttribute("data-e2e-cursor", "");
      host.style.cssText = "position:fixed;left:0;top:0;width:0;height:0;z-index:2147483647;pointer-events:none;";
      root = host.attachShadow({ mode: "open" });
      root.innerHTML = "<style>"
        + ".c{position:fixed;left:0;top:0;width:26px;height:34px;pointer-events:none;display:none;transform-origin:3px 3px;filter:drop-shadow(0 1px 2px rgba(0,0,0,.5))}"
        + ".r{position:fixed;left:0;top:0;width:52px;height:52px;margin:-26px 0 0 -26px;border-radius:50%;box-sizing:border-box;border:3px solid rgba(234,88,12,.95);background:rgba(251,146,60,.28);box-shadow:0 0 0 2px rgba(255,255,255,.9);pointer-events:none}"
        + "</style>"
        + '<svg class="c" viewBox="0 0 26 34" xmlns="http://www.w3.org/2000/svg"><path d="M3 3 L3 27 L9 21.4 L13.2 31 L17.6 29.1 L13.4 19.6 L21.6 19.6 Z" fill="#ffffff" stroke="#111111" stroke-width="1.7" stroke-linejoin="round"/></svg>';
      arrow = root.querySelector("svg");
    }
    if (!host.isConnected) document.body.appendChild(host);
    return true;
  }
  function draw() {
    if (!ensure() || !arrow) return;
    arrow.style.display = x < -50 ? "none" : "block";
    var s = Date.now() < pressedUntil ? 0.84 : 1;
    arrow.style.transform = "translate(" + (x - 3) + "px, " + (y - 3) + "px) scale(" + s + ")";
  }
  function move(nx, ny) {
    x = nx; y = ny;
    try { sessionStorage.setItem(KEY, JSON.stringify([x, y])); } catch (e) { /* 적지 못해도 다음 움직임에서 다시 보임 */ }
    draw();
  }
  function press() {
    if (!ensure() || !root) return;
    pressedUntil = Date.now() + 220;
    draw();
    setTimeout(draw, 240);
    var r = document.createElement("div");
    r.className = "r";
    var at = "translate(" + x + "px, " + y + "px)";
    r.style.transform = at;
    root.appendChild(r);
    var a = r.animate([{ transform: at + " scale(0.25)", opacity: 1 }, { transform: at + " scale(1.5)", opacity: 0 }], { duration: 700, easing: "cubic-bezier(.2,.7,.3,1)" });
    a.onfinish = function () { r.remove(); };
  }
  window.addEventListener("mousemove", function (e) { move(e.clientX, e.clientY); }, { capture: true, passive: true });
  window.addEventListener("mousedown", function (e) { move(e.clientX, e.clientY); press(); }, { capture: true, passive: true });
  window.addEventListener("mouseup", function () { draw(); }, { capture: true, passive: true });
  // 실제로 누르지 않고 누르는 모습만 (파일 칸, 고르기 칸)
  window.__e2ePress = press;
  function restore() {
    try { var v = JSON.parse(sessionStorage.getItem(KEY) || "null"); if (Array.isArray(v)) { x = v[0]; y = v[1]; } } catch (e) { /* 처음 여는 탭 */ }
    draw();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", restore, { once: true });
  else restore();
})();`;

/** 창(context)에 마우스 표시를 넣음. 사람 속도 모드에서만 */
export async function prepareContext(ctx: BrowserContext): Promise<void> {
  if (HUMAN) await ctx.addInitScript(CURSOR_OVERLAY);
}

// ───────────── 마우스 움직임 ─────────────

const pos = new WeakMap<Page, { x: number; y: number }>();
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/** 창을 연 뒤 마우스의 첫 자리 (화면 오른쪽 가운데쯤) */
export async function startCursor(page: Page): Promise<void> {
  if (!HUMAN) return;
  const vp = page.viewportSize() ?? { width: 1280, height: 720 };
  const p = { x: Math.round(vp.width * 0.62), y: Math.round(vp.height * 0.45) };
  await page.mouse.move(p.x, p.y);
  pos.set(page, p);
}

/** 주소를 연 뒤 마우스 표시가 바로 보이게 제자리에서 1px 움직임 */
export async function wake(page: Page): Promise<void> {
  if (!HUMAN) return;
  const p = pos.get(page) ?? { x: 790, y: 320 };
  await page.mouse.move(p.x + 1, p.y);
  await page.mouse.move(p.x, p.y);
}

/** 마우스를 (x, y)로 곡선을 그리며 옮김. 거리에 따라 0.4~0.9초, 처음과 끝이 느림 */
export async function moveTo(page: Page, x: number, y: number, maxMs = 900): Promise<void> {
  const from = pos.get(page) ?? { x: 790, y: 320 };
  const dx = x - from.x;
  const dy = y - from.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 3) {
    await page.mouse.move(x, y);
    pos.set(page, { x, y });
    return;
  }
  const dur = clamp(380 + dist * 0.55, 400, maxMs);
  const steps = Math.max(10, Math.round(dur / 20));
  const bend = (rand() - 0.5) * 0.3 * dist;
  const cx = from.x + dx / 2 + (-dy / dist) * bend;
  const cy = from.y + dy / 2 + (dx / dist) * bend;
  const t0 = Date.now();
  for (let i = 1; i <= steps; i++) {
    const t = ease(i / steps);
    const px = (1 - t) * (1 - t) * from.x + 2 * (1 - t) * t * cx + t * t * x;
    const py = (1 - t) * (1 - t) * from.y + 2 * (1 - t) * t * cy + t * t * y;
    await page.mouse.move(px, py);
    const wait = t0 + (dur * i) / steps - Date.now();
    if (wait > 0) await sleep(wait);
  }
  await page.mouse.move(x, y);
  pos.set(page, { x, y });
}

// ───────────── 화면을 내림 ─────────────

/** 보여 줄 부분을 화면 가운데로 내림 (D-80). 보통 모드는 예전 그대로 바로 내리고 150ms,
 *  사람 속도 모드는 부드럽게 내리고 다 내려갈 때까지 기다림(내릴 것이 없으면 바로) */
export async function center(target: Locator): Promise<void> {
  if (!HUMAN) {
    await target.evaluate((el) => el.scrollIntoView({ block: "center", inline: "nearest" }));
    await target.page().waitForTimeout(150);
    return;
  }
  await target.waitFor({ state: "visible" });
  await target.evaluate(SMOOTH_CENTER);
}
/** 부드럽게 가운데로 내리고 다 내려갈 때까지 기다리는 페이지 안 함수 (글자 그대로 만들어 이름 도우미가 끼지 않게) */
const SMOOTH_CENTER = new Function("el", `return new Promise(function (resolve) {
  var y0 = window.scrollY, done = false;
  function fin() { if (!done) { done = true; resolve(); } }
  el.scrollIntoView({ block: "center", inline: "nearest", behavior: "smooth" });
  setTimeout(function () {
    if (window.scrollY === y0) return fin();
    window.addEventListener("scrollend", function () { setTimeout(fin, 120); }, { once: true });
    setTimeout(fin, 1800);
  }, 90);
});`) as (el: Element) => Promise<void>;

/** 요소 안의 누를 자리 (가운데에서 조금 비낌). 요소 기준 좌표와 화면 좌표 */
async function aim(target: Locator): Promise<{ rel: { x: number; y: number }; abs: { x: number; y: number } } | null> {
  const b = await target.boundingBox();
  if (!b) return null;
  const rel = {
    x: b.width / 2 + between(-1, 1) * Math.min(b.width * 0.18, 10),
    y: b.height / 2 + between(-1, 1) * Math.min(b.height * 0.15, 3),
  };
  return { rel, abs: { x: b.x + rel.x, y: b.y + rel.y } };
}

/** 마우스를 요소로 옮김 (가운데로 내린 뒤). 누를 자리를 돌려줌 */
async function point(target: Locator): Promise<{ x: number; y: number } | undefined> {
  await center(target);
  const a = await aim(target);
  if (!a) return undefined;
  await moveTo(target.page(), a.abs.x, a.abs.y);
  return a.rel;
}

// ───────────── 누르기, 글자, 고르기, 파일 ─────────────

/** 누름. 보통 모드는 locator.click() 그대로 */
export async function click(target: Locator): Promise<void> {
  if (!HUMAN) return target.click();
  const rel = await point(target);
  await sleep(between(220, 380));
  await target.click(rel ? { position: rel } : {});
  await sleep(between(380, 560));
}

/** 글자를 침. 보통 모드는 fill 그대로. 사람 속도 모드는 칸을 누르고 한 글자에 70~130ms */
export async function type(target: Locator, text: string): Promise<void> {
  if (!HUMAN) return target.fill(text);
  await click(target);
  await target.fill("");
  const kb = target.page().keyboard;
  for (const ch of text) {
    await kb.type(ch);
    await sleep(between(70, 130) + (ch === " " ? between(20, 70) : 0));
  }
  await sleep(between(350, 550));
}

/** 붙여 넣기(긴 주소, 소금). 보통 모드는 fill 그대로. 사람 속도 모드는 칸을 누르고 잠깐 뒤 한 번에 */
export async function paste(target: Locator, text: string): Promise<void> {
  if (!HUMAN) return target.fill(text);
  await click(target);
  await sleep(between(350, 500));
  await target.fill(text);
  await sleep(between(450, 650));
}

/** 누르는 모습만 (실제 마우스 누름 없음) */
async function pressLook(page: Page): Promise<void> {
  await page.evaluate(() => (window as unknown as { __e2ePress?: () => void }).__e2ePress?.());
}

/** 고르기 칸. 보통 모드는 selectOption 그대로 */
export async function select(target: Locator, value: string): Promise<void> {
  if (!HUMAN) { await target.selectOption(value); return; }
  await point(target);
  await sleep(between(200, 320));
  await pressLook(target.page());
  await sleep(between(550, 750));
  await target.selectOption(value);
  await sleep(between(450, 650));
}

/** 파일 고르기. 보통 모드는 setInputFiles 그대로. 사람 속도 모드는 파일 칸을 누르는 모습 → (파일 창을 고르는 만큼) 쉼 → 파일을 넣음 */
export async function file(target: Locator, path: string): Promise<void> {
  if (!HUMAN) return target.setInputFiles(path);
  await point(target);
  await sleep(between(200, 320));
  await pressLook(target.page());
  await sleep(between(900, 1200));
  await target.setInputFiles(path);
  await sleep(between(500, 700));
}

/** 보통 모드의 connect/open(helpers.ts)에 넘기는 동작 묶음 */
export const ACT = { click, file };

// ───────────── 멈춤 ─────────────

/** 결과를 마우스로 가리킴 (읽는 사람의 눈이 따라가게). 보통 모드는 아무것도 하지 않음.
 *  화살표가 글자를 가리지 않게 요소 위가 아니라 옆에 둔다. side:
 *   - "below"(기본): 바로 아래(아래가 모의 띠이면 바로 위)의 왼쪽쯤. 화살표 끝이 왼쪽 위를 향해 그 요소를 가리킴
 *   - "right": 요소 오른쪽 끝 바로 옆, 세로 가운데 (아래에 글자가 바로 붙어 있을 때. 예: 대조 결과 아래의 안내 문장)
 *   - "left": 요소 왼쪽 여백, 세로 가운데 (오른쪽과 아래가 모두 글자일 때. 예: 묶음 대조의 합계 줄) */
export async function hover(target: Locator, side: "below" | "right" | "left" = "below"): Promise<void> {
  if (!HUMAN) return;
  await center(target);
  const b = await target.boundingBox();
  if (!b) return;
  const vp = target.page().viewportSize() ?? { width: 1280, height: 720 };
  let x: number;
  let y: number;
  if (side === "right") {
    x = Math.min(vp.width - 30, b.x + b.width + 14);
    y = b.y + b.height / 2 - 6;
  } else if (side === "left") {
    x = Math.max(4, b.x - 30);
    y = b.y + b.height / 2 - 10;
  } else {
    x = clamp(b.x + Math.min(b.width * 0.35, 160) + between(-8, 8), 20, vp.width - 40);
    const below = b.y + b.height + 7;
    y = below < vp.height - 100 ? below : Math.max(20, b.y - 36);
  }
  await moveTo(target.page(), x, y);
  await sleep(between(250, 400));
}

/** 마우스가 아래쪽 모의 띠 위에 있으면 위로 비켜 둠 (띠의 글자를 오래 가리지 않게) */
async function clearBand(page: Page): Promise<void> {
  const vp = page.viewportSize() ?? { width: 1280, height: 720 };
  const p = pos.get(page);
  if (p && p.y > vp.height - 90) await moveTo(page, p.x, vp.height - 150 - between(0, 60), 700);
}

/** 사람 속도 모드에서만 ms 동안 멈춤 (발표자가 말할 시간) */
export async function hold(page: Page, ms: number): Promise<void> {
  if (!HUMAN || ms <= 0) return;
  await clearBand(page);
  await sleep(ms);
}

/** 사람 속도 모드에서만 화면이 바뀌기 전 짧게 숨을 돌림 */
export async function beat(page: Page, ms = 700): Promise<void> {
  if (!HUMAN) return;
  await sleep(between(ms * 0.8, ms * 1.2));
}

/** 오래 기다리는 동안(장면 1의 60초 주기) 마우스를 가끔 조금만 움직임. 돌려준 함수를 부르면 멈추고 끝날 때까지 기다림 */
export function idle(page: Page): () => Promise<void> {
  if (!HUMAN) return async () => {};
  let stop = false;
  const vp = page.viewportSize() ?? { width: 1280, height: 720 };
  const loop = (async () => {
    await clearBand(page).catch(() => {});
    while (!stop) {
      const until = Date.now() + between(3000, 6000);
      while (!stop && Date.now() < until) await sleep(200);
      if (stop) break;
      const p = pos.get(page) ?? { x: 790, y: 320 };
      const nx = clamp(p.x + between(-45, 45), 80, vp.width - 80);
      const ny = clamp(p.y + between(-30, 30), 90, vp.height - 160);
      await moveTo(page, nx, ny, 800).catch(() => {});
    }
  })();
  return async () => { stop = true; await loop; };
}
