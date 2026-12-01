// 시연 대본 통합 시험 (7-3번 탭, T-01). 명령: 저장소 맨 위에서 `pnpm e2e` (설정은 demo.config.ts).
// 7번 탭 부록 B.3의 시연 다섯 장면을 발표 순서(E2E-01 → 02 → 05 → 03 → 04, 7번 탭 B.3 끝 문단, 7-3번 탭 변경 기록)로 처음부터 끝까지 돈다.
// 앞 단계가 만든 기록을 뒤 단계가 쓰므로 한 단계가 실패하면 거기서 멈춘다(7-3번 탭 3절).
//
// 7-3번 탭과 정의서가 어긋나는 곳은 정의서·DECISIONS.md를 따랐다(CLAUDE.md 2절). 줄마다 〔정의서를 따름〕으로 적었다.
//  - 1-5 "서명한 뒤 소금 사본을 내려받음" → 증빙 묶음을 서명 "전에" 내려받아야 서명으로 넘어감(3번 탭 REC-05, 4번 탭 SCR-05, 6번 탭 TC-REC-07,
//    점검 보고서 B-2). 장면 3은 그 묶음에서 꺼낸 소금을 쓰고, 묶음 안의 원본이 deposit.csv와 같은지 확인한 뒤 deposit.csv를 넣는다(7-3 변경 기록).
//  - 2-2 "같은 주기를 다른 값으로": demo:upload --scene2의 대상은 가동 기록(D-33). 그래서 SCR-03에서 여는 기록은 1-3에서 올린 가동 기록.
//  - 1-1 "첫 자산의 줄": 기본 정렬(최근 기록 순)로는 첫 줄이 holder-1의 자산이라는 보장이 없어(점검 보고서 A-5) holder-1의 seed 자산 줄을 고른다.
//  - 2절 준비 3 `SEED_PERIOD_SEC=5 pnpm seed`: 함께 쓰는 시험용 체인의 seed는 기본 주기 60초로 심어져 있고 체인을 다시 띄우지 않으므로
//    60초 주기 그대로 쓴다. 1-3의 demo:upload --once는 주기 길이를 체인에서 읽어(D-32) 다음 주기가 끝나기를 최대 60초 기다린다.
//  - 4-1 "중계 서버를 끔": 이 시험만의 중계 서버(relay-e2e.ts)를 끈다. 함께 쓰는 서버(8787)는 건드리지 않는다.
// 7-3 3절의 단계 말고 더한 확인(같은 케이스의 나머지 부분): 1-1에서 TC-QRY-01의 세 가지 찾기와 "식별값을 서버로 보내지 않음",
// 1-5에서 체인의 거래를 읽어 수수료 납부자가 서버이고 보유자가 서명했는지(TC-REC-04), 1-6에서 기록 이력의 탐색기 링크(TC-QRY-02).
//
// 영상(W11-1): 장면마다 브라우저 창을 새로 열어 찍고, 장면이 통과하면 산출물/시연-영상/에 발표 순서 번호를 붙여 저장한다.
// 터미널 칸: 장면 안에서 시험이 실행한 명령(pnpm demo:upload, pnpm audit:server, pnpm audit:chain, 중계 서버 켜기)의 명령 줄과 실제 stdout/stderr,
// 중계 서버를 끈 신호, 이 시험만의 중계 서버가 찍은 줄(요청 기록)을 장면 영상의 시각에 맞춰 terminal-log.ts로 적고(<장면>.터미널.json),
// make-video.mjs가 그것으로 브라우저 영상 옆에 터미널 칸을 그려 붙인다. 손으로 쓴 터미널 줄은 없다.
// 시험 자막(장면의 단계 설명)도 같은 기록에 적어 영상의 단계 칸에만 보인다. 예전처럼 화면(제품) 위에 띠를 넣지 않으므로 브라우저 영상은 제품 화면 그대로다.
// 시험용 지갑(D-45)을 쓰므로 영상에 실제 지갑 앱의 승인 창은 나오지 않는다(7-3번 탭 5절). 자막에도 그렇게 적는다.
//
// 사람 속도 녹화 모드(발표 영상용, E2E_HUMAN=1, 저장소 맨 위에서 `pnpm demo:video`): 확인(expect)은 보통 모드와 하나도 다르지 않고,
// 누르기·글자·고르기·파일을 human.ts의 도구(H.click, H.type, H.paste, H.select, H.file)로 해서 보이는 모습과 빠르기만 바뀐다.
// 녹화 화면에만 마우스 화살표와 누름 물결을 얹고(시험 코드의 addInitScript, 제품 코드 아님), 마우스를 곡선으로 옮겨 누르며, 글자는 사람 빠르기로 친다.
// 단계마다 발표자가 말할 줄(narration.ts의 SAY, 발표 자료 초안 B.3의 문장)을 장면 기록에 함께 적고, 그 줄을 말할 만큼 멈춘다.
// make-video.mjs가 그 기록으로 영상과 같은 시각의 시연 대본 시간표(산출물/시연-대본-시간표.md)를 만든다.
// 보통 모드(`pnpm e2e`)에서 H.*는 예전의 click, fill, selectOption, setInputFiles 그대로이고 멈추지 않는다.
//
// 하이라이트(발표 자료 초안 B.3-1, 정의서에 이미 있는 기능을 보이기만 함. 다섯 장면의 순서와 E2E-01~05의 확인은 그대로):
//  번호는 B.3-1 표의 1~6. 장면 2 뒤 1 닫고 다시 올리면 드러남(D-11, 시험 도구 close-reupload.ts) · 2 빠진 주기(REQ-F-16) ·
//  3 바로잡기(REQ-F-12)와 4 중복 등록(REQ-F-17)(한 꼭지 "하이라이트 3·4"), 장면 5 뒤 5 전달함(REQ-F-21·22·28), 장면 3 뒤 6 묶음 대조와 확인서(REQ-F-30·31).
//  두 모드 모두에서 돈다. 하이라이트 1이 원본 없음으로 다시 올린 기록은 하이라이트 6에서 "원본 없음"으로, 하이라이트 3의 정정은 장면 1(1-3)의 가동 기록에 하므로 장면 3·4가 쓰는 입금 기록(1-5)은 건드리지 않는다.
// 결정적 순간(spotlight): 장면 2의 거부, 하이라이트 1의 닫힌 기록, 5의 일치, 장면 3의 불일치, 6의 묶음 대조 결과, 장면 4의 "같음"에서
//  보여 줄 영역(boundingBox)과 큰 자막(narration.ts의 BIG)을 장면 기록에 적고, make-video.mjs가 그 영역을 확대하며 자막과 모의 띠를 덧그린다.
//  장면 4에서 중계 서버를 끄고 켠 때도 장면 기록에 적어(server) 영상의 중계 서버 로그 칸을 붉게 한다. 제품 화면에는 아무것도 넣지 않는다.
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, expect, type Browser, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { address as toAddress } from "@solana/kit";
import { assetPda, docHash, fromHex, idHash, parseBundle, toHex } from "@ppr/core";
import { DEMO_ASSETS, E2E_FIXTURE_AMOUNTS } from "../../../scripts/lib/demo-data";
import { common, connect, downloadBytes, keyAddress, relayCall, relayToken } from "./helpers";
import * as H from "./human";
import { BIG, SAY, badWords, holdMs, type Line } from "./narration";
import { MATCH_DISCLAIMER } from "../lib/messages";
import { scene } from "./terminal-log";

/** 영상에서 보여 줄 부분을 화면 가운데로 내림. "보일 만큼만" 내리면 화면 아래에 고정된 모의 띠 뒤에 바로 아래 내용이 가려짐 (DECISIONS.md D-80).
 *  사람 속도 모드에서는 부드럽게 내림 (human.ts) */
const center = H.center;

test.describe.configure({ mode: "serial" });

const ROOT = process.env.E2E_ROOT ?? join(import.meta.dirname, "..", "..", "..");
const RPC = process.env.E2E_RPC_URL ?? "http://127.0.0.1:8899";
const RELAY_PORT = Number(process.env.E2E_DEMO_RELAY_PORT ?? 8791);
const RELAY_URL = `http://127.0.0.1:${RELAY_PORT}`;
const FEE_PAYER = process.env.NEXT_PUBLIC_RELAY_FEE_PAYER ?? "Hghcts15Zr4T4TTXqdPqiUNyDeNuZhyE6ytqQd9cBP4x";
const OUT = join(import.meta.dirname, "out");
const RELAY_DATA = join(OUT, "relay-data");
const RAW_VIDEO = join(OUT, "video-raw");
const VIDEO_DIR = process.env.E2E_VIDEO_DIR ?? join(ROOT, "산출물", "시연-영상");
const FAILED_VIDEO = join(OUT, "video-failed");
const FIX = join(import.meta.dirname, "fixtures");
const DEPOSIT = join(FIX, "deposit.csv");
const DEPOSIT_EDITED = join(FIX, "deposit-edited.csv");
const OPERATION_FIXED = join(FIX, "operation-fixed.csv"); // 하이라이트 3 정정의 새 원본 (모의 가동 기록)
const HANDOFF_DIR = join(OUT, "handoff"); // 하이라이트 5·6에서 화면의 파일 칸에 넣을 증빙 묶음 사본 (장면 1에서 내려받은 것)
const VIEWPORT = { width: 1280, height: 720 };
const RUN = `${Date.now() % 1_000_000}`;
const ITEM_OPERATION = 1; // 가동
const ITEM_PAYMENT = 2; // 입금

/** 단계 사이에 넘기는 값 (앞 단계가 만든 기록을 뒤 단계가 씀) */
const st: {
  asset?: string;
  op13?: { period: number; record: string; signature: string };
  payPeriod?: number; rec15?: string; sig15?: string; salt?: string; docHash?: string;
  scene2?: { record1: string; hash1: string; record3: string };
  bundle15?: { bytes: Buffer; name: string };
  closed?: { period: number; record: string };
  fix?: { record: string };
} = {};

// ───────────── 도구 ─────────────

/** 창마다 이름표 (장면 5의 자막을 "증권사 창", "보유자 창"으로 나눔) */
const windowLabel = new WeakMap<Page, string>();

/** 시험 자막(장면의 단계 설명): 영상의 단계 칸에 보이도록 장면 기록에 적고, 보는 사람이 읽을 시간만큼 기다림.
 *  화면(제품)에는 아무것도 넣지 않는다. 터미널 출력은 터미널 칸에 그대로 보이므로 자막에 옮겨 적지 않는다.
 *  say는 발표자가 이 단계에서 말할 줄(narration.ts). 장면 기록에 함께 적어 시연 대본 시간표에 쓴다.
 *  사람 속도 모드: ms > 0이면 say를 말할 만큼(holdMs, 1초에 6.5글자) 멈추고, ms = 0(곧 명령이나 다른 창이 이어짐)이면 1.5초만 멈추고 말은 그동안 이어 감.
 *  ms = 0 뒤의 명령이 말보다 먼저 끝나면 다음 자막(다음 단계)을 말이 끝날 때까지 늦춤 */
let talkUntil = 0;
async function caption(page: Page, title: string, lines: string[] = [], ms = 2600, say?: Line) {
  // 사람 속도 모드: 앞의 ms = 0 단계에서 꺼낸 말이 아직 끝나지 않았으면(명령이 금방 끝난 경우) 다음 단계를 그만큼 늦춤
  if (H.HUMAN && talkUntil > Date.now()) await H.hold(page, talkUntil - Date.now());
  talkUntil = 0;
  scene.step(windowLabel.get(page) ?? "", title, lines, say);
  if (H.HUMAN) {
    const zoom = Math.max(0, zoomUntil - Date.now()); // 바로 앞의 확대(spotlight)가 끝날 때까지는 화면을 그대로 둠
    if (ms > 0) return H.hold(page, Math.max(ms + 500, holdMs(say), zoom));
    talkUntil = Date.now() + holdMs(say);
    return H.hold(page, Math.max(1500, zoom));
  }
  if (ms > 0) await page.waitForTimeout(ms);
}

