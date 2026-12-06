/**
 * 화면 시험의 중계 서버 켜고 끄기(P3-19, 7-3번 2절 4).
 * - 체인·웹은 scripts/e2e.sh가 띄우고, 중계 서버는 Playwright가 켜고 끈다(장면 4에서 끄고 다시 켬).
 * - 켠 서버의 PID는 $TMPDIR의 파일에 적는다. global-setup(실행기 프로세스)과 시험(작업자 프로세스)이 서로 다른 프로세스라서다.
 * - 서버 자료(RELAY_DB)도 한 번의 실행 안에서는 같은 파일을 쓴다(껐다 켜도 이름·요청이 남음).
 */
import { spawn } from 'node:child_process';
import http from 'node:http';
import { closeSync, existsSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const REPO_ROOT = join(import.meta.dirname, '..', '..', '..', '..');
export const RELAY_URL = 'http://127.0.0.1:8787';
export const SITE_ORIGIN = 'http://localhost:3000';
/** 시험 모드에서만 쓰는 로그인(challenge) 접속지 한도(운영은 20, apps/relay/src/auth.ts challengeRatePerMinFromEnv) */
const E2E_CHALLENGE_RATE_PER_MIN = '200';
/** 이메일 로그인(2판, ADR-0005): 시험 모드에서만 코드를 고정(PPR_TEST_LOGIN_CODE)하고 운영자 이메일을 정함. 이메일 로그인 한도도 넓힘 */
export const E2E_LOGIN_CODE = '246810';
export const E2E_OPERATOR_EMAIL = 'operator@e2e.test';
const E2E_LOGIN_RATE_PER_MIN = '500';
const READY_TIMEOUT_MS = 60_000;
const STOP_TIMEOUT_MS = 15_000;

/**
 * 한 번의 실행을 가리키는 번호. scripts/e2e.sh가 PPR_E2E_RUN_ID로 정해 넘기고(그래야 e2e.sh도 PID 파일을 찾아 남은 서버를 끌 수 있음),
 * 없으면 global-setup 프로세스 번호. 작업자 프로세스는 물려받은 환경 변수로 같은 값을 씀
 */
function runId(): string {
  if (!process.env.PPR_E2E_RUN_ID) process.env.PPR_E2E_RUN_ID = String(process.pid);
  return process.env.PPR_E2E_RUN_ID;
}
const pidFile = () => join(tmpdir(), `ppr-e2e-relay-${runId()}.pid`);
export const relayDbPath = () => join(tmpdir(), `ppr-e2e-relay-${runId()}.sqlite`);
/**
 * 중계 서버의 전달함 폴더(HANDOFF_DIR, P4-17). 실행마다 따로 둠(기본값 <RELAY_DB 폴더>/handoffs = tmpdir/handoffs는 실행끼리 같은 폴더라서).
 * 끝나면 global-teardown과 scripts/e2e.sh가 지움(이름 = PID 파일 이름에서 .pid를 뗀 것 + -handoffs)
 */
export const relayHandoffDir = () => join(tmpdir(), `ppr-e2e-relay-${runId()}-handoffs`);
/** 중계 서버의 출력(실패를 볼 때 씀) */
export const relayLogPath = () => join(tmpdir(), `ppr-e2e-relay-${runId()}.log`);

/**
 * 중계 서버가 떴는지: GET /api/asset-meta(누구나 읽는 길)가 200인지. 2판 M0부터 GET /api/issuers는 익명에게 401이라 이 길로 봄(2판 M1). 새 연결 하나로 묻고(keep-alive 없음) 오류는 모두 false.
 * Node 내장 fetch는 연결을 모아 다시 쓰는데, 서버가 꺼지는 중에 다시 쓴 연결의 소켓 오류(`setTypeOfService EINVAL`)가
 * 처리되지 않은 예외로 시험을 실패시킨 일이 있어(Task 5 리뷰 1회차) node:http로 바꿈
 */
function issuersOk(): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.get(`${RELAY_URL}/api/asset-meta`, { agent: false, timeout: 2_000, headers: { connection: 'close' } }, (res) => {
      res.resume();
      res.on('error', () => resolve(false));
      resolve(res.statusCode === 200);
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', () => resolve(false));
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * `pnpm relay:dev`를 띄우고 GET /api/asset-meta가 200이 될 때까지 기다림.
 * nowOffsetSec(P4-21, TC-ENC-06): 서버 시계를 그만큼 앞으로(PPR_TEST_NOW_OFFSET_SEC, PPR_TEST=1과 시험용 체인에서만 서버가 받음). 없으면 0
 */
export async function startRelay(opts: { nowOffsetSec?: number } = {}): Promise<void> {
  if (await issuersOk()) throw new Error(`${RELAY_URL}에 이미 중계 서버가 있음. 끄고 다시 할 것(이 시험이 띄운 서버만 끄기 위함)`);
  const log = openSync(relayLogPath(), 'a');
  const child = spawn('pnpm', ['relay:dev'], {
    cwd: REPO_ROOT,
    env: {
      ...process.env, PWD: REPO_ROOT, PPR_TEST: '1', RELAY_DB: relayDbPath(), HANDOFF_DIR: relayHandoffDir(), SITE_ORIGIN,
      PPR_TEST_NOW_OFFSET_SEC: String(opts.nowOffsetSec ?? 0),
      // 화면 시험 전체가 한 접속지에서 로그인을 많이 함: 시험 모드에서만 로그인 한도를 넓힘(운영 20 그대로, D Task 9)
      PPR_TEST_CHALLENGE_RATE_PER_MIN: E2E_CHALLENGE_RATE_PER_MIN,
      PPR_TEST_LOGIN_CODE: E2E_LOGIN_CODE, PPR_OPERATOR_EMAILS: E2E_OPERATOR_EMAIL, PPR_TEST_LOGIN_RATE_PER_MIN: E2E_LOGIN_RATE_PER_MIN,
    },
    detached: true, // 새 프로세스 묶음: pnpm → tsx → node를 한 번에 끄기 위함
    stdio: ['ignore', log, log],
  });
  closeSync(log);
  // 띄우기 실패(pnpm 없음 등)는 비동기 error 이벤트로 옴: 처리기를 먼저 달아 놓고, 기다리는 동안 오면 멈춤
  let spawnError: Error | null = null;
  const failed = new Promise<never>((_, reject) => {
    child.once('error', (e) => { spawnError = e; reject(new Error(`중계 서버를 띄우지 못함: ${e.message}. 로그: ${relayLogPath()}`)); });
  });
  failed.catch(() => {}); // 아래에서 다시 던지므로 여기서는 처리하지 않은 거부로 두지 않음
  if (child.pid) writeFileSync(pidFile(), String(child.pid));
  child.unref();
  const ready = (async () => {
    const deadline = Date.now() + READY_TIMEOUT_MS;
    while (Date.now() < deadline && !spawnError) {
      if (await issuersOk()) return true;
      if (child.exitCode !== null) return false;
      await sleep(500);
    }
    return false;
  })();
  try {
    if (await Promise.race([ready, failed])) return;
  } catch (e) {
    await stopRelay();
    throw e;
  }
  await stopRelay();
  throw new Error(`중계 서버가 ${READY_TIMEOUT_MS / 1000}초 안에 GET /api/asset-meta 200을 주지 않음. 로그: ${relayLogPath()}`);
}

/** startRelay가 띄운 서버(프로세스 묶음)만 끄고, 포트가 닫힐 때까지 기다림 */
export async function stopRelay(): Promise<void> {
  const file = pidFile();
  if (!existsSync(file)) return;
  const pid = Number(readFileSync(file, 'utf8'));
  if (!Number.isInteger(pid) || pid <= 0) {
    rmSync(file, { force: true });
    return;
  }
  // PID 파일은 꺼진 것을 확인한 뒤에 지움: 도중에 실패해도 scripts/e2e.sh가 이 파일로 남은 서버를 끌 수 있게
  try {
    process.kill(-pid, 'SIGTERM');
  } catch {
    rmSync(file, { force: true });
    return; // 이미 끝남
  }
  const deadline = Date.now() + STOP_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (!(await issuersOk())) {
      rmSync(file, { force: true });
      return;
    }
    await sleep(300);
  }
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    // 이미 끝남
  }
  rmSync(file, { force: true });
}
