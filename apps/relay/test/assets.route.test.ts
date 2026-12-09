/**
 * 조회 API(API-02·03)를 가짜 rpc로 돌림(체인 없음). P2 코드 리뷰 1·5·9:
 * - 없는 자산은 걸러 읽기 없이 404 NOT_FOUND, 그 답을 10초 임시 저장
 * - GET /api/assets* 접속지별 1분 한도(넘으면 429 RATE_LIMITED)
 * - 목록에서 자산 하나의 판정이 실패해도 목록 전체가 500이 되지 않음(그 자산은 빼고 서버 기록에 주소를 남김)
 * 2판(Task C3): API-03 = toCanonicalJson(JudgeResultV2), API-02 = 자산마다 JudgeResultV2의 배열(등록 순)
 */
import { describe, it, expect } from 'vitest';
import { getAddressDecoder, getBase58Encoder, type Address } from '@solana/kit';
import {
  REGISTRY_PROGRAM_ADDRESS, config2Pda, getAssetV2Encoder, getConfigV2Encoder,
} from '@ppr/registry-client';
import { toCanonicalJson, type JudgeResultV2 } from '@ppr/judge';
import { buildServer } from '../src/server';
import { openDb } from '../src/db';
import { AssetCache } from '../src/assets';

const addr = (n: number): Address => getAddressDecoder().decode(new Uint8Array(32).fill(n));
const PROGRAM = REGISTRY_PROGRAM_ADDRESS;
const CLOCK = 'SysvarC1ock11111111111111111111111111111111' as Address;
type Acct = { address: Address; owner: Address; data: Uint8Array };

const assetAcct = (address: Address, idFill: number, registeredAt: bigint): Acct => ({
  address, owner: PROGRAM,
  data: new Uint8Array(getAssetV2Encoder().encode({ holder: addr(3), assetType: 1, idHash: new Uint8Array(32).fill(idFill), registeredAt })),
});

async function fakeChain(extra: Acct[]) {
  const clockBytes = new Uint8Array(40);
  new DataView(clockBytes.buffer).setBigUint64(0, 77n, true);
  new DataView(clockBytes.buffer).setBigInt64(32, 5000n, true);
  const all: Acct[] = [
    { address: await config2Pda(), owner: PROGRAM, data: new Uint8Array(getConfigV2Encoder().encode({ admin: addr(7), pendingAdmin: addr(0), credential: addr(1), schema: addr(11) })) },
    { address: CLOCK, owner: addr(99), data: clockBytes },
    ...extra,
  ];
  const calls: { method: string; target: string }[] = [];
  const sick = { gpaEmpty: 0 };
  const wire = (a: Acct) => ({ lamports: 1n, owner: a.owner, executable: false, space: BigInt(a.data.length), rentEpoch: 0n, data: [Buffer.from(a.data).toString('base64'), 'base64'] as const });
  type F = { dataSize?: bigint; memcmp?: { offset: bigint; bytes: string } };
  const rpc = {
    getAccountInfo: (address: Address) => ({
      send: async () => {
        calls.push({ method: 'getAccountInfo', target: address });
        const a = all.find((x) => x.address === address);
        return { context: { slot: 0n }, value: a ? wire(a) : null };
      },
    }),
    getProgramAccounts: (program: Address, cfg: { filters?: F[]; withContext?: boolean }) => ({
      send: async () => {
        calls.push({ method: 'getProgramAccounts', target: program });
        // RPC 제공자가 걸러 읽기에 빈 목록을 돌려주는 때를 흉내(sick.gpaEmpty번 동안)
        if (sick.gpaEmpty > 0) { sick.gpaEmpty--; return []; }
        const value = all.filter((a) => a.owner === program && (cfg.filters ?? []).every((f) => {
          if (f.dataSize !== undefined) return BigInt(a.data.length) === f.dataSize;
          const want = new Uint8Array(getBase58Encoder().encode(f.memcmp!.bytes));
          return want.every((v, i) => a.data[Number(f.memcmp!.offset) + i] === v);
        })).map((a) => ({ pubkey: a.address, account: wire(a) }));
        return cfg.withContext ? { context: { slot: 0n }, value } : value;
      },
    }),
    getBlockTime: () => ({ send: async () => null }),
  };
  return { rpc, calls, sick };
}