/** 결정적 순간(B절 연출): 보여 줄 영역(locator들의 boundingBox를 합친 것, 화면 좌표)과 큰 자막을 장면 기록에 적음.
 *  make-video.mjs가 이 시각부터 ZOOM_MS 동안 그 영역을 부드럽게 확대(최대 약 1.6배)하고 큰 자막과 모의 띠를 덧그린다. 제품 화면에는 아무것도 넣지 않음.
 *  사람 속도 모드에서는 바로 다음 자막이 확대가 끝날 때까지 화면을 그대로 둔다(caption). 확인(expect)은 하지 않는다 */
const ZOOM_MS = 4200;
/** 요소 안 글자·자식이 실제로 차지하는 영역 (페이지 안 함수. 이름 도우미가 끼지 않게 글자 그대로) */
const TEXT_BOX = new Function("el", `var r = document.createRange(); r.selectNodeContents(el); var b = r.getBoundingClientRect();
  if (!b.width || !b.height) b = el.getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: b.height };`) as (el: Element) => { x: number; y: number; width: number; height: number };
let zoomUntil = 0;
async function spotlight(page: Page, targets: Locator[], big: Line, keep?: { el: Locator; text: string }) {
  const vp = page.viewportSize() ?? VIEWPORT;
  // 글자가 차지하는 영역(Range)으로 잼: 블록 요소는 화면 폭 전체라 boundingBox로는 확대할 수 없음
  const tight = (t: Locator) => t.evaluate(TEXT_BOX).catch(() => null);
  const boxes = (await Promise.all(targets.map(tight))).filter((b): b is NonNullable<typeof b> => !!b && b.width > 0 && b.height > 0);
  if (!boxes.length) return;
  const x0 = Math.max(0, Math.min(...boxes.map((b) => b.x)) - 12);
  const y0 = Math.max(0, Math.min(...boxes.map((b) => b.y)) - 12);
  const x1 = Math.min(vp.width, Math.max(...boxes.map((b) => b.x + b.width)) + 12);
  const y1 = Math.min(vp.height, Math.max(...boxes.map((b) => b.y + b.height)) + 12);
  if (x1 <= x0 || y1 <= y0) return;
  // keep: 확대 영역에 함께 보여야 하는 화면 글자("일치" 옆의 안내 문장, CLAUDE.md 6절). 화면 배치상 영역 밖이면 영상에 그 글자를 덧그리게 note로 넘김
  let note: string | undefined;
  if (keep) {
    const kb = await keep.el.evaluate(TEXT_BOX).catch(() => null);
    if (!kb || kb.y < y0 || kb.y + kb.height > y1) note = keep.text;
  }
  scene.focus(windowLabel.get(page) ?? "", { x: Math.round(x0), y: Math.round(y0), w: Math.round(x1 - x0), h: Math.round(y1 - y0) }, big.text, big.from, ZOOM_MS, note);
  zoomUntil = Date.now() + ZOOM_MS;
}
/** 주소를 엶 (사람 속도 모드는 화면이 바뀌기 전에 짧게 쉬고, 연 뒤 마우스 표시를 바로 보임) */
async function go(page: Page, path: string) {
  await H.beat(page);
  await page.goto(path);
  await H.wake(page);
}
/** 주소를 새로 열고(지갑이 사라짐) 필요하면 시험용 지갑으로 다시 연결 (helpers.ts의 open과 같은 확인) */
async function open(page: Page, path: string, wallet?: string) {
  await go(page, path);
  if (wallet) await connect(page, wallet, H.ACT);
}
/** 7-3번 탭 3절 끝 "모든 단계에서 함께 보는 것" */
async function check(page: Page) {
  await common(page);
}

/** 장면마다 새 브라우저 창 (영상을 장면별 파일로). 창의 영상이 시작한 시각을 장면 기록에 적음 */
async function newWindow(browser: Browser, video: string, label = "브라우저"): Promise<[BrowserContext, Page]> {
  const ctx = await browser.newContext({ viewport: VIEWPORT, recordVideo: { dir: RAW_VIDEO, size: VIEWPORT }, acceptDownloads: true });
  await H.prepareContext(ctx); // 사람 속도 모드에서만 녹화 화면에 마우스 표시를 얹음
  const page = await ctx.newPage();
  scene.window(label, `${video}.webm`);
  windowLabel.set(page, label);
  await H.startCursor(page);
  return [ctx, page];
}
/** 창을 닫고 영상을 저장. 장면이 통과했을 때만 산출물에, 아니면 out/video-failed에 */
async function closeWindow(ctx: BrowserContext, page: Page, name: string, passed: boolean) {
  const v = page.video();
  await ctx.close();
  if (!v) return;
  const dir = passed ? VIDEO_DIR : FAILED_VIDEO;
  mkdirSync(dir, { recursive: true });
  await v.saveAs(join(dir, `${name}.webm`));
  await v.delete().catch(() => {});
}
/** 장면 기록(<장면>.터미널.json)을 영상 곁에 저장 */
function saveScene(passed: boolean) {
  scene.save(passed ? VIDEO_DIR : FAILED_VIDEO, passed);
}

/** 터미널 칸의 "$" 줄: 시험이 더한 환경 변수와 argv 그대로. 저장소 안의 경로만 작업 폴더(저장소 맨 위) 기준으로 줄여 보임 (JSON에는 argv 원래 값) */
function displayCommand(argv: string[], env: Record<string, string>): string {
  const rel = (v: string) => v.split(`${ROOT}/`).join("");
  const q = (v: string) => (/^[\w@%+=:,./-]+$/u.test(v) ? v : `'${v.replace(/'/g, "'\\''")}'`);
  return [...Object.entries(env).map(([k, v]) => `${k}=${q(rel(v))}`), ...argv.map((a) => q(rel(a)))].join(" ");
}

/** 명령을 실행하고 stdout/stderr를 줄마다 시각과 함께 장면 기록에 적음. 끝난 값과 출력(stdout 다음 stderr)을 돌려줌 */
function runLogged(cmd: string, args: string[], env: Record<string, string>, timeout: number): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    const display = displayCommand([cmd, ...args], env);
    const id = scene.command([cmd, ...args], ROOT, env, display);
    const started = Date.now();
    const p = spawn(cmd, args, { cwd: ROOT, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
    let so = "";
    let se = "";
    const lo = scene.lines(id, "stdout");
    const le = scene.lines(id, "stderr");
    p.stdout!.setEncoding("utf8");
    p.stderr!.setEncoding("utf8");
    p.stdout!.on("data", (c: string) => { so += c; lo.push(c); });
    p.stderr!.on("data", (c: string) => { se += c; le.push(c); });
    const timer = setTimeout(() => p.kill("SIGTERM"), timeout);
    let done = false;
    const finish = (code: number | null, signal: string | null, extra = "") => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      lo.flush();
      le.flush();
      scene.exit(id, display, code, signal, started);
      resolve({ code: code ?? 1, out: `${so}${se}${extra}` });
    };
    p.on("error", (e) => finish(1, null, e.message));
    p.on("close", (code, signal) => finish(code, signal));
  });
}

/** 저장소 맨 위에서 pnpm 스크립트를 돌림 (출력은 장면 기록에도). 끝난 값과 출력을 돌려줌 */
async function pnpm(args: string[], timeout = 180_000): Promise<{ code: number; out: string }> {
  return runLogged("pnpm", args, { RPC_URL: RPC }, timeout);
}
const lastLine = (out: string, re: RegExp) => out.split("\n").filter((l) => re.test(l)).pop() ?? "";

async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  const r = await (await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })).json();
  if (r.error) throw new Error(`${method}: ${JSON.stringify(r.error)}`);
  return r.result as T;
}

// ───────────── 이 시험만의 중계 서버 ─────────────

let relay: ChildProcess | null = null;
async function relayUp(): Promise<boolean> {
  try { return (await fetch(`${RELAY_URL}/api/issuers`)).ok; } catch { return false; }
}
/** 이 시험의 중계 서버를 켬. 명령 줄은 터미널 칸에, 서버가 찍는 줄(요청 기록 등)은 중계 서버 로그 칸에 (stderr는 시험의 출력에도 그대로) */
async function startRelay() {
  const argv = [join(ROOT, "node_modules", ".bin", "tsx"), join(import.meta.dirname, "relay-e2e.ts")];
  const env = { PORT: String(RELAY_PORT), RPC_URL: RPC, E2E_RELAY_DATA: RELAY_DATA };
  const display = displayCommand(argv, env);
  const id = scene.command(argv, ROOT, env, display, true);
  const started = Date.now();
  const p = spawn(argv[0], argv.slice(1), { cwd: ROOT, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  relay = p;
  const ro = scene.relayLines("stdout");
  const re = scene.relayLines("stderr");
  p.stdout!.setEncoding("utf8");
  p.stderr!.setEncoding("utf8");
  p.stdout!.on("data", (c: string) => ro.push(c));
  p.stderr!.on("data", (c: string) => { re.push(c); process.stderr.write(c); });
  p.on("close", (code, signal) => { ro.flush(); re.flush(); scene.exit(id, display, code, signal, started); });
  for (let i = 0; i < 120; i++) { if (await relayUp()) { scene.server("on"); return; } await new Promise((r) => setTimeout(r, 500)); }
  throw new Error("이 시험의 중계 서버가 켜지지 않음");
}
async function stopRelay() {
  const p = relay;
  relay = null;
  if (p && p.exitCode === null) {
    const exited = new Promise((r) => p.once("close", r));
    scene.signal(p.pid!, "SIGTERM", `이 시험의 중계 서버 (포트 ${RELAY_PORT})`);
    p.kill("SIGTERM");
    await Promise.race([exited, new Promise((r) => setTimeout(r, 8000))]);
    if (p.exitCode === null) p.kill("SIGKILL");
  }
  for (let i = 0; i < 40 && (await relayUp()); i++) await new Promise((r) => setTimeout(r, 250));
  expect(await relayUp(), "중계 서버가 꺼지지 않음").toBe(false);
  scene.server("off"); // 영상: 중계 서버 로그 칸을 붉게, "중계 서버 꺼짐"
}

// ───────────── 화면 읽기 ─────────────

/** SCR-02 한 항목의 요약 카드와 주기 띠 */
async function itemNumbers(page: Page, item: number) {
  const card = page.locator(`[data-testid="summary-card"][data-item="${item}"]`);
  await expect(card).toBeVisible();
  const strip = page.locator(`[data-testid="period-strip"][data-item="${item}"]`);
  return {
    ended: Number((await card.getByTestId("summary-ended").innerText()).trim()),
    count: Number((await card.getByTestId("summary-count").innerText()).trim()),
    cells: await strip.getByTestId("period-cell").count(),
    filled: await strip.locator('[data-testid="period-cell"][data-status="기록됨"]').count(),
  };
}
/** 1-2: 카드의 기록 수 = 띠의 채운 칸 수, 카드의 끝난 주기 수 = 띠의 전체 칸 수 */
function expectConsistent(n: Awaited<ReturnType<typeof itemNumbers>>) {
  expect(n.filled, "카드의 기록 수와 띠의 채운 칸 수").toBe(n.count);
  expect(n.cells, "카드의 끝난 주기 수와 띠의 전체 칸 수").toBe(n.ended);
}
/** SCR-02를 다시 열어 조건이 맞을 때까지 (서버의 10초 임시 저장, D-41) */
async function reopenUntil(page: Page, path: string, ok: (p: Page) => Promise<boolean>, what: string, timeoutMs = 60_000) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    await page.goto(path);
    await expect(page.getByTestId("summary-card").first()).toBeVisible();
    if (await ok(page)) return;
    if (Date.now() > end) throw new Error(`${what}: ${timeoutMs / 1000}초 안에 화면에 보이지 않음`);
    await page.waitForTimeout(3000);
  }
}

