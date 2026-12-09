/**
 * 내 자산 카드의 "달마다 올린 기록"(노선 위의 역, live-demo 브랜치, DECISIONS D-LIVE-24).
 * 둘러보기 줄과 같은 계산(monthStrip): 등록한 달부터 최근 12달, 그달에 하나라도 올렸으면 채운 역. 판단 없이 사실만.
 */
import { describe, it, expect } from 'vitest';
import { toHolderAssetView, type HolderAsset } from '../lib/holder';
import { monthStrip, toCard } from '../lib/market-view';
import { MARKET_FIXTURE } from './fixtures/judge-v2';

const asHolder = (i: number): HolderAsset => {
  const f = MARKET_FIXTURE[i]!;
  return { result: f.result, name: f.meta.name, named: true, meta: { name: f.meta.name, region: f.meta.region, howItEarns: f.meta.howItEarns }, labels: new Map(), periods: {} } as HolderAsset;
};

describe('toHolderAssetView의 strip', () => {
  it('기록의 올린 때로 만든 달 칸(둘러보기 카드와 같은 값)', () => {
    for (let i = 0; i < MARKET_FIXTURE.length; i++) {
      const h = asHolder(i);
      const v = toHolderAssetView(h);
      const r = h.result;
      expect(v.strip).toEqual(monthStrip(r.records.map((x) => x.createdAt), r.registeredAt, r.computedAt));
      expect(v.strip).toEqual(toCard(r, { name: h.name, region: '', howItEarns: null }, null).strip);
    }
  });
  it('자산 종류 번호와 지역(노선 색 표시와 카드 머리에 씀)', () => {
    const v = toHolderAssetView(asHolder(0));
    expect(v.category).toBe(MARKET_FIXTURE[0]!.result.assetType);
    expect(v.region).toBe(MARKET_FIXTURE[0]!.meta.region);
    expect(toHolderAssetView({ ...asHolder(0), meta: null }).region).toBeNull();
  });
});

// 와이어플로우 "고객사 가 · 내 자산"에 맞춤(D-LIVE-28)
import { requestBanner } from '../lib/holder';
import { lineStrip } from '../lib/line-strip';
import { COPY, t } from '../lib/copy';

describe('toHolderAssetView의 line(늘 열두 달)', () => {
  it('지금 달까지 열두 역, 공개 장부 기록만으로(내 자산에는 모의 이력을 겹치지 않음)', () => {
    for (let i = 0; i < MARKET_FIXTURE.length; i++) {
      const h = asHolder(i);
      const v = toHolderAssetView(h);
      const r = h.result;
      expect(v.line.cells).toHaveLength(12);
      expect(v.line.mock).toBe(false);
      expect(v.line).toEqual(lineStrip({ strip: v.strip, docTimes: r.records.map((x) => ({ docType: x.docType, at: x.createdAt })), now: r.computedAt }, null));
    }
  });
});

describe('requestBanner(내 자산 위의 받은 연락 요청 띠)', () => {
  const row = (id: number, status: 'pending' | 'approved' | 'rejected', createdAt: number, asset = 'A1', company: string | null = '모의 심사 증권사') =>
    ({ id, asset, requester: 'x', memo: null, status, createdAt, decidedAt: null, hasEncKey: false, handoff: null, requesterCompany: company });
  const nameOf = (a: string) => (a === 'A1' ? '모의 한우 번식우 40두' : null);

  it('답을 기다리는 요청이 없으면 띠가 없음', () => {
    expect(requestBanner([], nameOf)).toBeNull();
    expect(requestBanner([row(1, 'approved', 10), row(2, 'rejected', 20)], nameOf)).toBeNull();
  });
  it('기다리는 요청 수와 가장 최근 요청 한 줄', () => {
    const b = requestBanner([row(1, 'pending', 10), row(2, 'approved', 30), row(3, 'pending', 20)], nameOf)!;
    expect(b.count).toBe(2);
    expect(b.title).toBe(t(COPY.holder.reqBannerTitle, { count: 2 }));
    expect(b.line).toBe(t(COPY.holder.reqBannerLine, { company: '모의 심사 증권사', asset: '모의 한우 번식우 40두' }));
  });
  it('회사 이름이나 자산 이름을 모르면 이름 없는 한 줄', () => {
    expect(requestBanner([row(1, 'pending', 10, 'A1', null)], nameOf)!.line).toBe(COPY.holder.reqBannerLineBare);
    expect(requestBanner([row(1, 'pending', 10, 'ZZ')], nameOf)!.line).toBe(COPY.holder.reqBannerLineBare);
  });
});
