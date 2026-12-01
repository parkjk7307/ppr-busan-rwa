// W11-1 시연 영상: pnpm e2e가 장면마다 찍은 브라우저 영상(산출물/시연-영상/*.webm)과 장면 기록(*.터미널.json, terminal-log.ts)으로
// 장면마다 1920×1080 화면을 만들고, 발표 순서(장면 1 → 2 → 5 → 3 → 4)로 이어 시연-다섯-장면-이어붙임.mp4 한 파일로 만든다.
//
// 한 장면의 화면 (장면 5 말고):
//   위 띠        장면 이름과 주장(7번 탭 부록 B.3), 발표 순서, "모의 자료 · 시험용 체인(내 컴퓨터) · 시험용 지갑"
//   왼쪽 위      브라우저 영상 1280×720 (찍은 크기 그대로, 줄이지 않음)
//   왼쪽 아래    중계 서버 로그: 이 시험만의 중계 서버(relay-e2e.ts, 포트 8791)가 stdout/stderr로 찍은 줄 그대로 (요청 기록의 시각은 UTC)
//   오른쪽 위    시험 자막: 장면의 단계 설명(시험이 적은 것, 제품 화면이 아님). 예전에는 화면 아래 "[시험 자막]" 띠였음
//   오른쪽 아래  터미널: 시험이 그 장면에서 실행한 명령의 "$" 줄(argv 그대로, 저장소 안의 경로만 줄임)과 실제 stdout(흰색)/stderr(주황),
//               시험 도구가 적는 끝남 표시(회색 └), 시험 도구가 보낸 신호(회색 #)
// 장면 5는 브라우저 창 둘(증권사 창, 보유자 창)을 960×540으로 나란히 위에 두고, 아래에 시험 자막, 터미널, 중계 서버 로그를 나란히 둔다.
// 줄은 장면 기록의 시각(그 장면 브라우저 영상의 시작부터의 초)에 나타나고, 칸은 마지막 줄이 보이도록 아래로 따라 내려간다.
// 손으로 쓴 터미널 줄은 없다. 명령을 실행하지 않은 장면(장면 3)의 터미널 칸에는 "명령 없음, 화면에서만 진행"이라고만 적는다.
//
// 만드는 법: 터미널 칸들을 HTML 한 장(아래 PAGE)으로 그려 줄이 바뀌는 시각마다 Chromium(Playwright)으로 찍고(PNG),
// ffmpeg가 그 그림들을 시각대로 이어 바탕으로 깔고 그 위에 브라우저 영상을 얹는다. 글자를 영상으로 다시 찍지 않으므로 흐려지지 않는다.
// 결과: 이어 붙인 영상은 산출물/시연-영상/시연-다섯-장면-이어붙임.mp4, 장면별 합친 영상은 apps/web/e2e/out/video-composed/(저장소에 올리지 않음).
// 장면 영상이나 장면 기록이 다 있지 않거나 ffmpeg가 없으면 만들지 않고 그 이유만 알린다(예전 mp4는 그대로 둠).
// 쓰는 법: node apps/web/e2e/make-video.mjs   (pnpm e2e가 시험을 모두 통과한 뒤 부름. 시험을 다시 돌리지 않고 영상만 다시 만들 때도 이것만)
//
// 발표 영상은 사람 속도 녹화 모드(`pnpm demo:video`, E2E_HUMAN=1)로 찍은 장면 영상으로 만든다. 그 모드의 브라우저 영상에는 시험이 얹은 마우스 화살표와
// 누름 물결이 보인다(human.ts). 이 파일은 두 모드를 가리지 않고 같은 방법으로 합친다.
// 영상을 만들 때마다 시연 대본 시간표(산출물/시연-대본-시간표.md, cue-sheet.mjs)도 새로 써서 시각이 늘 이 영상과 맞게 한다.
// 이어 붙인 영상이 19.5MB를 넘으면(저장소의 한 파일 20MB 한도) 화질 값(CRF)을 3씩 올려 다시 만든다(가장 높게 34). 처음 값은 25, 환경 변수 E2E_VIDEO_CRF로 바꿈.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import { writeCueSheet } from "./cue-sheet.mjs";