// ───────────── 준비 ─────────────

test.beforeAll(async () => {
  test.setTimeout(5 * 60_000);
  // 시연 대본 시간표의 "할 말"(narration.ts)에 쓰지 않는 말이 없고, D-11에 맞지 않는 "체인이 막는다"가 없음
  // 큰 자막(BIG)도 같은 검사. 쓰지 않는 말(4번 탭 3.3절)과 하지 않는 말("막는다" D-11, "비용을 줄인다")
  for (const [k, l] of [...Object.entries(SAY), ...Object.entries(BIG)]) {
    expect(badWords(l.text), `narration.ts ${k}에 쓰지 않는 말·하지 않는 말`).toEqual([]);
  }
  // 시험용 원본의 금액이 audit:chain의 찾는 값(scripts/lib/demo-data.ts)에 모두 있어야 함 (한곳에 모음, D-58)
  for (const f of [DEPOSIT, DEPOSIT_EDITED]) {
    const nums = (readFileSync(f, "utf8").match(/\b\d{5,}\b/g) ?? []).map(Number);
    for (const n of nums) expect(E2E_FIXTURE_AMOUNTS, `${f}의 금액 ${n}이 demo-data.ts의 E2E_FIXTURE_AMOUNTS에 없음`).toContain(n);
  }
  // holder-1의 seed 자산 (1-1, demo:upload의 대상과 같음)
  const addrs = JSON.parse(readFileSync(join(ROOT, process.env.ADDRESSES_FILE ?? "addresses.localnet.json"), "utf8"));
  const a = DEMO_ASSETS[0];
  st.asset = await assetPda(toAddress(addrs.program), toAddress(await keyAddress(a.holder)), idHash(a.assetType, a.rawId));
  expect(await rpc("getAccountInfo", [st.asset, { encoding: "base64" }]), `holder-1의 seed 자산 ${st.asset}이 체인에 없음 (pnpm seed 먼저)`).toBeTruthy();
  // 이 시험만의 중계 서버를 빈 저장소로 켬. 보유자 이름은 seed와 같게 넣음(화면은 체인의 이름 해시와 맞을 때만 보임, D-49)
  rmSync(RELAY_DATA, { recursive: true, force: true });
  rmSync(RAW_VIDEO, { recursive: true, force: true });
  if (await relayUp()) throw new Error(`${RELAY_URL}에 이미 다른 서버가 있음`);
  await startRelay();
  const admin = await relayToken("admin");
  for (const [k, n] of [["holder-1", "모의 선사 A"], ["holder-2", "모의 선사 B"], ["holder-3", "모의 선사 C"]] as const) {
    expect((await relayCall("POST", "/api/issuers", admin, { pubkey: await keyAddress(k), name: n })).status).toBe(200);
  }
});
test.afterAll(async () => { await stopRelay().catch(() => {}); });

// ───────────── E2E-01 장면 1. 쌓인다 ─────────────

test("E2E-01 장면 1. 쌓인다 (TC-QRY-01, TC-QRY-02, TC-REC-01, TC-REC-04)", async ({ browser }) => {
  scene.begin("1-장면1-쌓인다");
  const [ctx, page] = await newWindow(browser, "1-장면1-쌓인다");
  let passed = false;
  try {
    const A = st.asset!;
    // 준비가 끝난 뒤의 첫 확인: SCR-01 아래쪽 모의 띠
    await go(page, "/");
    await check(page);
    await caption(page, "장면 1. 쌓인다 — 실적이 상품화 전부터 시각과 함께 쌓인다", ["시험용 체인(내 컴퓨터) · 모의 자료 · 시험용 지갑(실제 지갑 앱의 승인 창 대신)"], 3500, SAY.s1Title);

    // TC-QRY-01의 나머지: 종류+식별값, 주소로도 같은 자산을 찾고, 식별값은 서버로 보내지 않음
    const sent: string[] = [];
    page.on("request", (r) => sent.push(`${r.url()} ${r.postData() ?? ""}`));
    await caption(page, "1-1 앞: 식별값으로, 자산 주소로도 같은 자산을 찾음 (식별값은 서버로 보내지 않음)", [], 0, SAY.s1Search);
    await H.type(page.getByTestId("search-input"), DEMO_ASSETS[0].rawId);
    await H.select(page.getByTestId("search-type"), "1");
    await H.click(page.getByTestId("search-submit"));
    await expect(page.getByTestId("asset-row")).toHaveCount(1);
    await expect(page.getByTestId("asset-row")).toHaveAttribute("data-asset", A);
    await check(page);
    await H.hover(page.getByTestId("asset-row"));
    await H.hold(page, 1800);
    await go(page, "/");
    await H.paste(page.getByTestId("search-input"), A);
    await H.click(page.getByTestId("search-submit"));
    await expect(page).toHaveURL(new RegExp(`/asset/${A}`));
    await expect(page.getByTestId("summary-card").first()).toBeVisible();
    await H.hold(page, 1800);
    const raw = DEMO_ASSETS[0].rawId;
    for (const s of sent) for (const v of [raw, raw.toLowerCase(), raw.replace(/-/g, "")]) expect(s.includes(v), `서버로 간 요청에 식별값: ${s.slice(0, 120)}`).toBe(false);

    // 1-1 입력 칸을 비우고 종류만 고름 → 목록 → holder-1의 자산 줄 → SCR-02
    await go(page, "/");
    await H.select(page.getByTestId("search-type"), "1");
    await expect(page.locator(`[data-testid="asset-row"][data-asset="${A}"]`)).toBeVisible();
    expect(await page.getByTestId("asset-row").count()).toBeGreaterThanOrEqual(DEMO_ASSETS.length);
    await check(page);
    await H.hover(page.locator(`[data-testid="asset-row"][data-asset="${A}"]`));
    await caption(page, "1-1 자산 종류만 골라 목록을 봄 → 모의 선사 A의 자산을 누름", [], 2200, SAY.s1List);
    await H.click(page.locator(`[data-testid="asset-row"][data-asset="${A}"]`));
    await expect(page).toHaveURL(new RegExp(`/asset/${A}`));

    // 1-2 가동 항목의 요약 카드와 주기 띠가 서로 맞음
    const n0 = await itemNumbers(page, ITEM_OPERATION);
    expectConsistent(n0);
    await check(page);
    await center(page.locator(`[data-testid="period-strip"][data-item="${ITEM_OPERATION}"]`));
    await H.hover(page.locator(`[data-testid="period-strip"][data-item="${ITEM_OPERATION}"]`));
    await caption(page, `1-2 가동: 끝난 주기 ${n0.ended}개 = 띠의 칸 ${n0.cells}칸, 기록 ${n0.count}건 = 채운 칸 ${n0.filled}칸`, [], 3000, SAY.s1Strip);

    // 1-3 demo:upload를 한 주기 돌린 뒤 다시 읽음: 가동의 채운 칸 +1, 기록 수 +1
    await caption(page, "1-3 터미널에서 자동 올리기를 한 주기만 돌림 (demo:upload --once)", ["holder-1이 다음 가동 주기가 끝나면 그 주기의 기록을 서명해 올림 (주기 60초, 끝날 때까지 기다림)"], 0, SAY.s1Upload);
    // 기다리는 동안: 마우스는 가끔 조금만 움직이고(사람 속도 모드), 7초 뒤 "기다리는 동안 다음 장면을 설명" 자리를 장면 기록에 적음 (주기가 그 전에 끝나면 적지 않음)
    const stopIdle = H.idle(page);
    const waitCue = setTimeout(() => scene.step(windowLabel.get(page) ?? "", "1-3 주기가 끝나기를 기다리는 중 (남은 초는 터미널 칸)", [], SAY.s1Wait), 7000);
    const up = await pnpm(["demo:upload", "--once"]).finally(async () => { clearTimeout(waitCue); await stopIdle(); });
    expect(up.code, up.out).toBe(0);
    const m = up.out.match(/\[올림\]\s+주기 (\d+) → 기록 (\w+) 거래 (\w+)/);
    expect(m, up.out).toBeTruthy();
    st.op13 = { period: Number(m![1]), record: m![2], signature: m![3] };
    await caption(page, "1-3 터미널의 [올림] 줄: 올린 주기, 기록 주소, 거래 번호 → 화면을 다시 읽음", [], 3000, SAY.s1Uploaded);
    await reopenUntil(page, `/asset/${A}`, async (p) => (await itemNumbers(p, ITEM_OPERATION)).count === n0.count + 1, "1-3 가동 기록 수 +1");
    const n1 = await itemNumbers(page, ITEM_OPERATION);
    expect(n1.count).toBe(n0.count + 1);
    expect(n1.filled).toBe(n0.filled + 1);
    expectConsistent(n1);
    await expect(page.locator(`[data-testid="period-strip"][data-item="${ITEM_OPERATION}"] [data-testid="period-cell"][data-period="${st.op13.period}"]`)).toHaveAttribute("data-status", "기록됨");
    await check(page);
    await center(page.locator(`[data-testid="period-strip"][data-item="${ITEM_OPERATION}"]`));
    await H.hover(page.locator(`[data-testid="period-strip"][data-item="${ITEM_OPERATION}"] [data-testid="period-cell"][data-period="${st.op13.period}"]`));
    await caption(page, `1-3 가동 주기 ${st.op13.period}의 칸이 채워짐: 기록 ${n0.count} → ${n1.count}건`, [], 3000, SAY.s1Filled);
    const pay0 = await itemNumbers(page, ITEM_PAYMENT);

    // 1-4 시험용 지갑(holder-1)으로 SCR-05: 같은 자산의 입금 항목, 방금 끝난 주기, deposit.csv
    // TC-REC-07의 "서버로 간 요청 어디에도 원본과 묶음이 없음": 이 화면에서 브라우저가 보낸 요청의 본문을 모두 모음
    const bodies: string[] = [];
    page.on("request", (r) => { const b = r.postDataBuffer(); if (b) bodies.push(b.toString("latin1")); });
    await open(page, "/holder/upload", "holder-1");
    await H.select(page.getByTestId("upload-asset-select"), A);
    await H.select(page.getByTestId("upload-item-select"), String(ITEM_PAYMENT));
    await expect(page.getByTestId("upload-period-select")).toBeVisible();
    const options = (await page.getByTestId("period-option").evaluateAll((els) => els.map((e) => Number(e.getAttribute("data-period")))));
    expect(options.length).toBeGreaterThan(0);
    st.payPeriod = Math.max(...options);
    await H.select(page.getByTestId("upload-period-select"), String(st.payPeriod));
    await H.file(page.getByTestId("upload-file"), DEPOSIT);
    await expect(page.getByTestId("bundle-step")).toBeVisible();
    // 〔정의서를 따름, B-2〕 증빙 묶음을 내려받기 전에는 서명으로 넘어갈 수 없음 (TC-REC-07)
    await expect(page.getByTestId("upload-sign")).toBeDisabled();
    await expect(page.getByTestId("confirm-values")).toHaveCount(0);
    await check(page);
    await center(page.getByTestId("bundle-step"));
    await H.hover(page.getByTestId("bundle-step"));
    await caption(page, "1-4 원본 deposit.csv를 넣음 → 브라우저가 소금을 만들고 지문(해시)을 계산", ["증빙 묶음(원본+소금)을 내려받아야 서명으로 넘어감 (정의서대로: 서명 전에 내려받음)"], 3200, SAY.s1File);
    const dl = await downloadBytes(page, () => H.click(page.getByTestId("bundle-download")));
    st.bundle15 = { bytes: dl.bytes, name: dl.name }; // 하이라이트 5(전달함)·6(묶음 대조)에서 보유자가 건네는 증빙 묶음
    const bundle = parseBundle(new Uint8Array(dl.bytes));
    expect(bundle.manifest.entries).toHaveLength(1);
    const e = bundle.manifest.entries[0];
    expect(Buffer.compare(Buffer.from(bundle.files.get(e.nonce)!), readFileSync(DEPOSIT)), "묶음 안의 원본이 deposit.csv와 같음").toBe(0);
    expect(e.fileName).toBe("deposit.csv");
    expect(e.asset).toBe(A);
    expect(e.item).toBe(ITEM_PAYMENT);
    expect(e.period).toBe(st.payPeriod);
    await expect(page.getByTestId("bundle-salt")).toHaveAttribute("data-value", e.salt);
    await expect(page.getByTestId("bundle-nonce")).toHaveAttribute("data-value", e.nonce);
    st.salt = e.salt;
    st.docHash = toHex(docHash(fromHex(e.salt), readFileSync(DEPOSIT)));
    expect(e.docHash).toBe(st.docHash);
    // 확인 단계: 체인에 올라갈 값 전체
    const cv = page.getByTestId("confirm-values");
    await expect(cv).toBeVisible();
    await expect(page.getByTestId("confirm-dochash")).toHaveText(st.docHash);
    for (const label of ["자산", "항목 (양식)", "약속 판", "주기 번호", "정정 순번", "원본 해시", "정정 사유", "자료 71바이트", "고유 번호", "기록 주소", "발급 권한", "서명자 (나)", "만료", "수수료 납부자"]) {
      await expect(cv.locator("th", { hasText: label }).first()).toBeVisible();
    }
    await expect(cv).toContainText(A);
    await expect(cv).toContainText(e.nonce);
    await expect(cv).toContainText(await keyAddress("holder-1"));
    await expect(cv).toContainText(FEE_PAYER);
    await expect(page.getByTestId("upload-sign")).toBeEnabled();
    await check(page);
    await center(cv);
    await H.hover(page.getByTestId("confirm-dochash"));
    await caption(page, "1-4 확인 단계: 체인에 올라갈 값 전체 (원본 해시, 고유 번호, 기록 주소, 서명자, 수수료 납부자)", ["원본·금액은 체인에 가지 않고 해시만 감"], 3500, SAY.s1Confirm);

    // 1-5 서명: "서명 기다림, 전송함, 확정됨"이 차례로, 결과에 기록 주소와 거래 번호
    await page.evaluate(() => {
      const w = window as unknown as { __steps: string[] };
      w.__steps = [];
      const push = () => {
        const s = document.querySelector('[data-testid="tx-progress"]')?.getAttribute("data-step");
        if (s && w.__steps[w.__steps.length - 1] !== s) w.__steps.push(s);
      };
      new MutationObserver(push).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-step"] });
    });
    await H.click(page.getByTestId("upload-sign"));
    await expect(page.getByTestId("upload-result")).toBeVisible({ timeout: 120_000 });
    await expect(page.getByTestId("tx-progress")).toHaveAttribute("data-step", "confirmed");
    const steps = await page.evaluate(() => (window as unknown as { __steps: string[] }).__steps);
    expect(steps.filter((s) => ["signing", "sent", "confirmed"].includes(s))).toEqual(["signing", "sent", "confirmed"]);
    st.rec15 = (await page.getByTestId("upload-result").getAttribute("data-record"))!;
    st.sig15 = (await page.getByTestId("upload-result").getAttribute("data-signature"))!;
    expect(st.rec15).toBeTruthy();
    expect(st.sig15, "결과에 거래 번호").toBeTruthy();
    // TC-REC-04: 수수료 납부자(거래의 첫 서명자)는 서버, 보유자는 서명만 함. 체인의 거래를 직접 읽어 확인
    const txr = await rpc<{ meta: { err: unknown }; transaction: { message: { accountKeys: string[]; header: { numRequiredSignatures: number } } } }>(
      "getTransaction", [st.sig15, { encoding: "json", commitment: "confirmed", maxSupportedTransactionVersion: 0 }]);
    expect(txr.meta.err).toBeNull();
    const signers = txr.transaction.message.accountKeys.slice(0, txr.transaction.message.header.numRequiredSignatures);
    expect(signers[0], "수수료 납부자 = 서버").toBe(FEE_PAYER);
    expect(signers).toContain(await keyAddress("holder-1"));
    await check(page);
    await center(page.getByTestId("upload-result"));
    await H.hover(page.getByTestId("upload-result"));
    await caption(page, "1-5 서명 기다림 → 전송함 → 확정됨. 결과에 기록 주소와 거래 번호", [`체인의 거래: 수수료 납부자 ${FEE_PAYER.slice(0, 4)}…${FEE_PAYER.slice(-4)}(서버), 서명자에 holder-1`], 3500, SAY.s1Signed);

    {
      const file = readFileSync(DEPOSIT);
      const needles = [file.toString("latin1"), file.toString("base64").slice(0, 40), "용선료", "manifest.json", "ppr-bundle", "PK\u0003\u0004", "deposit.csv"]
        .map((n) => Buffer.from(n, n === "용선료" ? "utf8" : "latin1").toString("latin1"));
      expect(bodies.length, "서명한 거래를 서버로 보냄").toBeGreaterThan(0);
      for (const b of bodies) for (const n of needles) expect(b.includes(n), `서버로 간 요청 본문에 원본·묶음의 흔적 (${n.slice(0, 20)})`).toBe(false);
    }

    // 1-6 SCR-02로 돌아감: 입금 기록 수 +1. 기록 이력의 탐색기 링크가 그 거래로 감 (TC-QRY-02)
    await reopenUntil(page, `/asset/${A}`, async (p) => (await itemNumbers(p, ITEM_PAYMENT)).count === pay0.count + 1, "1-6 입금 기록 수 +1");
    const pay1 = await itemNumbers(page, ITEM_PAYMENT);
    expect(pay1.count).toBe(pay0.count + 1);
    expectConsistent(pay1);
    const hist = page.locator(`[data-testid="history-row"][data-item="${ITEM_PAYMENT}"][data-period="${st.payPeriod}"]`);
    await expect(hist).toBeVisible();
    await expect(hist.getByTestId("history-explorer-link")).toHaveAttribute("href", new RegExp(`/tx/${st.sig15}`));
    await check(page);
    await center(page.locator(`[data-testid="summary-card"][data-item="${ITEM_PAYMENT}"]`));
    await H.hover(page.locator(`[data-testid="summary-card"][data-item="${ITEM_PAYMENT}"]`));
    await caption(page, `1-6 입금 기록 ${pay0.count} → ${pay1.count}건`, [], 3000, SAY.s1Count);
    // 6번 탭 3.3절: 거래 번호를 결과에 적을 수 있게 출력
    console.log(`[E2E-01] 자산 ${A} · 1-3 가동 주기 ${st.op13.period} 기록 ${st.op13.record} 거래 ${st.op13.signature} · 1-5 입금 주기 ${st.payPeriod} 기록 ${st.rec15} 거래 ${st.sig15}`);
    passed = true;
  } finally {
    await closeWindow(ctx, page, "1-장면1-쌓인다", passed);
    saveScene(passed);
  }
});

