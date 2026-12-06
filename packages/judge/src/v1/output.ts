import type { JudgeResult } from './types';

function int(n: number): number {
  if (!Number.isSafeInteger(n)) throw new Error(`정수가 아닌 값: ${n}`);
  return n;
}
const nint = (n: number | null) => (n === null ? null : int(n));

/** 5번 탭 3.4절의 열쇠 순서. 정수만, 들여쓰기 없음 */
export function toCanonicalJson(r: JudgeResult): string {
  const out = {
    asset: r.asset, assetType: int(r.assetType), registeredAt: int(r.registeredAt),
    computedAt: int(r.computedAt), slot: int(r.slot),
    duplicates: r.duplicates.map((d) => ({ asset: d.asset, registeredAt: int(d.registeredAt) })),
    items: r.items.map((i) => ({
      item: int(i.item), periodSec: int(i.periodSec), due: int(i.due), records: int(i.records),
      lastRecordAt: nint(i.lastRecordAt),
    })),
    outOfRule: int(r.outOfRule),
    outOfRuleRecords: r.outOfRuleRecords.map((o) => ({ record: o.record, rule: o.rule })),
    periods: r.periods.map((p) => ({
      item: int(p.item), version: int(p.version), index: int(p.index), endsAt: int(p.endsAt),
      record: p.record, createdAt: nint(p.createdAt), signer: p.signer,
      hasDoc: p.hasDoc, corrected: p.corrected, flags: [...p.flags],
    })),
    intro: r.intro,
  };
  return JSON.stringify(out);
}
