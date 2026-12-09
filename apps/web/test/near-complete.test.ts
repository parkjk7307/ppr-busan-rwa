/**
 * 필수 문서를 거의 다 갖춘 곳(live-demo 브랜치, DECISIONS D-LIVE-22, 사용자 결정 2026-12-08: 상위 세션이 전한 제안을 "진행해").
 * - 조건 거르기(순위·정렬 아님): 필수 문서가 1~2개 남은 자산만, 최근 기록 순
 * - 사실 글: "필수 문서 7개 중 6개 · 남은 것: 재무제표". 판단 말 없음. 원본은 지금처럼 고객사 허락 뒤에만(여기서는 종류·개수만)
 * - 알림: 지난번 볼 때 남아 있던 필수 문서가 올라오면 화면 안에 알림(브라우저 저장소, 계정별). 이메일 없음
 * - 상위 기능 표시(유료 구분은 "모아 보기"와 "알림"). 지금은 시연이라 승인된 증권사 모두에게 열림
 */
import { describe, it, expect } from 'vitest';
import { requiredDocs } from '@ppr/core';
import type { Account } from '../lib/session';
import { toCard, type MarketCard } from '../lib/market-view';
import { NEAR_MAX_MISSING, filledSince, missingRequired, nearCompleteItems, nearKey, nearLine, readNearSnapshot, snapshotOf, writeNearSnapshot } from '../lib/near-complete';
import { COPY } from '../lib/copy';
import { FORBIDDEN_WORDS } from '../lib/copy-rules';
import { MARKET_FIXTURE } from './fixtures/judge-v2';

const firm: Account = { id: 'f', email: 'x', role: 'firm', kyc: 'approved', company: null, signer: null };
const cards = (): MarketCard[] => MARKET_FIXTURE.map((f) => toCard(f.result, f.meta, firm));
function mem(): Storage {
  const m = new Map<string, string>();
  return { get length() { return m.size; }, clear: () => m.clear(), getItem: (k) => m.get(k) ?? null, key: (i) => [...m.keys()][i] ?? null, removeItem: (k) => { m.delete(k); }, setItem: (k, v) => { m.set(k, String(v)); } };
}

describe('거의 다 갖춘 곳', () => {
  it('남은 필수 문서가 1~2개인 자산만(0개·3개 이상은 뺌)', () => {
    expect(NEAR_MAX_MISSING).toBe(2);
    const got = nearCompleteItems(cards());
    expect(got.length).toBeGreaterThan(0);
    for (const g of got) {
      expect(g.missing.length).toBeGreaterThanOrEqual(1);
      expect(g.missing.length).toBeLessThanOrEqual(2);
      expect(g.card.reqTotal - g.card.reqDone).toBe(g.missing.length);
    }
    const all = cards();
    const excluded = all.filter((c) => !got.some((g) => g.card.asset === c.asset));
    expect(excluded.every((c) => c.reqTotal - c.reqDone === 0 || c.reqTotal - c.reqDone > 2)).toBe(true);
  });

  it('남은 것 = requiredDocs 가운데 올리지 않은 것(차례 그대로)', () => {
    for (const c of cards()) {
      expect(missingRequired(c)).toEqual(requiredDocs(c.category).filter((d) => !c.uploadedRequired.includes(d)));
    }
  });

  it('최근 기록 순(기록 수 아님)', () => {
    const got = nearCompleteItems(cards());
    const at = got.map((g) => g.card.lastAt ?? 0);
    expect([...at].sort((a, b) => b - a)).toEqual(at);
  });

  it('사실 글: 필수 문서 N개 중 M개 · 남은 것: 이름', () => {
    const g = nearCompleteItems(cards())[0]!;
    const line = nearLine(g);
    expect(line).toContain(`필수 문서 ${g.card.reqTotal}개 중 ${g.card.reqDone}개`);
    expect(line).toContain('남은 것');
  });
});

describe('남은 문서가 올라오면 알림', () => {
  it('지난번 남아 있던 필수 문서가 지금은 올라와 있으면 그 자산과 문서', () => {
    const c = cards();
    const near = nearCompleteItems(c)[0]!;
    const prev = { [near.card.asset]: [...near.missing] };
    // 지금은 그 문서가 올라온 것처럼
    const now = c.map((x) => (x.asset === near.card.asset ? { ...x, uploadedRequired: [...x.uploadedRequired, near.missing[0]!], reqDone: x.reqDone + 1 } : x));
    const got = filledSince(prev, now);
    expect(got).toEqual([{ card: expect.objectContaining({ asset: near.card.asset }), docs: [near.missing[0]] }]);
    expect(filledSince(prev, c)).toEqual([]);
    expect(filledSince(null, now)).toEqual([]);
  });

  it('저장: 계정별 열쇠, 깨진 값·막힌 저장소는 null/false', () => {
    const s = mem();
    const snap = snapshotOf(nearCompleteItems(cards()));
    expect(writeNearSnapshot('f1', snap, s)).toBe(true);
    expect(readNearSnapshot('f1', s)).toEqual(snap);
    expect(readNearSnapshot('f2', s)).toBeNull();
    s.setItem(nearKey('f1'), 'x');
    expect(readNearSnapshot('f1', s)).toBeNull();
    expect(writeNearSnapshot('f1', snap, null)).toBe(false);
  });
});

describe('화면 글자', () => {
  it('이름에 "미리보기" 없음, 금지어·판단 말 없음, 상위 기능 표시', () => {
    const N = COPY.market.near;
    expect(N.title).toBe('필수 문서가 1~2개 남은 곳');
    expect(N.premium).toContain('상위 기능');
    const all = Object.values(N);
    for (const w of [...FORBIDDEN_WORDS, '추천', '유망', '미리보기', '인기']) expect(all.some((x) => x.includes(w)), w).toBe(false);
  });
});