// ───────────── E2E-02 장면 2. 한 주기에 한 건 ─────────────

test("E2E-02 장면 2. 한 주기에 한 건 (TC-REC-02, TC-REC-03, TC-JDG-02)", async ({ browser }) => {
  test.skip(!st.rec15 || !st.op13, "앞 단계(E2E-01)가 끝나지 않음");
  scene.begin("2-장면2-한-주기에-한-건");
  const [ctx, page] = await newWindow(browser, "2-장면2-한-주기에-한-건");
  let passed = false;
  try {
    const A = st.asset!;
    // 2-1 SCR-05에서 같은 자산과 입금 항목을 다시 고름: 1-5의 주기가 목록에 없음
    await open(page, "/holder/upload", "holder-1");
    await caption(page, "장면 2. 한 주기에 한 건 — 같은 주기를 다른 값으로 다시 올리면 거부되고, 닫고 다시 올리면 그 흔적이 체인에 남아 드러난다", ["남의 자산에 올린 기록은 기록 수에 들지 않고 \"규칙 밖\"으로 드러난다 (발표 자료 초안 B.3 장면 2의 주장, D-11)"], 3500, SAY.s2Title);
    await H.select(page.getByTestId("upload-asset-select"), A);
    await H.select(page.getByTestId("upload-item-select"), String(ITEM_PAYMENT));
    await expect(page.getByTestId("upload-period-select").or(page.getByText("올릴 수 있는 주기가 없습니다"))).toBeVisible();
    await expect(page.locator(`[data-testid="period-option"][data-period="${st.payPeriod}"]`)).toHaveCount(0);
    await check(page);
    await H.hover(page.getByTestId("upload-period-select").or(page.getByText("올릴 수 있는 주기가 없습니다")));
    await caption(page, `2-1 입금 주기 목록에 1-5에서 올린 주기 ${st.payPeriod}이 없음 (화면에서는 고를 수 없음)`, [], 3000, SAY.s2Period);

    // 2-2 전: 1-3의 가동 기록을 SCR-03에서 열어 원본 해시를 읽어 둠 (〔D-33〕 --scene2의 대상은 가동)
    await go(page, `/record/${st.op13!.record}`);
    const dh = page.getByTestId("record-dochash");
    await expect(dh).toHaveAttribute("data-value", /^[0-9a-f]{64}$/);
    const before = (await dh.getAttribute("data-value"))!;
    await check(page);
    // 2-3·2-4 전: SCR-02의 가동 기록 수와 띠
    await go(page, `/asset/${A}`);
    const n0 = await itemNumbers(page, ITEM_OPERATION);
    const rule04Before = await page.locator('[data-testid="out-of-rule"][data-rule="RULE-04"]').count();

    // 2-2~2-4 화면에서 고를 수 없으므로 스크립트로 (7번 탭 B.3 장면 2)
    await caption(page, "2-2~2-4 화면에서 고를 수 없는 세 가지를 터미널에서 올림 (demo:upload --scene2)", ["① 같은 주기를 다른 값으로 다시 올림 ② 등록되지 않은 열쇠로 올림 ③ holder-2의 열쇠로 holder-1의 자산에 올림"], 0, SAY.s2Script);
    const s2 = await pnpm(["demo:upload", "--scene2"]);
    expect(s2.code, s2.out).toBe(0);
    expect(s2.out).toContain("요약: 장면 2 기대대로");
    const r1 = s2.out.match(/① \[거부됨\][^\n]*\n\s*기록 (\w+)의 원본 해시 ([0-9a-f]{64}) \(처음 값 그대로: 예\)/);
    expect(r1, s2.out).toBeTruthy();
    expect(s2.out).toMatch(/② \[거부됨\][^\n]*\n\s*기록 계정이 생겼는가: 아니오/);
    const r3 = s2.out.match(/③ \[올라감\][^\n]*기록 (\w+) 거래 (\w+)/);
    expect(r3, s2.out).toBeTruthy();
    st.scene2 = { record1: r1![1], hash1: r1![2], record3: r3![1] };
    expect(st.scene2.record1, "①이 다시 올린 주기 = 1-3에서 올린 가동 주기").toBe(st.op13!.record);
    await caption(page, "2-2~2-4 터미널 출력: ①·② [거부됨], ③ [올라감] → 화면에서 확인", [], 5000, SAY.s2Output);

    // 2-2 SCR-03에서 그 주기의 기록을 열면 원본 해시가 처음 값 그대로
    await go(page, `/record/${st.op13!.record}`);
    await expect(page.getByTestId("record-dochash")).toHaveAttribute("data-value", before);
    expect(st.scene2.hash1).toBe(before);
    await check(page);
    await H.hover(page.getByTestId("record-dochash"), "right"); // 아래의 거래 번호를 가리지 않게 오른쪽에
    await spotlight(page, [page.getByTestId("record-status"), page.getByTestId("record-dochash")], BIG.s2Reject);
    await caption(page, "2-2 다시 올리기는 거부됨. 기록 상세의 원본 해시가 처음 값 그대로", [], 3000, SAY.s2Hash);

    // 2-3 등록되지 않은 열쇠: 거부, 기록 수 그대로 / 2-4 holder-2의 기록: 규칙 밖 RULE-04로 보이고, 가동의 기록 수와 띠는 그대로
    const rec3 = st.scene2.record3;
    await reopenUntil(page, `/asset/${A}`, async (p) => (await p.locator(`[data-testid="out-of-rule"] a[href="/record/${rec3}"]`).count()) === 1, "2-4 규칙 밖 기록");
    const n1 = await itemNumbers(page, ITEM_OPERATION);
    expect(n1.count, "가동 기록 수 그대로").toBe(n0.count);
    expect(n1.filled, "주기 띠의 채운 칸 그대로").toBe(n0.filled);
    expectConsistent(n1);
    await H.click(page.getByTestId("out-of-rule-summary"));
    const row = page.locator('[data-testid="out-of-rule"]').filter({ has: page.locator(`a[href="/record/${rec3}"]`) });
    await expect(row).toBeVisible();
    await expect(row).toHaveAttribute("data-rule", "RULE-04");
    expect(await page.locator('[data-testid="out-of-rule"][data-rule="RULE-04"]').count()).toBe(rule04Before + 1);
    await check(page);
    await center(row);
    await H.hover(row);
    // TC-QRY-02: 유효한 기록과 규칙 밖 기록이 섞인 이 자산에서 기록 이력이 요약과 맞고, 기록마다 탐색기 링크가 그 기록을 만든 거래로 감
    for (const item of [ITEM_OPERATION, ITEM_PAYMENT]) {
      const n = await itemNumbers(page, item);
      const rows = page.locator(`[data-testid="history-row"][data-item="${item}"]`).filter({ has: page.getByTestId("history-explorer-link") });
      await expect(rows).toHaveCount(n.count);
      await expect.poll(async () => (await rows.getByTestId("history-explorer-link").evaluateAll((els) => els.map((e) => e.getAttribute("href") ?? "")))
        .every((h) => /\/tx\/\w+/.test(h)), { timeout: 60_000 }).toBe(true);
      for (const r of await rows.all()) {
        const rec = (await r.locator('a[href^="/record/"]').getAttribute("href"))!.replace("/record/", "");
        const sig = (await r.getByTestId("history-explorer-link").getAttribute("href"))!.match(/\/tx\/(\w+)/)![1];
        const t = await rpc<{ transaction: { message: { accountKeys: string[] } } }>("getTransaction", [sig, { encoding: "json", commitment: "confirmed", maxSupportedTransactionVersion: 0 }]);
        expect(t.transaction.message.accountKeys, `탐색기 링크의 거래 ${sig}가 기록 ${rec}을 만든 거래`).toContain(rec);
      }
    }
    console.log(`[E2E-02] ① 다시 올리기 거부 대상 ${st.scene2.record1} (원본 해시 그대로 ${before.slice(0, 8)}…) · ③ 규칙 밖(RULE-04) 기록 ${rec3} 거래 ${r3![2]}`);
    await caption(page, "2-4 남의 자산에 올린 기록은 체인에는 있지만 \"규칙 밖 (RULE-04)\"로 보이고 기록 수에 들지 않음", [`가동 기록 수 ${n0.count} → ${n1.count}건 (그대로)`], 3500, SAY.s2Rule);
    passed = true;
  } finally {
    await closeWindow(ctx, page, "2-장면2-한-주기에-한-건", passed);
    saveScene(passed);
  }
});

