/**
 * 저장한 자산과 비슷한 곳(live-demo 브랜치, DECISIONS D-LIVE-21, 사용자 결정 2026-12-08: 추천 방식 1번).
 * - 증권사가 저장한 자산과 겹치는 사실(같은 자산 종류 · 같은 지역 권역 · 둘 다 필수 문서를 모두 올림)이 1개 이상인 다른 자산
 * - 카드마다 까닭을 사실로(어느 저장 자산과 무엇이 겹치는지). 점수는 보이지 않음
 * - 차례: 겹치는 조건이 많은 곳부터, 같으면 최근 기록 순(기준을 화면에 밝힘). 기록 수로 정렬하지 않음
 */
import { describe, it, expect } from 'vitest';
import type { Account } from '../lib/session';
import { toCard, type MarketCard } from '../lib/market-view';
import { STRIP_LIMIT, similarBasisText, similarFactsText, similarItems, similarReasonText, similarStrip } from '../lib/similar';
import { COPY } from '../lib/copy';
import { FORBIDDEN_WORDS } from '../lib/copy-rules';
import { MARKET_FIXTURE } from './fixtures/judge-v2';

const firm: Account = { id: 'f', email: 'x', role: 'firm', kyc: 'approved', company: null, signer: null };
const cards = (): MarketCard[] => MARKET_FIXTURE.map((f) => toCard(f.result, f.meta, firm));
const byName = (n: string) => cards().find((c) => c.name === n)!;

describe('similarItems', () => {
  it('저장한 것이 없으면 빈 목록', () => {
    expect(similarItems(cards(), new Set())).toEqual([]);
    expect(similarItems(cards(), null)).toEqual([]);
  });

  it('저장한 자산 자신은 빼고, 겹치는 조건이 1개 이상인 자산만', () => {
    const whisky = byName('위스키 숙성 원액 300캐스크'); // 와인·위스키, 경남(영남), 필수 다 갖춤
    const got = similarItems(cards(), new Set([whisky.asset]));
    expect(got.map((g) => g.card.asset)).not.toContain(whisky.asset);
    expect(got.every((g) => g.reasons.length >= 1)).toBe(true);
    // 영남(부산)인 벌크선 엔진은 지역이 겹침
    const engine = got.find((g) => g.card.name === '벌크선 추진 엔진 1기')!;
    expect(engine.reasons.map((r) => r.kind)).toContain('area');
    expect(engine.reasons[0]!.saved.asset).toBe(whisky.asset);
  });

  it('겹치는 조건이 많은 곳부터, 같으면 최근 기록 순', () => {
    const solar = byName('공장 지붕 태양광 2기'); // 에너지 설비, 충남(충청)
    const got = similarItems(cards(), new Set([solar.asset]));
    const counts = got.map((g) => g.reasons.length);
    expect([...counts].sort((a, b) => b - a)).toEqual(counts);
    for (let i = 1; i < got.length; i++) {
      if (got[i]!.reasons.length === got[i - 1]!.reasons.length) {
        expect((got[i - 1]!.card.lastAt ?? 0) >= (got[i]!.card.lastAt ?? 0)).toBe(true);
      }
    }
  });

  it('여러 저장 자산 가운데 가장 많이 겹치는 것을 까닭으로', () => {
    const music = byName('드라마 음악 저작권 묶음'); // 저작권·IP, 서울
    const art = byName('현대미술 소장품 12점'); // 미술품, 서울, 필수 다 갖춤
    const got = similarItems(cards(), new Set([music.asset, art.asset]));
    const logistics = got.find((g) => g.card.name === '물류센터 지분 10%'); // 경기(수도권)
    expect(logistics).toBeTruthy();
    expect(logistics!.reasons.every((r) => r.saved.asset === logistics!.reasons[0]!.saved.asset)).toBe(true);
  });

  it('까닭 글자는 사실만(저장한 자산 이름과 겹치는 것)', () => {
    const whisky = byName('위스키 숙성 원액 300캐스크');
    const got = similarItems(cards(), new Set([whisky.asset]));
    const text = similarReasonText(got.find((g) => g.card.name === '벌크선 추진 엔진 1기')!);
    expect(text).toContain('위스키 숙성 원액 300캐스크');
    expect(text).toContain('영남');
  });
});

