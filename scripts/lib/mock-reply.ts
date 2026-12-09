/**
 * 모의 자동 응답(D-LIVE-3)의 대상 고르기. 순수 함수(live-mock-holders.ts가 씀).
 * - 시연 고객사 10곳(seed)은 모든 요청을 자동 수락
 * - 공용 고객사(judge-holder)는 심사위원이 직접 응답하므로, 해상풍력 모의 자산(D-LIVE-15) 요청만 자동 수락
 */
import { SHARED_HOLDER } from './seed-plan-v2';

export function shouldAutoReply(email: string, row: { asset: string }, sharedAssets: ReadonlySet<string>): boolean {
  if (email !== SHARED_HOLDER.email) return true;
  return sharedAssets.has(row.asset);
}

/** 공용 고객사에서 자동 수락할 자산 주소: MOCK_SHARED_ASSETS(쉼표로 여럿) 또는 live:wind가 쓴 deploy/live/wind-asset.json */
export function autoReplyAssets(src: { env: string | undefined; file: string | null }): Set<string> {
  if (src.env) return new Set(src.env.split(',').map((x) => x.trim()).filter(Boolean));
  if (!src.file) return new Set();
  try {
    const v = JSON.parse(src.file) as { asset?: unknown };
    return typeof v.asset === 'string' ? new Set([v.asset]) : new Set();
  } catch {
    return new Set();
  }
}