// ───────────── 하이라이트 1 닫고 다시 올리면 드러남 (장면 2 뒤) ─────────────
// 발표 자료 초안 B.3-1의 1. 보유자가 자기 기록을 닫고 같은 자리에 다른 값으로 다시 올리면 체인은 받아들이지만(D-11) 흔적이 남아 "닫힌 기록"으로 보임.
// 닫기는 제품 기능이 아니라 시험 도구(close-reupload.ts)로 흉내 낸다. 4번 탭대로 "닫힌 기록" 표시는 자산 상세의 기록 이력(과 주기 띠 칸의 설명)에 있다.

test("하이라이트 1 닫고 다시 올리면 드러남 (D-11, 7-1번 탭 6.5절)", async ({ browser }) => {
  test.skip(!st.op13, "앞 단계가 끝나지 않음");
  scene.begin("2-1-하이라이트1-닫고-다시-올리면");
  const [ctx, page] = await newWindow(browser, "2-1-하이라이트1-닫고-다시-올리면");
  let passed = false;
  try {
    const A = st.asset!;
    await go(page, `/asset/${A}`);
    await expect(page.getByTestId("summary-card").first()).toBeVisible();
    await check(page);
    await caption(page, "하이라이트 1. 닫고 다시 올리면 드러남 — 보유자가 자기 기록을 닫고 같은 자리에 다른 값으로 다시 올리면?", [], 3500, SAY.h1Title);
    await caption(page, "하이라이트 1 · 터미널: 시연 도구로 holder-1이 가동 주기 1의 기록을 닫고, 같은 자리에 \"원본 없음\"으로 바꿔 다시 올림", ["제품(화면, 중계 서버)에는 기록을 닫는 기능이 없음. 보유자가 속이려는 일을 흉내 내는 시험 도구"], 0, SAY.h1Run);
    const tool = [join(ROOT, "node_modules", ".bin", "tsx"), join(import.meta.dirname, "close-reupload.ts")];
    const r = await runLogged(tool[0], tool.slice(1), { RPC_URL: RPC }, 180_000);
    expect(r.code, r.out).toBe(0);
    const m = r.out.match(/요약: 닫고 다시 올리기 기대대로[^\n]*주기 (\d+) 기록 (\w+)/);
    expect(m, r.out).toBeTruthy();
    st.closed = { period: Number(m![1]), record: m![2] };
    const rowSel = `[data-testid="history-row"][data-item="${ITEM_OPERATION}"][data-period="${st.closed.period}"]`;
    await reopenUntil(page, `/asset/${A}`, async (p) => (await p.locator(`${rowSel} [data-status="closed"]`).count()) === 1, "하이라이트 1 · 닫힌 기록 표시", 90_000);
    const row = page.locator(rowSel);
    await expect(row.locator('[data-status="closed"]')).toHaveText(/닫힌 기록/);
    await expect(row.locator('[data-status="valid"]')).toBeVisible(); // 다시 올린 기록 자체는 유효로 셈 (체인이 받아들임, D-11)
    await expect(page.locator(`[data-testid="period-strip"][data-item="${ITEM_OPERATION}"] [data-testid="period-cell"][data-period="${st.closed.period}"]`)).toHaveAttribute("aria-label", /닫힌 기록/);
    await check(page);
    await center(row);
    await H.hover(row.locator('[data-status="closed"]'));
    await spotlight(page, [row.locator("td").first(), row.locator('[data-status="closed"]')], BIG.h1Closed);
    await caption(page, `하이라이트 1 · 기록 이력의 가동 주기 ${st.closed.period}: 기록은 있지만 "닫힌 기록"이 붙음 (그 주소에 만들기·닫기·만들기 거래가 남음)`, [], 3500, SAY.h1Shown);
    // 기록 상세: 같은 주소의 다시 올린 기록 (원본 해시 0 = 원본 없음)
    await go(page, `/record/${st.closed.record}`);
    await expect(page.getByTestId("record-dochash")).toHaveAttribute("data-value", "0".repeat(64));
    await check(page);
    await H.hover(page.getByTestId("record-dochash"));
    await caption(page, "하이라이트 1 · 기록 상세: 같은 기록 주소에 방금 다시 올린 기록 (원본 해시 0 = 원본 없음)", [], 3000, SAY.h1Record);
    console.log(`[하이라이트 1] 닫고 다시 올림: 가동 주기 ${st.closed.period} 기록 ${st.closed.record}`);
    passed = true;
  } finally {
    await closeWindow(ctx, page, "2-1-하이라이트1-닫고-다시-올리면", passed);
    saveScene(passed);
  }
});

// ───────────── 하이라이트 2 빠진 주기 (REQ-F-16, 4번 탭 SCR-02) ─────────────

test("하이라이트 2 빠진 주기: 주기 띠의 기록 없음 칸", async ({ browser }) => {
  test.skip(!st.asset, "앞 단계가 끝나지 않음");
  scene.begin("2-2-하이라이트2-빠진-주기");
  const [ctx, page] = await newWindow(browser, "2-2-하이라이트2-빠진-주기");
  let passed = false;
  try {
    const A = st.asset!;
    const empties = (p: Page) => p.locator(`[data-testid="period-strip"][data-item="${ITEM_OPERATION}"] [data-testid="period-cell"][data-status="기록 없음"]`);
    await go(page, `/asset/${A}`);
    await expect(page.getByTestId("summary-card").first()).toBeVisible();
    await check(page);
    await caption(page, "하이라이트 2. 빠진 주기 — 약속한 주기에 기록이 없으면 빈 칸으로 남음", [], 3000, SAY.h2Title);
    if ((await empties(page).count()) === 0) {
      // 심은 자료에 빈 주기가 아직 없으면 지금 주기를 올리지 않고 끝나기를 기다림 (시험 안에서 한 주기를 건너뜀)
      await caption(page, "하이라이트 2 · 아직 빈 칸이 없어 지금 주기가 끝나기를 기다림 (이 주기는 올리지 않음)", [], 0);
      const stopIdle = H.idle(page);
      try {
        await reopenUntil(page, `/asset/${A}`, async (p) => (await empties(p).count()) > 0, "하이라이트 2 · 기록 없음 칸", 150_000);
      } finally { await stopIdle(); }
    }
    const n = await itemNumbers(page, ITEM_OPERATION);
    expectConsistent(n);
    expect(n.cells - n.filled, "가동 띠의 기록 없음 칸").toBeGreaterThan(0);
    const cell = empties(page).last();
    const period = Number(await cell.getAttribute("data-period"));
    await center(page.locator(`[data-testid="period-strip"][data-item="${ITEM_OPERATION}"]`));
    await H.click(cell);
    await expect(page.getByTestId("period-empty-msg")).toContainText(`주기 ${period}: 이 주기에는 기록이 없습니다`);
    await check(page);
    await H.hover(page.getByTestId("period-empty-msg"));
    await caption(page, `하이라이트 2 · 가동 주기 ${period}의 테두리만 있는 칸을 누름 → "이 주기에는 기록이 없습니다" (끝난 주기 ${n.ended}칸 가운데 기록 없음 ${n.cells - n.filled}칸)`, [], 3500, SAY.h2Click);
    passed = true;
  } finally {
    await closeWindow(ctx, page, "2-2-하이라이트2-빠진-주기", passed);
    saveScene(passed);
  }
});

// ───────────── 하이라이트 3·4 바로잡기와 중복 등록 (REQ-F-12, REQ-F-17. recommended.spec의 W9-3, W9-2와 같은 흐름) ─────────────

