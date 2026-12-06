/**
 * 시연 영상 녹화 모드의 자막(사용자 결정 2026-12-03, DECISIONS.md D-109, W11 일부). `pnpm demo:video`가 PPR_E2E_VIDEO=1로 켬.
 * - PPR_E2E_VIDEO=1이 아니면 모든 함수가 아무것도 하지 않음: 보통의 `pnpm e2e`는 전과 같음.
 * - 자막은 화면 위쪽의 작은 띠(아래쪽 모의 띠를 가리지 않음). 닫힌 shadow root 안에 두어 body 글자(innerText)·getByText에 섞이지 않고,
 *   pointer-events: none이라 누르는 요소를 가리지 않음. 앱 코드에는 넣지 않고 시험이 페이지에 끼워 넣음.
 *   색·글꼴은 앱 토큰(var(--ink) 등, shadow root 안으로 이어짐)만 씀. 노란 글씨·hex 없음(unslop B-1, D Task 9)
 * - 자막 글은 e2e에서만 쓰므로 COPY에 두지 않지만, 화면 글자와 같은 규칙(쉬운 말, 쓰지 않는 말 없음)을 따름(test/caption.test.ts).
 * - 장면 이름은 7번 B.3, 단계 글은 7-3번 3절을 쉬운 말로 옮김. 장면 2의 다른 보유자 열쇠는 ADR-0001대로 거부됨(옛 docs의 "규칙 밖으로 보임"이 아님).
 * - 2판(2판 M3, D-M3-3): 기간 대신 문서·차례(ADR-0006), 화면은 둘러보기·자산 상세·문서 올리기·받은 꾸러미·공개 대조(ADR-0008)
 */
import type { BrowserContextOptions, Page, TestInfo } from '@playwright/test';
import { nameOf, readMs } from './human';
import { recordCard, recordFocus } from './timeline';
export const VIDEO_SIZE = { width: 1280, height: 800 } as const;
/** 장면 끝에 멈춰 두는 시간(영상에서만). 자막을 읽는 시간은 글 길이에 따름(human.ts readMs, 2026-12-06 사람 속도) */
const END_HOLD_MS = 1_500;
/** 장면이 시작된 때(장면마다 첫 자막)를 이미 남긴 장면 */
const started = new Set<number>();

export { videoMode } from './mode';
import { videoMode } from './mode';

// 2판(2판 M3, D-M3-3): 장면은 문서 모델(ADR-0006)과 소싱 마켓 화면(ADR-0008)에 맞춤. 자막 말 자체는 사람이 정함(DECISIONS "사람이 정해야 함 — 자막 말")
export const SCENES = {
  1: '장면 1 · 문서가 쌓인다',
  2: '장면 2 · 올린 차례는 덮어쓸 수 없다',
  3: '장면 3 · 올린 원본은 고칠 수 없다',
  4: '장면 4 · 저희를 믿지 않아도 된다',
  5: '장면 5 · 찾아서 연락한다',
} as const;
export type SceneNo = keyof typeof SCENES;

export const CAPTIONS = {
  '1-1': '증권사가 둘러보기에서 자산 종류로 거르고, 모의 위스키 원액 자산을 엽니다',
  '1-2': '자산 상세: 문서 종류마다 올린 건수를 더하면 공개 장부의 기록 줄 수와 같습니다',
  '1-3': '고객사의 자동 올리기 프로그램이 이번 달 점검·보관 보고서를 올립니다',
  '1-3b': '다시 열면 점검·보관 보고서가 1건 늘었습니다',
  '1-4': '고객사가 문서 올리기에서 문서 종류를 고르고 파일을 넣습니다. 파일은 서버로 가지 않고, 대조 코드가 든 증빙 꾸러미를 먼저 저장합니다',
  '1-5': '남길 내용을 확인하고 서명합니다: 서명을 기다려요 → 보냈어요 → 확정됐어요',
  '1-5b': '올렸어요. 지문, 기록번호, 한국 시각이 보입니다',
  '1-6': '증권사 화면으로 돌아가면 문서가 1건 더 늘었습니다',
  '2-1': '같은 문서를 다시 올리려 하면 다음 차례로만 올라갑니다. 이미 올린 차례는 덮어쓸 수 없습니다',
  '2-script': '화면에서는 할 수 없는 세 가지를 스크립트로 시도합니다(화면 밖에서 진행)',
  '2-2': '이미 올린 차례에 다른 파일로 다시 올리기 → 거부됨. 그 기록의 지문은 처음 값 그대로입니다',
  '2-3': '등록되지 않은 열쇠로 올리기 → 거부됨. 문서 건수는 그대로입니다',
  '2-4': '다른 고객사의 열쇠로 이 자산에 올리기 → 공개 장부가 거부함. 문서 기록이 새로 생기지 않습니다',
  '5-0': '고객사 창: 받은 연락 요청 목록을 열어 둡니다',
  '5-1': '증권사 창: 같은 자산을 열면 "이 고객사에 연락해 볼까요?" 칸에 연락 요청 단추가 보입니다',
  '5-2': '원본 받기를 켜고 연락 요청을 보냅니다. 내 소싱의 연락 중에 "보냈어요"로 보입니다',
  '5-3': '고객사 창: 받은 연락 요청에 증권사의 회사 이름이 보입니다',
  '5-4': '고객사가 연락 방법을 적어 수락하고, 저장해 둔 증빙 꾸러미를 잠가서 보냅니다',
  '5-5': '증권사 창: 연락 방법이 글자 그대로 보이고, 받은 꾸러미를 열자마자 맞춰 봅니다',
  '5-6': '(화면 밖) 요청과 관계없는 다른 증권사로는 이 요청과 연락 방법을 볼 수 없습니다',
  '5-7': '(화면 밖) 서버 저장소를 검사합니다: 원본 파일 내용과 파일 이름, 대조 코드가 서버에 없습니다',
  '3-0': '누구나 쓰는 공개 대조를 로그인 없이 엽니다',
  '3-1': '받은 증빙 꾸러미를 넣으면 ＝ 모두 같아요. 기록 당시의 그 파일이라는 뜻이지, 내용이 사실이라는 뜻은 아닙니다',
  '3-2': '꾸러미 안 파일의 한 글자를 바꿔 넣으면 ≠ 달라요',
  '3-3': '원본은 그대로 두고 대조 코드만 다르게 넣으면 같은 기록을 찾지 못합니다',
  '4-1': '자산 상세를 연 채로 이 서비스의 서버를 끕니다',
  '4-2': '다시 열어도 이 컴퓨터가 공개 장부를 직접 읽어 같은 문서 기록을 보여 줍니다',
  '4-3': '서버 없이 공개 대조에 꾸러미를 넣어도 ＝ 모두 같아요',
  '4-5': '(화면 밖) 서버를 다시 켜고 공개 장부 전체를 검사합니다: 회사 이름·식별값·금액이 하나도 없습니다',
} as const;
export type CaptionKey = keyof typeof CAPTIONS;

