/**
 * `pnpm demo:video`의 둘째 단계: 녹화 모드 시험의 JSON 보고서에서 영상·정지 화면을 출력 폴더로 옮기고 README.md를 씀(D-109).
 * 사용: tsx demo-video.ts <출력 폴더(절대 경로)> <보고서 json(절대 경로)>
 * ffmpeg·ffprobe가 PATH에 있으면: 영상마다 길이 확인(5초 넘음), 모든 프레임의 아래쪽 띠가 모의 띠 색인지 확인,
 * 가운데 프레임을 PNG로 저장, 발표 순서로 이은 `시연-전체.mp4`(H.264, yuv420p, 1920×1080, 장면 5는 두 창을 hstack)를 만듦.
 * 없으면 그 단계를 건너뛰고 한 줄로 알림. 무엇이든 확인에 실패하면 1로 끝남.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { alignWindows, bannerShare, cutPlan, fitSpeed, focusSegments, planVideos, subtractIdle, readmeText, type PlannedVideo, type ReportTest, type SceneTimeline } from './lib/demo-video';

const ROOT = join(import.meta.dirname, '..');
const MIN_SECONDS = 5;
const MIN_BANNER_SHARE = 0.5;
const MP4 = '시연-전체.mp4';
/** 앱 코드(화면·서버·공통 패키지·체인 프로그램). 녹화 도구와 시험 파일은 뺌 */
const APP_PATHS = ['apps/web/app', 'apps/web/components', 'apps/web/lib', 'apps/relay', 'packages', 'programs'];

type JsonSpec = { title: string; tests: { results: { status: string; duration: number; startTime: string; attachments: { name: string; path?: string }[] }[] }[] };
type JsonSuite = { specs?: JsonSpec[]; suites?: JsonSuite[] };

function readReport(path: string): ReportTest[] {
  const json = JSON.parse(readFileSync(path, 'utf8')) as { suites: JsonSuite[] };
  const out: (ReportTest & { start: string })[] = [];
  const walk = (s: JsonSuite) => {
    for (const spec of s.specs ?? []) {
      for (const t of spec.tests) {
        const r = t.results[t.results.length - 1];
        if (r) out.push({ title: spec.title, status: r.status, duration: r.duration, attachments: r.attachments, start: r.startTime });
      }
    }
    for (const c of s.suites ?? []) walk(c);
  };
  json.suites.forEach(walk);
  return out.sort((a, b) => a.start.localeCompare(b.start));
}

const has = (cmd: string) => spawnSync(cmd, ['-version'], { stdio: 'ignore' }).status === 0;

function duration(file: string): number {
  const p = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' }).trim();
  if (p && p !== 'N/A' && Number.isFinite(Number(p))) return Number(p);
  // 길이 칸이 없으면 끝까지 풀어 마지막 시각을 읽음
  const r = spawnSync('ffmpeg', ['-v', 'info', '-i', file, '-f', 'null', '-'], { encoding: 'utf8' });
  const times = [...(r.stderr ?? '').matchAll(/time=(\d+):(\d+):([\d.]+)/g)];
  const t = times[times.length - 1];
  if (!t) throw new Error(`길이를 읽지 못함: ${file}`);
  return Number(t[1]) * 3600 + Number(t[2]) * 60 + Number(t[3]);
}

/** 모든 프레임의 아래쪽 띠(밑에서 34~10화소, 320×6으로 줄여 읽음)의 모의 띠 색 비율. 프레임마다 하나 */
function bannerShares(file: string): number[] {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', 'crop=iw:24:0:ih-34,scale=320:6:flags=neighbor', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 512 * 1024 * 1024 });
  const size = 320 * 6 * 3;
  const out: number[] = [];
  for (let i = 0; i + size <= raw.length; i += size) out.push(bannerShare(raw.subarray(i, i + size)));
  return out;
}

function frame(file: string, at: number, png: string): void {
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', at.toFixed(2), '-i', file, '-frames:v', '1', png]);
}

/** Playwright 녹화 영상의 초당 프레임 */
const FPS = 25;

/** 영상 파일의 앞 cut초를 잘라 같은 자리에 다시 씀(VP9) */
function cutFile(file: string, cut: number): void {
  const tmp = file.replace(/\.webm$/, '.cut.webm');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', cut.toFixed(2), '-i', file, '-an', '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-b:v', '1000k', '-row-mt', '1', tmp]);
  renameSync(tmp, file);
}