const ROOT = join(import.meta.dirname, "..", "..", "..");
const DIR = process.env.E2E_VIDEO_DIR ?? join(ROOT, "산출물", "시연-영상");
const OUT = join(DIR, "시연-다섯-장면-이어붙임.mp4");
const WORK = join(import.meta.dirname, "out");
const FRAMES = join(WORK, "video-frames");
const COMPOSED = join(WORK, "video-composed");
const CUE_SHEET = process.env.E2E_CUE_SHEET ?? join(ROOT, "산출물", "시연-대본-시간표.md");
const DRAFT = join(ROOT, "산출물", "발표-자료-초안.md");
const LIMIT_MB = 19.5;
const W = 1920;
const H = 1080;

/** 발표 순서. 이름과 주장은 7번 탭 부록 B.3 (장면 2·4의 주장은 B.3 문장의 앞부분) */
const SCENES = [
  { key: "1-장면1-쌓인다", e2e: "E2E-01", title: "장면 1. 쌓인다", claim: "실적이 상품화 전부터 시각과 함께 쌓인다" },
  { key: "2-장면2-한-주기에-한-건", e2e: "E2E-02", title: "장면 2. 한 주기에 한 건", claim: "같은 주기를 다른 값으로 다시 올리면 거부되고, 남의 자산에 올린 기록은 기록 수에 들지 않는다" },
  { key: "3-장면5-찾아서-접촉한다", e2e: "E2E-05", title: "장면 5. 찾아서 접촉한다", claim: "증권사는 실적이 쌓인 자산을 한곳에서 찾아 보유자에게 접촉한다" },
  { key: "4-장면3-고칠-수-없다", e2e: "E2E-03", title: "장면 3. 고칠 수 없다", claim: "체인에는 해시만 있지만 원본의 변조는 잡힌다" },
  { key: "5-장면4-저희를-믿지-않아도-된다", e2e: "E2E-04", title: "장면 4. 저희를 믿지 않아도 된다", claim: "운영자는 기록을 고치거나 숫자를 꾸밀 수 없다" },
];

/** 칸의 자리 (x, y, 너비, 높이). holes는 브라우저 영상을 얹을 자리 */
const LAYOUT_ONE = {
  title: [0, 0, W, 56],
  holes: [[0, 56, 1280, 720]],
  steps: [1280, 56, 640, 220],
  term: [1280, 276, 640, 804],
  relay: [0, 776, 1280, 304],
};
const LAYOUT_TWO = {
  title: [0, 0, W, 56],
  holes: [[0, 90, 960, 540], [960, 90, 960, 540]],
  steps: [0, 630, 560, 450],
  term: [560, 630, 700, 450],
  relay: [1260, 630, 660, 450],
};

function log(msg) { console.log(`[make-video] ${msg}`); }

for (const tool of ["ffmpeg", "ffprobe"]) {
  if (spawnSync(tool, ["-version"], { stdio: "ignore" }).status !== 0) {
    log(`${tool}가 없어 영상을 만들지 않음. 장면별 브라우저 영상과 장면 기록은 그대로 있음`);
    process.exit(0);
  }
}
const scenes = [];
const missing = [];
for (const s of SCENES) {
  const jf = join(DIR, `${s.key}.터미널.json`);
  if (!existsSync(jf)) { missing.push(`${s.key}.터미널.json`); continue; }
  const data = JSON.parse(readFileSync(jf, "utf8"));
  for (const w of data.windows) if (!existsSync(join(DIR, w.video))) missing.push(w.video);
  scenes.push({ ...s, data });
}
if (missing.length) {
  log(`장면 영상이나 장면 기록이 없어 만들지 않음: ${missing.join(", ")}`);
  process.exit(0);
}

const probe = (f) => Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f]).toString().trim());

