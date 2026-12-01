// 시험용 지갑(7-3번 탭 T-02)은 배포용 빌드에서 켜지지 않음
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });

describe("시험용 지갑의 켜짐 조건", () => {
  it("NODE_ENV가 production이면 NEXT_PUBLIC_TEST_WALLET=1이어도 꺼짐", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_TEST_WALLET", "1");
    const m = await import("@/lib/testWallet");
    expect(m.TEST_WALLET_ENABLED).toBe(false);
    await expect(m.testWalletFromFile(new File(["[]"], "x.json"))).rejects.toThrow();
  });
  it("개발 환경이라도 변수가 없으면 꺼짐", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("NEXT_PUBLIC_TEST_WALLET", "");
    expect((await import("@/lib/testWallet")).TEST_WALLET_ENABLED).toBe(false);
  });
  it("next.config.mjs는 배포용 빌드에서 이 변수가 켜져 있으면 멈춤", async () => {
    vi.stubEnv("NEXT_PUBLIC_TEST_WALLET", "1");
    const file = "../next.config.mjs";
    const { default: config } = (await import(/* @vite-ignore */ file)) as { default: (phase: string) => unknown };
    expect(() => config("phase-production-build")).toThrow(/next dev에서만/);
    expect(() => config("phase-development-server")).not.toThrow();
  });
});