describe('화면 글자', () => {
  it('이름·기준 문장, 금지어와 판단 말 없음', () => {
    const S = COPY.market.similar;
    expect(S.title).toBe('저장한 자산과 비슷한 곳');
    expect(S.lead).toContain('겹치는 조건이 많은 곳부터');
    const all = Object.values(S);
    for (const w of [...FORBIDDEN_WORDS, '추천', '유망', '인기', '이슈', '성실']) expect(all.some((s) => s.includes(w)), w).toBe(false);
  });
});

describe('similarStrip: 둘러보기 위에 바로 보이는 "비슷한 곳"(D-LIVE-37)', () => {
  const full = (c: MarketCard) => c.reqDone >= c.reqTotal;
  const whisky = () => byName('위스키 숙성 원액 300캐스크');

  it('저장한 자산이 있으면 저장한 자산을 기준으로, 겹치는 조건이 많은 곳부터 셋까지', () => {
    const got = similarStrip(cards(), new Set([whisky().asset]), null)!;
    expect(got.basis).toBe('saved');
    expect(got.items.length).toBeGreaterThan(0);
    expect(got.items.length).toBeLessThanOrEqual(STRIP_LIMIT);
    const n = got.items.map((i) => i.reasons.length);
    expect(n).toEqual([...n].sort((a, b) => b - a));
    expect(got.items.map((i) => i.card.asset)).not.toContain(whisky().asset);
  });

  it('필수 문서를 모두 올린 곳만, 그리고 자산 종류나 지역이 겹치는 곳만 든다', () => {
    const got = similarStrip(cards(), new Set([whisky().asset]), null)!;
    expect(got.items.every((i) => full(i.card))).toBe(true);
    expect(got.items.every((i) => i.reasons.some((r) => r.kind === 'category' || r.kind === 'area'))).toBe(true);
  });

  it('저장한 자산이 없으면 지금 고른 자산을 기준으로(고른 자산 자신은 빠짐)', () => {
    const got = similarStrip(cards(), new Set(), whisky().asset)!;
    expect(got.basis).toBe('picked');
    expect(got.items.length).toBeGreaterThan(0);
    expect(got.items.map((i) => i.card.asset)).not.toContain(whisky().asset);
    expect(got.items.every((i) => i.reasons[0]!.saved.asset === whisky().asset)).toBe(true);
    expect(similarStrip(cards(), null, whisky().asset)!.basis).toBe('picked');
  });

  it('기준이 없거나(저장도 고른 것도 없음) 겹치는 곳이 없으면 null', () => {
    expect(similarStrip(cards(), new Set(), null)).toBeNull();
    expect(similarStrip(cards(), null, 'no-such-asset')).toBeNull();
    expect(similarStrip([whisky()], new Set(), whisky().asset)).toBeNull();
  });

  it('까닭 글은 기준에 따라 "저장한 …" / "지금 고른 …"으로 시작하고, 판단으로 읽히는 말이 없다', () => {
    const S = COPY.market.similar;
    const saved = similarStrip(cards(), new Set([whisky().asset]), null)!;
    const picked = similarStrip(cards(), new Set(), whisky().asset)!;
    expect(similarReasonText(saved.items[0]!, 'saved').startsWith('저장한 ')).toBe(true);
    expect(similarReasonText(picked.items[0]!, 'picked').startsWith('지금 고른 ')).toBe(true);
    expect(similarReasonText(saved.items[0]!)).toBe(similarReasonText(saved.items[0]!, 'saved'));
    // 줄에서는 겹치는 사실과 견준 자산을 따로 보임(긴 이름에 사실이 잘리지 않게). 합치면 까닭 글과 같은 내용
    const it0 = saved.items[0]!;
    expect(similarReasonText(it0, 'saved')).toBe(`저장한 ${it0.reasons[0]!.saved.name}와(과) ${similarFactsText(it0)}`);
    expect(similarBasisText(it0, 'saved')).toBe(`저장한 ${it0.reasons[0]!.saved.name} 기준`);
    expect(similarBasisText(picked.items[0]!, 'picked')).toBe(`지금 고른 ${whisky().name} 기준`);
    const text = [S.stripSaved, S.stripPicked, S.stripLead, S.reasonPicked, S.stripMore, S.basisSaved, S.basisPicked].join(' ');
    for (const w of [...FORBIDDEN_WORDS, '추천', '성실', '인기', '이슈', '유망']) expect(text).not.toContain(w);
  });
});
