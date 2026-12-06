import { REVOKE_REASON } from '@ppr/core';
import type { Flag, JudgeInput, RecordRow, Validity } from './types';

/** JDG-01. 처음 걸린 곳에서 멈춘다: 판 번호 → 항목 → 서명자 */
export function judgeRecord(input: JudgeInput, row: RecordRow): Validity {
  const { asset } = input;
  if (row.version >= asset.versionCount) return { valid: false, rule: 'RULE-03' };
  const commitment = asset.versions[row.version];
  if (!commitment || !commitment.items.some((i) => i.code === row.item)) return { valid: false, rule: 'RULE-03' };
  if (row.signer !== input.attester) return { valid: false, rule: 'RULE-04' };
  const flags: Flag[] = [];
  const iss = input.holderIssuer;
  // P4-01(M-10, D-110): 7-1번 6.2절은 revokedAt > 0이면 붙인다고 하지만, 계산 시각(now)보다 뒤에 해지된 서명자는 그 시각에는 해지 전이었으므로 붙이지 않는다
  // (5번 3.4절 "다시 계산"이 기록·판을 now로 거르는 것과 같은 원칙)
  if (iss && iss.revokedAt > 0 && iss.revokedAt <= input.now) {
    flags.push('revokedSigner');
    if (iss.revokeReason === REVOKE_REASON.KEY_LEAKED) flags.push('leakDispute');
  }
  return { valid: true, flags };
}
