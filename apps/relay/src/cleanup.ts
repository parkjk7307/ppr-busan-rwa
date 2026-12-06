/**
 * 지우는 일(7-1번 14.2절 cleanup.ts). 서버가 켜질 때 한 번, 그 뒤 한 시간마다 돈다.
 * runCleanup은 ② 연락 방법: approved이고 decided_at + 604800 <= 지금이고 contact가 NULL이 아닌 요청의 contact를 NULL로. 상태는 그대로.
 * ① 전달함(handoffs) 지우기는 handoffs.ts runHandoffCleanup(P4 W7-2). runCleanup의 모양 { contactsCleared }는 그대로 두고(PF4-2),
 * 타이머와 시험 경로는 전달함 폴더가 주어졌을 때만 ① → ② 차례로 둘을 함께 부름(runAllCleanup).
 * 서버 기록에는 지운 건수만 남김(연락 방법 글자·감싼 열쇠는 남기지 않음).
 */
import type { Db } from './db';
import { SEVEN_DAYS_SEC, type Clock } from './clock';
import { redactText } from './config';
import { runHandoffCleanup, type HandoffCleanupResult } from './handoffs';

// 전달함 지우기(①)는 handoffs.ts에 있음. 지우는 일을 한 곳에서 가져오도록 다시 내보냄
export { runHandoffCleanup };

export const CLEANUP_INTERVAL_SEC = 3600;

export function runCleanup(db: Db, now: number): { contactsCleared: number } {
  const r = db.prepare(
    `UPDATE contact_requests SET contact = NULL
     WHERE status = 'approved' AND contact IS NOT NULL AND decided_at IS NOT NULL AND decided_at + ? <= ?`,
  ).run(SEVEN_DAYS_SEC, now);
  // WAL에서는 지운 줄의 옛 쪽이 -wal 파일(과 체크포인트 전의 DB 파일)에 남음. 지운 것이 있으면 바로 DB 파일로 옮기고 -wal을 비움.
  // DB 파일 안의 빈 자리는 openDb의 secure_delete=ON이 0으로 덮음(D-95)
  if (r.changes > 0) db.pragma('wal_checkpoint(TRUNCATE)');
  return { contactsCleared: r.changes };
}

/**
 * 지우는 일 전부(7-1번 14.2절 차례): 전달함 폴더가 있으면 ① 전달함 ② 연락 방법, 없으면 ②만.
 * 돌려주는 모양: 폴더가 있으면 { handoffsExpired, (handoffsFailed,) contactsCleared }, 없으면 runCleanup 그대로 { contactsCleared }.
 * ①이 통째로 실패해도(표를 읽지 못함 등) ②는 늘 돌고, 그 뒤 ①의 오류를 던짐(리뷰 1회차 Important 1: 전달함 문제로 연락 방법이 남지 않게)
 */
export function runAllCleanup(db: Db, now: number, handoffDir?: string): { contactsCleared: number } & Partial<HandoffCleanupResult> {
  if (handoffDir === undefined) return runCleanup(db, now);
  let handoffs: HandoffCleanupResult | null = null;
  let error: unknown = null;
  try {
    handoffs = runHandoffCleanup(db, now, handoffDir);
  } catch (e) {
    error = e;
  }
  const contacts = runCleanup(db, now);
  if (error !== null) throw error;
  return { ...handoffs!, ...contacts };
}

/** 오류에서 서버 기록에 남길 것: code(없으면 이름)만. 글에는 파일 경로가 들 수 있어 남기지 않음 */
const errorCode = (e: unknown): string => (e as { code?: unknown })?.code ? String((e as { code: unknown }).code) : ((e as Error)?.name ?? 'Error');

type Timers = {
  setInterval: (fn: () => void, ms: number) => unknown;
  clearInterval: (handle: unknown) => void;
};
const nodeTimers: Timers = {
  setInterval: (fn, ms) => {
    const h = setInterval(fn, ms);
    h.unref(); // 이 타이머 때문에 서버가 꺼지지 않는 일이 없게
    return h;
  },
  clearInterval: (h) => clearInterval(h as ReturnType<typeof setInterval>),
};

/**
 * 켤 때 한 번, 그 뒤 CLEANUP_INTERVAL_SEC마다 전달함 폴더가 있으면 ① 전달함 ② 연락 방법, 없으면 ②만. 돌려주는 함수로 멈춤.
 * timers는 시험에서만 바꿈(없으면 Node 타이머)
 */
export function startCleanupTimer(db: Db, clock: Clock, log: (m: string) => void, timers: Timers = nodeTimers, handoffDir?: string): () => void {
  // ①과 ②를 따로 잡음: 한쪽이 실패해도 다른 쪽은 돌고 기록함(리뷰 1회차 Important 1)
  const tick = () => {
    const now = clock.now();
    if (handoffDir !== undefined) {
      try {
        const { handoffsExpired, handoffsFailed } = runHandoffCleanup(db, now, handoffDir);
        if (handoffsExpired > 0) log(`[cleanup] 7일 지난 전달함 ${handoffsExpired}건을 지움`);
        if (handoffsFailed !== undefined) log(`[cleanup] 7일 지난 전달함 ${handoffsFailed}건을 지우지 못함(감싼 열쇠는 지움, 다음 차례에 다시)`);
      } catch (e) {
        log(`[cleanup] 전달함 지우기 실패: ${errorCode(e)}`);
      }
    }
    try {
      const { contactsCleared } = runCleanup(db, now);
      if (contactsCleared > 0) log(`[cleanup] 7일 지난 연락 방법 ${contactsCleared}건을 지움`);
    } catch (e) {
      log(redactText(`[cleanup] 지우기 실패: ${(e as Error)?.message ?? String(e)}`));
    }
  };
  tick();
  const handle = timers.setInterval(tick, CLEANUP_INTERVAL_SEC * 1000);
  return () => timers.clearInterval(handle);
}
