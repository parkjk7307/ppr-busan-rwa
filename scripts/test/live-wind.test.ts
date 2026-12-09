/**
 * 부산 앞바다 해상풍력 모의 자산(live-demo 브랜치, DECISIONS D-LIVE-15, 사용자 결정 2026-12-08, 데모데이용).
 * - 공용 고객사(judge-holder@demo.ppr.test) 몫. 자산 종류 6(에너지 설비), 필수 문서를 모두 갖춤, 이름에 "모의", "다대포" 없음
 * - 원본 파일은 "모의" 표시, 체인에는 이름·금액·식별값을 올리지 않음(체인에 가는 것은 자산 종류·식별값 해시·문서 해시뿐)
 * - 모의 자동 응답: 공용 고객사는 이 자산의 요청만 자동 수락(나머지는 심사위원이 직접)
 */
import { describe, it, expect } from 'vitest';
import { requiredDocs } from '@ppr/core';
import { SHARED_HOLDER, WIND_ASSET, mockDocFile, planDocUploads, sharedHolderPlan } from '../lib/seed-plan-v2';
import { autoReplyAssets, shouldAutoReply } from '../lib/mock-reply';

const BANNED = ['우량', '안전', '적합', '인증', '보증', '점수', '등급', '신뢰도', '총점', '별점', '다대포'];

describe('해상풍력 모의 자산 계획', () => {
  it('공용 고객사 몫, 자산 종류 6, 이름에 "모의"', () => {
    expect(SHARED_HOLDER.email).toBe('judge-holder@demo.ppr.test');
    expect(sharedHolderPlan().assets).toEqual([WIND_ASSET]);
    expect(WIND_ASSET.category).toBe(6);
    expect(WIND_ASSET.name).toBe('부산 앞바다 해상풍력 발전소(모의)');
    expect(WIND_ASSET.rawId.startsWith('MOCK-')).toBe(true);
  });

  it('필수 문서를 모두 갖추고, 정산 여러 달·인허가 둘·정기검사·REC 공문이 있음', () => {
    const types = WIND_ASSET.docs.map((d) => d.docType);
    for (const r of requiredDocs(6)) expect(types, `필수 ${r}`).toContain(r);
    expect(types.filter((t) => t === 6).length).toBeGreaterThanOrEqual(3);
    expect(types.filter((t) => t === 14).length).toBe(2);
    expect(types).toContain(4);
    expect(types).toContain(15);
  });

  it('올릴 계획: 처음이면 모두, 다시 돌리면 이미 있는 것은 건너뜀', () => {
    expect(planDocUploads(WIND_ASSET.docs, { counters: {}, corrections: {} })).toHaveLength(WIND_ASSET.docs.length);
    const counters: Record<number, number> = {};
    for (const d of WIND_ASSET.docs) counters[d.docType!] = (counters[d.docType!] ?? 0) + 1;
    expect(planDocUploads(WIND_ASSET.docs, { counters, corrections: {} })).toEqual([]);
  });

  it('판단으로 읽히는 말·실제 사업 이름이 없음, 원본 파일에 "모의" 표시', () => {
    const texts = [WIND_ASSET.name, WIND_ASSET.howItEarns, WIND_ASSET.region, ...WIND_ASSET.docs.map((d) => d.fileName)];
    for (const w of BANNED) expect(texts.filter((t) => t.includes(w)), w).toEqual([]);
    const file = new TextDecoder().decode(mockDocFile(WIND_ASSET.name, '정산 내역', '2026-11', 0));
    expect(file).toContain('[모의 자료]');
    expect(/\d{1,3}(,\d{3})+원|\d+원/.test(file)).toBe(false);
  });
});

describe('모의 자동 응답 대상', () => {
  const row = (asset: string, status = 'pending') => ({ asset, status });
  it('시연 고객사 10곳은 모든 요청, 공용 고객사는 해상풍력 자산 요청만', () => {
    const shared = new Set(['WindAsset111']);
    expect(shouldAutoReply('seed-holder-01@demo.ppr.test', row('Any'), shared)).toBe(true);
    expect(shouldAutoReply(SHARED_HOLDER.email, row('WindAsset111'), shared)).toBe(true);
    expect(shouldAutoReply(SHARED_HOLDER.email, row('OtherAsset'), shared)).toBe(false);
    expect(shouldAutoReply(SHARED_HOLDER.email, row('WindAsset111'), new Set())).toBe(false);
  });
  it('해상풍력 자산 주소는 live:wind가 쓴 파일이나 MOCK_SHARED_ASSETS에서', () => {
    expect([...autoReplyAssets({ env: 'A1, A2', file: null })]).toEqual(['A1', 'A2']);
    expect([...autoReplyAssets({ env: undefined, file: '{"asset":"W1"}' })]).toEqual(['W1']);
    expect([...autoReplyAssets({ env: undefined, file: 'not json' })]).toEqual([]);
    expect([...autoReplyAssets({ env: undefined, file: null })]).toEqual([]);
  });
});