test("하이라이트 3·4 바로잡기와 중복 등록 (TC-REC-06, TC-JDG-11 화면)", async ({ browser }) => {
  test.skip(!st.op13, "앞 단계가 끝나지 않음");
  scene.begin("2-3-하이라이트3-4-바로잡기와-중복");
  const [ctx, page] = await newWindow(browser, "2-3-하이라이트3-4-바로잡기와-중복");
  let passed = false;
  try {
    const A = st.asset!;
    // 정정: 장면 1(1-3)에서 올린 가동 기록을 다른 원본으로 정정. 원래 기록은 남고 "정정됨"
    await open(page, "/holder/upload", "holder-1");
    await caption(page, "하이라이트 3. 바로잡기 — 잘못 올린 기록은 지우지 않고 정정 기록을 덧붙임", [], 3000, SAY.h3Fix);
    await H.select(page.getByTestId("upload-asset-select"), A);
    const orig = page.locator(`[data-testid="my-record-row"][data-record="${st.op13!.record}"]`);
    await expect(orig).toBeVisible();
    await H.click(orig.getByTestId("correction-button"));
    await expect(page.getByTestId("correction-panel")).toHaveAttribute("data-record", st.op13!.record);
    await H.select(page.getByTestId("correction-reason-select"), "1"); // 입력 실수
    await H.file(page.getByTestId("upload-file"), OPERATION_FIXED);
    await downloadBytes(page, () => H.click(page.getByTestId("bundle-download")));
    await expect(page.getByTestId("confirm-correction")).toHaveText("1");
    await H.click(page.getByTestId("upload-sign"));
    await expect(page.getByTestId("tx-progress")).toHaveAttribute("data-step", "confirmed", { timeout: 120_000 });
    const fix = (await page.getByTestId("upload-result").getAttribute("data-record"))!;
    expect(fix).toBeTruthy();
    expect(fix).not.toBe(st.op13!.record);
    st.fix = { record: fix };
    await expect(page.locator(`[data-testid="my-record-row"][data-record="${st.op13!.record}"]`)).toContainText("정정됨");
    await check(page);
    await center(page.locator(`[data-testid="my-record-row"][data-record="${st.op13!.record}"]`));
    await H.hover(page.locator(`[data-testid="my-record-row"][data-record="${st.op13!.record}"]`));
    await caption(page, `하이라이트 3 · 정정 기록이 생기고(정정 순번 1) 원래 기록(가동 주기 ${st.op13!.period})은 "정정됨"으로 남음`, [], 3000);
    await go(page, `/record/${fix}`);
    await expect(page.getByTestId("record-status")).toHaveAttribute("data-status", "corrected");
    await expect(page.getByTestId("correction-prev")).toContainText("정정 사유");
    await check(page);
    await center(page.getByTestId("correction-prev"));
    await H.hover(page.getByTestId("correction-prev"));
    await caption(page, "하이라이트 3 · 정정 기록의 상세: 정정 전 기록과 사유가 함께 보임", [], 3500, SAY.h3Kept);

    // 중복 등록: holder-1과 holder-2가 같은 일련번호로 자산을 등록하면 양쪽 상세에 상대가 보임
    const serial = `SCR-MOCK-DUP-${RUN}`;
    const register = async (wallet: string) => {
      await open(page, "/holder/assets", wallet);
      await H.type(page.getByTestId("asset-id-input"), serial);
      await H.click(page.getByTestId("commit-demo-fill"));
      await H.click(page.getByTestId("asset-register"));
      await expect(page.getByTestId("asset-registered")).toBeVisible({ timeout: 120_000 });
      return (await page.getByTestId("asset-registered-address").getAttribute("data-full"))!;
    };
    await caption(page, "하이라이트 4. 중복 등록 — 두 보유자가 같은 일련번호로 자산을 등록", [`일련번호 ${serial} (모의)`], 2500, SAY.h3Dup);
    const d1 = await register("holder-1");
    await check(page);
    const d2 = await register("holder-2");
    await check(page);
    for (const [self, other] of [[d1, d2], [d2, d1]]) {
      await go(page, `/asset/${self}`);
      const band = page.getByTestId("duplicate-band");
      await expect(band).toBeVisible();
      await expect(band).toHaveAttribute("data-count", "1");
      await expect(band).toContainText("같은 식별값으로 등록된 자산이 1건 더 있습니다");
      await expect(page.getByTestId("duplicate-row")).toHaveAttribute("data-asset", other);
      await check(page);
      await center(band);
      await H.hover(band);
      await caption(page, `하이라이트 4 · ${self === d1 ? "holder-1" : "holder-2"}의 자산 상세: 같은 식별값의 자산이 1건 더 있음 (상대 자산과 등록 시각)`, [], self === d1 ? 3000 : 2500, self === d1 ? SAY.h3DupShown : undefined);
    }
    console.log(`[하이라이트 3·4] 정정 기록 ${fix} (원래 ${st.op13!.record}) · 중복 등록 ${d1} ${d2}`);
    passed = true;
  } finally {
    await closeWindow(ctx, page, "2-3-하이라이트3-4-바로잡기와-중복", passed);
    saveScene(passed);
  }
});

// ───────────── E2E-05 장면 5. 찾아서 접촉한다 (E2E-02 다음, E2E-03 앞) ─────────────

test("E2E-05 장면 5. 찾아서 접촉한다 (TC-CON-01)", async ({ browser }) => {
  test.skip(!st.rec15, "앞 단계가 끝나지 않음");
  // 브라우저 창 둘: 열람자(증권사) 지갑, 보유자 지갑. 두 창을 함께 열어 두 영상의 시각을 맞춤
  scene.begin("3-장면5-찾아서-접촉한다");
  const [vctx, viewer] = await newWindow(browser, "3-장면5-찾아서-접촉한다-증권사-창", "증권사 창");
  const [hctx, holder] = await newWindow(browser, "3-장면5-찾아서-접촉한다-보유자-창", "보유자 창");
  let passed = false;
  try {
    const A = st.asset!;
    const memo = `모의 증권사 실사팀입니다. 입금 기록을 보고 연락드립니다 (${RUN})`;
    const contact = `모의 선사 A 자금팀 · 연락은 플랫폼 밖에서 (${RUN})`;
    await go(holder, "/");
    await caption(holder, "장면 5 · 보유자 창 (모의 선사 A, 시험용 지갑 holder-1)", ["열람자 창이 요청을 보낼 때까지 기다림"], 0, SAY.s5Holder);

    // 5-1 열람자 창: SCR-01 종류만 → 같은 자산의 줄 → SCR-02에 접촉 요청 버튼
    await open(viewer, "/", "viewer-1");
    await caption(viewer, "장면 5. 찾아서 접촉한다 — 증권사(열람자 지갑 viewer-1) 창", [], 3000, SAY.s5Title);
    await H.select(viewer.getByTestId("search-type"), "1");
    await H.click(viewer.locator(`[data-testid="asset-row"][data-asset="${A}"]`));
    await expect(viewer).toHaveURL(new RegExp(`/asset/${A}`));
    await expect(viewer.getByTestId("contact-request-button")).toBeVisible();
    await check(viewer);
    // 5-2 메모를 적고 보냄. "원본을 전달함으로 받기"는 고르지 않음
    await H.type(viewer.getByTestId("contact-request-memo"), memo);
    await expect(viewer.getByTestId("contact-request-handoff")).not.toBeChecked();
    await center(viewer.getByTestId("contact-request-memo"));
    await H.hover(viewer.getByTestId("contact-request-button"));
    await caption(viewer, "5-2 메모를 적고 접촉 요청 (전달함으로 받기는 고르지 않음)", [], 2500, SAY.s5Memo);
    await H.click(viewer.getByTestId("contact-request-button"));
    await expect(viewer.getByTestId("contact-request-sent")).toContainText("요청을 보냈습니다");
    await check(viewer);
    await H.hold(viewer, 1500);
    await H.click(viewer.getByTestId("nav-viewer-requests"));
    const vrow = viewer.locator(`[data-testid="request-row"][data-asset="${A}"]`).first();
    await expect(vrow).toHaveAttribute("data-status", "pending");
    const reqId = await vrow.getAttribute("data-request-id");
    await check(viewer);
    await H.hover(vrow);
    await caption(viewer, "5-2 내 접촉 요청(SCR-08)에 \"대기\"", [], 2500, SAY.s5Pending);

    // 5-3 보유자 창: SCR-06에 대기로, 요청한 지갑과 메모가 같음
    await open(holder, "/holder/requests", "holder-1");
    const hrow = holder.locator(`[data-testid="request-row"][data-request-id="${reqId}"]`);
    await expect(hrow).toHaveAttribute("data-status", "pending");
    await expect(hrow).toHaveAttribute("data-requester", await keyAddress("viewer-1"));
    await expect(hrow.getByTestId("request-memo")).toHaveText(memo);
    await check(holder);
    await H.hover(hrow.getByTestId("request-memo"));
    await caption(holder, "5-3 보유자의 접촉 요청함(SCR-06)에 같은 요청이 \"대기\"로, 요청한 지갑과 메모가 같음", [], 3000, SAY.s5Inbox);
    // 5-4 연락 방법을 적고 승인
    await H.type(hrow.getByTestId("request-contact-input"), contact);
    await H.click(hrow.getByTestId("request-approve"));
    await H.click(hrow.getByTestId("request-approve-confirm"));
    await expect(holder.locator(`[data-testid="request-row"][data-request-id="${reqId}"]`)).toHaveAttribute("data-status", "approved");
    await check(holder);
    await H.hover(holder.locator(`[data-testid="request-row"][data-request-id="${reqId}"]`));
    await caption(holder, "5-4 연락 방법을 적고 승인 → \"승인됨\"", [], 2500, SAY.s5Approve);

    // 5-5 열람자 창: "승인됨"과 연락 방법이 글자 그대로
    await open(viewer, "/viewer/requests", "viewer-1");
    const vrow2 = viewer.locator(`[data-testid="request-row"][data-request-id="${reqId}"]`);
    await expect(vrow2).toHaveAttribute("data-status", "approved");
    await expect(vrow2.getByTestId("request-contact")).toHaveText(contact);
    await check(viewer);
    await H.hover(vrow2.getByTestId("request-contact"));
    await caption(viewer, "5-5 증권사 화면에 \"승인됨\"과 연락 방법이 글자 그대로", [], 3000, SAY.s5Approved);

    // 5-6 요청을 보내지 않은 셋째 지갑(viewer-2)의 표로 API-07: 그 요청과 연락 방법이 응답에 없음
    await caption(viewer, "5-6 요청을 보내지 않은 다른 지갑(viewer-2)으로 서버에 직접 물음 (중계 서버 로그에 그 지갑의 요청)", [], 0, SAY.s5Other);
    const v2 = await relayToken("viewer-2");
    const third = await relayCall("GET", "/api/contact-requests?role=viewer", v2);
    expect(third.status).toBe(200);
    expect((third.json.requests as { id: number }[]).some((r) => String(r.id) === reqId)).toBe(false);
    expect(JSON.stringify(third.json).includes(contact)).toBe(false);
    const thirdH = await relayCall("GET", "/api/contact-requests?role=holder", v2);
    expect(JSON.stringify(thirdH.json).includes(contact)).toBe(false);

    // 5-7 audit:server: 서버의 저장소와 데이터베이스에 원본과 증빙 묶음이 없음 (이 시험의 서버 저장소와 함께 쓰는 서버 저장소)
    await caption(viewer, "5-7 터미널: audit:server로 이 시험의 서버 저장소와 함께 쓰는 서버 저장소에서 원본·묶음을 찾음", [], 0, SAY.s5Audit);
    const au = await pnpm(["audit:server", "--dir", RELAY_DATA]);
    expect(au.code, au.out).toBe(0);
    const au2 = await pnpm(["audit:server"]);
    expect(au2.code, au2.out).toBe(0);
    console.log(`[E2E-05] 요청 ${reqId} · audit:server(이 시험의 서버) ${lastLine(au.out, /^요약/)} · (함께 쓰는 서버) ${lastLine(au2.out, /^요약/)}`);
    await caption(viewer, "5-6 다른 지갑의 응답에 이 요청과 연락 방법이 없음 · 5-7 두 저장소 모두 발견 0건 (터미널의 요약 줄)", [], 4500, SAY.s5Done);
    passed = true;
  } finally {
    await closeWindow(vctx, viewer, "3-장면5-찾아서-접촉한다-증권사-창", passed);
    await closeWindow(hctx, holder, "3-장면5-찾아서-접촉한다-보유자-창", passed);
    saveScene(passed);
  }
});

