import { defineConfig } from "vitest/config";
// 체인 통합 시험 (anchor test가 부름). 한 체인을 함께 쓰므로 파일을 차례로 돌림
export default defineConfig({
  test: {
    include: ["tests/registry.sizes.ts", "tests/issuer.ts", "tests/asset.ts", "tests/record.ts", "tests/duplicate.ts"],
    fileParallelism: false,
    testTimeout: 120_000,
    hookTimeout: 120_000,
  },
});
