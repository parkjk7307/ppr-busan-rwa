// 7-1번 탭 2.1절 server.ts: 중계 서버의 입구 (7-1번 탭 8절, 14절, 5번 탭 2절).
// 서버는 편의를 위한 것이고, 서버가 주는 값 가운데 믿어야만 하는 것은 없다(5번 탭 2절).
// 서버가 갖는 열쇠는 수수료용 열쇠 하나뿐이다. 관리 열쇠는 갖지 않는다(7-1번 탭 2.2절).
//
// 환경 변수 (7-1번 탭 2.2절의 것 + 14.2절의 시험용 둘 + 정함):
//   RPC_URL             체인 접속점. 기본값은 스크립트(scripts/lib/chain.ts)와 같은 개발망
//   REGISTRY_PROGRAM_ID 등록부 프로그램 주소. 없으면 ADDRESSES_FILE의 program
//   ADDRESSES_FILE      setup:chain이 만든 주소표. 없으면 접속점이 내 컴퓨터면 addresses.localnet.json, 아니면 addresses.devnet.json (스크립트와 같음)
//   FEE_PAYER_KEY_FILE  수수료용 열쇠 파일. 없으면 keys/fee-payer.json
//   PPR_TEST=1, PPR_TEST_NOW_OFFSET_SEC  시험용 시계와 POST /api/test/cleanup (14.2절)
//   PORT, HOST          듣는 자리. 기본 8787, 127.0.0.1 (문서에 없어 정함)
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import Fastify, { type FastifyError, type FastifyInstance } from "fastify";
import { createKeyPairSignerFromBytes, createSolanaRpc, type Address, type KeyPairSigner } from "@solana/kit";
import { ApiError } from "./errors";
import { openDb, type Db } from "./db";
import { createAuth, registerAuthRoutes, requestWallet, type Auth } from "./auth";
import { RateLimiter, registerRelayRoutes, rpcSender, type Sender } from "./relay";
import { chainReader, registerAssetRoutes, type AssetReader } from "./assets";
import { registerIssuerRoutes } from "./issuers";
import { registerRequestRoutes } from "./requests";
import { registerHandoffRoutes } from "./handoffs";
import { registerIntroRoutes } from "./intros";
import { registerCleanupRoutes, startCleanup } from "./cleanup";

export const ROOT = join(import.meta.dirname, "..", "..", "..");
/** 서버의 저장소: 데이터베이스 파일, 전달함의 암호문(handoffs/), 요청 기록(requests.log). 원본과 증빙 묶음은 두지 않음 */
export const DEFAULT_DATA_DIR = join(import.meta.dirname, "..", "data");
export const DEFAULT_PORT = 8787;

export interface ServerOptions {
  dataDir: string;
  feePayer: KeyPairSigner;
  registry: Address;
  reader: AssetReader;
  sender: Sender;
  /** 켜질 때 한 번 + 한 시간마다 지우기 (기본 true) */
  cleanupTimer?: boolean;
  /** 요청 기록을 화면(표준 출력)에도 찍을지 (기본 true). 파일(requests.log)에는 늘 남김 */
  logToStdout?: boolean;
}

export interface Ctx {
  db: Db;
  dataDir: string;
  auth: Auth;
  reader: AssetReader;
  sender: Sender;
  feePayer: KeyPairSigner;
  registry: Address;
  limiter: RateLimiter;
}

export type RelayServer = FastifyInstance & { ctx: Ctx };

/** 요청 주소에서 물음표 앞까지만 (요청 기록과 오류 처리에 씀) */
export const pathOnly = (url: string): string => url.split("?", 1)[0];

