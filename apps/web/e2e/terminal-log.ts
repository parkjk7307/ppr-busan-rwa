// 시연 영상(W11-1)의 터미널 칸에 쓰는 장면별 기록. demo.spec.ts가 쓰고 make-video.mjs가 읽는다.
//
// 무엇을 적나 (모두 시험이 실제로 한 일과 실제로 받은 출력만. 손으로 쓴 터미널 줄은 없음):
//  - cmd   : 시험이 실행한 명령. argv, 작업 폴더, 시험이 더한 환경 변수(그 이름과 값만. 다른 환경 변수는 적지 않음)
//  - out   : 그 명령의 stdout/stderr 한 줄 (받은 글자 그대로)
//  - exit  : 그 명령이 끝난 때의 종료 코드나 신호, 걸린 시간 (시험 도구가 적는 끝남 표시)
//  - signal: 시험 도구가 프로세스에 보낸 신호 (장면 4의 "중계 서버를 끔"은 명령이 아니라 SIGTERM이라 따로 적음)
//  - relay : 이 시험만의 중계 서버(relay-e2e.ts, 포트 8791)의 stdout/stderr 한 줄 (요청 기록 등, 받은 글자 그대로)
//  - step  : 시험 자막(장면의 단계 설명). 예전에는 화면 위의 "[시험 자막]" 띠였고, 지금은 영상의 단계 칸에만 보인다.
//            say는 그 단계에서 발표자가 말할 줄(narration.ts). 영상에는 그리지 않고 시연 대본 시간표(산출물/시연-대본-시간표.md)에만 쓴다
//  - focus : 결정적 순간. 그 창에서 확대할 영역(시험이 locator.boundingBox()로 잰 화면 좌표, px)과 큰 자막(발표 자료 초안 B.3·B.3-1의 주장 문장),
//            확대가 이어지는 길이(ms), note(확대 영역 밖에 있어 덧그릴 화면의 안내 문장, 글자는 화면 그대로). make-video.mjs가 이 값대로 브라우저 영상을 확대하고 자막과 모의 띠를 덧그린다(제품 화면에는 넣지 않음)
//  - server: 이 시험의 중계 서버가 꺼짐(off)·다시 켜짐(on). make-video.mjs가 꺼진 동안 중계 서버 로그 칸을 붉게 하고 "중계 서버 꺼짐"을 크게 보인다
// 시각 t는 그 장면의 첫 브라우저 창 영상이 시작한 때부터의 초(소수 셋째 자리). 창이 둘인 장면 5는 창마다 시작 시각(start)을 따로 적는다.
// 저장: 장면이 통과하면 산출물/시연-영상/<장면 파일 이름>.터미널.json, 실패하면 apps/web/e2e/out/video-failed/에.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export type TermEvent = { t: number } & (
  | { kind: "cmd"; id: number; argv: string[]; cwd: string; env: Record<string, string>; display: string; background?: boolean }
  | { kind: "out"; id: number; stream: "stdout" | "stderr"; text: string }
  | { kind: "exit"; id: number; display: string; code: number | null; signal: string | null; seconds: number }
  | { kind: "signal"; pid: number; signal: string; target: string }
  | { kind: "relay"; stream: "stdout" | "stderr"; text: string }
  | { kind: "step"; window: string; title: string; lines: string[]; say?: { text: string; from: string } }
  | { kind: "focus"; window: string; box: { x: number; y: number; w: number; h: number }; text: string; from: string; ms: number; note?: string }
  | { kind: "server"; state: "off" | "on" }
);

export type SceneFile = {
  scene: string;
  startedAt: string;
  duration: number;
  passed: boolean;
  /** 찍은 빠르기: human = 사람 속도 녹화 모드(E2E_HUMAN=1, pnpm demo:video), fast = 보통의 pnpm e2e */
  mode: "human" | "fast";
  windows: { label: string; video: string; start: number }[];
  events: TermEvent[];
};

