/**
 * `pnpm demo:video`의 정리 부품(사용자 결정 2026-12-03, DECISIONS.md D-109, W11 일부).
 * - planVideos: Playwright JSON 보고서의 시험(실행 순서)에서 영상·정지 화면을 골라 `<순서>-장면<N>-<장면 이름>[-<창 이름>].webm`으로 이름을 지음
 * - bannerShare: 영상 프레임 아래쪽 띠의 화소 중 모의 띠 색(먹색 바탕 --ink #141820, 빗금 포함)에 가까운 비율(D 단계 DR-12)
 * - readmeText: 출력 폴더의 README.md(한국어)
 */

export type ReportAttachment = { name: string; path?: string };
export type ReportTest = { title: string; status: string; duration: number; attachments: ReportAttachment[] };

export type PlannedVideo = { order: number; scene: number; sceneName: string; window: string | null; source: string; file: string };
export type PlannedStill = { file: string; source: string };
export type VideoPlan = { videos: PlannedVideo[]; stills: PlannedStill[]; tests: { order: number; scene: number; sceneName: string; seconds: number }[] };

const TITLE = /^E2E-\d+ 장면 (\d)\. (.+)$/;

export function planVideos(tests: ReportTest[]): VideoPlan {
  const plan: VideoPlan = { videos: [], stills: [], tests: [] };
  tests.forEach((t, i) => {
    const m = TITLE.exec(t.title);
    if (!m) throw new Error(`장면 이름을 읽을 수 없는 시험 제목: ${t.title}`);
    if (t.status !== 'passed') throw new Error(`시험 "${t.title}"이 통과하지 않음(${t.status}). 영상을 모으지 않음`);
    const order = i + 1;
    const scene = Number(m[1]);
    const sceneName = m[2]!;
    const base = `${order}-장면${scene}-${sceneName.replace(/\s+/g, '-')}`;
    plan.tests.push({ order, scene, sceneName, seconds: t.duration / 1000 });
    const before = plan.videos.length;
    for (const a of t.attachments) {
      if (!a.path) continue;
      if (a.name === 'video' || a.name.startsWith('video:')) {
        const window = a.name === 'video' ? null : a.name.slice('video:'.length);
        plan.videos.push({ order, scene, sceneName, window, source: a.path, file: `${base}${window ? `-${window}` : ''}.webm` });
      } else if (a.name.startsWith('still:')) {
        plan.stills.push({ file: `${base}-${a.name.slice('still:'.length)}.png`, source: a.path });
      }
    }
    if (plan.videos.length === before) throw new Error(`시험 "${t.title}"에 영상이 없음`);
  });
  return plan;
}

/** 모의 띠 색 #141820(apps/web/styles/tokens.css --ink). 빗금(흰 7%)은 차이 16 안이라 같은 색으로 셈(D 단계 DR-12, 옛 노란 띠 #fdf3d0을 대신함) */
const MOCK_BG = [0x14, 0x18, 0x20] as const;
export function bannerShare(rgb: Uint8Array, tolerance = 24): number {
  const n = Math.floor(rgb.length / 3);
  if (n === 0) return 0;
  let hit = 0;
  for (let i = 0; i < n; i++) {
    const d = Math.max(Math.abs(rgb[i * 3]! - MOCK_BG[0]), Math.abs(rgb[i * 3 + 1]! - MOCK_BG[1]), Math.abs(rgb[i * 3 + 2]! - MOCK_BG[2]));
    if (d <= tolerance) hit++;
  }
  return hit / n;
}

/**
 * 장면마다 보이는 것(7번 B.3 장면 + 7-3번 3절 단계를 쉬운 말로, 장면 2는 ADR-0001대로). 2판(2판 M3, D-M3-3): 문서 모델(ADR-0006)·소싱 마켓 화면(ADR-0008).
 * 화면 낱말은 지금 화면의 말(D Task 9, DR-27 사람이 정해야 함)
 */
