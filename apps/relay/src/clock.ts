import { redactUrl } from './config';

// 서버의 현재 시각(유닉스 초). 시각은 이 now() 하나로만 읽습니다(7-1번 14.1절). 시험에서만 옮깁니다(clock.now를 바꾼 객체를 넘김).
export interface Clock { now(): number }
export const systemClock: Clock = { now: () => Math.floor(Date.now() / 1000) };

/** 7일(7-1번 14.1절). 연락 방법(승인 뒤)과 전달함(올린 뒤)을 지우는 기한 */
export const SEVEN_DAYS_SEC = 604800;

/** PPR_TEST=1일 때만 시험용 고리(시계 옮기기, POST /api/test/cleanup)를 켬(7-1번 14.2절, P3-18). '1' 말고는 모두 꺼짐 */
export function isTestMode(env: NodeJS.ProcessEnv): boolean {
  return env.PPR_TEST === '1';
}

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost']);

/**
 * 시험용 고리(인증 없는 POST /api/test/cleanup, 시계 옮기기, 한도 바꾸기)는 환경 변수만으로 켜지 않음(M-1).
 * PPR_TEST=1이면 중계 서버의 RPC가 내 컴퓨터(127.0.0.1·localhost)여야 하고, 아니면 던짐(서버를 시작하지 않음).
 * 시험 모드면 true, 아니면 false. 오류 글의 주소는 redactUrl을 거침(API 키를 내지 않음)
 */
export function assertTestModeLocal(env: NodeJS.ProcessEnv, rpcUrl: string): boolean {
  if (!isTestMode(env)) return false;
  let host = '';
  try { host = new URL(rpcUrl).hostname; } catch { /* 주소 아님: 아래에서 멈춤 */ }
  if (!LOCAL_HOSTS.has(host)) {
    throw new Error(`PPR_TEST=1(시험용 고리)은 내 컴퓨터의 시험용 체인(RPC_URL이 127.0.0.1·localhost)에서만 켤 수 있습니다: ${redactUrl(rpcUrl)}. PPR_TEST를 지우고 다시 시작하세요.`);
  }
  return true;
}

/**
 * 환경 변수로 서버 시계를 만듦. PPR_TEST=1이고 PPR_TEST_NOW_OFFSET_SEC(0 이상의 정수, 초)가 있으면 그만큼 앞으로 간 시계.
 * PPR_TEST가 없으면 PPR_TEST_NOW_OFFSET_SEC는 보지 않음. 시험 모드에서 오프셋 꼴이 틀리면 시작하지 않음(조용히 0으로 두지 않게)
 */
export function clockFromEnv(env: NodeJS.ProcessEnv): Clock {
  if (!isTestMode(env) || env.PPR_TEST_NOW_OFFSET_SEC === undefined) return systemClock;
  const raw = env.PPR_TEST_NOW_OFFSET_SEC;
  if (!/^\d{1,12}$/.test(raw)) throw new Error('PPR_TEST_NOW_OFFSET_SEC는 0 이상의 정수(초)여야 합니다.');
  const offset = Number(raw);
  return { now: () => systemClock.now() + offset };
}
