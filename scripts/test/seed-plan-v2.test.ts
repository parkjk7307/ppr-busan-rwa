/**
 * 2판 시연 자료 계획(scripts/lib/seed-plan-v2.ts, 2판 M2, 설계서 5.8절 "다양한 자산 종류, 허구 이름, 모의 표시"). 순수 함수만 본다.
 * - 자산 10건이 자산 종류 10가지를 한 번씩, 회사·자산 이름은 지어낸 것이고 모두 "모의"가 붙음
 * - 자산마다 문서 여러 건, 전체에 고쳐 올리기(정정) 1건 이상, 직접 입력 문서 1건 이상
 * - 판단으로 읽히는 말이 없음(CLAUDE.md), 원본 파일에도 "모의" 표시와 실제 식별값·정확한 금액이 없음
 * - 같은 계획을 다시 돌리면 체인에 이미 있는 문서는 건너뜀(planDocUploads)
 */
import { describe, it, expect } from 'vitest';
import { ASSET_CATEGORY, isCustomDocType, requiredDocs } from '@ppr/core';
import { mockDocFile, planDocUploads, seedPlanV2 } from '../lib/seed-plan-v2';

const BANNED = ['우량', '안전', '적합', '인증', '보증', '점수', '등급', '신뢰도', '총점', '별점'];

describe('seedPlanV2', () => {
  const plan = seedPlanV2();
  it('자산 10건이 자산 종류 10가지를 한 번씩', () => {
    expect(plan.holders.flatMap((h) => h.assets).map((a) => a.category).sort((x, y) => x - y)).toEqual(ASSET_CATEGORY.map((c) => c.code));
  });
  it('회사·자산 이름에 모두 "모의", 이름이 겹치지 않음, 이메일은 시연용 주소', () => {
    const names = plan.holders.map((h) => h.company);
    expect(names.every((n) => n.includes('모의'))).toBe(true);
    expect(new Set(names).size).toBe(names.length);
    const assets = plan.holders.flatMap((h) => h.assets);
    expect(assets.every((a) => a.name.includes('모의'))).toBe(true);
    expect(new Set(assets.map((a) => a.rawId)).size).toBe(10);
    expect(plan.holders.every((h) => /@demo\.ppr\.test$/.test(h.email))).toBe(true);
  });
  it('자산마다 문서 3건 이상, 필수 문서 칸이 일부 비어 있는 자산도 있음(사실 그대로 보이게)', () => {
    const assets = plan.holders.flatMap((h) => h.assets);
    expect(assets.every((a) => a.docs.length >= 3)).toBe(true);
    const missing = assets.filter((a) => requiredDocs(a.category).some((d) => !a.docs.some((x) => x.docType === d)));
    expect(missing.length).toBeGreaterThan(0);
  });
  it('고쳐 올리기 1건 이상(앞 문서를 고침), 직접 입력 문서 1건 이상', () => {
    const docs = plan.holders.flatMap((h) => h.assets).flatMap((a) => a.docs);
    const fixes = docs.filter((d) => d.fixOf !== undefined);
    expect(fixes.length).toBeGreaterThanOrEqual(1);
    for (const a of plan.holders.flatMap((h) => h.assets)) {
      for (const d of a.docs.filter((x) => x.fixOf !== undefined)) {
        const orig = a.docs[d.fixOf!]!;
        expect(orig.fixOf).toBeUndefined();
        expect(d.docType ?? d.customName).toEqual(orig.docType ?? orig.customName);
      }
    }
    expect(docs.some((d) => d.customName !== undefined && d.docType === undefined)).toBe(true);
  });
  it('기간 표시는 YYYY 또는 YYYY-MM 또는 빈 글', () => {
    for (const d of plan.holders.flatMap((h) => h.assets).flatMap((a) => a.docs)) expect(d.period).toMatch(/^(\d{4}(-(0[1-9]|1[0-2]))?)?$/);
  });
  it('판단으로 읽히는 말이 없음', () => {
    const text = JSON.stringify(plan);
    for (const w of BANNED) expect(text).not.toContain(w);
  });
});

describe('mockDocFile', () => {
  it('모의 표시가 있고 같은 입력이면 같은 바이트, 다른 문서면 다른 바이트', () => {
    const a = mockDocFile('모의 자산', '보험증권', '2026', 0);
    expect(new TextDecoder().decode(a)).toContain('모의');
    expect(mockDocFile('모의 자산', '보험증권', '2026', 0)).toEqual(a);
    expect(mockDocFile('모의 자산', '보험증권', '2026', 1)).not.toEqual(a);
  });
});

describe('planDocUploads: 체인에 이미 있는 문서는 건너뜀', () => {
  it('문서 종류마다 올라간 원본 수만큼 앞 문서를 건너뛰고, 고쳐 올리기는 원본이 체인에 있고 정정이 아직 없을 때만', () => {
    const docs = [
      { docType: 3, period: '2025', fileName: 'a' },
      { docType: 3, period: '2026', fileName: 'b' },
      { docType: 1, period: '2026', fileName: 'c' },
      { docType: 3, period: '2026', fileName: 'b2', fixOf: 1, reason: 1 as const },
    ];
    // 체인: 문서 3의 원본 1건(순번 0)만 있음
    const r = planDocUploads(docs, { counters: { 3: 1 }, corrections: {} });
    expect(r.map((x) => [x.index, x.seq, x.correction])).toEqual([[1, 1, 0], [2, 0, 0], [3, 1, 1]]);
    // 모두 올라갔으면 빈 목록
    expect(planDocUploads(docs, { counters: { 3: 2, 1: 1 }, corrections: { '3:1': 1 } })).toEqual([]);
  });
  it('직접 입력 문서는 docType 대신 customType(서버가 준 번호)로 셈', () => {
    const docs = [{ customName: '모의 보관 계약', period: '', fileName: 'x' }];
    expect(planDocUploads(docs, { counters: {}, corrections: {} }, { '모의 보관 계약': 0x8000 })).toEqual([{ index: 0, docType: 0x8000, seq: 0, correction: 0 }]);
    expect(isCustomDocType(0x8000)).toBe(true);
  });
});
