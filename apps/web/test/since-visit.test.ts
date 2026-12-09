/**
 * 화면 안 새 자산 알림(증권사, live-demo 브랜치, DECISIONS D-LIVE-11, 사용자 결정 2026-12-08, 데모데이용).
 * - 관심 분야에 지난번 들어온 뒤 새로 들어온 자산(등록) + 새 문서(공개 장부 기록) 수. 모의 이력은 세지 않음(지어낸 "새 것"이 되므로)
 * - 마지막 방문 시각은 브라우저 저장소(계정별 열쇠). 이메일·휴대폰 알림 없음
 */
import { describe, it, expect } from 'vitest';
import type { Account } from '../lib/session';
import { toCard, type MarketCard } from '../lib/market-view';
import { lastVisitKey, readLastVisit, sinceLastVisit, writeLastVisit } from '../lib/interest';
import { COPY } from '../lib/copy';
import { FORBIDDEN_WORDS } from '../lib/copy-rules';
import { MARKET_FIXTURE } from './fixtures/judge-v2';

const firm: Account = { id: 'firm-1', email: 'x', role: 'firm', kyc: 'approved', company: null, signer: null };
const cards = (): MarketCard[] => MARKET_FIXTURE.map((f) => toCard(f.result, f.meta, firm));
const kst = (s: string) => Math.floor(Date.parse(s.replace(' ', 'T') + ':00+09:00') / 1000);

function mem(): Storage {
  const m = new Map<string, string>();
  return { get length() { return m.size; }, clear: () => m.clear(), getItem: (k) => m.get(k) ?? null, key: (i) => [...m.keys()][i] ?? null, removeItem: (k) => { m.delete(k); }, setItem: (k, v) => { m.set(k, String(v)); } };
}
const broken = (): Storage => ({ length: 0, clear() { throw new Error('x'); }, getItem() { throw new Error('x'); }, key: () => null, removeItem() { throw new Error('x'); }, setItem() { throw new Error('x'); } });

describe('마지막 방문 시각(브라우저 저장소)', () => {
  it('계정별 열쇠로 저장·불러옴', () => {
    const s = mem();
    expect(lastVisitKey('firm-1')).not.toBe(lastVisitKey('firm-2'));
    expect(readLastVisit('firm-1', s)).toBeNull();
    expect(writeLastVisit('firm-1', 1_800_000_000, s)).toBe(true);
    expect(readLastVisit('firm-1', s)).toBe(1_800_000_000);
    expect(readLastVisit('firm-2', s)).toBeNull();
  });
  it('깨진 값·막힌 저장소는 null / false', () => {
    const s = mem();
    s.setItem(lastVisitKey('firm-1'), 'abc');
    expect(readLastVisit('firm-1', s)).toBeNull();
    expect(readLastVisit('firm-1', broken())).toBeNull();
    expect(writeLastVisit('firm-1', 1, broken())).toBe(false);
    expect(writeLastVisit('firm-1', 1, null)).toBe(false);
  });
});

describe('지난번 들어온 뒤 새로 올라온 것(모든 자산, D-LIVE-18)', () => {
  it('since 뒤 등록된 자산 수 + since 뒤 기록 수', () => {
    // 12-01 0시 뒤 기록: 위스키 2, 미술 1, 음악 1, 한우 2, 물류 1, 크레인 1 = 8. 등록은 없음
    const got = sinceLastVisit(cards(), kst('2026-12-01 00:00'));
    expect(got).toEqual({ assets: 0, docs: 8, total: 8 });
  });
  it('since 뒤 등록된 자산은 새 자산으로도 셈(기타: 11-02 등록)', () => {
    const got = sinceLastVisit(cards(), kst('2026-11-01 00:00'));
    expect(got.assets).toBe(1);
    expect(got.total).toBe(got.assets + got.docs);
  });
  it('since가 지금보다 뒤면 0', () => {
    expect(sinceLastVisit(cards(), kst('2027-01-01 00:00')).total).toBe(0);
  });
});

describe('화면 글자', () => {
  it('문구와 금지어', () => {
    const I = COPY.market.interest;
    expect(I.sinceLine).toContain('지난번 들어온 뒤');
    expect(I.sinceLine).not.toContain('관심 분야');
    const all = [I.sinceLine, I.sinceDetail, I.sinceFirst];
    for (const w of [...FORBIDDEN_WORDS, '추천', '인기', '이슈']) expect(all.some((s) => s.includes(w)), w).toBe(false);
  });
});
