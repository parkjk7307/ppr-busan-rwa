// 7-1번 탭 6.5절 닫힌 기록 찾기. DECISIONS.md D-11로 필수가 됨.
// 7-1번 탭 2.1절의 파일 목록에 이 일을 맡는 파일이 없어 따로 둔다 (판정기 안, 순수한 계산).
//
// 하는 일
// 1. closedProbes: 보유자가 올렸다면 생겼을 기록의 자리 가운데, 지금 계정이 없어 이력을 따로 읽어야 하는 곳을 고른다.
//    (가) 유효한 기록이 없는 끝난 주기마다 정정 순번 0 (6.5절 문장 그대로)
//    (나) 유효한 기록이 있는 끝난 주기에서, 남아 있는 가장 작은 정정 순번 m이 0보다 크면 순번 0..m-1
//        (원래 기록만 닫고 정정을 남긴 경우를 찾기 위해. m 아래 자리는 처음부터 비었을 수도, 닫혔을 수도 있어 이력을 읽어 가린다)
//    load.ts가 이 자리로 recordNonce → 기록 주소를 계산해 그 주소의 거래 이력을 읽는다.
//    (나)는 보통 0건이라 조회 수는 늘지 않고, 정정 순번 사이의 빈 자리(0과 2가 있고 1이 없음)는 보지 않는다.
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
  // 주기 자리마다 남아 있는 유효한 기록의 가장 작은 정정 순번 (유효하면 서명자는 보유자)
  const minCorrection = new Map<string, number>();
  for (const r of input.records) {
    if (r.createdAt > now || !checkRecord(asset, r, now).valid) continue;
    const k = periodKey(r.item, r.version, r.period);
    minCorrection.set(k, Math.min(minCorrection.get(k) ?? r.correction, r.correction));
  }
  return endedSlots(asset, now).flatMap((s) => {
    const n = minCorrection.get(periodKey(s.item, s.version, s.index)) ?? 1; // 기록이 없으면 순번 0 하나
    return Array.from({ length: n }, (_, c) => ({ item: s.item, version: s.version, period: s.index, correction: c, signer: asset.holder }));
  });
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
