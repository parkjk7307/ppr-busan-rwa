/**
 * 라이브 데모에 더하는 시연 고객사 20곳(live-demo 브랜치, DECISIONS D-LIVE-27, 사용자 요청 2026-12-08:
 * "필수 문서가 다 채워진 기업들이나 다양하게 상황을 볼 수 있게 자산을 30개쯤").
 * 순수 계획만 본다(체인·서버에 닿지 않음). 모두 지어낸 이름이고 "모의"가 붙음.
 */
import { describe, it, expect } from 'vitest';
import { DOC_TYPE, requiredDocs } from '@ppr/core';
import { extraHoldersPlan, missingRequired } from '../lib/seed-plan-extra';
import { SHARED_HOLDER, WIND_ASSET, seedPlanV2 } from '../lib/seed-plan-v2';
import { MOCK_ASSET_NAMES } from '../../apps/web/lib/mock-history';

const plan = extraHoldersPlan();
const assets = plan.flatMap((h) => h.assets);

describe('extraHoldersPlan', () => {
  it('고객사 20곳, 자산 20건. 기존 10곳·해상풍력과 합쳐 31건', () => {
    expect(plan).toHaveLength(20);
    expect(assets).toHaveLength(20);
    expect(seedPlanV2().holders.flatMap((h) => h.assets).length + 1 + assets.length).toBe(31);
  });

  it('이메일·회사·자산 이름·식별값이 서로 다르고 기존 것과 겹치지 않음', () => {
    const old = seedPlanV2().holders;
    const emails = [...old.map((h) => h.email), SHARED_HOLDER.email, ...plan.map((h) => h.email)];
    const companies = [...old.map((h) => h.company), SHARED_HOLDER.company, ...plan.map((h) => h.company)];
    const names = [...old.flatMap((h) => h.assets.map((a) => a.name)), WIND_ASSET.name, ...assets.map((a) => a.name)];
    const ids = [...old.flatMap((h) => h.assets.map((a) => a.rawId)), WIND_ASSET.rawId, ...assets.map((a) => a.rawId)];
    for (const list of [emails, companies, names, ids]) expect(new Set(list).size).toBe(list.length);
  });

  it('모두 "모의" 표시가 든 지어낸 이름', () => {
    for (const h of plan) {
      expect(h.company).toContain('모의');
      expect(h.email).toMatch(/^seed-holder-\d{2}@demo\.ppr\.test$/);
      for (const a of h.assets) { expect(a.name).toContain('모의'); expect(a.rawId).toMatch(/^MOCK-/); }
    }
  });

  it('자산 종류 열 가지가 두 번씩', () => {
    for (let c = 1; c <= 10; c++) expect(assets.filter((a) => a.category === c)).toHaveLength(2);
  });

  it('상황이 다양함: 필수 문서를 모두 갖춘 곳 8곳 이상, 1~2개 남은 곳 5곳 이상, 3개 넘게 남은 곳 3곳 이상', () => {
    const missing = assets.map(missingRequired);
    expect(missing.filter((m) => m === 0).length).toBeGreaterThanOrEqual(8);
    expect(missing.filter((m) => m >= 1 && m <= 2).length).toBeGreaterThanOrEqual(5);
    expect(missing.filter((m) => m >= 3).length).toBeGreaterThanOrEqual(3);
  });

  it('문서는 플랫폼 문서 종류뿐이고 자산마다 2건 이상, 필수 문서 수를 세는 식이 맞음', () => {
    const codes = new Set(DOC_TYPE.map((d) => d.code));
    for (const a of assets) {
      expect(a.docs.length).toBeGreaterThanOrEqual(2);
      for (const d of a.docs) { expect(codes.has(d.docType!)).toBe(true); expect(d.fileName).toMatch(/\.pdf$/); }
      const have = new Set(a.docs.map((d) => d.docType));
      expect(missingRequired(a)).toBe(requiredDocs(a.category).filter((d) => !have.has(d)).length);
    }
  });

  it('자산마다 화면의 모의 이력(apps/web/lib/mock-history.ts)이 있어 지난 12달이 비어 보이지 않음', () => {
    for (const a of assets) expect(MOCK_ASSET_NAMES).toContain(a.name);
  });

  it('시연 자산 31건 모두에 고객사가 쓴 소개(모의)가 있다: 어떤 회사인지와 자산이 무엇인지, 500자 안, "[모의 소개]"로 시작(D-LIVE-33)', () => {
    const all = [
      ...seedPlanV2().holders.map((h) => ({ company: h.company as string, a: h.assets[0]! })),
      { company: SHARED_HOLDER.company as string, a: WIND_ASSET },
      ...plan.map((h) => ({ company: h.company, a: h.assets[0]! })),
    ];
    expect(all).toHaveLength(31);
    for (const { company, a } of all) {
      expect(a.intro, a.name).toBeTypeOf('string');
      expect(a.intro!.startsWith('[모의 소개] '), a.name).toBe(true);
      expect(a.intro!, a.name).toContain(company);
      expect([...a.intro!].length, a.name).toBeLessThanOrEqual(500);
      expect([...a.intro!].length, a.name).toBeGreaterThanOrEqual(60);
      for (const w of ['우량', '안전', '적합', '인증', '보증', '점수', '등급', '신뢰도', '총점', '별점', '추천', '유망']) expect(a.intro!, `${a.name}: ${w}`).not.toContain(w);
    }
  });

  it('판단으로 읽히는 말이 없다', () => {
    const text = JSON.stringify(plan);
    for (const w of ['우량', '안전', '적합', '인증', '보증', '점수', '등급', '신뢰도', '총점', '별점']) expect(text).not.toContain(w);
  });
});
