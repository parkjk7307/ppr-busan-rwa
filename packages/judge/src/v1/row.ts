/**
 * API-02 자산 목록의 한 줄(7-1번 8.3절, 5번 탭 2.3절). 중계 서버(apps/relay/src/assets.ts)와 화면(apps/web/lib/api.ts)이 함께 쓴다(PF-9).
 * computedAt·slot은 그 자산을 계산한 체인 시각과 블록 번호(브라우저의 "다시 계산"이 비교함).
 */
import type { JudgeResult } from './types';

export type AssetRow = {
  asset: string; assetType: number; registeredAt: number; computedAt: number; slot: number;
  records: number; lastRecordAt: number | null; duplicates: number;
  /** 공개 소개(P4-10). 판정기 결과에서는 null, 중계 서버가 줄마다 합침 */
  intro: string | null;
};

export function toRow(r: JudgeResult): AssetRow {
  let last: number | null = null;
  for (const i of r.items) if (i.lastRecordAt !== null && (last === null || i.lastRecordAt > last)) last = i.lastRecordAt;
  return {
    asset: r.asset, assetType: r.assetType, registeredAt: r.registeredAt, computedAt: r.computedAt, slot: r.slot,
    records: r.items.reduce((s, i) => s + i.records, 0), lastRecordAt: last, duplicates: r.duplicates.length, intro: r.intro,
  };
}