// ───────────── 터미널 칸을 그리는 HTML ─────────────
const PAGE = String.raw`<!doctype html><html lang="ko"><head><meta charset="utf-8"><style>
*{box-sizing:border-box}
html,body{margin:0;width:${W}px;height:${H}px;overflow:hidden;background:#0d1117;color:#e6edf3;font-family:"WenQuanYi Zen Hei",sans-serif}
.box{position:absolute;overflow:hidden}
#title{background:#161b22;border-bottom:2px solid #30363d;display:flex;align-items:center;gap:22px;padding:0 24px;white-space:nowrap}
#title .name{font-size:28px;font-weight:700;color:#fff}
#title .claim{font-size:20px;color:#c9d1d9;overflow:hidden;text-overflow:ellipsis}
#title .meta{margin-left:auto;font-size:16px;color:#e3b341;border:1px solid #9e6a03;border-radius:4px;padding:3px 10px}
.hole{background:#000}
.wlabel{position:absolute;height:34px;line-height:34px;font-size:18px;font-weight:700;color:#fff;background:#21262d;padding:0 14px;border-bottom:1px solid #30363d}
.panel{display:flex;flex-direction:column;background:#010409;border:1px solid #30363d}
.panel h2{margin:0;flex:none;font-size:15px;font-weight:700;color:#c9d1d9;background:#161b22;padding:6px 12px;border-bottom:1px solid #30363d;white-space:nowrap;overflow:hidden}
.panel h2 small{font-weight:400;color:#8b949e;margin-left:8px}
.lines{flex:1;overflow:hidden;padding:8px 12px;white-space:pre-wrap;word-break:keep-all;overflow-wrap:anywhere}
.mono{font-family:"JetBrains Mono","WenQuanYi Zen Hei Mono",monospace}
#term .lines{font-size:16px;line-height:1.42}
#relay .lines{font-size:14px;line-height:1.38;color:#a5d6ff}
#steps .lines{font-size:17px;line-height:1.45;color:#8b949e}
.cmd{color:#7ee787;margin-top:6px}
.cmd .ps{color:#58a6ff;font-weight:700}
.tm{color:#6e7681}
.err{color:#ffa657}
.dim{color:#8b949e}
.note{color:#8b949e;font-style:italic}
.empty{color:#8b949e;font-family:"WenQuanYi Zen Hei",sans-serif;font-size:17px;line-height:1.5;white-space:normal}
.step{margin-bottom:6px}
.step.cur{color:#f0f6fc}
.step.cur .tm{color:#e3b341}
.step .sub{display:block;padding-left:3.2em}
.win{color:#d2a8ff}
</style></head><body>
<div id="title" class="box"><span class="name"></span><span class="claim"></span><span class="meta"></span></div>
<div id="steps" class="box panel"><h2>시험 자막 <small>장면의 단계 설명 · 시험이 적은 것이고 제품 화면이 아님</small></h2><div class="lines"></div></div>
<div id="term" class="box panel"><h2>터미널 <small>시험이 실행한 명령($)과 실제 출력 · 흰색 stdout · 주황 stderr · 회색 └ 끝남 표시</small></h2><div class="lines mono"></div></div>
<div id="relay" class="box panel"><h2>중계 서버 로그 <small>이 시험만의 서버 127.0.0.1:8791이 찍은 줄 그대로 (요청 기록의 시각은 UTC)</small></h2><div class="lines mono"></div></div>
<script>
const esc = (s) => String(s).replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]/g, "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
const mmss = (t) => { t = Math.max(0, Math.floor(t)); return String(Math.floor(t / 60)).padStart(2, "0") + ":" + String(t % 60).padStart(2, "0"); };
const place = (el, r) => Object.assign(el.style, { left: r[0] + "px", top: r[1] + "px", width: r[2] + "px", height: r[3] + "px" });
let S = null;
window.setup = (layout, meta, data) => {
  S = { layout, meta, data, hasCmd: data.events.some((e) => e.kind === "cmd" || e.kind === "signal") };
  for (const id of ["title", "steps", "term", "relay"]) place(document.getElementById(id), layout[id]);
  document.querySelectorAll(".hole,.wlabel").forEach((e) => e.remove());
  layout.holes.forEach((r, i) => {
    const h = document.createElement("div"); h.className = "box hole"; place(h, r); document.body.appendChild(h);
    if (layout.holes.length > 1) {
      const l = document.createElement("div"); l.className = "wlabel";
      Object.assign(l.style, { left: r[0] + "px", top: (r[1] - 34) + "px", width: r[2] + "px" });
      l.textContent = (data.windows[i] && data.windows[i].label) || ""; document.body.appendChild(l);
    }
  });
  document.querySelector("#title .name").textContent = meta.title;
  document.querySelector("#title .claim").textContent = meta.claim;
  document.querySelector("#title .meta").textContent = meta.order + "/5 · " + meta.e2e + " · 모의 자료 · 시험용 체인(내 컴퓨터) · 시험용 지갑";
};
const short = (d) => d.replace(/^(\w+=\S+ )+/, "");
window.renderAt = (T) => {
  const ev = S.data.events.filter((e) => e.t <= T);
  const term = [], relay = [], steps = [];
  for (const e of ev) {
    if (e.kind === "cmd") term.push('<div class="cmd"><span class="tm">' + mmss(e.t) + ' </span><span class="ps">$</span> ' + esc(e.display) + (e.background ? ' <span class="dim">(뒤에서 계속 돎)</span>' : "") + "</div>");
    else if (e.kind === "out") term.push('<div class="' + (e.stream === "stderr" ? "err" : "") + '">' + (esc(e.text) || " ") + "</div>");
    else if (e.kind === "exit") term.push('<div class="dim"><span class="tm">' + mmss(e.t) + " </span>└ 끝남 · " + esc(short(e.display)) + " · " + (e.signal ? "신호 " + e.signal : "코드 " + e.code) + " · " + e.seconds.toFixed(1) + "초</div>");
    else if (e.kind === "signal") term.push('<div class="note"><span class="tm">' + mmss(e.t) + " </span># 시험 도구가 " + e.signal + "를 보냄 → " + esc(e.target) + " · pid " + e.pid + "</div>");
    else if (e.kind === "relay") relay.push('<div class="' + (e.stream === "stderr" ? "err" : "") + '">' + (esc(e.text) || " ") + "</div>");
    else if (e.kind === "step") steps.push(e);
  }
  const t = document.querySelector("#term .lines");
  t.innerHTML = term.length ? term.join("") : S.hasCmd ? '<div class="empty">(아직 실행한 명령 없음)</div>'
    : '<div class="empty">이 장면은 화면에서만 진행합니다. 시험이 이 장면에서 실행한 터미널 명령은 없습니다.<br>' + (S.layout.holes.length > 1 ? "오른쪽" : "왼쪽 아래") + " 중계 서버 로그는 이 장면 동안 서버가 실제로 찍은 줄입니다.</div>";
  const r = document.querySelector("#relay .lines");
  r.innerHTML = relay.length ? relay.join("") : '<div class="empty">(아직 찍힌 줄 없음)</div>';
  const st = document.querySelector("#steps .lines");
  st.innerHTML = steps.map((e, i) => '<div class="step' + (i === steps.length - 1 ? " cur" : "") + '"><span class="tm">' + mmss(e.t) + "</span> "
    + (e.window && S.layout.holes.length > 1 ? '<span class="win">[' + esc(e.window) + "]</span> " : "") + esc(e.title)
    + e.lines.map((l) => '<span class="sub">' + esc(l) + "</span>").join("") + "</div>").join("");
  for (const el of [t, r, st]) el.scrollTop = el.scrollHeight;
};
</script></body></html>`;