function serverOn(rpc: unknown, opts: { now: { t: number }; assetsRatePerMin?: number; logs?: string[]; readSnapshot?: boolean }) {
  return buildServer({
    db: openDb(':memory:'), rpc: rpc as never, feePayer: null, addresses: null, clock: { now: () => opts.now.t }, siteOrigin: 'http://localhost',
    assetsRatePerMin: opts.assetsRatePerMin, log: (m) => opts.logs?.push(m), readSnapshot: opts.readSnapshot,
  });
}

describe('없는 자산(P2 코드 리뷰 1)', () => {
  it('404 NOT_FOUND이고 걸러 읽기를 하지 않음. 10초 안의 같은 주소는 체인을 읽지 않음, 10초 뒤는 다시 읽음', async () => {
    const { rpc, calls } = await fakeChain([]);
    const now = { t: 1000 };
    const app = serverOn(rpc, { now });
    const unknown = addr(42);
    const get = () => app.inject({ method: 'GET', url: `/api/assets/${unknown}` });
    const r1 = await get();
    expect(r1.statusCode).toBe(404);
    expect(r1.json()).toEqual({ code: 'NOT_FOUND', message: '그 주소의 자산을 찾지 못했습니다.' });
    expect(calls.filter((c) => c.method === 'getProgramAccounts')).toEqual([]);
    expect(calls.filter((c) => c.target === unknown)).toHaveLength(1);
    calls.length = 0;
    now.t = 1009;
    expect((await get()).statusCode).toBe(404);
    expect(calls).toEqual([]);
    now.t = 1010;
    expect((await get()).statusCode).toBe(404);
    expect(calls.filter((c) => c.target === unknown)).toHaveLength(1);
  });

  it('AssetCache: evict와 clear는 "없음" 저장분도 지움, clear는 계산 중이던 결과도 저장하지 않음', async () => {
    const cache = new AssetCache({ now: () => 1 });
    cache.markNotFound('a');
    cache.markNotFound('b');
    expect(cache.isNotFound('a')).toBe(true);
    cache.evict('a');
    expect(cache.isNotFound('a')).toBe(false);
    expect(cache.isNotFound('b')).toBe(true);
    let release!: () => void;
    const slow = cache.get('c', () => new Promise<string>((r) => { release = () => r('old'); }));
    expect(await cache.get('d', async () => 'd1')).toBe('d1');
    cache.clear();
    release();
    expect(await slow).toBe('old');
    expect(cache.isNotFound('b')).toBe(false);
    expect(await cache.get('c', async () => 'new')).toBe('new');
    expect(await cache.get('d', async () => 'd2')).toBe('d2');
  });
});

describe('조회 비율 제한(P2 코드 리뷰 1)', () => {
  it('접속지마다 1분 한도(시험에서 3): 넘으면 429 RATE_LIMITED(체인을 읽지 않음), 다른 접속지는 받음, 1분 뒤 다시 받음. 목록과 상세가 같은 한도', async () => {
    const { rpc, calls } = await fakeChain([]);
    const now = { t: 1000 };
    const app = serverOn(rpc, { now, assetsRatePerMin: 3 });
    const get = (url: string, ip = '10.0.0.1') => app.inject({ method: 'GET', url, remoteAddress: ip });
    expect((await get('/api/assets')).statusCode).toBe(200);
    expect((await get(`/api/assets/${addr(42)}`)).statusCode).toBe(404);
    expect((await get(`/api/assets/${addr(43)}`)).statusCode).toBe(404);
    calls.length = 0;
    const over = await get(`/api/assets/${addr(44)}`);
    expect(over.statusCode).toBe(429);
    expect(over.json()).toEqual({ code: 'RATE_LIMITED', message: '요청이 너무 많습니다. 잠시 뒤에 다시 시도해 주세요.' });
    expect((await get('/api/assets?type=1')).statusCode).toBe(429);
    expect(calls).toEqual([]);
    expect((await get('/api/assets', '10.0.0.2')).statusCode).toBe(200);
    now.t += 60;
    expect((await get('/api/assets')).statusCode).toBe(200);
  });
});

