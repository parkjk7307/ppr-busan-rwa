/**
 * 화면 시험(7-3번 T-01, P3-19). `pnpm e2e`(scripts/e2e.sh)가 체인·자료·웹(3000)을 띄운 뒤 부른다.
 * - 한 번에 하나씩 돈다(PF-7): 체인과 중계 서버의 상태를 시험이 이어서 쓰기 때문.
 * - 파일 순서는 demo.spec.ts → screens.spec.ts로 고정. Playwright는 한 프로젝트 안의 파일을 경로 순으로 돌리고(작업자 1),
 *   두 이름이 그 순서다. perf.spec.ts는 `pnpm e2e:perf`에서만 돌므로 여기에 넣지 않는다.
 * - 중계 서버는 global-setup이 켜고 global-teardown이 끈다.
 * - 디자인 스크린샷 모드(PPR_E2E_SHOTS=1, `pnpm design:shots`, D 단계 DR-26): shots.spec.ts만. `pnpm e2e`에는 들지 않음.
 * - 시연 영상 녹화 모드(PPR_E2E_VIDEO=1, `pnpm demo:video`, D-109): demo.spec.ts만, 창 1280×800 녹화, 사람 속도(e2e/helpers/human.ts),
 *   붙임 파일 목록을 test-results/demo-video.json에 남김. 이 값이 없으면 아래 설정은 전과 같음.
 */
import { defineConfig, devices } from '@playwright/test';

export const E2E_FILES = ['demo.spec.ts', 'holder.spec.ts', 'receive.spec.ts', 'screens.spec.ts'] as const;
const VIDEO = process.env.PPR_E2E_VIDEO === '1';
/** 디자인 스크린샷(pnpm design:shots, D 단계 DR-26): shots.spec.ts만 */
const SHOTS = process.env.PPR_E2E_SHOTS === '1';
const VIDEO_SIZE = { width: 1280, height: 800 };
export const DEMO_VIDEO_REPORT = 'test-results/demo-video.json';

export default defineConfig({
  testDir: './e2e',
  // perf.spec.ts는 pnpm e2e:perf(PPR_E2E_PERF=1)에서만 대상(P3-19)
  testMatch: process.env.PPR_E2E_PERF === '1' ? ['perf.spec.ts'] : VIDEO ? ['demo.spec.ts'] : SHOTS ? ['shots.spec.ts'] : [...E2E_FILES],
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: VIDEO ? [['list'], ['json', { outputFile: DEMO_VIDEO_REPORT }]] : [['list']],
  globalSetup: './e2e/global-setup.ts',
  globalTeardown: './e2e/global-teardown.ts',
  use: {
    baseURL: 'http://localhost:3000',
    locale: 'ko-KR',
    timezoneId: 'Asia/Seoul',
    trace: 'retain-on-failure',
  },
  projects: [{
    name: 'chromium',
    use: {
      ...devices['Desktop Chrome'],
      // 영상 모드의 속도는 e2e/helpers/human.ts가 맡음(커서 이동·한 글자씩 입력·멈춤). slowMo를 두면 커서 한 걸음마다 늦어짐
      ...(VIDEO ? { viewport: VIDEO_SIZE, video: { mode: 'on' as const, size: VIDEO_SIZE } } : {}),
    },
  }],
});
