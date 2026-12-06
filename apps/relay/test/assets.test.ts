import { describe, it, expect } from 'vitest';
import { AssetCache, sortRows } from '../src/assets';

describe('조회 임시 저장(10초)', () => {
  it('10초 안은 한 번만 계산, 10초 뒤는 다시, evict 뒤는 바로 다시', async () => {
    let t = 100;
    const cache = new AssetCache({ now: () => t });
    let n = 0;
    const compute = async () => `v${++n}`;
    expect(await cache.get('a', compute)).toBe('v1');
    t = 109;
    expect(await cache.get('a', compute)).toBe('v1');
    t = 110;
    expect(await cache.get('a', compute)).toBe('v2');
    cache.evict('a');
    expect(await cache.get('a', compute)).toBe('v3');
  });
  it('계산 중 evict가 있으면 그 결과는 저장하지 않음, 실패는 저장하지 않음', async () => {
    const cache = new AssetCache({ now: () => 1 });
    let release!: () => void;
    const slow = cache.get('a', () => new Promise<string>((r) => { release = () => r('old'); }));
    cache.evict('a');
    release();
    expect(await slow).toBe('old');
    expect(await cache.get('a', async () => 'new')).toBe('new');
    await expect(cache.get('b', async () => { throw new Error('x'); })).rejects.toThrow('x');
    expect(await cache.get('b', async () => 'ok')).toBe('ok');
  });
});

describe('API-02 차례', () => {
  it('등록 시각 오래된 순, 같으면 주소 순(기록 수와 무관)', () => {
    const row = (asset: string, registeredAt: number, records: number) => ({ asset, registeredAt, records: Array.from({ length: records }) });
    expect(sortRows([row('C', 2, 0), row('B', 1, 99), row('A', 2, 50)]).map((r) => r.asset)).toEqual(['B', 'A', 'C']);
  });
});
