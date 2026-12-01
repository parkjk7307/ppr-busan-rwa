// 7-1번 탭 2.1절 index.ts: judgeAsset.
// judgeAsset은 체인을 읽지 않는 순수한 계산이다 (7-1번 탭 6.4절). 같은 입력이면 글자 단위로 같은 결과를 낸다 (TC-JDG-10):
// 열쇠의 순서를 고정하고, 숫자는 정수만, 목록은 정해진 순서로 정렬한다(체인에서 읽은 순서에 기대지 않음).
import { closedPeriodKeys } from "./closed";
import { duplicateRows } from "./duplicates";
import { cmpStr, summarize } from "./summary";
import { checkRecord, signerFlags } from "./validity";
import type { JudgeInput, JudgeResult, OutOfRuleRow, RecordRow } from "./types";

export function judgeAsset(input: JudgeInput): JudgeResult {
  const { asset, now } = input;

  // 계산 시각(읽은 블록의 시각)보다 뒤에 올라온 기록은 빼고 계산한다 (5번 탭 3.4절)
  const live = input.records.filter((r) => r.createdAt <= now);

  // JDG-01
  const valid: RecordRow[] = [];
  const outOfRuleRecords: OutOfRuleRow[] = [];
  for (const r of live) {
    const v = checkRecord(asset, r, now);
    if (v.valid) valid.push(r);
    else outOfRuleRecords.push({
      record: r.address, item: r.item, version: r.version, index: r.period, signer: r.signer, createdAt: r.createdAt, rule: v.rule,
    });
  }
  outOfRuleRecords.sort((a, b) => a.createdAt - b.createdAt || cmpStr(a.record, b.record));

  // JDG-03 (+ 7-1번 탭 6.5절 닫힌 기록, D-11)
  const closedKeys = closedPeriodKeys(input.history, asset.holder, now);
  const { items, periods } = summarize(asset, valid, now, (r) => signerFlags(input.issuers.get(r.signer), now), closedKeys);

  // 5번 탭 3.4절의 열쇠 순서 그대로
  return {
    asset: asset.address,
    assetType: asset.assetType,
    registeredAt: asset.registeredAt,
    computedAt: now,
    slot: input.slot,
    duplicates: duplicateRows(asset.address, input.duplicates, now), // JDG-04
    items,
    outOfRule: outOfRuleRecords.length,
    outOfRuleRecords,
    periods,
  };
}

export { closedProbes, closedPeriodKeys } from "./closed";
export { checkRecord, signerFlags } from "./validity";
export { summarize, endedSlots, versionWindows } from "./summary";
export { duplicateRows } from "./duplicates";
export * from "./types";
export * from "./load";