const SCENE_TEXT: Record<number, string> = {
  1: '증권사가 둘러보기에서 자산 종류로 걸러 모의 위스키 원액 자산을 엽니다. 고객사의 자동 올리기 프로그램이 점검·보관 보고서를 올리면 그 문서가 1건 늘고, 이어서 고객사가 문서 올리기 화면에서 같은 문서를 한 건 더 올립니다(증빙 꾸러미 먼저 저장, 서명을 기다려요 → 보냈어요 → 확정됐어요).',
  2: '같은 문서를 다시 올리려 하면 다음 차례로만 올라감을 보고, 화면에서는 할 수 없는 세 가지(이미 올린 차례에 다른 파일로, 등록되지 않은 열쇠로, 다른 고객사의 열쇠로)를 스크립트로 시도합니다. 셋 다 거부되고 문서 기록과 건수는 그대로입니다.',
  3: '로그인 없이 공개 대조를 열어 장면 1의 증빙 꾸러미를 넣습니다: "＝ 모두 같아요"(기록 당시의 그 파일이라는 뜻이지 내용이 사실이라는 뜻은 아님), 한 글자를 바꾼 꾸러미는 "≠ 달라요", 대조 코드가 다르면 같은 기록을 찾지 못합니다.',
  4: '자산 상세를 연 채로 서비스 서버를 끄고 다시 열어도, 이 컴퓨터가 공개 장부를 직접 읽어 같은 문서 기록을 보여 줍니다. 서버 없이 공개 대조도 "＝ 모두 같아요". 끝에 서버를 다시 켜고 공개 장부 전체에 회사 이름·식별값·금액이 없는지 검사합니다(화면 밖).',
  5: '증권사 창에서 연락 요청(원본 받기)을 보내고, 고객사 창에서 연락 방법을 적어 수락하며 증빙 꾸러미를 잠가 보내면, 증권사 창의 내 소싱에 연락 방법이 보이고 받은 꾸러미를 열자마자 맞춰 봅니다. 끝에 관계없는 증권사가 볼 수 없는지와 서버에 원본이 없는지를 검사합니다(화면 밖).',
};

export type ReadmeInput = {
  plan: VideoPlan;
  date: string;
  commit: string;
  tags: string[];
  /** `git describe --tags` 값과 가장 가까운 태그, 그 태그 뒤 앱 코드에서 바뀐 파일 */
  describe?: { text: string; tag: string; appChangedSinceTag: string[] };
  /** 앱 코드가 커밋과 다른지(녹화 도구·시험 파일 말고) */
  appDirty?: string[];
  outDir: string;
  durations: Record<string, number>;
  frames: string[];
  mp4: string | null;
  mp4Seconds: number | null;
};

const sec = (s: number | undefined) => (s === undefined ? '알 수 없음' : `${s.toFixed(1)}초`);

