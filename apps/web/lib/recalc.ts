// SCR-02 "다시 계산"의 비교 (7-1번 탭 9.3절 ④, TC-JDG-10).
// 서버 응답(API-03)은 판정 결과 뒤에 소개 칸(intro, introPublic)이 붙어 있다. 소개는 체인 자료가 아니라 비교하지 않는다(5번 탭 2.3절).
// 브라우저는 서버의 computedAt과 slot을 그대로 넣어 계산하므로(5번 탭 3.4절, DECISIONS.md D-25·D-27) 판정 결과 전체를 글자 단위로 비교한다.
import type { JudgeResult } from "@ppr/judge";

/** 5번 탭 3.4절 판정 결과의 열쇠 (순서 그대로) */
export const JUDGE_KEYS = [
  "asset", "assetType", "registeredAt", "computedAt", "slot", "duplicates", "items", "outOfRule", "outOfRuleRecords", "periods",
] as const;

/** 판정 결과의 열쇠만 순서대로 뽑음 */
export function pickJudge(x: Record<string, unknown>): JudgeResult {
  const out: Record<string, unknown> = {};
  for (const k of JUDGE_KEYS) out[k] = x[k];
  return out as unknown as JudgeResult;
}

/** 글자 단위로 같은가 */
export function sameJudge(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  return JSON.stringify(pickJudge(a)) === JSON.stringify(pickJudge(b));
}

/** 다른 칸의 경로 (예: items[0].records). 많으면 limit개까지 */
export function diffPaths(a: unknown, b: unknown, path = "", out: string[] = [], limit = 20): string[] {
  if (out.length >= limit) return out;
  if (JSON.stringify(a) === JSON.stringify(b)) return out;
  if (a && b && typeof a === "object" && typeof b === "object" && Array.isArray(a) === Array.isArray(b)) {
    if (Array.isArray(a) && Array.isArray(b) && a.length !== b.length) {
      out.push(`${path}의 줄 수 (${a.length} / ${b.length})`);
      return out;
    }
    const keys = [...new Set([...Object.keys(a as object), ...Object.keys(b as object)])];
    for (const k of keys) {
      const p = Array.isArray(a) ? `${path}[${k}]` : path ? `${path}.${k}` : k;
      diffPaths((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], p, out, limit);
      if (out.length >= limit) break;
    }
    return out;
  }
  out.push(`${path} (${JSON.stringify(a)} / ${JSON.stringify(b)})`);
  return out;
}

/** 화면 값(서버)과 다시 계산한 값(브라우저)의 다른 칸 */
export function diffJudge(shown: Record<string, unknown>, recalculated: Record<string, unknown>): string[] {
  return diffPaths(pickJudge(shown), pickJudge(recalculated));
}
