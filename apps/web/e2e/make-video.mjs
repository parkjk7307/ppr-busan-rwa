// W11-1 시연 영상: pnpm e2e가 장면마다 찍은 영상(산출물/시연-영상/*.webm)을 발표 순서(장면 1 → 2 → 5 → 3 → 4)로 이어 한 파일로 만든다.
// 장면 5는 브라우저 창 둘(증권사 창, 보유자 창)이라 두 영상을 나란히 붙인 뒤 1280×720 안에 줄여 넣는다(글자가 절반 크기가 됨).
// 장면 5를 크게 보려면 3-장면5-*.webm 두 파일을 따로 튼다. 장면 영상이 다 있지 않거나 ffmpeg가 없으면 만들지 않고 그 이유만 알린다.
// 쓰는 법: node apps/web/e2e/make-video.mjs   (pnpm e2e가 시험을 모두 통과한 뒤 부름)
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "..", "..", "..");
const DIR = process.env.E2E_VIDEO_DIR ?? join(ROOT, "산출물", "시연-영상");
const OUT = join(DIR, "시연-다섯-장면-이어붙임.mp4");
const parts = {
  s1: "1-장면1-쌓인다.webm",
  s2: "2-장면2-한-주기에-한-건.webm",
  s5v: "3-장면5-찾아서-접촉한다-증권사-창.webm",
  s5h: "3-장면5-찾아서-접촉한다-보유자-창.webm",
  s3: "4-장면3-고칠-수-없다.webm",
  s4: "5-장면4-저희를-믿지-않아도-된다.webm",
};

if (spawnSync("ffmpeg", ["-version"], { stdio: "ignore" }).status !== 0) {
  console.log("[make-video] ffmpeg가 없어 이어 붙인 영상을 만들지 않음. 장면별 영상은 그대로 있음");
  process.exit(0);
}
const missing = Object.values(parts).filter((p) => !existsSync(join(DIR, p)));
if (missing.length) {
  console.log(`[make-video] 장면 영상이 없어 만들지 않음: ${missing.join(", ")}`);
  process.exit(0);
}
const inputs = [parts.s1, parts.s2, parts.s5v, parts.s5h, parts.s3, parts.s4].flatMap((p) => ["-i", join(DIR, p)]);
const norm = "fps=25,scale=1280:720,setsar=1,format=yuv420p";
const filter = [
  `[0:v]${norm}[a]`,
  `[1:v]${norm}[b]`,
  // 장면 5: 왼쪽 증권사 창, 오른쪽 보유자 창
  `[2:v]scale=1280:720,setsar=1[v5l];[3:v]scale=1280:720,setsar=1[v5r];[v5l][v5r]hstack=inputs=2,scale=1280:360,pad=1280:720:0:180:color=0x202020,${norm}[c]`,
  `[4:v]${norm}[d]`,
  `[5:v]${norm}[e]`,
  "[a][b][c][d][e]concat=n=5:v=1:a=0[out]",
].join(";");
execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...inputs, "-filter_complex", filter, "-map", "[out]",
  "-c:v", "libx264", "-preset", "veryfast", "-crf", "26", "-movflags", "+faststart", OUT], { stdio: "inherit" });
const mb = statSync(OUT).size / 1024 / 1024;
console.log(`[make-video] ${OUT} (${mb.toFixed(1)}MB)${mb > 20 ? " · 20MB를 넘음: .gitignore에 넣어야 함" : ""}`);
