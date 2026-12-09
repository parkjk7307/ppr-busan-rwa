import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import type { Address, KeyPairSigner } from '@solana/kit';
import type { WaitOpts } from '@ppr/chain';
import type { Db } from './db';
import type { Clock } from './clock';
import { HttpError, registerAuth } from './auth';
import { AssetCache, registerAssets } from './assets';
import { snapshotRpc } from './snapshot-rpc';
import { chainConfigReader } from './chain-config';
import { registerIssuers } from './issuers';
import { registerAccounts } from './accounts';
import { registerSourcing } from './sourcing';
import type { MailSender } from './mail';
import { registerContactRequests } from './requests';
import { readAssetHolder, registerIntros } from './intros';
import { registerDocLabels } from './doc-labels';
import type { HolderLimits } from './limits';
import { REQUEST_TIMEOUT_MS, registerHandoffs, WRAPPED_KEY_HEADER } from './handoffs';
import { runAllCleanup } from './cleanup';
import { REGISTRY_PROGRAM_ADDRESS, fetchMaybeIssuerV2, issuer2Pda } from '@ppr/registry-client';
import { redactText } from './config';
import { RelayError, registerRelay, type InspectLimits, type RateLimits, type RegistryKind, type RelayRpc } from './relay';

export interface ServerDeps {
  db: Db;
  rpc: RelayRpc | null;      // 체인 읽기·보내기(API-01부터). null이면 거래 중계를 열지 않음
  feePayer: KeyPairSigner | null; // 서버 열쇠(수수료 납부자만). null이면 거래 중계를 열지 않음
  addresses: { program: Address } | null; // addresses.<cluster>.json. null이면 생성된 클라이언트의 프로그램 주소
  clock: Clock;
  siteOrigin: string;
  /** CORS 허용 출처(SITE_ORIGIN을 쉼표로 나눈 것). 없으면 [siteOrigin] */
  corsOrigins?: string[];
  /** API-01 성공 뒤 그 자산마다 부름(조회 임시 저장 지우기) */
  onRecorded?: (asset: Address) => void;
  /** 시험에서만 바꿈 */
  relayRateLimits?: RateLimits;
  /** 확정 대기의 간격·상한(시험에서만 바꿈) */
  relayWaitOpts?: WaitOpts;
  /** 확정 전 같은 거래를 다시 보내는 간격(ms, 시험에서만 바꿈). 없으면 2초 */
  relayResendMs?: number;
  /** GET /api/assets*의 접속지별 1분 한도(없으면 120) */
  assetsRatePerMin?: number;
  /**
   * 조회(API-02·03)의 체인 읽기를 "통째로 읽어 두고 그 안에서 찾기"로(src/snapshot-rpc.ts, live-demo D-LIVE-35).
   * PPR_READ_SNAPSHOT=1일 때만. 공개 개발망 RPC처럼 호출 한도가 낮은 곳에서 씀
   */
  readSnapshot?: boolean;
  relayInspectLimits?: InspectLimits;
  /** API-06~08의 1분 한도(API-06은 접속지별, API-07·08은 지갑별. 없으면 CONTACT_PER_IP_PER_MIN). 주면 전달함 API-04·05·11의 지갑별 한도도 이 값(없으면 HANDOFF_PER_WALLET_PER_MIN). 시험에서만 바꿈 */
  contactRatePerMin?: number;
  /** POST /api/auth/challenge의 접속지별 1분 한도(없으면 CHALLENGE_PER_IP_PER_MIN 20). 시험에서만 바꿈(D Task 9) */
  challengeRatePerMin?: number;
  /** API-10(소개 쓰기)의 지갑별 1분 한도(없으면 30). 시험에서만 바꿈 */
  introRatePerMin?: number;
  /** 이메일 로그인(ADR-0005). 메일 보내기(없으면 모의), 시연 모드(코드를 화면에 보임. 시험 모드도 보임), 운영자 이메일 목록 */
  mail?: MailSender;
  demoMode?: boolean;
  operatorEmails?: string[];
  /** POST /api/login/*의 접속지별 1분 한도(없으면 20). 시험에서만 바꿈(D-232와 같은 꼴) */
  loginRatePerMin?: number;
  /** 시험 모드에서만: 로그인 코드를 이 6자리로 고정(e2e) */
  fixedLoginCode?: string;
  /** 전달함 파일 폴더(HANDOFF_DIR, P4-17). 있을 때만 API-04·05·11을 엶. 지우는 시험 경로도 이때만 전달함까지 지움(PF4-2) */
  handoffDir?: string;
  /** PPR_TEST=1(isTestMode)일 때만 참. 참이면 POST /api/test/cleanup을 엶(P3-18). 아니면 그 주소가 없음(404) */
  testMode?: boolean;
  /** B3 보유자별 보증금 한도(2판 M1). 없으면 운영 값(하루 0.05 SOL, 한 달 0.5 SOL). 시험 모드에서만 환경 변수로 바꿈(limits.ts) */
  holderLimits?: HolderLimits;
  /** 자산의 체인 보유자 읽기(직접 입력 문서 이름표의 권한). 없으면 rpc로 읽음(readAssetHolder). 시험에서만 줌 */
  assetHolderOf?: (asset: string) => Promise<string | null>;
  log?: (msg: string) => void;
}

