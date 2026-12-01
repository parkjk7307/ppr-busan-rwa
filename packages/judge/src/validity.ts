// 7-1번 탭 2.1절 validity.ts: JDG-01 유효성 판정 (7-1번 탭 6.2절, 3번 탭 4.4절).
import { REVOKE_REASON } from "@ppr/core";
import { endedCount, versionWindows } from "./summary";
import type { Flag, IssuerInfo, JudgeAsset, RecordRow, Rule } from "./types";

export type Verdict = { valid: true } | { valid: false; rule: Rule };

/**
 * 기록 한 건을 차례로 검사하고 처음 걸린 곳에서 멈춘다.
 * 판은 계산 시각 now에 이미 시작한 것만 있는 것으로 본다 (summary.ts versionWindows).
 */
export function checkRecord(asset: JudgeAsset, r: RecordRow, now: number): Verdict {
  // 0. 자산이 등록된 뒤에 올라왔는가. 1번 탭 RULE-03 "자산이 등록돼 있고", 1절 "등록하기 전의 실적은 이 기록에 담기지 않습니다".
  //    자산 주소는 미리 계산할 수 있고 증명 규격은 자산 칸을 검사하지 않아, 등록 전에 올라간 기록이 체인에 있을 수 있다.
  //    RULE-03의 첫 조건이라 RULE-03 검사의 맨 앞, 서명자 검사(3번)보다 앞에 둔다 (3번 탭 JDG-01: RULE-03 → RULE-04).
  //    같은 초는 등록 전으로 보지 않는다 (블록 시각이 초 단위라 같은 초 안의 앞뒤는 가리지 못함)
  if (r.createdAt < asset.registeredAt) return { valid: false, rule: "RULE-03" };
  // 1. version이 자산의 약속 판 수보다 작은가 (7-1번 탭 13.1절 S-07)
  const w = versionWindows(asset, now).find((x) => x.version === r.version);
  if (!w) return { valid: false, rule: "RULE-03" };
  // 2. item이 그 판의 항목에 들어 있는가
  const it = w.items.find((i) => i.code === r.item);
  if (!it) return { valid: false, rule: "RULE-03" };
  // 2-1. 끝난 판에서, 그 판 안에 끝나지 못한 주기(끝 시각에 걸친 주기와 그 뒤)를 가리키는 기록.
  //      영영 세어지지 않으므로 숨기지 않고 규칙 밖으로 드러낸다 (점검 보고서 A-11, 1번 탭 5.3절 "숨기지 않습니다")
  if (w.finished && r.period >= endedCount(w, it.periodSec)) return { valid: false, rule: "RULE-03" };
  // 3. signer가 자산의 holder와 같은가
  if (r.signer !== asset.holder) return { valid: false, rule: "RULE-04" };
  // 4. 모두 지나면 유효
  return { valid: true };
}

/**
 * 유효한 기록에 붙는 표시 (7-1번 탭 6.2절 표). 표시가 붙어도 기록 수에는 들어간다.
 * revokedSigner: 그 서명자의 revokedAt이 0이 아님(계산 시각 이전).
 * leakDispute: 위에 더해 revokeReason이 2(열쇠 유출). 그 서명자의 기록 전부에 붙임 (DECISIONS.md D-02)
 */
export function signerFlags(issuer: IssuerInfo | undefined, now: number): Flag[] {
  if (!issuer || issuer.revokedAt === 0 || issuer.revokedAt > now) return [];
  return issuer.revokeReason === REVOKE_REASON.KEY_LEAK ? ["revokedSigner", "leakDispute"] : ["revokedSigner"];
}