const r3 = (ms: number) => Math.round(ms) / 1000;

class SceneLog {
  private name = "";
  private t0 = 0;
  private startedAt = "";
  private active = false;
  private nextId = 1;
  private windows: SceneFile["windows"] = [];
  private events: TermEvent[] = [];

  /** 장면을 시작 (아직 시각 0은 정하지 않음. 첫 창이 열릴 때 정함) */
  begin(name: string) {
    this.name = name;
    this.t0 = 0;
    this.active = true;
    this.windows = [];
    this.events = [];
  }

  /** 브라우저 창 하나의 영상이 시작함 (ctx.newPage()가 돌아온 직후에 부름) */
  window(label: string, video: string) {
    if (!this.active) return;
    const now = Date.now();
    if (!this.t0) { this.t0 = now; this.startedAt = new Date(now).toISOString(); }
    this.windows.push({ label, video, start: r3(now - this.t0) });
  }

  private add(e: TermEvent) {
    if (this.active && this.t0) this.events.push(e);
  }
  private now() { return this.t0 ? r3(Date.now() - this.t0) : 0; }

  /** 시험이 명령을 실행함. 돌려준 번호로 출력과 끝남을 묶음 */
  command(argv: string[], cwd: string, env: Record<string, string>, display: string, background = false): number {
    const id = this.nextId++;
    this.add({ t: this.now(), kind: "cmd", id, argv, cwd, env, display, ...(background ? { background } : {}) });
    return id;
  }
  /** 명령의 출력을 줄로 나눠 적는 받개. 덜 끝난 줄은 flush()에서 */
  lines(id: number, stream: "stdout" | "stderr") {
    return splitter((text) => this.add({ t: this.now(), kind: "out", id, stream, text }));
  }
  exit(id: number, display: string, code: number | null, signal: string | null, startedMs: number) {
    this.add({ t: this.now(), kind: "exit", id, display, code, signal, seconds: r3(Date.now() - startedMs) });
  }
  signal(pid: number, signal: string, target: string) {
    this.add({ t: this.now(), kind: "signal", pid, signal, target });
  }
  relayLines(stream: "stdout" | "stderr") {
    return splitter((text) => this.add({ t: this.now(), kind: "relay", stream, text }));
  }
  step(window: string, title: string, lines: string[], say?: { text: string; from: string }) {
    this.add({ t: this.now(), kind: "step", window, title, lines, ...(say ? { say } : {}) });
  }

  focus(window: string, box: { x: number; y: number; w: number; h: number }, text: string, from: string, ms: number, note?: string) {
    this.add({ t: this.now(), kind: "focus", window, box, text, from, ms, ...(note ? { note } : {}) });
  }
  server(state: "off" | "on") {
    this.add({ t: this.now(), kind: "server", state });
  }

  /** 장면을 끝내고 JSON으로 저장 (창을 모두 닫은 뒤 부름) */
  save(dir: string, passed: boolean) {
    if (!this.active) return;
    this.active = false;
    if (!this.t0) return;
    const file: SceneFile = {
      scene: this.name, startedAt: this.startedAt, duration: this.now(), passed,
      mode: process.env.E2E_HUMAN === "1" ? "human" : "fast", windows: this.windows, events: this.events,
    };
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${this.name}.터미널.json`), JSON.stringify(file, null, 1) + "\n");
  }
}

/** 받은 글자 조각을 줄로 나눔. 줄의 시각은 그 줄의 끝(줄바꿈)을 받은 때 */
function splitter(onLine: (text: string) => void) {
  let buf = "";
  return {
    push(chunk: string) {
      buf += chunk;
      let i: number;
      while ((i = buf.indexOf("\n")) >= 0) {
        onLine(buf.slice(0, i).replace(/\r$/, ""));
        buf = buf.slice(i + 1);
      }
    },
    flush() {
      if (buf) onLine(buf);
      buf = "";
    },
  };
}

export const scene = new SceneLog();
