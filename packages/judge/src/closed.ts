// 7-1번 탭 6.5절 닫힌 기록 찾기. DECISIONS.md D-11로 필수가 됨.
// 7-1번 탭 2.1절의 파일 목록에 이 일을 맡는 파일이 없어 따로 둔다 (판정기 안, 순수한 계산).
//
// 하는 일
// 1. closedProbes: 유효한 기록이 없는 끝난 주기마다, 보유자가 정정 순번 0으로 올렸다면 생겼을 기록의 자리를 고른다.
//    load.ts가 이 자리로 recordNonce → 기록 주소를 계산해 그 주소의 거래 이력을 읽는다.
// 2. closedPeriodKeys: 보유자의 기록 주소 가운데 닫기 거래가 있었던 주기 자리를 찾는다.
//    기록이 없는 주기면 "닫힌 기록", 기록이 있으면 "닫은 뒤 같은 고유 번호로 다시 올린 기록"이고, 둘 다 표시는 closed.
import { endedSlots, periodKey } from "./summary";
import { checkRecord } from "./validity";
import type { Addr, JudgeInput, RecordHistory } from "./types";

export interface ClosedProbe {
  item: number;
  version: number;
  period: number;
  correction: number;
  signer: Addr;
}

export function closedProbes(input: Pick<JudgeInput, "asset" | "records" | "now">): ClosedProbe[] {
  const { asset, now } = input;
  const filled = new Set(
    input.records
      .filter((r) => r.createdAt <= now && checkRecord(asset, r, now).valid)
      .map((r) => periodKey(r.item, r.version, r.period)),
  );
  return endedSlots(asset, now)
    .filter((s) => !filled.has(periodKey(s.item, s.version, s.index)))
    .map((s) => ({ item: s.item, version: s.version, period: s.index, correction: 0, signer: asset.holder }));
}

/** 보유자 주소의 이력에 계산 시각 이전의 닫기 거래가 있는 주기 자리. 다른 서명자의 기록은 세지 않으므로 보지 않음 */
export function closedPeriodKeys(history: RecordHistory[], holder: Addr, now: number): Set<string> {
  const keys = new Set<string>();
  for (const h of history) {
    if (h.signer !== holder) continue;
    if (h.events.some((e) => e.kind === "close" && e.at <= now)) keys.add(periodKey(h.item, h.version, h.period));
  }
  return keys;
}