export const captionText = (scene: SceneNo, key: CaptionKey): string => `${SCENES[scene]} — ${CAPTIONS[key]}`;

/** 페이지 안에서 도는 함수: 위쪽 자막 띠를 만들거나 글을 바꿈 */
function paint(arg: { title: string; step: string }): void {
  const w = window as unknown as { __pprCaption?: { title: HTMLElement; step: HTMLElement } };
  const apply = () => {
    if (!w.__pprCaption) {
      const host = document.createElement('div');
      host.setAttribute('aria-hidden', 'true');
      host.style.cssText = 'position:fixed;top:8px;left:50%;transform:translateX(-50%);z-index:2147483000;pointer-events:none;width:min(1100px,calc(100vw - 32px));';
      const root = host.attachShadow({ mode: 'closed' });
      const box = document.createElement('div');
      box.style.cssText = 'pointer-events:none;background:color-mix(in srgb,var(--ink) 92%,transparent);color:var(--surface);border-radius:var(--r-s);padding:8px 14px;font:500 15px/1.45 var(--font-sans);box-shadow:var(--layer-shadow);';
      const title = document.createElement('div');
      title.style.cssText = 'font-weight:700;font-size:13px;color:var(--accent-soft);letter-spacing:.01em;';
      const step = document.createElement('div');
      box.append(title, step);
      root.append(box);
      document.body.append(host);
      w.__pprCaption = { title, step };
    }
    w.__pprCaption.title.textContent = arg.title;
    w.__pprCaption.step.textContent = arg.step;
  };
  if (document.body) apply();
  else document.addEventListener('DOMContentLoaded', apply, { once: true });
}

/**
 * 자막을 띄움(지금 문서와, 뒤에 여는 문서 모두. 뒤에 더한 초기 스크립트가 나중에 돌아 마지막 자막이 남음).
 * still을 주면 그 순간을 PNG로 찍어 `still:<이름>`으로 붙임(pnpm demo:video가 출력 폴더로 옮김)
 */
export async function caption(page: Page, scene: SceneNo, key: CaptionKey, opts: { still?: TestInfo } = {}): Promise<void> {
  if (!videoMode()) return;
  recordFocus(nameOf(page));
  if (!started.has(scene)) {
    started.add(scene);
    recordCard(); // 장면이 시작된 때: 영상은 여기부터(앞의 가입 준비는 자름)
  }
  const arg = { title: SCENES[scene], step: CAPTIONS[key] };
  await page.addInitScript(paint, arg);
  await page.evaluate(paint, arg).catch(() => undefined); // 문서가 바뀌는 중이면 초기 스크립트가 맡음
  await page.waitForTimeout(readMs(CAPTIONS[key]));
  if (opts.still) await still(page, opts.still, key);
}

/** 지금 화면을 PNG로 찍어 붙임(영상 모드에서만) */
export async function still(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  if (!videoMode()) return;
  const path = testInfo.outputPath(`still-${name}.png`);
  await page.screenshot({ path });
  testInfo.attachments.push({ name: `still:${name}`, path, contentType: 'image/png' });
}

/** 장면 끝에서 마지막 화면을 잠깐 멈춰 둠(영상 모드에서만) */
export async function endScene(page: Page): Promise<void> {
  if (videoMode()) await page.waitForTimeout(END_HOLD_MS);
}

/** 시험이 직접 만드는 창(browser.newContext)의 설정. 영상 모드면 그 창도 녹화함(page 고정물의 창은 playwright.config가 녹화) */
export function videoContextOptions(testInfo: Pick<TestInfo, 'outputPath'>): BrowserContextOptions {
  if (!videoMode()) return {};
  return { viewport: { ...VIDEO_SIZE }, recordVideo: { dir: testInfo.outputPath('raw-video'), size: { ...VIDEO_SIZE } } };
}

/** 창을 닫은 뒤 그 창의 영상을 `video:<창 이름>`으로 붙임(영상 모드에서만) */
export async function saveWindowVideo(page: Page, testInfo: TestInfo, windowName: string): Promise<void> {
  const v = videoMode() ? page.video() : null;
  if (!v) return;
  const path = testInfo.outputPath(`video-${windowName}.webm`);
  await v.saveAs(path);
  testInfo.attachments.push({ name: `video:${windowName}`, path, contentType: 'video/webm' });
}