export async function buildServer(opts: ServerOptions): Promise<RelayServer> {
  mkdirSync(opts.dataDir, { recursive: true });
  const db = openDb(join(opts.dataDir, "relay.db"));
  const ctx: Ctx = {
    db, dataDir: opts.dataDir, auth: createAuth(db), reader: opts.reader, sender: opts.sender,
    feePayer: opts.feePayer, registry: opts.registry, limiter: new RateLimiter(),
  };
  // Fastify의 기본 기록은 끈다. 요청 기록은 아래에서 직접 남긴다
  const app = Fastify({ logger: false });
  app.decorate("ctx", ctx);

  // 본문이 비어 있는 JSON(예: API-11)도 받음
  app.removeContentTypeParser("application/json");
  app.addContentTypeParser("application/json", { parseAs: "string" }, (_req, body, done) => {
    const s = String(body);
    if (s.trim() === "") return done(null, {});
    try {
      done(null, JSON.parse(s));
    } catch {
      done(new ApiError(400, "BAD_REQUEST", "본문이 JSON이 아닙니다.") as unknown as FastifyError, undefined);
    }
  });

  // 화면은 정적 파일로 따로 배포되므로(REQ-N-05) 다른 출처의 요청을 받는다. 쿠키는 쓰지 않고 표는 Authorization 헤더로만 오감
  app.addHook("onRequest", async (_req, reply) => {
    reply.header("access-control-allow-origin", "*");
    reply.header("access-control-allow-headers", "content-type, authorization");
    reply.header("access-control-allow-methods", "GET, POST, PUT, OPTIONS");
    reply.header("access-control-max-age", "600");
  });
  app.options("/*", async (_req, reply) => reply.code(204).send());

  // 요청 기록(14.2절): 주소, 상태 코드, 지갑, 걸린 시간만. 본문과 contact, memo, intro는 남기지 않는다.
  // 주소는 물음표 앞까지만 남긴다. 조건(예: API-02의 idHash, type)은 어느 증권사가 어느 자산을 찾는지를 드러내기 때문이다(1번 탭 4절)
  const logFile = join(opts.dataDir, "requests.log");
  app.addHook("onResponse", async (req, reply) => {
    const line = `${new Date().toISOString()} ${req.method} ${pathOnly(req.url)} ${reply.statusCode} ${requestWallet.get(req) ?? "-"} ${Math.round(reply.elapsedTime)}ms`;
    try { appendFileSync(logFile, line + "\n"); } catch { /* 기록 실패로 요청을 막지 않음 */ }
    if (opts.logToStdout !== false) console.log(line);
  });

  // 오류는 {"code", "message"} (5번 탭 2.1절)
  app.setErrorHandler((err: FastifyError | ApiError, req, reply) => {
    if (err instanceof ApiError) return reply.code(err.status).send({ code: err.code, message: err.message, ...err.extra });
    const fe = err as FastifyError;
    if (fe.code === "FST_ERR_CTP_BODY_TOO_LARGE") {
      // 전달함(API-04)이면 20MB 한도 문구. 다른 주소는 거부된 것 → 이유 → 할 일 순서의 일반 문구 (CLAUDE.md 6절)
      const message = pathOnly(req.url).startsWith("/api/handoffs/")
        ? "본문이 너무 큽니다. 전달함에는 20MB까지 올릴 수 있습니다. 원본은 직접 건네세요."
        : "요청을 받지 않았습니다. 본문이 이 주소가 받는 크기보다 너무 큽니다. 본문을 줄여 다시 보내세요.";
      return reply.code(413).send({ code: "TOO_LARGE", message });
    }
    if (fe.statusCode && fe.statusCode >= 400 && fe.statusCode < 500) {
      const code = req.url.startsWith("/api/relay") ? "BAD_TX" : "BAD_REQUEST";
      return reply.code(400).send({ code, message: fe.message });
    }
    console.error(`[relay] ${req.method} ${pathOnly(req.url)}: ${fe.message}`);
    return reply.code(500).send({ code: "INTERNAL", message: `서버 안에서 오류가 났습니다: ${fe.message}` });
  });
  app.setNotFoundHandler((_req, reply) => reply.code(404).send({ code: "NOT_FOUND", message: "없는 주소입니다." }));

  registerAuthRoutes(app, ctx.auth);
  registerRelayRoutes(app, ctx);
  registerAssetRoutes(app, ctx);
  registerIssuerRoutes(app, ctx);
  registerRequestRoutes(app, ctx);
  registerHandoffRoutes(app, ctx);
  registerIntroRoutes(app, ctx);
  registerCleanupRoutes(app, ctx);

  if (opts.cleanupTimer !== false) startCleanup(app, db, opts.dataDir);
  app.addHook("onClose", async () => db.close());
  await app.ready();
  return app as unknown as RelayServer;
}

const isLocalUrl = (url: string) => /\/\/(127\.0\.0\.1|localhost|0\.0\.0\.0)(:|\/|$)/.test(url);
const fromRoot = (f: string) => (isAbsolute(f) ? f : join(ROOT, f));

/** 환경 변수에서 설정을 읽음 (위의 머리말) */
export function envConfig(env: NodeJS.ProcessEnv = process.env) {
  const rpcUrl = env.RPC_URL ?? "https://api.devnet.solana.com";
  const addressesFile = fromRoot(env.ADDRESSES_FILE ?? (isLocalUrl(rpcUrl) ? "addresses.localnet.json" : "addresses.devnet.json"));
  let registry = env.REGISTRY_PROGRAM_ID as Address | undefined;
  if (!registry) {
    if (!existsSync(addressesFile)) throw new Error(`REGISTRY_PROGRAM_ID가 없고 주소표도 없습니다: ${addressesFile}. pnpm setup:chain을 먼저 실행하세요.`);
    registry = JSON.parse(readFileSync(addressesFile, "utf8")).program as Address;
  }
  return {
    rpcUrl, registry, addressesFile,
    feePayerKeyFile: fromRoot(env.FEE_PAYER_KEY_FILE ?? "keys/fee-payer.json"),
    port: Number(env.PORT ?? DEFAULT_PORT),
    host: env.HOST ?? "127.0.0.1",
  };
}

async function main() {
  const c = envConfig();
  if (!existsSync(c.feePayerKeyFile)) throw new Error(`수수료용 열쇠 파일이 없습니다: ${c.feePayerKeyFile}. pnpm keys:init을 먼저 실행하세요.`);
  const feePayer = await createKeyPairSignerFromBytes(Uint8Array.from(JSON.parse(readFileSync(c.feePayerKeyFile, "utf8"))));
  const rpc = createSolanaRpc(c.rpcUrl);
  const app = await buildServer({
    dataDir: DEFAULT_DATA_DIR, feePayer, registry: c.registry, reader: chainReader(rpc, c.registry), sender: rpcSender(rpc),
  });
  await app.listen({ port: c.port, host: c.host });
  console.log(`[relay] http://${c.host}:${c.port} 체인 ${c.rpcUrl} 등록부 ${c.registry} 수수료용 열쇠 ${feePayer.address}` +
    (process.env.PPR_TEST === "1" ? " (PPR_TEST=1: 시험용 시계와 /api/test/cleanup 켜짐)" : ""));
}

if (process.argv[1] && import.meta.filename === process.argv[1]) {
  main().catch((e) => {
    console.error(`[relay] 시작하지 못함: ${(e as Error).message}`);
    process.exit(1);
  });
}
