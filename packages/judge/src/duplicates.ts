// 7-1번 탭 2.1절 duplicates.ts: JDG-04 중복 표시 (3번 탭 4.4절).
// 체인에서 찾는 일은 load.ts(loadDuplicates)가 하고, 여기서는 순수하게 정리만 한다. 어느 쪽이 진짜인지는 판정하지 않는다.
import { cmpStr } from "./summary";
import type { Addr, DuplicateRow } from "./types";

/** 자기 자신과 계산 시각 뒤의 등록을 빼고, 등록 시각 순(같으면 주소 순)으로 */
export function duplicateRows(self: Addr, found: DuplicateRow[], now: number): DuplicateRow[] {
  return found
    .filter((d) => d.asset !== self && d.registeredAt <= now)
    .map((d) => ({ asset: d.asset, registeredAt: d.registeredAt }))
    .sort((a, b) => a.registeredAt - b.registeredAt || cmpStr(a.asset, b.asset));
}