/**
 * 장면 시간표대로 장면 영상 파일을 장면 카드가 뜬 때부터로 자르고(앞의 가입 준비와 첫머리 빈 화면을 뺌, cutPlan),
 * 이어 붙일 때 앞에 둘 빈 화면 초를 돌려줌(늦게 연 창이 다른 창과 때가 맞게)
 */
function cutToScenes(groups: PlannedVideo[][], outDir: string, timeline: Record<string, SceneTimeline>): { pads: Record<string, number>; cuts: Record<string, number> } {
  const pads: Record<string, number> = {};
  const cuts: Record<string, number> = {};
  for (const g of groups) {
    const align = alignWindows(timeline[String(g[0]!.scene)], g.map((v) => v.window ?? ''));
    for (const v of g) {
      const f = join(outDir, v.file);
      const c = cutPlan(align[v.window ?? '']!, bannerShares(f), FPS, MIN_BANNER_SHARE);
      pads[v.file] = c.pad;
      cuts[v.file] = c.cut >= 1 / FPS ? c.cut : 0;
      if (c.cut >= 1 / FPS) {
        cutFile(f, c.cut);
        console.log(`[demo:video] ${v.file}: 앞 ${c.cut.toFixed(1)}초를 자름(장면 카드부터)${c.pad ? `, 이을 때 앞에 ${c.pad.toFixed(1)}초 빈 화면` : ''}`);
      } else if (c.pad) console.log(`[demo:video] ${v.file}: 이을 때 앞에 ${c.pad.toFixed(1)}초 빈 화면`);
    }
  }
  return { pads, cuts };
}

/** 시연-전체.mp4의 목표 길이(초)와 빠르기 상한: 3분 안 데모(2026-12-06 사용자 요청). 빠르기는 사람 속도가 깨지지 않게 1.4배까지 */
const TARGET_SECONDS = 178;
const MAX_SPEED = 1.4;
/** 스크립트를 기다리는 구간을 자를 때 앞뒤로 남기는 ms, 버리는 짧은 조각 ms */
const IDLE_MARGIN_MS = 700;
const MIN_PIECE_MS = 400;

/**
 * 장면마다 이을 조각(파일 안의 초). 장면 시간표가 있을 때만(없으면 null: 나란히 놓기).
 * 창이 둘이면 지금 움직이는 창만(focusSegments), 하나면 그 창 전체. 그다음 화면에 보일 것이 없는 구간(idle)을 뺌(subtractIdle)
 */
type Seg = { file: string; from: number; to: number };
function sceneSegments(g: PlannedVideo[], t: SceneTimeline | undefined, cuts: Record<string, number>, durations: Record<string, number>): Seg[] | null {
  if (!t) return null;
  const wins = g.map((v) => {
    const start = t.windows[v.window ?? ''];
    return start === undefined ? null : { name: v.window ?? '', absStart: start + (cuts[v.file] ?? 0) * 1000, duration: durations[v.file] ?? 0, file: v.file };
  });
  if (wins.some((w) => w === null)) return null;
  const ws = wins as NonNullable<(typeof wins)[number]>[];
  if (ws.length > 1 && !t.focus?.length) return null;
  // 파일은 이미 장면 시작(첫 자막)부터로 잘려 있으므로(cutToScenes) 그 앞의 동작은 그때 보일 창을 정하는 데만 쓰임
  const raw = ws.length > 1
    ? focusSegments(t.focus!, ws, 2.5)
    : [{ name: ws[0]!.name, from: 0, to: ws[0]!.duration }];
  const abs = raw.map((r) => { const w = ws.find((x) => x.name === r.name)!; return { file: w.file, base: w.absStart, a: w.absStart + r.from * 1000, b: w.absStart + r.to * 1000 }; });
  return subtractIdle(abs, t.idle ?? [], IDLE_MARGIN_MS, MIN_PIECE_MS)
    .map((p) => ({ file: p.file, from: (p.a - p.base) / 1000, to: (p.b - p.base) / 1000 }))
    .filter((x) => x.to - x.from > 0.05);
}

/**
 * 발표 순서로 이음. 모두 1920×1080 가운데에 둠.
 * 창이 둘인 장면: 장면 시간표에 지금 움직이는 창(focus)이 있으면 그 창만 크게 조각으로 이음(화면 왼쪽 아래에 누구의 화면인지 보임),
 * 없으면 두 창을 나란히(hstack, 각 960×600). pads: 나란히 놓을 때 파일마다 앞에 둘 빈 화면 초
 */