describe('목록에서 자산 하나가 실패해도(P2 코드 리뷰 9)', () => {
  it('그 자산만 빼고 200, 서버 기록에 그 자산 주소', async () => {
    const good = addr(51), bad = addr(52);
    // bad: 등록 시각이 안전한 정수 범위를 넘어 판정기가 던짐
    const { rpc } = await fakeChain([assetAcct(good, 1, 1000n), assetAcct(bad, 2, 2n ** 60n)]);
    const logs: string[] = [];
    const app = serverOn(rpc, { now: { t: 1000 }, logs });
    const res = await app.inject({ method: 'GET', url: '/api/assets' });
    expect(res.statusCode, res.body).toBe(200);
    expect((res.json() as { asset: string }[]).map((r) => r.asset)).toEqual([good]);
    expect(logs.some((l) => l.includes(bad) && l.includes('registeredAt'))).toBe(true);
  });
  it('모든 자산이 실패하면 빈 목록이 아니라 500(체인 접속 문제를 "자산 없음"으로 보이지 않게)', async () => {
    const { rpc } = await fakeChain([assetAcct(addr(52), 2, 2n ** 60n)]);
    const app = serverOn(rpc, { now: { t: 1000 }, logs: [] });
    expect((await app.inject({ method: 'GET', url: '/api/assets' })).statusCode).toBe(500);
  });
});

describe('걸러 읽기가 빈 목록으로 돌아올 때(라이브 데모, D-LIVE-34: RPC 제공자가 가끔 빈 답을 줌)', () => {
  const list = (app: ReturnType<typeof serverOn>, url = '/api/assets') => app.inject({ method: 'GET', url });
  const assets = (res: { json(): unknown }) => (res.json() as { asset: string }[]).map((r) => r.asset);

  it('빈 답은 한 번 더 읽어 봄: 두 번째에 제대로 오면 그대로 답함', async () => {
    const a = addr(51), b = addr(52);
    const { rpc, calls, sick } = await fakeChain([assetAcct(a, 1, 1000n), assetAcct(b, 2, 2000n)]);
    const app = serverOn(rpc, { now: { t: 1000 }, logs: [] });
    sick.gpaEmpty = 1;
    const res = await list(app);
    expect(res.statusCode, res.body).toBe(200);
    expect(assets(res)).toEqual([a, b]);
    // 목록 읽기 두 번(빈 답 + 다시) 뒤에 자산마다 판정이 읽음
    expect(calls.filter((c) => c.method === 'getProgramAccounts').length).toBeGreaterThan(2);
    expect(sick.gpaEmpty).toBe(0);
  });

  it('앞서 본 자산은 잊지 않음: 그 뒤로 빈 답만 와도 같은 목록으로 답하고 서버 기록에 남김', async () => {
    const a = addr(51), b = addr(52);
    const { rpc, sick } = await fakeChain([assetAcct(a, 1, 1000n), assetAcct(b, 2, 2000n)]);
    const now = { t: 1000 };
    const logs: string[] = [];
    const app = serverOn(rpc, { now, logs });
    expect(assets(await list(app))).toEqual([a, b]);
    now.t = 1020; // 임시 저장(10초)이 지난 뒤
    sick.gpaEmpty = 99;
    const res = await list(app);
    expect(res.statusCode, res.body).toBe(200);
    expect(assets(res)).toEqual([a, b]);
    expect(logs.some((l) => l.includes('[assets]') && l.includes('0') && l.includes('2'))).toBe(true);
  });

  it('처음부터 빈 답만 오면(본 적이 없음) 빈 목록', async () => {
    const { rpc, sick } = await fakeChain([assetAcct(addr(51), 1, 1000n)]);
    const app = serverOn(rpc, { now: { t: 1000 }, logs: [] });
    sick.gpaEmpty = 99;
    const res = await list(app);
    expect(res.statusCode).toBe(200);
    expect(assets(res)).toEqual([]);
  });

  it('자산 종류로 거른 목록도 따로 기억함. 식별값으로 찾는 물음은 기억하지 않음(한 번 더 읽기만)', async () => {
    const a = addr(51);
    const { rpc, sick, calls } = await fakeChain([assetAcct(a, 1, 1000n)]);
    const now = { t: 1000 };
    const app = serverOn(rpc, { now, logs: [] });
    expect(assets(await list(app, '/api/assets?type=1'))).toEqual([a]);
    const idHash = '01'.repeat(32);
    expect(assets(await list(app, `/api/assets?idHash=${idHash}`))).toEqual([a]);
    now.t = 1020;
    sick.gpaEmpty = 99;
    expect(assets(await list(app, '/api/assets?type=1'))).toEqual([a]);
    calls.length = 0;
    expect(assets(await list(app, `/api/assets?idHash=${idHash}`))).toEqual([]);
    expect(calls.filter((c) => c.method === 'getProgramAccounts')).toHaveLength(2);
  });
});