export function buildServer(deps: ServerDeps): FastifyInstance {
  // 요청 하나가 연결을 붙잡는 시간의 한도(느리게 흘려보내는 전달함 올리기 등, 리뷰 1회차)
  const app = Fastify({ logger: false, requestTimeout: REQUEST_TIMEOUT_MS });
  // 화면(다른 출처)이 부르는 API. 허용 목록 밖 출처에는 허용 머리글을 주지 않음. 표는 authorization 머리글로만 받으므로 자격 증명(쿠키)은 끔(D-51)
  const allowed = new Set(deps.corsOrigins ?? [deps.siteOrigin]);
  app.register(cors, {
    origin: (origin, cb) => cb(null, origin !== undefined && allowed.has(origin)),
    methods: ['GET', 'POST', 'PUT', 'DELETE'],
    // x-wrapped-key: 전달함 API-04의 감싼 열쇠(올림)와 API-05의 답(화면이 읽어야 하므로 드러냄)
    allowedHeaders: ['content-type', 'authorization', WRAPPED_KEY_HEADER],
    exposedHeaders: [WRAPPED_KEY_HEADER],
    credentials: false,
  });
  (app as unknown as { authCtx: unknown }).authCtx = { db: deps.db, clock: deps.clock };
  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof RelayError) {
      return reply.status(err.status).send({ code: err.code, message: err.message, ...(err.detail !== undefined ? { detail: err.detail } : {}) });
    }
    if (err instanceof HttpError) return reply.status(err.status).send({ code: err.code, message: err.message });
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status < 500) return reply.status(status).send({ code: 'BAD_REQUEST', message: '요청 형식이 맞지 않습니다.' });
    (deps.log ?? ((m: string) => console.error(m)))(redactText(`[server] ${(err as Error).stack ?? String(err)}`));
    return reply.status(500).send({ code: 'INTERNAL', message: '서버 오류입니다.' });
  });
  registerAuth(app, deps);
  const program = deps.addresses?.program ?? REGISTRY_PROGRAM_ADDRESS;
  const chainConfig = deps.rpc ? chainConfigReader(deps.rpc, program) : null;
  // 역할 길 규칙(onRequest 훅)은 아래 길들보다 먼저 걸려야 함
  registerAccounts(app, {
    db: deps.db, clock: deps.clock, mail: deps.mail, showMockCode: deps.testMode === true || deps.demoMode === true,
    testMode: deps.testMode, fixedCode: deps.fixedLoginCode, operatorEmails: deps.operatorEmails, loginRatePerMin: deps.loginRatePerMin,
    // 관리 열쇠 지갑으로 운영자 세션(Minor 1)과 새 열쇠 등록 마무리(I-4)는 체인을 읽음
    ...(chainConfig ? { adminWallet: async () => (await chainConfig()).admin } : {}),
    ...(deps.rpc ? { issuerActive: ((rpc) => async (signer: string) => {
      const i = await fetchMaybeIssuerV2(rpc, await issuer2Pda(signer as Address, program), { commitment: 'confirmed' });
      return i.exists && i.data.revokedAt === 0n;
    })(deps.rpc) } : {}),
  });
  // 내 소싱(저장·제외·알림, 2판 S3)
  registerSourcing(app, { db: deps.db, clock: deps.clock, testMode: deps.testMode });
  const cache = new AssetCache(deps.clock);
  // 조회의 체인 읽기(D-LIVE-35): 켜면 판정기에 넘기는 rpc를 통째로 읽어 두는 것으로 감쌈. 거래가 확정되면 읽어 둔 것도 버림
  const readRpc = deps.readSnapshot && deps.rpc && chainConfig
    ? snapshotRpc(deps.rpc as never, { program: async () => (await chainConfig()).program, clock: deps.clock, log: deps.log })
    : null;
  // 자산 등록이 성공하면 임시 저장을 모두 지움: 같은 식별값의 다른 자산들의 중복 수도 바뀌기 때문(P2 코드 리뷰 4)
  const onRecorded = (a: Address, info?: { kinds: readonly RegistryKind[] }) => {
    readRpc?.invalidate();
    if (info?.kinds.includes('registerAsset')) cache.clear();
    else cache.evict(a);
    deps.onRecorded?.(a);
  };
  registerIssuers(app, { db: deps.db, rpc: deps.rpc, chainConfig });
  // 접촉 요청 API-06~08(14.2절). 목록·결정은 체인 없이도 돎. 요청 받기는 체인이 없으면 503
  registerContactRequests(app, {
    db: deps.db, rpc: deps.rpc, clock: deps.clock, program: deps.addresses?.program ?? REGISTRY_PROGRAM_ADDRESS,
    log: deps.log, ratePerMin: deps.contactRatePerMin,
  });
  // 공개 소개 API-10(14.2절). 체인을 읽을 수 없으면 503
  registerIntros(app, {
    db: deps.db, rpc: deps.rpc, clock: deps.clock, program: deps.addresses?.program ?? REGISTRY_PROGRAM_ADDRESS,
    log: deps.log, ratePerMin: deps.introRatePerMin,
  });
  // 직접 입력 문서의 번호·이름(2판 M1). 쓰기는 그 자산의 보유자 계정만(체인 자산 계정의 holder)
  registerDocLabels(app, {
    db: deps.db, clock: deps.clock,
    assetHolderOf: deps.assetHolderOf ?? (deps.rpc ? ((rpc) => (a: string) => readAssetHolder(rpc, program, a as Address))(deps.rpc) : null),
  });
  // 전달함 API-04·05·11(14.2절). 폴더가 주어졌을 때만. 한도는 HANDOFF_PER_WALLET_PER_MIN(지갑별). 시험에서는 접촉 요청과 같은 시험 값(최종 검토 m-4)
  if (deps.handoffDir !== undefined) {
    registerHandoffs(app, {
      db: deps.db, clock: deps.clock, dir: deps.handoffDir, log: deps.log, ratePerMin: deps.contactRatePerMin,
    });
  }
  // 시험용: 지우는 일을 바로 돌림(서버 시계 기준). PPR_TEST=1이 아니면 등록하지 않음(7-1번 14.2절, TC-CON-01·TC-ENC-06)
  if (deps.testMode === true) {
    app.post('/api/test/cleanup', async () => runAllCleanup(deps.db, deps.clock.now(), deps.handoffDir));
  }
  if (deps.rpc && chainConfig) registerAssets(app, { rpc: (readRpc ?? deps.rpc) as typeof deps.rpc, clock: deps.clock, chainConfig, cache, db: deps.db, ratePerMin: deps.assetsRatePerMin, log: deps.log });
  // 체인 접속과 서버 열쇠가 있을 때만 거래 중계를 엶(본인 확인만 시험할 때는 둘 다 null)
  if (deps.rpc && deps.feePayer) {
    registerRelay(app, {
      rpc: deps.rpc,
      feePayer: deps.feePayer,
      clock: deps.clock,
      registryProgram: deps.addresses?.program,
      onRecorded,
      rateLimits: deps.relayRateLimits,
      waitOpts: deps.relayWaitOpts,
      resendMs: deps.relayResendMs,
      inspectLimits: deps.relayInspectLimits,
      log: deps.log,
      db: deps.db,
      holderLimits: deps.holderLimits,
    });
  }
  return app;
}