function concat(groups: PlannedVideo[][], outDir: string, pads: Record<string, number>, segs: (Seg[] | null)[], speed: number): void {
  const inputs: string[] = [];
  const parts: string[] = [];
  let n = 0;
  const out: string[] = [];
  groups.forEach((g, k) => {
    const idx = g.map((v) => { inputs.push('-i', join(outDir, v.file)); return n++; });
    const sg = segs[k];
    if (sg) {
      sg.forEach((s, j) => {
        const i = idx[g.findIndex((v) => v.file === s.file)]!;
        parts.push(`[${i}:v]trim=start=${s.from.toFixed(2)}:end=${s.to.toFixed(2)},setpts=(PTS-STARTPTS)/${speed.toFixed(3)},scale=1728:1080,pad=1920:1080:(ow-iw)/2:(oh-ih)/2:color=0x111827,setsar=1,fps=25,format=yuv420p[v${k}_${j}]`);
        out.push(`[v${k}_${j}]`);
      });
      return;
    }
    const head = (j: number) => `[${idx[j]}:v]tpad=start_duration=${(pads[g[j]!.file] ?? 0).toFixed(2)}:color=0x111827`;
    const tail = `pad=1920:1080:(ow-iw)/2:(oh-ih)/2:color=0x111827,setsar=1,fps=25,format=yuv420p[v${k}]`;
    out.push(`[v${k}]`);
    if (idx.length === 1) parts.push(`${head(0)},scale=1728:1080,${tail}`);
    else parts.push(`${idx.map((i, j) => `${head(j)},scale=960:600[s${k}_${i}]`).join(';')};${idx.map((i) => `[s${k}_${i}]`).join('')}hstack=inputs=${idx.length}:shortest=0,${tail}`);
  });
  const filter = `${parts.join(';')};${out.join('')}concat=n=${out.length}:v=1:a=0[out]`;
  execFileSync('ffmpeg', ['-v', 'error', '-y', ...inputs, '-filter_complex', filter, '-map', '[out]', '-c:v', 'libx264', '-preset', 'medium', '-crf', '24', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', join(outDir, MP4)], { stdio: 'inherit' });
}

function git(args: string[]): string {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();
}

function main(): void {
  const [outDir, reportPath] = process.argv.slice(2);
  if (!outDir || !reportPath) throw new Error('사용: tsx demo-video.ts <출력 폴더> <보고서 json>');
  if (!existsSync(reportPath)) throw new Error(`보고서가 없음: ${reportPath}(녹화 모드 시험을 먼저 돌릴 것)`);
  const plan = planVideos(readReport(reportPath));

  mkdirSync(outDir, { recursive: true });
  // 앞서 이 스크립트가 만든 것만 지움(같은 폴더에 다시 정리할 때 옛 파일이 섞이지 않게)
  for (const f of readdirSync(outDir)) if (/\.(webm|png)$/.test(f) || f === MP4 || f === 'README.md') rmSync(join(outDir, f));
  for (const v of plan.videos) copyFileSync(v.source, join(outDir, v.file));
  for (const s of plan.stills) copyFileSync(s.source, join(outDir, s.file));

  const problems: string[] = [];
  const durations: Record<string, number> = {};
  const frames: string[] = [];
  let mp4: string | null = null;
  let mp4Seconds: number | null = null;
  for (const v of plan.videos) {
    const size = statSync(join(outDir, v.file)).size;
    if (size === 0) problems.push(`${v.file}: 빈 파일`);
  }
  if (has('ffmpeg') && has('ffprobe')) {
    const groups = [...new Set(plan.videos.map((v) => v.order))].map((o) => plan.videos.filter((v) => v.order === o));
    const tlFile = join(dirname(reportPath), 'demo-video-timeline.json');
    const timeline = existsSync(tlFile) ? (JSON.parse(readFileSync(tlFile, 'utf8')) as Record<string, SceneTimeline>) : {};
    const { pads, cuts } = cutToScenes(groups, outDir, timeline);
    for (const v of plan.videos) {
      const f = join(outDir, v.file);
      const d = duration(f);
      durations[v.file] = d;
      if (d <= MIN_SECONDS) problems.push(`${v.file}: 길이 ${d.toFixed(1)}초(${MIN_SECONDS}초 이하)`);
      const shares = bannerShares(f);
      const missing = shares.filter((s) => s < MIN_BANNER_SHARE).length;
      if (shares.length === 0 || missing > 0) problems.push(`${v.file}: 프레임 ${shares.length}개 중 ${missing}개의 아래쪽 띠가 모의 띠 색이 아님`);
      const png = v.file.replace(/\.webm$/, '-프레임.png');
      frame(f, d * 0.5, join(outDir, png));
      frames.push(png);
      console.log(`[demo:video] ${v.file}: ${(statSync(f).size / 1e6).toFixed(1)}MB, ${d.toFixed(1)}초, ${missing ? `프레임 ${shares.length}개 중 ${missing}개에 아래쪽 모의 띠 없음` : `프레임 ${shares.length}개 모두 아래쪽 모의 띠 확인`}`);
    }
    const segs = groups.map((g) => sceneSegments(g, timeline[String(g[0]!.scene)], cuts, durations));
    segs.forEach((sg, k) => { if (sg) console.log(`[demo:video] 장면 ${groups[k]![0]!.scene}: ${sg.length}조각, ${sg.reduce((a, x) => a + x.to - x.from, 0).toFixed(1)}초(${groups[k]!.length > 1 ? '지금 움직이는 창만 크게, ' : ''}스크립트 기다림은 자름)`); });
    const total = segs.every((sg) => sg) ? segs.reduce((a, sg) => a + sg!.reduce((b, x) => b + x.to - x.from, 0), 0) : 0;
    const speed = total ? fitSpeed(total, TARGET_SECONDS, MAX_SPEED) : 1;
    if (speed > 1) console.log(`[demo:video] 이은 길이 ${total.toFixed(1)}초 → ${TARGET_SECONDS}초 안에 맞추려고 ${speed.toFixed(2)}배로 이음${total / speed > TARGET_SECONDS ? `(상한 ${MAX_SPEED}배라 ${(total / speed).toFixed(1)}초)` : ''}`);
    concat(groups, outDir, pads, segs, speed);
    mp4 = MP4;
    mp4Seconds = duration(join(outDir, MP4));
    console.log(`[demo:video] ${MP4}: ${(statSync(join(outDir, MP4)).size / 1e6).toFixed(1)}MB, ${mp4Seconds.toFixed(1)}초`);
  } else {
    console.log('[demo:video] ffmpeg/ffprobe가 PATH에 없어 길이 확인·프레임 꺼내기·시연-전체.mp4를 건너뜀');
  }

  const tags = git(['tag', '--points-at', 'HEAD']).split('\n').filter(Boolean);
  const appDirty = git(['status', '--porcelain', '--', ...APP_PATHS])
    .split('\n').filter(Boolean).map((l) => l.slice(3));
  let describe: { text: string; tag: string; appChangedSinceTag: string[] } | undefined;
  try {
    const tag = git(['describe', '--tags', '--abbrev=0']);
    describe = { text: git(['describe', '--tags']), tag, appChangedSinceTag: git(['diff', '--name-only', tag, 'HEAD', '--', ...APP_PATHS]).split('\n').filter(Boolean) };
  } catch { /* 태그가 없으면 적지 않음 */ }
  // 녹화한 때(보고서의 시작 시각). --collect-only로 다시 정리해도 바뀌지 않음
  const started = (JSON.parse(readFileSync(reportPath, 'utf8')) as { stats?: { startTime?: string } }).stats?.startTime;
  const date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul', dateStyle: 'short', timeStyle: 'medium' }).format(started ? new Date(started) : new Date());
  const rel = relative(ROOT, outDir);
  const relOut = rel === '' ? '.' : rel.startsWith('..') ? outDir : rel;
  writeFileSync(join(outDir, 'README.md'), readmeText({ plan, date, commit: git(['rev-parse', '--short', 'HEAD']), tags, describe, appDirty, outDir: relOut, durations, frames, mp4, mp4Seconds }));

  const total = readdirSync(outDir).reduce((a, f) => a + statSync(join(outDir, f)).size, 0);
  console.log(`[demo:video] ${relOut}: 영상 ${plan.videos.length}개, 정지 화면 ${plan.stills.length + frames.length}개${mp4 ? `, ${MP4}` : ''}, README.md. 모두 ${(total / 1e6).toFixed(1)}MB`);
  if (problems.length) {
    for (const p of problems) console.error(`[demo:video] 확인 실패: ${p}`);
    process.exit(1);
  }
}

main();
