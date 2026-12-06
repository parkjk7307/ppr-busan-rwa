import { describe, it, expect } from 'vitest';
import { toRow, type AssetRow, type JudgeResult } from '../../src/v1';

// API-02 한 줄(PF-9): 중계 서버와 화면이 같은 함수를 씀. 자세한 경우는 apps/relay/test/assets.test.ts
describe('toRow(API-02 한 줄)', () => {
  it('판정 결과에서 목록 한 줄을 만든다', () => {
    const r: AssetRow = toRow({
      asset: 'A', assetType: 1, registeredAt: 5, computedAt: 9, slot: 1, duplicates: [], outOfRule: 0, outOfRuleRecords: [], periods: [], intro: null,
      items: [{ item: 1, periodSec: 5, due: 2, records: 2, lastRecordAt: 7 }],
    } as JudgeResult);
    expect(r).toEqual({ asset: 'A', assetType: 1, registeredAt: 5, computedAt: 9, slot: 1, records: 2, lastRecordAt: 7, duplicates: 0, intro: null });
  });

  it('intro를 그대로 옮긴다(판정기는 null, 서버가 공개 소개를 합침, P4-09·10)', () => {
    const base = { asset: 'A', assetType: 1, registeredAt: 5, computedAt: 9, slot: 1, duplicates: [], outOfRule: 0, outOfRuleRecords: [], periods: [], items: [] };
    expect(toRow({ ...base, intro: '소개' } as JudgeResult).intro).toBe('소개');
    expect(toRow({ ...base, intro: null } as JudgeResult).intro).toBeNull();
  });
});