// ───────────── 하이라이트 5 전달함 (장면 5 뒤. REQ-F-21·22·28, recommended.spec W7-3과 같은 흐름) ─────────────
// 증권사가 "원본을 전달함으로 받기"로 새로 요청 → 보유자가 승인하고 장면 1의 증빙 묶음을 전달함에 올림(브라우저가 잠금)
// → audit:server로 서버 저장소에 원본·묶음이 없음(잠긴 파일만) → 증권사가 받아 풀면 바로 대조되어 "일치".
// 열쇠는 증권사 창의 브라우저에만 있으므로 요청과 받기를 같은 창에서 한다.

test("하이라이트 5 전달함: 잠가 건네고 받아 풀어 대조 (TC-ENC-05)", async ({ browser }) => {
  test.skip(!st.bundle15 || !st.rec15, "앞 단계가 끝나지 않음");
  scene.begin("3-1-하이라이트5-전달함");
  const [vctx, viewer] = await newWindow(browser, "3-1-하이라이트5-전달함-증권사-창", "증권사 창");
  const [hctx, holder] = await newWindow(browser, "3-1-하이라이트5-전달함-보유자-창", "보유자 창");
  let passed = false;
  try {
    const A = st.asset!;
    mkdirSync(HANDOFF_DIR, { recursive: true });
    const bundlePath = join(HANDOFF_DIR, st.bundle15!.name);
    writeFileSync(bundlePath, st.bundle15!.bytes);
    await go(holder, "/");
    await open(viewer, `/asset/${A}`, "viewer-1");
    await caption(viewer, "하이라이트 5. 전달함 — 원본은 보유자의 브라우저에서 잠근 뒤에만 서버로 감", [], 3500, SAY.h4Title);
    // 증권사: 메모 + "원본을 전달함으로 받기" → 열쇠 사본을 내려받아야 보낼 수 있음
    await H.type(viewer.getByTestId("contact-request-memo"), `모의 증권사 실사팀입니다. 입금 내역 원본을 전달함으로 부탁드립니다 (${RUN})`);
    await H.click(viewer.getByTestId("contact-request-handoff"));
    await expect(viewer.getByTestId("contact-request-handoff")).toBeChecked();
    await expect(viewer.getByTestId("contact-request-button")).toBeDisabled();
    await downloadBytes(viewer, () => H.click(viewer.getByTestId("contact-key-backup")));
    await expect(viewer.getByTestId("contact-key-backed-up")).toBeVisible();
    await H.click(viewer.getByTestId("contact-request-button"));
    await expect(viewer.getByTestId("contact-request-sent")).toContainText("요청을 보냈습니다");
    await check(viewer);
    await H.hover(viewer.getByTestId("contact-request-sent"));
    await caption(viewer, "하이라이트 5 · 증권사: 전달함으로 받기를 골라 요청 (암호화 열쇠는 이 브라우저에만, 사본은 내려받음)", [], 3000, SAY.h4Request);
    const v1 = await relayToken("viewer-1");
    const mine = (await relayCall("GET", "/api/contact-requests?role=viewer", v1)).json.requests as { id: number; asset: string; status: string }[];
    const req = mine.filter((x) => x.asset === A && x.status === "pending").pop();
    expect(req, "증권사의 새 요청").toBeTruthy();
    // 보유자: 승인하고 증빙 묶음을 전달함에 올림 (브라우저가 증권사의 공개키로 잠금)
    await open(holder, "/holder/requests", "holder-1");
    const hrow = holder.locator(`[data-testid="request-row"][data-request-id="${req!.id}"]`);
    await expect(hrow).toHaveAttribute("data-status", "pending");
    await H.type(hrow.getByTestId("request-contact-input"), `모의 선사 A 자금팀 (${RUN})`);
    await H.click(hrow.getByTestId("request-approve"));
    await H.click(hrow.getByTestId("request-approve-confirm"));
    await expect(holder.locator(`[data-testid="request-row"][data-request-id="${req!.id}"]`)).toHaveAttribute("data-status", "approved");
    const hrow2 = holder.locator(`[data-testid="request-row"][data-request-id="${req!.id}"]`);
    await H.click(hrow2.getByTestId("request-handoff-start"));
    await H.file(hrow2.getByTestId("request-handoff-file"), bundlePath);
    await expect(hrow2).toContainText("올리면 이 지갑의 주인은 원본을 내려받아 보관할 수 있고, 되돌릴 수 없습니다");
    await H.click(hrow2.getByTestId("request-handoff-confirm"));
    await expect(holder.locator(`[data-testid="request-row"][data-request-id="${req!.id}"]`).getByTestId("request-handoff-state")).toHaveAttribute("data-state", "uploaded", { timeout: 60_000 });
    await check(holder);
    await H.hover(holder.locator(`[data-testid="request-row"][data-request-id="${req!.id}"]`).getByTestId("request-handoff-state"));
    await caption(holder, "하이라이트 5 · 보유자: 승인하고 장면 1의 증빙 묶음을 전달함에 올림 (이 브라우저에서 잠근 뒤 보냄)", [], 3000, SAY.h4Upload);
    // 서버 저장소 검사: 잠긴 파일만 있고 원본·묶음은 없음
    await caption(viewer, "하이라이트 5 · 터미널: audit:server로 이 시험의 서버 저장소(전달함 포함)에서 원본·묶음을 찾음", [], 0, SAY.h4Audit);
    const au = await pnpm(["audit:server", "--dir", RELAY_DATA]);
    expect(au.code, au.out).toBe(0);
    expect(lastLine(au.out, /^요약/)).toMatch(/발견 0건/);
    // 증권사: 받아서 풀고 바로 대조
    await open(viewer, "/viewer/requests", "viewer-1");
    const vrow = viewer.locator(`[data-testid="request-row"][data-request-id="${req!.id}"]`);
    await expect(vrow.getByTestId("request-handoff-state")).toHaveAttribute("data-state", "uploaded");
    await H.click(vrow.getByTestId("request-handoff-receive"));
    await expect(viewer.getByTestId("request-received")).toBeVisible({ timeout: 60_000 });
    await expect(viewer.getByTestId("request-received")).toContainText("서버의 전달함은 비웠습니다");
    await expect(viewer.getByTestId("bundle-result")).toBeVisible({ timeout: 60_000 });
    const hit = viewer.locator(`[data-testid="bundle-result-row"][data-record="${st.rec15}"]`);
    await expect(hit).toHaveAttribute("data-result", "일치");
    await expect(viewer.locator('[data-testid="bundle-total"][data-result="불일치"]')).toHaveAttribute("data-count", "0");
    await expect(viewer.getByTestId("match-disclaimer").first()).toContainText("이 파일이 기록 당시의 그 파일이라는 뜻이고, 파일의 내용이 사실이라는 뜻은 아닙니다");
    await expect(vrow.getByTestId("request-handoff-state")).toHaveAttribute("data-state", "received");
    await check(viewer);
    // 결과 표가 합계 위로 와서(4번 탭 SCR-09) "일치"의 뜻 문장은 표 위, 장면 1의 입금 기록 줄과 합계는 표 아래에 있음.
    // 확대는 "일치" 줄과 합계로 잡고, 안내 문장이 확대 영역 밖이면 영상에 화면의 글자 그대로 덧그림(keep)
    const hitTotal = viewer.locator('[data-testid="bundle-total"][data-result="일치"]');
    await center(hit);
    await H.hover(hit, "right");
    await spotlight(viewer, [hit, hitTotal], BIG.h4Match, { el: viewer.getByTestId("match-disclaimer").first(), text: `"일치"는 ${MATCH_DISCLAIMER}.` });
    await caption(viewer, "하이라이트 5 · 증권사: 받아 풀면 바로 묶음 대조 → 장면 1의 입금 기록과 \"일치\" (서버의 전달함은 비움)", [], 3500, SAY.h4Match);
    console.log(`[하이라이트 5] 전달함 요청 ${req!.id} · audit:server ${lastLine(au.out, /^요약/)}`);
    passed = true;
  } finally {
    await closeWindow(vctx, viewer, "3-1-하이라이트5-전달함-증권사-창", passed);
    await closeWindow(hctx, holder, "3-1-하이라이트5-전달함-보유자-창", passed);
    saveScene(passed);
  }
});

// ───────────── E2E-03 장면 3. 고칠 수 없다 ─────────────

test("E2E-03 장면 3. 고칠 수 없다 (TC-VFY-01, TC-VFY-02)", async ({ browser }) => {
  test.skip(!st.rec15 || !st.salt, "앞 단계가 끝나지 않음");
  scene.begin("4-장면3-고칠-수-없다");
  const [ctx, page] = await newWindow(browser, "4-장면3-고칠-수-없다");
  let passed = false;
  try {
    // 3-1 1-5의 기록을 SCR-03에서 열고 deposit.csv와 묶음의 소금
    await go(page, `/record/${st.rec15}`);
    await expect(page.getByTestId("record-dochash")).toHaveAttribute("data-value", st.docHash!); // TC-REC-01: 내용이 보낸 값과 같음
    await expect(page.getByTestId("record-signer-name")).toHaveText("모의 선사 A");
    await check(page);
    await caption(page, "장면 3. 고칠 수 없다 — 체인에는 해시만 있지만 원본의 변조는 잡힌다", ["증권사가 건네받은 원본(deposit.csv)과 증빙 묶음의 소금을 넣음. 계산은 이 브라우저 안에서만"], 3500, SAY.s3Title);
    await H.file(page.getByTestId("verify-file"), DEPOSIT);
    await H.paste(page.getByTestId("verify-salt"), st.salt!);
    await expect(page.getByTestId("verify-result")).toHaveAttribute("data-result", "일치");
    await expect(page.getByTestId("match-disclaimer")).toHaveText("이 파일이 기록 당시의 그 파일이라는 뜻이고, 파일의 내용이 사실이라는 뜻은 아닙니다");
    await check(page);
    await center(page.getByTestId("verify-result"));
    await H.hover(page.getByTestId("match-disclaimer"));
    await caption(page, "3-1 \"일치\" (옆에 \"내용이 사실이라는 뜻은 아님\" 문장이 늘 함께 보임)", [], 3000, SAY.s3Match);
    // 3-2 숫자 하나를 고친 deposit-edited.csv, 같은 소금
    await H.file(page.getByTestId("verify-file"), DEPOSIT_EDITED);
    await expect(page.getByTestId("verify-result")).toHaveAttribute("data-result", "불일치");
    await check(page);
    await H.hover(page.getByTestId("verify-result"), "right"); // 아래의 안내 문장("그 파일")을 가리지 않게 오른쪽에
    await spotlight(page, [page.getByTestId("verify-result")], BIG.s3Mismatch);
    await caption(page, "3-2 입금액 숫자 한 자리를 고친 deposit-edited.csv → \"불일치\"", ["8,760,000 → 8,790,000"], 3000, SAY.s3Edited);
    // 3-3 deposit.csv 그대로, 소금만 다른 값
    await H.file(page.getByTestId("verify-file"), DEPOSIT);
    await expect(page.getByTestId("verify-result")).toHaveAttribute("data-result", "일치");
    await H.hold(page, 1500);
    const otherSalt = st.salt!.slice(0, -1) + (st.salt!.endsWith("0") ? "1" : "0");
    if (H.HUMAN) {
      // 사람이 하듯 소금 칸의 끝으로 가서 마지막 한 글자만 지우고 다른 글자를 침. 결과 값은 보통 모드의 fill(otherSalt)과 같음
      await H.click(page.getByTestId("verify-salt"));
      await page.keyboard.press("End");
      await H.beat(page, 500);
      await page.keyboard.press("Backspace");
      await H.beat(page, 500);
      await page.keyboard.type(otherSalt.slice(-1));
      await expect(page.getByTestId("verify-salt")).toHaveValue(otherSalt);
    } else {
      await page.getByTestId("verify-salt").fill(otherSalt);
    }
    await expect(page.getByTestId("verify-result")).toHaveAttribute("data-result", "불일치");
    await check(page);
    await H.hover(page.getByTestId("verify-result"));
    await caption(page, "3-3 파일은 그대로, 소금의 마지막 한 자리만 바꿈 → \"불일치\"", [], 3000, SAY.s3Salt);
    passed = true;
  } finally {
    await closeWindow(ctx, page, "4-장면3-고칠-수-없다", passed);
    saveScene(passed);
  }
});