describe('2판 판정 결과(Task C3)', () => {
  it('API-03 = toCanonicalJson(JudgeResultV2), API-02 = 자산마다 그 결과의 배열(등록 시각 오래된 순, 소개 합침)', async () => {
    const a = addr(61), b = addr(62);
    const { rpc } = await fakeChain([assetAcct(b, 3, 2000n), assetAcct(a, 4, 1500n)]);
    const app = serverOn(rpc, { now: { t: 1000 } });
    const one = await app.inject({ method: 'GET', url: `/api/assets/${a}` });
    expect(one.statusCode, one.body).toBe(200);
    const r = JSON.parse(one.body) as JudgeResultV2;
    expect(one.body).toBe(toCanonicalJson(r));
    expect(r).toMatchObject({ asset: a, holder: addr(3), assetType: 1, registeredAt: 1500, records: [], gaps: [], linkedFrom: null, intro: null });
    expect(r.required.length).toBeGreaterThan(0);
    expect(r.trust.ok).toBe(false); // 가짜 체인에 발급 권한 계정이 없음
    const list = (await app.inject({ method: 'GET', url: '/api/assets' })).json() as JudgeResultV2[];
    expect(list.map((x) => x.asset)).toEqual([a, b]);
    expect(Object.keys(list[0]!)).toEqual(Object.keys(r));
  });
});

describe('통째로 읽어 두는 읽기를 켰을 때(PPR_READ_SNAPSHOT=1, D-LIVE-35)', () => {
  it('목록과 상세의 답은 켜지 않았을 때와 같고, 걸러 읽기 횟수는 자산 수와 무관하게 적음', async () => {
    const accts = [assetAcct(addr(61), 4, 1500n), assetAcct(addr(62), 3, 2000n), assetAcct(addr(63), 5, 2500n), assetAcct(addr(64), 6, 3000n)];
    const plain = await fakeChain(accts);
    const snap = await fakeChain(accts);
    const a = serverOn(plain.rpc, { now: { t: 1000 } });
    const b = serverOn(snap.rpc, { now: { t: 1000 }, readSnapshot: true });
    const strip = (body: string) => JSON.stringify((JSON.parse(body) as Record<string, unknown>[]).map(({ slot: _s, ...r }) => r));
    const la = await a.inject({ method: 'GET', url: '/api/assets' });
    const lb = await b.inject({ method: 'GET', url: '/api/assets' });
    expect(lb.statusCode, lb.body).toBe(200);
    expect(strip(lb.body)).toBe(strip(la.body));
    expect((lb.json() as unknown[]).length).toBe(4);
    const gpa = (c: { method: string }[]) => c.filter((x) => x.method === 'getProgramAccounts').length;
    // 켜지 않으면 자산마다 걸러 읽기 넷(+ 목록 하나), 켜면 등록부 전체 한 번 + 기록 한 번
    expect(gpa(plain.calls)).toBeGreaterThanOrEqual(1 + 4 * 4);
    expect(gpa(snap.calls)).toBeLessThanOrEqual(2);
    const one = await b.inject({ method: 'GET', url: `/api/assets/${addr(61)}` });
    expect(one.statusCode).toBe(200);
    expect((await b.inject({ method: 'GET', url: `/api/assets/${addr(42)}` })).statusCode).toBe(404);
  });
});

