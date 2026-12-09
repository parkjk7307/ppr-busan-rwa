/**
 * 저장한 자산 날개 서랍(live-demo 브랜치, DECISIONS D-LIVE-19, 사용자 결정 2026-12-08: "위시 리스트만 모아볼 수 있는 건 다른 공간에, 오른쪽 날개 형식").
 * - 승인된 증권사에게만, 모든 화면 오른쪽 가장자리의 단추로 여닫음. 덮개 없이(화면을 잠그지 않음) 기존 시트(components/ui/Sheet)
 * - 목록은 기존 "저장하기" 모음(서버, lib/saved-store.ts) 그대로. 최근에 저장한 것부터(순위 아님)
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { COPY } from '../lib/copy';
import { FORBIDDEN_WORDS } from '../lib/copy-rules';
import { savedCards } from '../lib/saved-store';

const card = (asset: string, name: string) => ({ asset, name });

describe('savedCards', () => {
  it('저장한 자산만, 최근에 저장한 것부터(저장 모음 차례의 거꾸로)', () => {
    const cards = [card('A', '가'), card('B', '나'), card('C', '다'), card('D', '라')];
    expect(savedCards(cards, new Set(['C', 'A'])).map((c) => c.asset)).toEqual(['A', 'C']);
    expect(savedCards(cards, new Set())).toEqual([]);
    expect(savedCards(cards, null)).toEqual([]);
  });
  it('둘러보기 목록에 없는 저장 자산(해지 등)은 뺌', () => {
    expect(savedCards([card('A', '가')], new Set(['A', 'Z'])).map((c) => c.asset)).toEqual(['A']);
  });
});

describe('화면', () => {
  it('모든 화면 틀(AppShell)에 서랍이 있음', () => {
    const src = readFileSync(join(import.meta.dirname, '..', 'components', 'AppShell.tsx'), 'utf8');
    expect(src).toContain('<SavedDrawer');
  });
  it('글자와 금지어', () => {
    const S = COPY.market.savedDrawer;
    expect(S.tab).toContain('{count}');
    expect(S.title).toBe('저장한 자산');
    for (const w of [...FORBIDDEN_WORDS, '추천', '인기']) expect(Object.values(S).some((v) => v.includes(w)), w).toBe(false);
  });
});
