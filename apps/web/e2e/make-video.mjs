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
// 하이라이트(발표 자료 초안 B.3-1의 번호 1~6, 바로잡기·중복 등록은 한 꼭지 "3·4")는 장면 사이에 끼운다: 1 → 2 → 하이라이트 1·2·3·4 → 5 → 하이라이트 5 → 3 → 하이라이트 6 → 4.
// 결정적 순간(시험이 장면 기록에 적은 focus: 영역과 큰 자막)에는 그 창의 브라우저 영상을 부드럽게 확대(최대 1.6배)하고,
// 큰 자막(B.3·B.3-1의 주장 문장)과 "개발망에서 모의 자료로 동작 중" 띠를 그 위에 덧그린다(확대하면 화면 아래의 모의 띠가 잘리므로, 4번 탭 3.6절).
// "일치" 옆의 안내 문장(CLAUDE.md 6절)이 화면 배치상 확대 영역 밖이면(하이라이트 5: 결과 표 위), 시험이 넘긴 화면의 글자 그대로를 회색 상자로 덧그리고 "덧그림"이라고 밝힌다.
// 중계 서버가 꺼진 동안(server 기록)은 중계 서버 로그 칸을 붉게 하고 "중계 서버 꺼짐"을 크게 보인다. 모두 영상을 만들 때 덧그린 것이고 제품 화면에는 없다.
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

