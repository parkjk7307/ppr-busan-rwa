// 7-1번 탭 2.1절 cleanup.ts: 7일 지난 전달함과 연락 방법 지우기 (14.2절).
// 서버가 켜질 때 한 번, 그 뒤 한 시간마다 돈다.
// ① handoffs 가운데 state가 uploaded이고 uploaded_at + 604800 ≤ 지금: 파일을 지우고 path와 wrapped_key를 NULL로, state를 expired로
// ② contact_requests 가운데 approved이고 decided_at + 604800 ≤ 지금이고 contact가 NULL이 아닌 것: contact를 NULL로. 요청의 상태는 그대로
// PPR_TEST=1일 때만 POST /api/test/cleanup이 이 일을 바로 돌린다(TC-CON-01, TC-ENC-06). 그 변수가 없으면 주소도 없다.
import type { FastifyInstance } from "fastify";
import { SEVEN_DAYS_SEC, isTestMode, now } from "./clock";
import { clearHandoff } from "./handoffs";
import type { Db } from "./db";

export const CLEANUP_INTERVAL_MS = 60 * 60 * 1000;

export function runCleanup(db: Db, dataDir: string): { handoffs: number; contacts: number } {
  const t = now();
  const expired = db.prepare("SELECT request_id FROM handoffs WHERE state = 'uploaded' AND uploaded_at + ? <= ?").all(SEVEN_DAYS_SEC, t) as { request_id: number }[];
  for (const h of expired) clearHandoff(db, dataDir, h.request_id, "expired");
  const c = db.prepare("UPDATE contact_requests SET contact = NULL WHERE status = 'approved' AND decided_at + ? <= ? AND contact IS NOT NULL").run(SEVEN_DAYS_SEC, t);
  return { handoffs: expired.length, contacts: c.changes };
}

/** 켜질 때 한 번, 그 뒤 한 시간마다. 서버를 닫으면 멈춤 */
export function startCleanup(app: FastifyInstance, db: Db, dataDir: string) {
  runCleanup(db, dataDir);
  const timer = setInterval(() => runCleanup(db, dataDir), CLEANUP_INTERVAL_MS);
  timer.unref();
  app.addHook("onClose", async () => clearInterval(timer));
}

export function registerCleanupRoutes(app: FastifyInstance, ctx: { db: Db; dataDir: string }) {
  if (!isTestMode()) return;
  app.post("/api/test/cleanup", async () => runCleanup(ctx.db, ctx.dataDir));
}
