/**
 * 위쪽 틀의 찾기 칸과 둘러보기가 함께 쓰는 찾는 말(와이어플로우의 위쪽 틀, live-demo 브랜치, DECISIONS D-LIVE-26).
 * 이 탭의 메모리에만 둠(서버로 보내지 않음). 바뀌면 듣는 쪽에 알림.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { getSearchQuery, setSearchQuery, subscribeSearch } from '../lib/search-store';

describe('search-store', () => {
  beforeEach(() => { setSearchQuery(''); });
  it('처음에는 빈 글, 넣으면 그 글', () => {
    expect(getSearchQuery()).toBe('');
    setSearchQuery('위스키');
    expect(getSearchQuery()).toBe('위스키');
  });
  it('바뀔 때만 듣는 쪽에 알리고, 그만 들으면 알리지 않음', () => {
    let n = 0;
    const off = subscribeSearch(() => { n++; });
    setSearchQuery('a');
    setSearchQuery('a');
    setSearchQuery('b');
    expect(n).toBe(2);
    off();
    setSearchQuery('c');
    expect(n).toBe(2);
  });
});
