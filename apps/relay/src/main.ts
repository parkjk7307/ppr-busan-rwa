import { readFileSync } from 'node:fs';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { createKeyPairSignerFromBytes, createSolanaRpc, type Address } from '@solana/kit';
import { retryingRpc } from '@ppr/chain';
import { loadConfig, redactText, redactUrl } from './config';
import { openDb } from './db';
import { assertTestModeLocal, clockFromEnv } from './clock';
import { startCleanupTimer } from './cleanup';
import { contactRatePerMinFromEnv } from './requests';
import { challengeRatePerMinFromEnv } from './auth';
import { introRatePerMinFromEnv } from './intros';
import { fixedLoginCodeFromEnv, loginRatePerMinFromEnv, operatorEmailsFromEnv } from './accounts';
import { buildServer } from './server';
import { holderLimitsFromEnv } from './limits';
import type { RelayRpc } from './relay';

// 중계 서버 시작점. 접속 주소(API 키가 들 수 있음)는 redactUrl·redactText를 거친 것만 출력합니다(시작 실패 글 포함, D-51).
async function main() {
  const cfg = loadConfig();
  if (!cfg.rpcUrl) throw new Error('RPC_URL(또는 DEVNET_RPC_URL)이 필요합니다.');
  if (!cfg.feePayerKeyFile) throw new Error('FEE_PAYER_KEY_FILE이 필요합니다.');
  if (!cfg.addressesFile) throw new Error('ADDRESSES_FILE이 필요합니다.');
  // PPR_TEST=1일 때만 시계 옮기기(PPR_TEST_NOW_OFFSET_SEC)와 POST /api/test/cleanup(P3-18).
  // 그리고 RPC가 내 컴퓨터일 때만: 아니면 열쇠를 읽기 전에 시작하지 않음(M-1)
  const testMode = assertTestModeLocal(process.env, cfg.rpcUrl);
  const feePayer = await createKeyPairSignerFromBytes(Uint8Array.from(JSON.parse(readFileSync(cfg.feePayerKeyFile, 'utf8'))));
  const addresses = JSON.parse(readFileSync(cfg.addressesFile, 'utf8')) as { program: Address; feePayer?: Address };
  // 화면은 addresses 파일의 feePayer를 납부자로 넣어 서명함: 서버 열쇠와 다르면 모든 요청이 PAYER_MISMATCH가 되므로 시작하지 않음(D-51)
  if (addresses.feePayer !== undefined && addresses.feePayer !== feePayer.address) {
    throw new Error(`ADDRESSES_FILE의 feePayer(${addresses.feePayer})가 FEE_PAYER_KEY_FILE의 열쇠(${feePayer.address})와 다름. setup:chain을 같은 열쇠로 다시 돌릴 것`);
  }
  mkdirSync(dirname(cfg.dbPath), { recursive: true });
  const db = openDb(cfg.dbPath);
  const rpc = retryingRpc(createSolanaRpc(cfg.rpcUrl)) as unknown as RelayRpc;
  const clock = clockFromEnv(process.env);
  // 접촉 요청 한도는 시험 모드에서만 PPR_TEST_CONTACT_RATE_PER_MIN으로 바꿈(D-95)
  const contactRatePerMin = contactRatePerMinFromEnv(process.env);
  // 소개 쓰기 한도도 시험 모드에서만 PPR_TEST_INTRO_RATE_PER_MIN으로 바꿈(PF4-9)
  const introRatePerMin = introRatePerMinFromEnv(process.env);
  // 로그인(challenge) 접속지 한도도 시험 모드에서만 PPR_TEST_CHALLENGE_RATE_PER_MIN으로 바꿈(D Task 9). 운영 값 20은 그대로
  const challengeRatePerMin = challengeRatePerMinFromEnv(process.env);
  // 전달함 파일 폴더(HANDOFF_DIR, P4-17). 0700으로 만듦(파일은 0600)
  mkdirSync(cfg.handoffDir, { recursive: true, mode: 0o700 });
  const app = buildServer({
    db, rpc, feePayer, addresses, clock, siteOrigin: cfg.siteOrigin, corsOrigins: cfg.siteOrigins, testMode, contactRatePerMin, introRatePerMin, challengeRatePerMin,
    handoffDir: cfg.handoffDir,
    // 이메일 로그인(ADR-0005): 시연 모드(PPR_DEMO=1)와 시험 모드는 코드를 화면에 보임. 운영자 이메일은 PPR_OPERATOR_EMAILS
    demoMode: process.env.PPR_DEMO === '1', operatorEmails: operatorEmailsFromEnv(process.env),
    readSnapshot: process.env.PPR_READ_SNAPSHOT === '1',
    loginRatePerMin: loginRatePerMinFromEnv(process.env), fixedLoginCode: fixedLoginCodeFromEnv(process.env),
    // B3 보유자 한도: 시험 모드에서만 PPR_TEST_HOLDER_DAY_LAMPORTS·PPR_TEST_HOLDER_MONTH_LAMPORTS로 바꿈(2판 M1)
    holderLimits: holderLimitsFromEnv(process.env),
  });
  await app.listen({ port: cfg.port, host: cfg.host });
  // 7일 지난 전달함과 연락 방법 지우기: 켤 때 한 번, 그 뒤 한 시간마다(14.2절 ① → ②)
  startCleanupTimer(db, clock, (m) => console.log(m), undefined, cfg.handoffDir);
  if (testMode) console.log(`[relay] 시험 모드(PPR_TEST=1): 서버 시계 ${clock.now() - Math.floor(Date.now() / 1000)}초 앞, POST /api/test/cleanup 열림`);
  console.log(`중계 서버 시작: http://${cfg.host}:${cfg.port} (체인 ${redactUrl(cfg.rpcUrl)}, 서버 지갑 ${feePayer.address}, 프로그램 ${addresses.program}, 허용 출처 ${cfg.siteOrigins.join(', ')})`);
}

main().catch((e) => { console.error(redactText(`[relay] 시작 실패: ${(e as Error)?.message ?? String(e)}`)); process.exit(1); });
