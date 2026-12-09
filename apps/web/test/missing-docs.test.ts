/**
 * 빠진 필수 문서 알림(live-demo 브랜치, DECISIONS D-LIVE-10, 사용자 결정 2026-12-08, 데모데이용).
 * - 고객사의 내 자산 화면(2판에 이미 있음: lib/holder.ts missing + "올리기")과 자산 상세(내 자산일 때)에 "이 자산에 아직 없는 필수 문서"
 * - 각 줄에서 바로 올리기(/holder/upload?asset=&doc=). 이메일 알림은 하지 않음
 */
import { describe, it, expect } from 'vitest';
import { requiredDocs } from '@ppr/core';
import { COPY } from '../lib/copy';
import { FORBIDDEN_WORDS } from '../lib/copy-rules';
import { toAssetDetail, uploadHref } from '../lib/asset-view';
import type { Account } from '../lib/session';
import { MARKET_FIXTURE } from './fixtures/judge-v2';

const env = { cluster: 'devnet' as const, rpcUrl: 'https://api.devnet.solana.com' };

describe('자산 상세의 아직 없는 필수 문서', () => {
  it('missing = requiredDocs 가운데 올리지 않은 것, requiredDocs 차례', () => {
    for (const x of MARKET_FIXTURE) {
      const v = toAssetDetail(x.result, x.meta, null, env);
      const have = new Set(x.result.records.map((r) => r.docType));
      expect(v.missing.map((m) => m.docType)).toEqual(requiredDocs(x.result.assetType).filter((d) => !v.required.find((r) => r.docType === d)!.has));
      for (const m of v.missing) expect(have.has(m.docType) && v.required.find((r) => r.docType === m.docType)!.has).toBe(false);
    }
  });

  it('덜 갖춘 자산(매출채권 묶음)은 빠진 문서가 있고, 다 갖춘 자산(위스키)은 없음', () => {
    const partial = MARKET_FIXTURE.find((x) => x.meta.name === '식자재 납품 매출채권 묶음')!;
    const full = MARKET_FIXTURE[0]!;
    expect(toAssetDetail(partial.result, partial.meta, null, env).missing.length).toBeGreaterThan(0);
    expect(toAssetDetail(full.result, full.meta, null, env).missing).toEqual([]);
  });

  it('올리기 링크는 고객사 올리기 화면의 자산·문서 자리(내 자산 화면과 같은 주소)', () => {
    expect(uploadHref('AssetAddr111', 4)).toBe('/holder/upload?asset=AssetAddr111&doc=4');
  });

  it('보이는 사람: 내 자산(보유자 계정의 열쇠 = 자산의 보유자)일 때만 mine', () => {
    const x = MARKET_FIXTURE.find((y) => y.meta.name === '식자재 납품 매출채권 묶음')!;
    const holder: Account = { id: 'h', email: 'h', role: 'holder', kyc: 'approved', company: null, signer: x.result.holder };
    expect(toAssetDetail(x.result, x.meta, holder, env).card.mine).toBe(true);
    expect(toAssetDetail(x.result, x.meta, null, env).card.mine).toBe(false);
  });
});

describe('화면 글자', () => {
  it('제목과 금지어', () => {
    expect(COPY.market.missingTitle).toBe('이 자산에 아직 없는 필수 문서');
    for (const w of FORBIDDEN_WORDS) expect([COPY.market.missingTitle, COPY.market.missingLead, COPY.market.missingNone].some((s) => s.includes(w)), w).toBe(false);
  });
});
