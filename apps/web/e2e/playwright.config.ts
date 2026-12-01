// 권장 화면(W7-3, W9, W13-2·3, W15, W16)의 브라우저 시험 설정. 도구는 Playwright(7-3번 탭 T-01).
// 시험용 체인, 중계 서버(PPR_TEST=1), 화면(next dev, NEXT_PUBLIC_TEST_WALLET=1)을 먼저 띄운 뒤 돌린다. 방법은 recommended.spec.ts 머리말.
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  // 시연 대본 통합 시험(demo.spec.ts)은 따로 돈다: pnpm e2e (demo.config.ts)
  testMatch: /recommended\.spec\.ts$/,
  timeout: 20 * 60_000,
  expect: { timeout: 30_000 },
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://127.0.0.1:3100",
    viewport: { width: 1280, height: 900 },
    deviceScaleFactor: 1,
    acceptDownloads: true,
    actionTimeout: 30_000,
    // 브라우저 자체의 글자(파일 칸 등)를 한국어로 (demo.config.ts와 같음)
    locale: "ko-KR",
    channel: "chromium",
    launchOptions: { args: ["--lang=ko"], env: { ...process.env, LANG: "ko_KR.UTF-8", LANGUAGE: "ko" } },
  },
});
