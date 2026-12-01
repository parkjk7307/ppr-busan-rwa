// 7-1번 탭 2.1절 summary.ts: JDG-03 자산 요약 (7-1번 탭 6.3절, 3번 탭 4.4절, 5번 탭 3.4절).
// 주기 계산은 packages/core의 endedPeriods, periodEnd만 쓴다 (CLAUDE.md 4절).
import { endedPeriods, periodEnd, type Item } from "@ppr/core";
import { FLAG_ORDER, type Flag, type ItemSummary, type JudgeAsset, type PeriodRow, type RecordRow } from "./types";

/** 주기 자리 (항목, 약속 판, 주기 번호)를 가리키는 열쇠 */
export const periodKey = (item: number, version: number, period: number) => `${item}:${version}:${period}`;

/** 글자 비교. 지역 설정에 따라 달라지지 않게 localeCompare를 쓰지 않음 (TC-JDG-10) */
export const cmpStr = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** 계산 시각 now에서 본 약속 판 하나 */
export interface VersionWindow {
  version: number;
  startsAt: number; // S
  /** 그 판에서 주기를 세는 끝: min(E, now). 지금 판(E = 0)은 now (7-1번 탭 6.3절 1번) */
  until: number;
  /** E가 있고 now 이전이라 더는 주기가 끝나지 않는 판 */
  finished: boolean;
  items: Item[];
}

/**
 * now에 이미 시작한 판만 돌려준다. now보다 뒤에 시작한 판은 아직 없는 것으로 본다.
 * 서버가 계산한 computedAt을 브라우저가 그대로 넣어 다시 계산할 때, 그 사이에 약속이 바뀌었어도 같은 결과가 나오게 하기 위해서다 (5번 탭 3.4절).
 */
export function versionWindows(asset: JudgeAsset, now: number): VersionWindow[] {
  const out: VersionWindow[] = [];
  asset.versions.forEach((v, version) => {
    if (v.startsAt > now) return;
    const finished = v.endsAt !== 0 && v.endsAt <= now;
    out.push({ version, startsAt: v.startsAt, until: finished ? v.endsAt : now, finished, items: v.items });
  });
  return out;
}

/** 판 w에서 주기 P의 끝난 주기 수. 끝 시각에 걸쳐 있던 주기는 세지 않음 */
export const endedCount = (w: VersionWindow, periodSec: number) => endedPeriods(w.startsAt, periodSec, w.until);

/** 끝난 주기 한 칸 */
export interface PeriodSlot {
  item: number;
  version: number;
  index: number;
  endsAt: number;
}

/** 모든 항목·판의 끝난 주기. 오래된 것부터 (끝 시각, 항목, 판, 주기 번호 순) */
export function endedSlots(asset: JudgeAsset, now: number): PeriodSlot[] {
  const slots: PeriodSlot[] = [];
  for (const w of versionWindows(asset, now)) {
    for (const it of w.items) {
      const n = endedCount(w, it.periodSec);
      for (let k = 0; k < n; k++) slots.push({ item: it.code, version: w.version, index: k, endsAt: periodEnd(w.startsAt, it.periodSec, k) });
    }
  }
  return slots.sort((a, b) => a.endsAt - b.endsAt || a.item - b.item || a.version - b.version || a.index - b.index);
}

/**
 * JDG-03. valid는 JDG-01이 유효로 본 기록(계산 시각 이전에 올라온 것)만.
 * flagsOf는 기록에 붙는 해지·유출 표시, closedKeys는 닫힌 기록이 있었던 주기 자리 (closed.ts).
 */
export function summarize(
  asset: JudgeAsset,
  valid: RecordRow[],
  now: number,
  flagsOf: (r: RecordRow) => Flag[],
  closedKeys: Set<string>,
): { items: ItemSummary[]; periods: PeriodRow[] } {
  const windows = versionWindows(asset, now);

  // 3. (항목, 판, 주기 번호)로 묶고, 정정 순번이 가장 큰 기록을 앞에 둠
  const groups = new Map<string, RecordRow[]>();
  for (const r of valid) {
    const k = periodKey(r.item, r.version, r.period);
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  for (const g of groups.values()) g.sort((a, b) => b.correction - a.correction || cmpStr(a.address, b.address));

  const slots = endedSlots(asset, now);

  // 항목마다 한 줄. 항목 코드 순
  const codes = [...new Set(windows.flatMap((w) => w.items.map((i) => i.code)))].sort((a, b) => a - b);
  const items: ItemSummary[] = codes.map((code) => {
    let periodSec = 0;
    let due = 0;
    for (const w of windows) {
      const it = w.items.find((i) => i.code === code);
      if (!it) continue;
      periodSec = it.periodSec; // 지금 약속(그 항목이 들어 있는 가장 나중 판)의 주기 길이
      due += endedCount(w, it.periodSec); // 2. 판마다 세어 더함
    }
    let records = 0;
    let lastRecordAt: number | null = null;
    for (const s of slots) {
      if (s.item !== code) continue;
      const g = groups.get(periodKey(s.item, s.version, s.index));
      if (!g) continue;
      records += 1; // 4. 정정이 있어도 한 주기는 1 (0번 탭 ①)
      for (const r of g) if (lastRecordAt === null || r.createdAt > lastRecordAt) lastRecordAt = r.createdAt; // 5.
    }
    return { item: code, periodSec, due, records, lastRecordAt };
  });

  // 6. 끝난 주기마다 한 줄. 기록이 없는 주기는 값이 null (0번 탭 ⑦)
  const periods: PeriodRow[] = slots.map((s) => {
    const key = periodKey(s.item, s.version, s.index);
    const top = groups.get(key)?.[0];
    const flags = new Set<Flag>(top ? flagsOf(top) : []);
    if (closedKeys.has(key)) flags.add("closed");
    return {
      item: s.item,
      version: s.version,
      index: s.index,
      endsAt: s.endsAt,
      record: top ? top.address : null,
      createdAt: top ? top.createdAt : null,
      signer: top ? top.signer : null,
      hasDoc: top ? top.docHash.some((b) => b !== 0) : false, // 원본 해시가 EMPTY_HASH(0으로 채움)가 아니면 원본 있음
      corrected: top ? top.correction > 0 : false,
      flags: FLAG_ORDER.filter((f) => flags.has(f)),
    };
  });

  return { items, periods };
}
