import { EMPTY_HASH, endedPeriods, periodEnd, toHex } from '@ppr/core';
import { judgeRecord } from './validity';
import type { Flag, ItemSummary, JudgeInput, JudgeResult, PeriodRow, RecordRow } from './types';

const HEX_EMPTY = toHex(EMPTY_HASH);
/** 빈 해시(32바이트 0)인지. 글자는 소문자 16진수(64자)만 받는다(P2-R3) */
function isEmptyHash(h: string): boolean {
  return h === HEX_EMPTY;
}

/**
 * 계산 시각(now)에 이미 있던 기록인가(5번 3.4절, 9.3절 "다시 계산": 그 시각보다 뒤에 올라온 기록은 뺌).
 * createdAt이 null(시각 계정이 없거나 맞지 않음)이면 언제 올라왔는지 모르므로 센다(ADR-0003, D-38, D-51).
 */
const existedAt = (row: RecordRow, now: number) => row.createdAt === null || row.createdAt <= now;

/**
 * JDG-03. 체인을 읽지 않는 순수한 계산. 서버와 브라우저가 같은 규칙을 쓴다:
 * now보다 뒤에 올라온 기록과 now보다 뒤에 시작한 약속 판은 없는 것으로 보고, 판의 끝이 now보다 뒤면 now까지만 센다.
 */
export function judgeAsset(input: JudgeInput): JudgeResult {
  const { asset, now } = input;
  const flagsByRow = new Map<RecordRow, Flag[]>();
  const outOfRuleRecords: JudgeResult['outOfRuleRecords'] = [];
  // (항목, 판, 주기) -> 정정 순번이 가장 큰 유효 기록
  const best = new Map<string, RecordRow>();
  for (const row of input.records) {
    if (!existedAt(row, now)) continue;
    const v = judgeRecord(input, row);
    if (!v.valid) { outOfRuleRecords.push({ record: row.address, rule: v.rule }); continue; }
    flagsByRow.set(row, v.flags);
    const key = `${row.item}:${row.version}:${row.period}`;
    const cur = best.get(key);
    if (!cur || row.correction > cur.correction) best.set(key, row);
  }
  const corrected = new Set<string>();
  for (const row of flagsByRow.keys()) if (row.correction > 0) corrected.add(`${row.item}:${row.version}:${row.period}`);

  // now보다 뒤에 시작한 판은 그때 없었음(판 번호는 시작 시각 순이라 앞쪽만 남고 번호는 그대로)
  const started = (c: { startsAt: number }) => c.startsAt <= now;
  const codes = [...new Set(asset.versions.filter(started).flatMap((c) => c.items.map((i) => i.code)))].sort((a, b) => a - b);
  const items: ItemSummary[] = [];
  const periods: PeriodRow[] = [];
  for (const code of codes) {
    let due = 0, records = 0, last: number | null = null, periodSec = 0;
    asset.versions.forEach((c, v) => {
      const it = c.items.find((i) => i.code === code);
      if (!it || !started(c)) return;
      periodSec = it.periodSec; // 가장 나중 판의 주기(지금 판에 없으면 그 항목이 있던 마지막 판)
      const until = Math.min(c.endsAt === 0 ? now : c.endsAt, now);
      const ended = endedPeriods(c.startsAt, it.periodSec, until);
      due += ended;
      for (let k = 0; k < ended; k++) {
        const rec = best.get(`${code}:${v}:${k}`);
        const row: PeriodRow = {
          item: code, version: v, index: k, endsAt: periodEnd(c.startsAt, it.periodSec, k),
          record: null, createdAt: null, signer: null, hasDoc: false, corrected: false, flags: [],
        };
        if (rec) {
          records++;
          if (rec.createdAt !== null && (last === null || rec.createdAt > last)) last = rec.createdAt;
          row.record = rec.address; row.createdAt = rec.createdAt; row.signer = asset.holder;
          row.hasDoc = !isEmptyHash(rec.docHash);
          row.corrected = corrected.has(`${code}:${v}:${k}`);
          row.flags = flagsByRow.get(rec) ?? [];
        }
        periods.push(row);
      }
    });
    items.push({ item: code, periodSec, due, records, lastRecordAt: last });
  }
  return {
    asset: asset.address, assetType: asset.assetType, registeredAt: asset.registeredAt,
    computedAt: now, slot: input.slot,
    // PF4-8(D-111): 계산 시각 뒤에 등록된 같은 식별값 자산은 그때 없었으므로 세지 않음(M-10과 같은 원칙)
    duplicates: input.duplicates.filter((d) => d.registeredAt <= now),
    items, outOfRule: outOfRuleRecords.length, outOfRuleRecords, periods, intro: null,
  };
}

/**
 * 브라우저의 "다시 계산"(5번 3.4절, 9.3절): 서버 응답의 computedAt을 현재 시각으로, slot을 그대로 넣어 judgeAsset을 돌린다.
 * 같은 체인 상태라면 서버의 toCanonicalJson과 글자 단위로 같다(TC-JDG-10).
 */
export function recompute(input: JudgeInput, at: { computedAt: number; slot: number }): JudgeResult {
  return judgeAsset({ ...input, now: at.computedAt, slot: at.slot });
}