// ───────────── 하이라이트 6 묶음 대조와 확인서 (장면 3 뒤. REQ-F-30·31, recommended.spec W15-1·2와 같은 흐름) ─────────────

test("하이라이트 6 묶음 대조와 확인서 (TC-VFY-04, TC-VFY-05)", async ({ browser }) => {
  test.skip(!st.bundle15 || !st.rec15 || !st.closed, "앞 단계가 끝나지 않음");
  scene.begin("4-1-하이라이트6-묶음-대조와-확인서");
  const [ctx, page] = await newWindow(browser, "4-1-하이라이트6-묶음-대조와-확인서");
  let passed = false;
  try {
    const A = st.asset!;
    mkdirSync(HANDOFF_DIR, { recursive: true });
    const bundlePath = join(HANDOFF_DIR, st.bundle15!.name);
    writeFileSync(bundlePath, st.bundle15!.bytes);
    const apiCalls: string[] = [];
    page.on("request", (r) => { if (r.url().includes("/api/")) apiCalls.push(r.url()); });
    await go(page, `/asset/${A}`);
    await expect(page.getByTestId("summary-card").first()).toBeVisible();
    await check(page);
    await caption(page, "하이라이트 6. 묶음 대조와 확인서 — 받은 묶음 파일 하나로 이 자산의 기록 전체를 대조", [], 3000, SAY.h5Title);
    await H.click(page.getByTestId("bundle-verify-link"));
    await expect(page.getByTestId("verify-asset-input")).toHaveValue(A);
    apiCalls.length = 0;
    await H.file(page.getByTestId("verify-bundle-file"), bundlePath);
    await expect(page.getByTestId("bundle-result")).toBeVisible({ timeout: 60_000 });
    const total = (v: string) => page.locator(`[data-testid="bundle-total"][data-result="${v}"]`);
    await expect(page.locator(`[data-testid="bundle-result-row"][data-record="${st.rec15}"]`)).toHaveAttribute("data-result", "일치");
    await expect(page.locator(`[data-testid="bundle-result-row"][data-record="${st.closed!.record}"]`)).toHaveAttribute("data-result", "원본 없음");
    await expect(total("일치")).toHaveAttribute("data-count", "1");
    await expect(total("불일치")).toHaveAttribute("data-count", "0");
    expect(Number(await total("원본 못 받음").getAttribute("data-count")), "원본 못 받음").toBeGreaterThan(0);
    expect(Number(await total("원본 없음").getAttribute("data-count")), "원본 없음").toBeGreaterThan(0);
    await expect(page.getByTestId("match-disclaimer").first()).toContainText("이 파일이 기록 당시의 그 파일이라는 뜻이고, 파일의 내용이 사실이라는 뜻은 아닙니다");
    expect(apiCalls, "묶음 대조 동안 서버로 간 요청 없음 (체인 접속점만)").toEqual([]);
    await check(page);
    // 확대 영역: 큰 자막의 주장("원본을 받지 못한 주기가 어디인지")대로 결과 표의 기록마다 줄(원본 못 받음, 원본 없음)과 "일치"의 뜻 문장
    const noDocRow = page.locator(`[data-testid="bundle-result-row"][data-record="${st.closed!.record}"]`);
    const notReceivedRow = page.locator('[data-testid="bundle-result-row"][data-result="원본 못 받음"]').first();
    await center(noDocRow);
    await H.hover(noDocRow, "right"); // 결과 칸의 글자("원본 없음")를 가리지 않게 줄의 오른쪽 끝 바깥에
    await spotlight(page, [page.getByTestId("match-disclaimer").first(), notReceivedRow, noDocRow], BIG.h5Bundle); // "일치"의 뜻 문장도 함께 (CLAUDE.md 6절)
    await caption(page, "하이라이트 6 · 결과: 일치 1, 원본 못 받음, 원본 없음(하이라이트 1에서 원본 없음으로 다시 올린 기록 포함)이 기록마다 나뉘어 보임", [], 3500);
    // 대조 확인서: 인쇄 창 대신 인쇄 화면으로 (확인서 안에 모의 표시)
    await page.evaluate(() => { (window as unknown as { print: () => void }).print = () => { (window as unknown as { __printed: number }).__printed = 1; }; });
    await H.click(page.getByTestId("certificate-button"));
    await expect.poll(() => page.evaluate(() => (window as unknown as { __printed?: number }).__printed)).toBe(1);
    await page.emulateMedia({ media: "print" });
    const cert = page.getByTestId("certificate");
    await expect(cert).toBeVisible();
    await expect(page.getByTestId("certificate-asset")).toHaveText(A);
    await expect(page.locator(`[data-testid="certificate-row"][data-record="${st.rec15}"]`)).toHaveAttribute("data-result", "일치");
    await expect(page.getByTestId("certificate-mock")).toContainText("개발망에서 모의 자료로 동작 중");
    await expect(page.getByTestId("certificate-footer")).toHaveText("이 문서는 대조한 사람의 컴퓨터에서 만든 출력물이며, 같은 파일로 누구나 다시 대조할 수 있습니다.");
    expect(badWords(await cert.innerText()), "확인서에 쓰지 않는 말").toEqual([]);
    await caption(page, "하이라이트 6 · 대조 확인서(인쇄 화면): 자산 주소, 기록마다 파일·해시·결과, 대조한 시각, 모의 표시", [], 4000, SAY.h5Cert);
    await page.emulateMedia({ media: "screen" });
    await check(page);
    passed = true;
  } finally {
    await closeWindow(ctx, page, "4-1-하이라이트6-묶음-대조와-확인서", passed);
    saveScene(passed);
  }
});

// ───────────── E2E-04 장면 4. 저희를 믿지 않아도 된다 ─────────────

test("E2E-04 장면 4. 저희를 믿지 않아도 된다 (TC-JDG-10, TC-VFY-03, TC-QRY-02, TC-N-01)", async ({ browser }) => {
  test.skip(!st.rec15 || !st.sig15, "앞 단계가 끝나지 않음");
  scene.begin("5-장면4-저희를-믿지-않아도-된다");
  const [ctx, page] = await newWindow(browser, "5-장면4-저희를-믿지-않아도-된다");
  let passed = false;
  try {
    const A = st.asset!;
    // 4-1 SCR-02를 연 채로 중계 서버를 끔
    await go(page, `/asset/${A}`);
    await expect(page.getByTestId("summary-card").first()).toBeVisible();
    const cardsBefore = await page.getByTestId("summary-card").allInnerTexts();
    await check(page);
    await caption(page, "장면 4. 저희를 믿지 않아도 된다 — 운영자는 기록을 고치거나 숫자를 꾸밀 수 없다", ["보유자가 기록을 닫고 다시 올리면 그 흔적이 체인에 남는다. 이것이 체인을 쓰는 이유다 (발표 자료 초안 B.3 장면 4의 주장, D-11)"], 3500, SAY.s4Title);
    await stopRelay();
    await caption(page, "4-1 중계 서버를 껐음 (이 화면은 연 채로). 터미널 칸에 끈 신호, 중계 서버 로그에 서버의 마지막 줄", [], 2500, SAY.s4Off);
    // 4-2 "다시 계산": 브라우저가 체인을 직접 읽어 같은 계산 시각으로 다시 계산 → "같음", 화면의 숫자는 그대로
    await H.click(page.getByTestId("recalc-button"));
    await expect(page.getByTestId("recalc-result")).toHaveAttribute("data-result", "same", { timeout: 90_000 });
    expect(await page.getByTestId("summary-card").allInnerTexts()).toEqual(cardsBefore);
    await check(page);
    await H.hover(page.getByTestId("recalc-result"));
    await spotlight(page, [page.getByTestId("recalc-button"), page.getByTestId("recalc-result")], BIG.s4Same);
    await caption(page, "4-2 \"체인에서 다시 계산\" → \"같음\". 서버 없이 이 브라우저가 체인만 읽어 같은 숫자를 얻음", [], 3500, SAY.s4Same);
    // 4-3 서버가 꺼진 채 /record/<주소>로 바로 들어가 같은 파일과 소금 → 기록 내용이 보이고 "일치"
    await go(page, `/record/${st.rec15}`);
    await expect(page.getByTestId("server-down")).toBeVisible();
    await expect(page.getByTestId("record-dochash")).toHaveAttribute("data-value", st.docHash!);
    await H.hover(page.getByTestId("server-down"));
    await H.hold(page, 1500);
    await H.file(page.getByTestId("verify-file"), DEPOSIT);
    await H.paste(page.getByTestId("verify-salt"), st.salt!);
    await expect(page.getByTestId("verify-result")).toHaveAttribute("data-result", "일치");
    await check(page);
    // 4-4 탐색기 링크 (열지는 않음): 그 기록의 거래 번호가 들어 있음
    const href = await page.getByTestId("explorer-link").getAttribute("href");
    expect(href).toContain(`/tx/${st.sig15}`);
    await center(page.getByTestId("explorer-link"));
    await H.hover(page.getByTestId("explorer-link"));
    await caption(page, "4-3 서버가 꺼진 채 기록 주소로 바로 들어가 대조 → \"일치\"", [`4-4 탐색기 링크에 이 기록의 거래 번호 ${st.sig15!.slice(0, 4)}…${st.sig15!.slice(-4)} (시험에서는 열지 않음)`], 3500, SAY.s4Match);
    // 4-5 서버를 다시 켜고 audit:chain: 회사 이름, 식별값, 금액이 하나도 없음
    await caption(page, "4-5 서버를 다시 켜고 터미널: audit:chain (체인 계정 전부에서 회사 이름·식별값·금액을 찾음)", [], 0, SAY.s4Audit);
    await startRelay();
    const ac = await pnpm(["audit:chain"], 300_000);
    expect(ac.code, ac.out).toBe(0);
    expect(lastLine(ac.out, /^요약/)).toMatch(/발견 0건/);
    await go(page, `/asset/${A}`);
    await expect(page.getByTestId("summary-card").first()).toBeVisible();
    await expect(page.getByTestId("server-down")).toHaveCount(0);
    await check(page);
    console.log(`[E2E-04] audit:chain ${lastLine(ac.out, /^요약/)}`);
    await caption(page, "4-5 audit:chain 요약 줄 \"발견 0건\" · 자산 상세를 다시 열면 서버가 꺼졌다는 표시가 없음", [], 4500, SAY.s4End);
    passed = true;
  } finally {
    if (!(await relayUp())) await startRelay().catch(() => {});
    await closeWindow(ctx, page, "5-장면4-저희를-믿지-않아도-된다", passed);
    saveScene(passed);
  }
});
