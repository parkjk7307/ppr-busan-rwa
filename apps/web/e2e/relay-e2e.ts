// 시연 대본 통합 시험(demo.spec.ts)이 켜고 끄는 중계 서버.
// 장면 4(7-3번 탭 4-1)는 "중계 서버를 끔"이라, 다른 작업이 함께 쓰는 서버(127.0.0.1:8787)를 끄지 않으려고 이 시험만의 서버를 따로 띄운다.
// 서버의 코드는 apps/relay/src/server.ts의 main()과 같고(같은 buildServer, 같은 환경 변수), 다른 것은 저장소 폴더 하나뿐이다:
// 함께 쓰는 서버의 데이터베이스(apps/relay/data)를 건드리지 않게 E2E_RELAY_DATA(기본 apps/web/e2e/out/relay-data)를 쓴다.
// 이 파일은 시험 도구이고 제품 코드가 아니다. 실행: tsx apps/web/e2e/relay-e2e.ts (PORT, RPC_URL 등은 server.ts와 같음)
// 서버의 요청 기록 줄(server.ts의 onResponse: 시각, 주소, 상태 코드, 지갑, 걸린 시간)은 stdout으로 나오고, demo.spec.ts가 받아 시연 영상의 중계 서버 로그 칸에 보인다.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createKeyPairSignerFromBytes, createSolanaRpc } from "@solana/kit";
import { buildServer, envConfig } from "../../relay/src/server";
import { chainReader } from "../../relay/src/assets";
import { rpcSender } from "../../relay/src/relay";

async function main() {
  const c = envConfig();
  const dataDir = process.env.E2E_RELAY_DATA ?? join(import.meta.dirname, "out", "relay-data");
  if (!existsSync(c.feePayerKeyFile)) throw new Error(`수수료용 열쇠 파일이 없습니다: ${c.feePayerKeyFile}`);
  const feePayer = await createKeyPairSignerFromBytes(Uint8Array.from(JSON.parse(readFileSync(c.feePayerKeyFile, "utf8"))));
  const rpc = createSolanaRpc(c.rpcUrl);
  const app = await buildServer({ dataDir, feePayer, registry: c.registry, reader: chainReader(rpc, c.registry), sender: rpcSender(rpc) });
  await app.listen({ port: c.port, host: c.host });
  console.log(`[relay-e2e] http://${c.host}:${c.port} 체인 ${c.rpcUrl} 저장소 ${dataDir} 수수료용 열쇠 ${feePayer.address}`);
  // 끌 때 한 줄씩 남긴다(시연 영상 장면 4의 중계 서버 로그 칸에 보임)
  const stop = (sig: string) => {
    console.log(`[relay-e2e] ${sig}을 받아 서버를 닫는 중`);
    void app.close().finally(() => { console.log("[relay-e2e] 닫음"); process.exit(0); });
  };
  process.on("SIGTERM", () => stop("SIGTERM"));
  process.on("SIGINT", () => stop("SIGINT"));
}

main().catch((e) => {
  console.error(`[relay-e2e] 시작하지 못함: ${(e as Error).message}`);
  process.exit(1);
});