export function readmeText(i: ReadmeInput): string {
  const L: string[] = [];
  L.push('# 시연 영상 (모의 자료)', '');
  L.push('> 이 영상은 **모의 자료**로 **내 컴퓨터의 시험용 체인**(surfpool, 개발망의 증명 규격 프로그램을 복제해 올린 것)에서 찍었습니다. 실제 실적, 실제 회사, 실제 금액이 아닙니다. 모든 화면 아래쪽에 모의 띠가 보입니다.', '');
  L.push(`- 녹화한 날: ${i.date} (한국 시각)`);
  L.push(`- 기준 코드: 커밋 \`${i.commit}\`${i.tags.length ? ` (태그 ${i.tags.map((t) => `\`${t}\``).join(', ')})` : ''}`);
  if (i.describe) {
    const d = i.describe;
    L.push(`- \`git describe --tags\`: \`${d.text}\`. ${d.appChangedSinceTag.length ? `태그 \`${d.tag}\` 뒤 앱 코드에서 바뀐 파일: ${d.appChangedSinceTag.join(', ')}` : `태그 \`${d.tag}\` 뒤로 앱 코드(화면·서버·공통 패키지·체인 프로그램)는 바뀌지 않았습니다.`}`);
  }
  if (i.appDirty && i.appDirty.length) L.push(`- 주의: 녹화할 때 앱 코드에 커밋하지 않은 변경이 있었음: ${i.appDirty.join(', ')}`);
  else L.push('- 앱 코드(화면·서버·체인 프로그램)는 이 커밋과 같습니다. 녹화 때 더한 것은 녹화 모드(자막, 영상 설정)와 이 정리 스크립트뿐입니다.');
  L.push('- 만든 방법: `pnpm demo:video`(시연 대본 통합 시험 `apps/web/e2e/demo.spec.ts`를 녹화 모드 `PPR_E2E_VIDEO=1`로 돌림). 창 1280×800, 동작 사이 0.3초 늦춤, 위쪽에 장면과 단계 자막.');
  L.push('- 발표 순서(7번 B.3): 장면 1 → 2 → 5 → 3 → 4. 파일 앞 번호가 이 순서입니다.', '');
  L.push('## 파일', '');
  L.push('| 파일 | 길이 | 보이는 것 |', '|---|---|---|');
  for (const v of i.plan.videos) {
    const who = v.window ? ` (${v.window.replace(/-/g, ' ')})` : '';
    L.push(`| \`${v.file}\` | ${sec(i.durations[v.file])} | 장면 ${v.scene}. ${v.sceneName}${who}: ${SCENE_TEXT[v.scene] ?? ''} |`);
  }
  if (i.mp4) {
    L.push(`| \`${i.mp4}\` | ${sec(i.mp4Seconds ?? undefined)} | 위 영상을 발표 순서로 이은 것(H.264, yuv420p, 1920×1080). 장면마다 장면 카드부터 시작하고(앞의 가입 준비는 뺌), 창이 둘인 장면은 지금 움직이는 창만 크게 이었습니다(화면 왼쪽 아래에 누구의 화면인지 보임). 장면 시간표(test-results/demo-video-timeline.json)가 없으면 두 창을 나란히(hstack, 왼쪽 증권사 창·오른쪽 고객사 창) 놓습니다. |`);
  }
  L.push('');
  if (i.frames.length) {
    L.push('## 정지 화면', '');
    L.push('- `*-프레임.png`: 각 영상의 가운데에서 ffmpeg로 꺼낸 프레임. 아래쪽 모의 띠가 보이는지 사람이 볼 수 있게 남겼습니다. 띠는 `pnpm demo:video`가 영상마다 모든 프레임의 아래쪽 띠 색으로 확인했습니다.');
  }
  if (i.plan.stills.length) {
    if (!i.frames.length) L.push('## 정지 화면', '');
    L.push('- 그 밖의 `.png`: 자막이 바뀌는 순간에 Playwright가 찍은 화면(파일 이름 끝의 번호는 7-3번 3절의 단계 번호).');
  }
  L.push('');
  L.push('## 장면 2는 원래 docs와 다릅니다 (ADR-0001)', '');
  L.push('docs(7번 B.3, 7-3번 2-4)는 "다른 보유자의 열쇠로 올린 기록이 체인에 올라가고 자산 상세에 \'규칙 밖\'으로 보인다"고 적었습니다. 채택된 ADR-0001(기록은 등록부 프로그램이 대신 올린다)에 따라 지금은 **공개 장부가 그 기록을 거부**(남의 자산, 오류 6007)하므로 기록이 새로 생기지 않습니다. 2판(ADR-0006)은 기간 대신 문서마다 차례(순번)로 셉니다. 영상의 자막도 실제로 일어나는 일을 적었습니다(DECISIONS.md, P3-12, D-M3-3).', '');
  L.push('## 다시 녹화하는 법', '');
  L.push('```sh');
  L.push('export PATH="$HOME/.cargo/bin:$HOME/.local/share/solana/install/active_release/bin:$PATH"');
  L.push(`pnpm demo:video ${i.outDir}`);
  L.push('```', '');
  L.push('- 8899·8787·3000 포트가 비어 있어야 합니다(`pnpm e2e`와 같음). 시험용 체인, 시연 자료, 웹, 중계 서버를 스스로 띄우고 끕니다.');
  L.push('- ffmpeg가 PATH에 있으면 길이 확인, 프레임 꺼내기, `시연-전체.mp4` 만들기까지 합니다. 없으면 그 단계를 건너뛰고 한 줄로 알립니다.');
  L.push('- 이미 찍은 영상으로 정리만 다시 하려면: `pnpm demo:video --collect-only <출력 폴더>`(마지막 녹화의 `apps/web/test-results`를 씀).');
  L.push('');
  return L.join('\n');
}

/** 장면 시간표(apps/web/e2e/helpers/timeline.ts가 녹화 때 남김): 장면 카드가 뜬 때와 창마다 녹화가 시작된 때(ms) */
export type SceneTimeline = { cardAt?: number; windows: Record<string, number>; focus?: FocusEvent[]; idle?: [number, number][] };

/**
 * 장면 영상을 장면 카드가 뜬 때부터 시작하게 맞춤(2026-12-06 사람 속도 영상). 창 이름은 page 고정물이 ''.
 * trim: 앞에서 자를 초(카드보다 먼저 연 창, 앞의 가입 준비가 빠짐). pad: 앞에 둘 빈 화면 초(카드보다 뒤에 연 창, 두 창의 때가 맞음)
 */
export function alignWindows(t: SceneTimeline | undefined, names: string[]): Record<string, { trim: number; pad: number }> {
  const out: Record<string, { trim: number; pad: number }> = {};
  for (const n of names) {
    const start = t?.windows[n];
    if (t?.cardAt === undefined || start === undefined) { out[n] = { trim: 0, pad: 0 }; continue; }
    const d = (t.cardAt - start) / 1000;
    out[n] = d >= 0 ? { trim: d, pad: 0 } : { trim: 0, pad: -d };
  }
  return out;
}

/**
 * 출력 파일을 어디서부터 자를지(cut 초)와 이어 붙일 때 앞에 둘 빈 화면(pad 초).
 * 장면 카드까지 자르되(align.trim), 녹화 첫머리의 빈 화면(모의 띠가 보이지 않는 앞쪽 프레임)이 그보다 길면 거기까지 자르고,
 * 더 자른 만큼 앞에 채워 다른 창과의 때를 지킴. shares: 프레임마다 아래쪽 모의 띠 비율, fps: 영상의 초당 프레임
 */
