import { describe, it, expect } from 'vitest';
import { AssetCache, JudgeGuard, sortRows } from '../src/assets';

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

describe('판정이 뒤로 가지 않게 지킴(라이브 데모, D-LIVE-34: RPC 제공자의 뒤처진 노드가 기록을 덜 돌려줌)', () => {
  class NotFound extends Error {}
  const setup = (answers: (number | Error)[]) => {
    const logs: string[] = [];
    let n = 0;
    const guard = new JudgeGuard((m) => logs.push(m));
    const read = () => guard.read('A', async () => {
      const x = answers[Math.min(n++, answers.length - 1)]!;
      if (x instanceof Error) throw x;
      return { records: Array.from({ length: x }), tag: n };
    }, (r) => JSON.stringify({ records: r.records.length }), (e) => e instanceof NotFound);
    return { read, logs, calls: () => n };
  };

  it('기록이 있으면 한 번만 읽고 그대로 답함. 더 많아지면 새 값으로', async () => {
    const g = setup([3, 5]);
    expect(await g.read()).toBe('{"records":3}');
    expect(g.calls()).toBe(1);
    expect(await g.read()).toBe('{"records":5}');
    expect(g.calls()).toBe(2);
    expect(g.logs).toEqual([]);
  });

  it('앞서 읽은 것보다 적게 읽히면 한 번 더 읽고, 그래도 적으면 앞서 읽은 것으로 답하고 서버 기록에 남김', async () => {
    const g = setup([4, 1, 0, 4]);
    expect(await g.read()).toBe('{"records":4}');
    expect(await g.read()).toBe('{"records":4}'); // 1건, 0건이 읽힘 → 앞서 읽은 4건
    expect(g.calls()).toBe(3);
    expect(g.logs.some((l) => l.includes('A') && l.includes('4'))).toBe(true);
    expect(await g.read()).toBe('{"records":4}');
  });

  it('0건으로 읽히면 한 번 더 읽어 봄: 두 번째에 제대로 오면 그 값, 둘 다 0건이고 본 적이 없으면 0건(막 등록한 자산)', async () => {
    const ok = setup([0, 6]);
    expect(await ok.read()).toBe('{"records":6}');
    expect(ok.calls()).toBe(2);
    const empty = setup([0, 0]);
    expect(await empty.read()).toBe('{"records":0}');
    expect(empty.calls()).toBe(2);
  });

  it('읽기가 실패하면 한 번 더 읽어 보고, 그래도 실패하면 앞서 읽은 것으로(없으면 그 오류 그대로)', async () => {
    const withPrev = setup([2, new Error('Minimum context slot has not been reached'), new Error('again')]);
    expect(await withPrev.read()).toBe('{"records":2}');
    expect(await withPrev.read()).toBe('{"records":2}');
    expect(withPrev.logs.some((l) => l.includes('Minimum context slot'))).toBe(false); // 마지막 오류를 적음
    expect(withPrev.logs.some((l) => l.includes('again'))).toBe(true);
    const cold = setup([new Error('x1'), new Error('x2')]);
    await expect(cold.read()).rejects.toThrow('x2');
    expect(cold.calls()).toBe(2);
    const second = setup([new Error('x1'), 3]);
    expect(await second.read()).toBe('{"records":3}');
  });

  it('"없는 자산"은 다시 읽지 않고 그대로 던짐', async () => {
    const g = setup([new NotFound('none')]);
    await expect(g.read()).rejects.toBeInstanceOf(NotFound);
    expect(g.calls()).toBe(1);
  });
});