/** 발표 순서. 장면의 이름과 주장은 발표 자료 초안 B.3(D-11 반영본, 장면 2·4는 주장의 첫 문장), 하이라이트는 B.3-1 */
const SCENES = [
  { key: "1-장면1-쌓인다", e2e: "E2E-01", title: "장면 1. 쌓인다", claim: "실적이 상품화 전부터 시각과 함께 쌓인다" },
  { key: "2-장면2-한-주기에-한-건", e2e: "E2E-02", title: "장면 2. 한 주기에 한 건", claim: "같은 주기를 다른 값으로 다시 올리면 거부되고, 닫고 다시 올리면 그 흔적이 체인에 남아 드러난다" },
  { key: "2-1-하이라이트1-닫고-다시-올리면", e2e: "B.3-1", title: "하이라이트 1. 닫고 다시 올리면", claim: "닫고 다시 올리면 그 흔적이 체인에 남아 드러난다" },
  { key: "2-2-하이라이트2-빠진-주기", e2e: "B.3-1", title: "하이라이트 2. 빠진 주기", claim: "약속한 주기에 기록이 빠지면 빈 칸으로 그대로 보입니다" },
  { key: "2-3-하이라이트3-4-바로잡기와-중복", e2e: "B.3-1", title: "하이라이트 3·4. 바로잡기와 중복 등록", claim: "잘못 올린 기록은 지울 수 없다 · 같은 자산이 두 번 등록돼 있으면 양쪽 모두에 표시한다" },
  { key: "3-장면5-찾아서-접촉한다", e2e: "E2E-05", title: "장면 5. 찾아서 접촉한다", claim: "증권사는 실적이 쌓인 자산을 한곳에서 찾아 보유자에게 접촉한다" },
  { key: "3-1-하이라이트5-전달함", e2e: "B.3-1", title: "하이라이트 5. 전달함", claim: "우리 서버에 맡긴 원본은 우리도 열어 볼 수 없어야 한다" },
  { key: "4-장면3-고칠-수-없다", e2e: "E2E-03", title: "장면 3. 고칠 수 없다", claim: "체인에는 해시만 있지만 원본의 변조는 잡힌다" },
  { key: "4-1-하이라이트6-묶음-대조와-확인서", e2e: "B.3-1", title: "하이라이트 6. 묶음 대조와 확인서", claim: "받은 묶음 파일 하나로 기록 전체와 한 번에 대조하고, 결과를 확인서 한 장으로 뽑는다" },
  { key: "5-장면4-저희를-믿지-않아도-된다", e2e: "E2E-04", title: "장면 4. 저희를 믿지 않아도 된다", claim: "운영자는 기록을 고치거나 숫자를 꾸밀 수 없다" },
];
/** 확대: 다가가고 물러나는 시간(초)과 가장 큰 배율 */
const ZOOM_RAMP = 0.6;
const ZOOM_MAX = 1.6;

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
.panel.down{border:3px solid #f85149;background:#2d0f12}
.panel.down h2{background:#6e1b1b;color:#ffdcd7}
.downmark{display:none;position:absolute;left:0;right:0;top:46%;transform:translateY(-50%);text-align:center;font-size:56px;font-weight:800;color:#ff7b72;text-shadow:0 2px 12px #000;letter-spacing:.04em}
.panel.down .downmark{display:block}
</style></head><body>
<div id="title" class="box"><span class="name"></span><span class="claim"></span><span class="meta"></span></div>
<div id="steps" class="box panel"><h2>시험 자막 <small>장면의 단계 설명 · 시험이 적은 것이고 제품 화면이 아님</small></h2><div class="lines"></div></div>
<div id="term" class="box panel"><h2>터미널 <small>시험이 실행한 명령($)과 실제 출력 · 흰색 stdout · 주황 stderr · 회색 └ 끝남 표시</small></h2><div class="lines mono"></div></div>
<div id="relay" class="box panel"><h2>중계 서버 로그 <small>이 시험만의 서버 127.0.0.1:8791이 찍은 줄 그대로 (요청 기록의 시각은 UTC)</small></h2><div class="lines mono"></div><div class="downmark">중계 서버 꺼짐</div></div>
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
  document.querySelector("#title .meta").textContent = meta.order + "/" + meta.total + " · " + meta.e2e + " · 모의 자료 · 시험용 체인(내 컴퓨터) · 시험용 지갑";
};
const short = (d) => d.replace(/^(\w+=\S+ )+/, "");
window.renderAt = (T) => {
  const ev = S.data.events.filter((e) => e.t <= T);
  const term = [], relay = [], steps = [];
  let down = false;
  for (const e of ev) {
    if (e.kind === "server") down = e.state === "off";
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
  document.getElementById("relay").classList.toggle("down", down);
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

// ───────────── 결정적 순간의 덧그림: 큰 자막과 모의 띠 (브라우저 창 크기 1280×720, 바탕은 투명) ─────────────
const CAPTION_PAGE = String.raw`<!doctype html><html lang="ko"><head><meta charset="utf-8"><style>
*{box-sizing:border-box}
html,body{margin:0;width:1280px;height:720px;overflow:hidden;background:transparent;font-family:"WenQuanYi Zen Hei",sans-serif}
#cap{position:absolute;left:50%;transform:translateX(-50%);max-width:1200px;width:max-content;background:rgba(13,17,23,.9);color:#fff;border-left:8px solid #e3b341;border-radius:12px;padding:18px 30px 18px 26px;box-shadow:0 8px 30px rgba(0,0,0,.45)}
#cap .t{font-size:32px;font-weight:800;line-height:1.35;word-break:keep-all}
#cap .s{margin-top:8px;font-size:17px;color:#e3b341}
#note{display:none;position:absolute;left:40px;right:40px;background:#f6f8fa;color:#1f2328;border-left:6px solid #57606a;border-radius:6px;padding:10px 16px;font-size:20px;font-weight:700;box-shadow:0 4px 18px rgba(0,0,0,.35)}
#note small{display:block;margin-top:4px;font-size:13px;font-weight:400;color:#57606a}
#band{position:absolute;left:0;right:0;bottom:0;height:44px;background:#ffd43b;color:#111;border-top:4px solid #111;display:flex;align-items:center;justify-content:center;font-size:17px;font-weight:800}
</style></head><body><div id="cap"><div class="t"></div><div class="s"></div></div><div id="note"><span class="n"></span><small>화면의 안내 문장(글자 그대로)을 확대 화면에 덧그림</small></div><div id="band">⚠ 개발망에서 모의 자료로 동작 중</div>
<script>
window.caption = (text, from, top, note) => {
  const n = document.getElementById("note");
  n.style.display = note ? "block" : "none";
  n.querySelector(".n").textContent = note || "";
  if (top) { n.style.bottom = "60px"; n.style.top = ""; } else { n.style.top = "20px"; n.style.bottom = ""; }
  const c = document.getElementById("cap");
  c.querySelector(".t").textContent = text;
  c.querySelector(".s").textContent = from;
  if (top) { c.style.top = "26px"; c.style.bottom = ""; } else { c.style.bottom = "70px"; c.style.top = ""; }
};
</script></body></html>`;

/** 결정적 순간 하나의 확대 값: 배율 z, 확대 영역의 가운데(cx, cy), 영상 속 시작·끝(초), 자막을 위에 둘지 */
function zoomPlan(f, start) {
  const b = f.box;
  const z = Math.max(1, Math.min(ZOOM_MAX, (1280 * 0.92) / b.w, (720 * 0.8) / b.h));
  const cx = b.x + b.w / 2;
  const cy = b.y + b.h / 2;
  const cw = 1280 / z;
  const ch = 720 / z;
  const x = Math.max(0, Math.min(1280 - cw, cx - cw / 2));
  const y = Math.max(0, Math.min(720 - ch, cy - ch / 2));
  const top = (b.y - y) * z; // 확대한 화면에서 영역의 위·아래
  const bottom = (b.y + b.h - y) * z;
  const capTop = top >= 170 ? true : bottom <= 720 - 48 - 170 ? false : true;
  const s0 = Math.max(0, f.t - start);
  return { z, cx, cy, s: s0, e: s0 + f.ms / 1000, capTop };
}
/** zoompan의 식: 확대 구간마다 부드럽게(코사인) 다가가고 물러남 */
function zoomExpr(plans) {
  const f = (n) => n.toFixed(3);
  const ease = (p) => `(0.5-0.5*cos(PI*clip(min((it-${f(p.s)})/${ZOOM_RAMP},(${f(p.e)}-it)/${ZOOM_RAMP}),0,1)))`;
  const chain = (pick, dflt) => plans.reduceRight((acc, p) => `if(between(it,${f(p.s)},${f(p.e)}),${pick(p)},${acc})`, dflt);
  return {
    z: chain((p) => `1+${f(p.z - 1)}*${ease(p)}`, "1"),
    x: chain((p) => `max(0,min(iw-iw/zoom,${f(p.cx)}-iw/zoom/2))`, "0"),
    y: chain((p) => `max(0,min(ih-ih/zoom,${f(p.cy)}-ih/zoom/2))`, "0"),
  };
}

// ───────────── 장면마다: 그림을 찍고 브라우저 영상을 얹음 ─────────────
rmSync(FRAMES, { recursive: true, force: true });
mkdirSync(COMPOSED, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
await page.setContent(PAGE);
await page.evaluate(() => document.fonts.ready);
const capPage = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
await capPage.setContent(CAPTION_PAGE);
await capPage.evaluate(() => document.fonts.ready);
let zooms = 0;

const composed = [];
const encodes = []; // 장면마다 ffmpeg 인자 (CRF만 바꿔 다시 만들 수 있게)
for (const [i, s] of scenes.entries()) {
  const layout = s.data.windows.length > 1 ? LAYOUT_TWO : LAYOUT_ONE;
  const vids = s.data.windows.map((w) => ({ ...w, path: join(DIR, w.video), dur: probe(join(DIR, w.video)) }));
  const dur = Math.max(...vids.map((v) => v.start + v.dur));
  await page.evaluate(([l, m, d]) => window.setup(l, m, d), [layout, { title: s.title, claim: s.claim, e2e: s.e2e, order: i + 1, total: scenes.length }, s.data]);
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

  // 바탕(터미널 칸 그림) 위에 브라우저 영상을 자리마다 얹음. 창이 늦게 열린 만큼(start) 첫 장면을 늘여 시각을 맞춤.
  // 결정적 순간이 있는 창은 얹기 전에 확대(zoompan)하고 큰 자막·모의 띠 그림(투명 바탕)을 그 창 크기 그대로 겹친 뒤 줄인다
  const inputs = ["-f", "concat", "-safe", "0", "-i", join(fdir, "list.ffconcat"), ...vids.flatMap((v) => ["-i", v.path])];
  const parts = ["[0:v]fps=25,format=yuv420p[bg]"];
  let last = "bg";
  let nextInput = vids.length + 1;
  for (const [j, v] of vids.entries()) {
    const [x, y, w, h] = layout.holes[j];
    const focus = s.data.events.filter((e) => e.kind === "focus" && (vids.length === 1 || e.window === v.label));
    const plans = focus.map((f) => zoomPlan(f, v.start));
    let chain = `[${j + 1}:v]setpts=PTS-STARTPTS,fps=25`;
    if (plans.length) {
      const zx = zoomExpr(plans);
      chain += `,zoompan=z='${zx.z}':x='${zx.x}':y='${zx.y}':d=1:s=1280x720:fps=25,format=rgba[zr${j}]`;
      parts.push(chain);
      let cur = `zr${j}`;
      for (const [k, f] of focus.entries()) {
        const p = plans[k];
        await capPage.evaluate(([t, from, top, note]) => window.caption(t, from, top, note), [f.text, `${f.from} · 발표 자료 초안`, p.capTop, f.note ?? ""]);
        const png = join(fdir, `cap-${j}-${k}.png`);
        await capPage.screenshot({ path: png, omitBackground: true });
        inputs.push("-loop", "1", "-framerate", "25", "-t", (v.dur + 1).toFixed(3), "-i", png);
        const d = (p.e - p.s);
        parts.push(`[${nextInput}:v]format=rgba,fade=in:st=${(p.s + 0.25).toFixed(3)}:d=0.35:alpha=1,fade=out:st=${(p.s + d - 0.45).toFixed(3)}:d=0.35:alpha=1[cp${j}_${k}]`);
        parts.push(`[${cur}][cp${j}_${k}]overlay=0:0:shortest=1[zc${j}_${k}]`);
        cur = `zc${j}_${k}`;
        nextInput++;
        zooms++;
      }
      chain = `[${cur}]format=yuv420p`;
    }
    parts.push(`${chain},scale=${w}:${h}:flags=lanczos,setsar=1${v.start > 0.04 ? `,tpad=start_duration=${v.start.toFixed(3)}:start_mode=clone` : ""}[w${j}]`);
    parts.push(`[${last}][w${j}]overlay=${x}:${y}:eof_action=repeat[o${j}]`);
    last = `o${j}`;
  }
  parts.push(`[${last}]format=yuv420p[v]`);
  const out = join(COMPOSED, `${s.key}.mp4`);
  const args = (crf) => ["-hide_banner", "-loglevel", "error", "-y", ...inputs, "-filter_complex", parts.join(";"), "-map", "[v]",
    "-t", dur.toFixed(3), "-r", "25", "-c:v", "libx264", "-preset", "medium", "-crf", String(crf), "-pix_fmt", "yuv420p", "-movflags", "+faststart", out];
  encodes.push(args);
  execFileSync("ffmpeg", args(CRF0), { stdio: "inherit" });
  const ev = s.data.events;
  log(`${s.title}: ${dur.toFixed(1)}초, 확대 ${s.data.events.filter((e) => e.kind === "focus").length}곳, 그림 ${times.length}장, 명령 ${ev.filter((e) => e.kind === "cmd").length}개, 출력 ${ev.filter((e) => e.kind === "out").length}줄, 중계 서버 로그 ${ev.filter((e) => e.kind === "relay").length}줄 → ${out}`);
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
log(`결정적 순간의 확대 ${zooms}곳`);
log(`${OUT} (${total.toFixed(1)}초, ${mb.toFixed(1)}MB, CRF ${crf})${mb > 20 ? " · 20MB를 넘음: 저장소에 올리기 전에 줄여야 함" : ""}`);

// ───────────── 시연 대본 시간표 (이 영상의 시각 그대로) ─────────────
const cue = writeCueSheet({ root: ROOT, out: CUE_SHEET, video: OUT, draft: DRAFT, scenes, durations: composed.map(probe), total });
log(`시연 대본 시간표 ${CUE_SHEET} (줄 ${cue.rows}개, 〔제안〕 ${cue.proposals}개${cue.notFound ? `, 원문에서 찾지 못한 줄 ${cue.notFound}개` : ""})`);
if (cue.notFound) log(`경고: 할 말·큰 자막 가운데 발표 자료 초안에서 찾지 못한 줄 ${cue.notFound}개`);
if (cue.forbidden.length) { log(`경고: 시간표에 쓰지 않는 말·하지 않는 말 ${cue.forbidden.join(", ")} (narration.ts나 시험 자막을 고쳐야 함)`); process.exitCode = 1; }
