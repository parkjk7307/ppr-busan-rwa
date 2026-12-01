// 화면(apps/web)의 Next.js 설정.
// - 배포용 빌드(next build)는 정적 파일로 내보낸다(output: "export", 7-1번 탭 2.2절, REQ-N-05).
// - 시험용 지갑(7-3번 탭 T-02, NEXT_PUBLIC_TEST_WALLET=1)은 next dev에서만 켤 수 있다.
//   배포용 빌드에 이 변수가 켜져 있으면 빌드를 멈춘다. 코드 쪽에서도 NODE_ENV가 production이면 꺼진다(lib/testWallet.ts).
// - next dev에서는 /api/* 를 중계 서버로 넘긴다(같은 출처라 CORS가 필요 없음). 정적 배포에서는 배포하는 쪽이 같은 일을 하거나
//   NEXT_PUBLIC_RELAY_URL에 서버 주소를 적는다.
import { PHASE_DEVELOPMENT_SERVER } from "next/constants.js";

/** @param {string} phase */
export default function config(phase) {
  const dev = phase === PHASE_DEVELOPMENT_SERVER;
  if (process.env.NEXT_PUBLIC_TEST_WALLET === "1" && !dev) {
    throw new Error(
      "시험용 지갑(NEXT_PUBLIC_TEST_WALLET=1)은 next dev에서만 켤 수 있습니다. 배포용 빌드에서는 이 환경 변수를 지우고 다시 빌드하세요.",
    );
  }
  /** @type {import("next").NextConfig} */
  const c = {
    reactStrictMode: true,
    transpilePackages: ["@ppr/core", "@ppr/judge", "@ppr/crypto"],
    // 시험·개발 도구가 dev 서버에 다른 주소(127.0.0.1 등)로 들어와도 막지 않음
    allowedDevOrigins: ["127.0.0.1", "localhost"],
    // next dev가 AGENTS.md를 만들지 않게 함 (저장소에 문서 파일을 늘리지 않음)
    agentRules: false,
  };
  if (dev) {
    const relay = (process.env.RELAY_PROXY_URL ?? "http://127.0.0.1:8787").replace(/\/$/, "");
    c.rewrites = async () => [{ source: "/api/:path*", destination: `${relay}/api/:path*` }];
  } else {
    c.output = "export";
  }
  return c;
}
