/**
 * 서류의 출처 구분(live-demo 브랜치, DECISIONS D-LIVE-6, 사용자 결정 2026-12-08, 데모데이용, 정의서 밖, 종류 기준 임시값).
 * - 발급처가 있는 서류 / 고객사가 만든 서류. 지금은 문서 종류 기준(서류마다 고르게 하는 것은 다음 단계)
 * - 자산 상세 기록 목록: 기록마다 글자. 카드: "발급처가 있는 서류 N건 · 고객사 작성 M건"
 */
import { describe, it, expect } from 'vitest';
import { CUSTOM_DOC_TYPE_MIN, DOC_TYPE } from '@ppr/core';
import { COPY } from '../lib/copy';
import { FORBIDDEN_WORDS } from '../lib/copy-rules';
import { ISSUED_DOC_TYPES, SELF_DOC_TYPES, docSource, docSourceCounts, docSourceText } from '../lib/doc-source';
import { toAssetDetail } from '../lib/asset-view';
import { toCard } from '../lib/market-view';
import { MOCK_ASSET_NAMES, mockHistoryFor } from '../lib/mock-history';
import { MARKET_FIXTURE } from './fixtures/judge-v2';

describe('문서 종류별 기본 구분(한곳의 상수)', () => {
  it('발급처가 있는 서류 9종, 고객사가 만든 서류 6종 + 직접 입력', () => {
    expect(ISSUED_DOC_TYPES).toEqual([1, 2, 3, 6, 8, 12, 13, 14, 15]);
    expect(SELF_DOC_TYPES).toEqual([4, 5, 7, 9, 10, 11]);
    // 카탈로그의 모든 종류가 둘 가운데 하나에 꼭 하나씩
    const all = [...ISSUED_DOC_TYPES, ...SELF_DOC_TYPES].sort((a, b) => a - b);
    expect(all).toEqual(DOC_TYPE.map((d) => d.code));
  });

  it('docSource: 종류 번호 → issued / self. 직접 입력(0x8000~)과 모르는 번호는 고객사 작성', () => {
    expect(docSource(1)).toBe('issued');
    expect(docSource(15)).toBe('issued');
    expect(docSource(4)).toBe('self');
    expect(docSource(7)).toBe('self');
    expect(docSource(CUSTOM_DOC_TYPE_MIN)).toBe('self');
    expect(docSource(0xffff)).toBe('self');
    expect(docSource(99)).toBe('self');
  });

  it('화면 글자는 COPY에서', () => {
    expect(docSourceText(2)).toBe(COPY.market.docSource.issued);
    expect(docSourceText(11)).toBe(COPY.market.docSource.self);
    expect(COPY.market.docSource.issued).toBe('발급처 있음');
    expect(COPY.market.docSource.self).toBe('고객사 작성');
  });

  it('건수: 기록마다 셈', () => {
    expect(docSourceCounts([{ docType: 1 }, { docType: 4 }, { docType: 6 }, { docType: 0x8001 }, { docType: 6 }])).toEqual({ issued: 3, self: 2 });
    expect(docSourceCounts([])).toEqual({ issued: 0, self: 0 });
  });
});

describe('자산 상세 기록 목록과 카드', () => {
  const f = MARKET_FIXTURE[0]!; // 위스키

  it('기록 목록의 줄마다 구분(source)이 있고 종류 기준과 같음', () => {
    const v = toAssetDetail(f.result, f.meta, null, { cluster: 'devnet', rpcUrl: 'https://api.devnet.solana.com' });
    expect(v.records.length).toBeGreaterThan(0);
    for (const r of v.records) expect(r.source).toBe(docSource(r.docType));
    expect(v.records.some((r) => r.source === 'issued')).toBe(true);
    expect(v.records.some((r) => r.source === 'self')).toBe(true);
  });

  it('카드의 건수 = 판정 결과 기록을 종류 기준으로 나눈 수, 합은 모든 기록 수', () => {
    for (const x of MARKET_FIXTURE) {
      const c = toCard(x.result, x.meta, null);
      expect(c.sourceCounts).toEqual(docSourceCounts(x.result.records));
      expect(c.sourceCounts.issued + c.sourceCounts.self).toBe(c.total);
    }
  });
});

describe('모의 이력에도 같은 방식', () => {
  it('모의 기록마다 문서 종류가 있어 같은 구분이 붙음. 발급처 있는 쪽과 고객사 작성 쪽이 모두 있음', () => {
    const now = Math.floor(Date.parse('2026-12-08T10:00:00+09:00') / 1000);
    const types = MOCK_ASSET_NAMES.flatMap((n) => mockHistoryFor(n, now)!.map((u) => u.docType));
    expect(types.every((d) => typeof d === 'number')).toBe(true);
    expect(types.some((d) => docSource(d!) === 'issued')).toBe(true);
    expect(types.some((d) => docSource(d!) === 'self')).toBe(true);
  });
});

describe('새 화면 글자(COPY.market.docSource)', () => {
  const all = Object.values(COPY.market.docSource);
  it('도움말 한 줄은 종류 기준임을 밝힘', () => {
    expect(COPY.market.docSource.help).toBe('발급처가 있는 서류는 그 발급처에 내용을 다시 확인할 수 있어요. 고객사가 만든 서류는 올린 뒤 바뀌지 않았는지만 확인돼요. (지금은 문서 종류 기준)');
  });
  it('금지어와 "검증됨·확인됨·믿을 수 있는"이 글자 일부로도 없음', () => {
    for (const w of [...FORBIDDEN_WORDS, '검증됨', '확인됨', '믿을 수 있는']) {
      expect(all.filter((s) => s.includes(w)), w).toEqual([]);
    }
  });
});