export function cutPlan(align: { trim: number; pad: number }, shares: number[], fps: number, min: number): { cut: number; pad: number } {
  let lead = 0;
  while (lead < shares.length && shares[lead]! < min) lead++;
  const blank = lead / fps;
  const cut = Math.max(align.trim, blank);
  return { cut, pad: align.pad + (cut - align.trim) };
}

export type FocusEvent = { at: number; name: string };
export type WindowSpan = { name: string; absStart: number; duration: number };

/**
 * 창이 둘인 장면을 "지금 움직이는 창" 하나만 크게 보이도록 조각으로 나눔(2026-12-06 사람 속도 영상).
 * focus: 창마다 동작·자막·강조가 일어난 때(ms). wins: 창마다 파일이 시작하는 절대 시각(ms)과 길이(초).
 * 0.1초 단위로 그때 보일 창을 고르고(열리지 않았거나 끝난 창은 고르지 않음), minSec보다 짧은 조각은 앞 조각에 붙임.
 * 돌려주는 from·to는 그 창 파일 안의 초
 */
export function focusSegments(focus: FocusEvent[], wins: WindowSpan[], minSec: number): { name: string; from: number; to: number }[] {
  const STEP = 100;
  const ev = [...focus].sort((a, b) => a.at - b.at);
  if (wins.length === 0) return [];
  const start = Math.min(ev[0]?.at ?? Infinity, ...wins.map((w) => w.absStart));
  const end = Math.max(...wins.map((w) => w.absStart + w.duration * 1000));
  const open = (n: string, t: number) => { const w = wins.find((x) => x.name === n); return !!w && t >= w.absStart && t < w.absStart + w.duration * 1000; };
  const runs: { name: string; a: number; b: number }[] = [];
  let cur: string | null = null;
  let k = 0;
  let want: string | null = null;
  for (let t = start; t < end; t += STEP) {
    while (k < ev.length && ev[k]!.at <= t) want = ev[k++]!.name;
    let pick: string | null = want !== null && open(want, t) ? want : cur !== null && open(cur, t) ? cur : wins.find((w) => open(w.name, t))?.name ?? null;
    if (pick === null) continue;
    cur = pick;
    const last = runs.at(-1);
    if (last && last.name === pick && last.b === t) last.b = t + STEP;
    else runs.push({ name: pick, a: t, b: t + STEP });
  }
  // 짧은 조각은 앞 조각에 붙임(앞 조각의 창이 그동안 열려 있을 때). 같은 창이 이어지면 합침
  const merged: typeof runs = [];
  for (const r of runs) {
    const prev = merged.at(-1);
    if (prev && (prev.name === r.name || ((r.b - r.a) / 1000 < minSec && open(prev.name, r.b - STEP)))) { prev.b = r.b; continue; }
    merged.push({ ...r });
  }
  const out: typeof merged = [];
  for (const r of merged) { const p = out.at(-1); if (p && p.name === r.name && p.b === r.a) p.b = r.b; else out.push(r); }
  const round = (x: number) => Math.round(x * 10) / 10;
  return out.map((r) => {
    const w = wins.find((x) => x.name === r.name)!;
    return { name: r.name, from: round((r.a - w.absStart) / 1000), to: round((r.b - w.absStart) / 1000) };
  });
}

/**
 * 보일 조각(절대 ms)에서 화면에 보일 것이 없는 구간(idle, 스크립트를 기다림 등)을 뺌(2026-12-06, 3분 안 영상).
 * 쉬는 구간의 앞뒤 margin(ms)은 남겨 무엇을 기다렸는지 보이게 하고, minMs보다 짧아진 조각은 버림
 */
export function subtractIdle<T extends { a: number; b: number }>(segs: T[], idle: [number, number][], margin: number, minMs: number): T[] {
  const cuts = idle.map(([x, y]) => [x + margin, y - margin] as const).filter(([x, y]) => y > x).sort((p, q) => p[0] - q[0]);
  const out: T[] = [];
  for (const s of segs) {
    let pieces: T[] = [{ ...s }];
    for (const [x, y] of cuts) {
      pieces = pieces.flatMap((p) => (y <= p.a || x >= p.b ? [p] : [
        ...(x > p.a ? [{ ...p, b: x }] : []),
        ...(y < p.b ? [{ ...p, a: y }] : []),
      ]));
    }
    out.push(...pieces.filter((p) => p.b - p.a >= minMs));
  }
  return out;
}

/** 전체 길이(초)를 목표(초) 안에 넣는 빠르기. 목표보다 짧으면 1, 상한(max)을 넘지 않음 */
export function fitSpeed(total: number, target: number, max: number): number {
  return total <= target ? 1 : Math.min(max, total / target);
}
