import { defineConfig } from "vitest/config";
// TC-N-03 속도 재기 (pnpm test:speed). 기록 500건을 올리고 기다리느라 길어서 체인 통합 시험(vitest.config.ts)과 나눔
export default defineConfig({
  test: {
    include: ["tests/speed.ts"],
    // 잰 시간을 출력에 남김 (시험-결과.md에 옮겨 적음)
    silent: false,
    testTimeout: 900_000,
    hookTimeout: 120_000,
  },
});
