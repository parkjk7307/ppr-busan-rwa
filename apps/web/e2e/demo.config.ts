// 시연 대본 통합 시험(7-3번 탭)의 설정. 명령은 저장소 맨 위에서 `pnpm e2e` (T-01).
// - 화면: 이 설정이 next dev를 따로 띄운다(포트 3200, 시험용 지갑 NEXT_PUBLIC_TEST_WALLET=1, D-45). /api는 이 시험만의 중계 서버로 넘긴다.
// - 중계 서버: demo.spec.ts가 relay-e2e.ts를 직접 켜고 끈다(장면 4의 "서버를 끔"). 함께 쓰는 서버(8787)는 건드리지 않는다.
// - 체인: 함께 쓰는 시험용 체인(127.0.0.1:8899)과 그 위의 seed 자료를 쓴다. 체인을 끄거나 다시 띄우지 않는다.
// - 영상(W11-1): 장면마다 브라우저 창(context)을 새로 만들어 recordVideo로 찍고 산출물/시연-영상/에 장면 번호로 저장한다(demo.spec.ts).
//   글자가 투영기에서 읽히도록 창 크기는 1280×720이다(이 크기 그대로 찍음). 장면 기록(<장면>.터미널.json, terminal-log.ts)도 같은 곳에 저장하고,
//   시험이 모두 통과하면 make-video.mjs가 둘을 합쳐 터미널 칸이 붙은 1920×1080 영상을 만든다.
// - 사람 속도 녹화 모드(E2E_HUMAN=1, 저장소 맨 위에서 `pnpm demo:video`, human.ts): 발표 영상용. 확인은 같고 보이는 모습과 빠르기만 바뀐다.
//   빠르기는 human.ts가 직접 정하므로 slowMo를 0으로 두고(예전 120ms가 마우스 한 걸음마다 붙으면 너무 느려짐), 시험 하나의 제한 시간을 40분으로 늘린다.
import { join } from "node:path";
import { defineConfig } from "@playwright/test";

const ROOT = join(import.meta.dirname, "..", "..", "..");
const WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 3200);
const RELAY_PORT = Number(process.env.E2E_DEMO_RELAY_PORT ?? 8791);
const RPC = process.env.E2E_RPC_URL ?? "http://127.0.0.1:8899";
/** 서버 수수료 공개키 (keys/fee-payer.json). 화면의 빌드 설정값(D-46) */
const HUMAN = process.env.E2E_HUMAN === "1";
const FEE_PAYER = process.env.NEXT_PUBLIC_RELAY_FEE_PAYER ?? "Hghcts15Zr4T4TTXqdPqiUNyDeNuZhyE6ytqQd9cBP4x";

// 시험 쪽(helpers.ts, demo.spec.ts)이 읽는 값. 일꾼 프로세스는 이 환경을 물려받는다.
process.env.E2E_RELAY_URL = `http://127.0.0.1:${RELAY_PORT}`;
process.env.E2E_DEMO_RELAY_PORT = String(RELAY_PORT);
process.env.E2E_RPC_URL = RPC;
process.env.E2E_ROOT = ROOT;

export default defineConfig({
  testDir: ".",
  testMatch: /demo\.spec\.ts$/,
  outputDir: join(import.meta.dirname, "out", "test-results"),
  timeout: (HUMAN ? 40 : 15) * 60_000,
  expect: { timeout: 45_000 },
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: `http://127.0.0.1:${WEB_PORT}`,
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 1,
    acceptDownloads: true,
    actionTimeout: 45_000,
    locale: "ko-KR",
    timezoneId: "Asia/Seoul",
    // 파일 칸 등 브라우저 자체의 글자를 한국어로(파일 선택 / 선택된 파일 없음): headless shell에는 한국어 자원이 없어
    // 전체 Chromium(channel "chromium")을 쓰고 언어를 한국어로 띄움. locale만으로는 바뀌지 않음(2026-12-01 확인)
    channel: "chromium",
    launchOptions: { slowMo: Number(process.env.E2E_SLOWMO ?? (HUMAN ? 0 : 120)), args: ["--lang=ko"], env: { ...process.env, LANG: "ko_KR.UTF-8", LANGUAGE: "ko" } },
  },
  webServer: {
    command: `pnpm exec next dev -p ${WEB_PORT} -H 127.0.0.1`,
    cwd: join(import.meta.dirname, ".."),
    url: `http://127.0.0.1:${WEB_PORT}/`,
    timeout: 180_000,
    reuseExistingServer: false,
    stdout: "ignore",
    stderr: "pipe",
    env: {
      NEXT_PUBLIC_RPC_URL: RPC,
      NEXT_PUBLIC_RELAY_FEE_PAYER: FEE_PAYER,
      NEXT_PUBLIC_TEST_WALLET: "1",
      RELAY_PROXY_URL: `http://127.0.0.1:${RELAY_PORT}`,
      NEXT_TELEMETRY_DISABLED: "1",
    },
  },
});