const CRF0 = Number(process.env.E2E_VIDEO_CRF ?? 25);

// ───────────── 장면마다: 그림을 찍고 브라우저 영상을 얹음 ─────────────
rmSync(FRAMES, { recursive: true, force: true });
mkdirSync(COMPOSED, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
await page.setContent(PAGE);
await page.evaluate(() => document.fonts.ready);

const composed = [];
const encodes = []; // 장면마다 ffmpeg 인자 (CRF만 바꿔 다시 만들 수 있게)
for (const [i, s] of scenes.entries()) {
  const layout = s.data.windows.length > 1 ? LAYOUT_TWO : LAYOUT_ONE;
  const vids = s.data.windows.map((w) => ({ ...w, path: join(DIR, w.video), dur: probe(join(DIR, w.video)) }));
  const dur = Math.max(...vids.map((v) => v.start + v.dur));
  await page.evaluate(([l, m, d]) => window.setup(l, m, d), [layout, { title: s.title, claim: s.claim, e2e: s.e2e, order: i + 1 }, s.data]);
  // 줄이 바뀌는 시각 (0.1초 단위로 묶음)
  const times = [...new Set([0, ...s.data.events.map((e) => Math.round(Math.max(0, e.t) * 10) / 10).filter((t) => t < dur)])].sort((a, b) => a - b);
  const fdir = join(FRAMES, s.key);
  mkdirSync(fdir, { recursive: true });
  const list = ["ffconcat version 1.0"];
  for (const [k, t] of times.entries()) {
    await page.evaluate((x) => window.renderAt(x), t + 0.05);
    const f = join(fdir, `${String(k).padStart(5, "0")}.png`);
    await page.screenshot({ path: f });
    const next = k + 1 < times.length ? times[k + 1] : dur + 1;
    list.push(`file '${f}'`, `duration ${(next - t).toFixed(3)}`);
  }
  list.push(`file '${join(fdir, `${String(times.length - 1).padStart(5, "0")}.png`)}'`);
  writeFileSync(join(fdir, "list.ffconcat"), list.join("\n") + "\n");

  // 바탕(터미널 칸 그림) 위에 브라우저 영상을 자리마다 얹음. 창이 늦게 열린 만큼(start) 첫 장면을 늘여 시각을 맞춤
  const inputs = ["-f", "concat", "-safe", "0", "-i", join(fdir, "list.ffconcat"), ...vids.flatMap((v) => ["-i", v.path])];
  const parts = ["[0:v]fps=25,format=yuv420p[bg]"];
  let last = "bg";
  vids.forEach((v, j) => {
    const [x, y, w, h] = layout.holes[j];
    parts.push(`[${j + 1}:v]setpts=PTS-STARTPTS,fps=25,scale=${w}:${h}:flags=lanczos,setsar=1${v.start > 0.04 ? `,tpad=start_duration=${v.start.toFixed(3)}:start_mode=clone` : ""}[w${j}]`);
    parts.push(`[${last}][w${j}]overlay=${x}:${y}:eof_action=repeat[o${j}]`);
    last = `o${j}`;
  });
  parts.push(`[${last}]format=yuv420p[v]`);
  const out = join(COMPOSED, `${s.key}.mp4`);
  const args = (crf) => ["-hide_banner", "-loglevel", "error", "-y", ...inputs, "-filter_complex", parts.join(";"), "-map", "[v]",
    "-t", dur.toFixed(3), "-r", "25", "-c:v", "libx264", "-preset", "medium", "-crf", String(crf), "-pix_fmt", "yuv420p", "-movflags", "+faststart", out];
  encodes.push(args);
  execFileSync("ffmpeg", args(CRF0), { stdio: "inherit" });
  const ev = s.data.events;
  log(`${s.title}: ${dur.toFixed(1)}초, 그림 ${times.length}장, 명령 ${ev.filter((e) => e.kind === "cmd").length}개, 출력 ${ev.filter((e) => e.kind === "out").length}줄, 중계 서버 로그 ${ev.filter((e) => e.kind === "relay").length}줄 → ${out}`);
  composed.push(out);
}
await browser.close();

// ───────────── 장면을 이어 붙임 (같은 설정으로 만들었으므로 다시 만들지 않고 이음) ─────────────
const listFile = join(COMPOSED, "list.txt");
writeFileSync(listFile, composed.map((f) => `file '${f}'`).join("\n") + "\n");
const concat = () => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", listFile, "-c", "copy", "-movflags", "+faststart", OUT], { stdio: "inherit" });
concat();
let crf = CRF0;
let mb = statSync(OUT).size / 1024 / 1024;
while (mb > LIMIT_MB && crf < 34) {
  crf = Math.min(34, crf + 3);
  log(`${mb.toFixed(1)}MB로 ${LIMIT_MB}MB를 넘어 화질 값 CRF ${crf}로 다시 만듦`);
  for (const args of encodes) execFileSync("ffmpeg", args(crf), { stdio: "inherit" });
  concat();
  mb = statSync(OUT).size / 1024 / 1024;
}
rmSync(FRAMES, { recursive: true, force: true });
const total = probe(OUT);
log(`${OUT} (${total.toFixed(1)}초, ${mb.toFixed(1)}MB, CRF ${crf})${mb > 20 ? " · 20MB를 넘음: 저장소에 올리기 전에 줄여야 함" : ""}`);

// ───────────── 시연 대본 시간표 (이 영상의 시각 그대로) ─────────────
const cue = writeCueSheet({ root: ROOT, out: CUE_SHEET, video: OUT, draft: DRAFT, scenes, durations: composed.map(probe), total });
log(`시연 대본 시간표 ${CUE_SHEET} (줄 ${cue.rows}개, 〔제안〕 ${cue.proposals}개${cue.notFound ? `, 원문에서 찾지 못한 줄 ${cue.notFound}개` : ""})`);
if (cue.forbidden.length) log(`경고: 시간표에 쓰지 않는 말 ${cue.forbidden.join(", ")} (narration.ts나 시험 자막을 고쳐야 함)`);
