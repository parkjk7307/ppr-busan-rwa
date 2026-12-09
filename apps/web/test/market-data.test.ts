/**
 * 둘러보기·자산 상세의 자료 자리(lib/assets.ts, 2판 M0): 중계 서버 API-02(JudgeResultV2[])·API-03 + 자산 소개 칸 두 길을 합침.
 * - 회사 이름은 GET /api/issuers의 이름·소금으로 직접 해시해 체인 IssuerV2.name_hash와 맞을 때만(verifyIssuerName, 설계서 5.7절)
 * - 로그인하지 않았으면(이름·소금을 받지 못함) 회사 이름 없음, 체인의 이름 지문도 읽지 않음
 * - 소개 칸이 없는 자산도 목록에서 빼지 않음(이름 자리는 줄인 주소)
 * - 서버에 닿지 않으면 체인에서 직접 2판 판정(PF-9: 같은 체인이면 중계 서버 API-02와 같은 결과)
 */
import { describe, it, expect, vi } from 'vitest';
import { getAddressDecoder, getBase58Encoder, type Address } from '@solana/kit';
import { ATTESTATION_ACCOUNT_SIZE_V2, ATTESTATION_OFFSETS_V2, SAS_PROGRAM_ADDRESS, encodeRecordDataV2, issuerNameHash, toHex } from '@ppr/core';
import {
  REGISTRY_PROGRAM_ADDRESS, attesterPda, authorityPda, config2Pda, getAssetV2Encoder, getConfigV2Encoder, getIssuerV2Encoder, issuer2Pda, programDataPda,
} from '@ppr/registry-client';
import type { JudgeResultV2 } from '@ppr/judge';
import { buildServer } from '@ppr/relay/server';
import { openDb } from '@ppr/relay/db';
import { ServerUnreachableError } from '../lib/api';
import { listMarketFromChain, loadMarket, loadMarketAsset, sharedFlight, verifiedHolderName, type IssuerNameRow, type MarketSource } from '../lib/assets';
import { shortAddr } from '../lib/format';
import { MARKET_FIXTURE } from './fixtures/judge-v2';

const SALT = new Uint8Array(32).map((_, i) => (i * 29 + 3) & 0xff);
const results: JudgeResultV2[] = MARKET_FIXTURE.slice(0, 3).map((e) => e.result);
const [A, B, C] = results as [JudgeResultV2, JudgeResultV2, JudgeResultV2];
const NAME_A = '모의 증류소 A사';

function source(o: { names?: IssuerNameRow[] | null; metas?: Record<string, unknown>; chainHashes?: Record<string, Uint8Array> } = {}) {
  const get = vi.fn(async (path: string): Promise<unknown> => {
    if (path === '/api/assets') return results;
    if (path === '/api/asset-meta') return { metas: o.metas ?? {} };
    const m = /^\/api\/assets\/([^/]+)(\/meta)?$/.exec(path);
    if (m) {
      const r = results.find((x) => x.asset === m[1]);
      if (m[2]) return { meta: (o.metas ?? {})[m[1]!] ?? null };
      return r ?? null;
    }
    throw new Error(`모르는 길 ${path}`);
  });
  const issuerNames = vi.fn(async () => (o.names === undefined ? null : o.names));
  const chainNameHashes = vi.fn(async (holders: string[]) => new Map(holders.map((h) => [h, o.chainHashes?.[h] ?? null] as const)));
  const src: MarketSource = { get: get as MarketSource['get'], issuerNames, chainNameHashes };
  return { src, get, issuerNames, chainNameHashes };
}

const metaOf = (name: string) => ({ name, region: '경기', category: 1, howItEarns: '모의 설명' });

describe('verifiedHolderName: 이름·소금으로 해시해 체인 지문과 맞을 때만 이름', () => {
  const row = { pubkey: A.holder, name: NAME_A, salt: toHex(SALT) };
  it('맞으면 이름, 소금·이름이 다르면 null, 소금 없음(옛 줄)·체인 지문 없음·줄 없음도 null', () => {
    expect(verifiedHolderName([row], A.holder, issuerNameHash(SALT, NAME_A))).toBe(NAME_A);
    expect(verifiedHolderName([row], A.holder, issuerNameHash(new Uint8Array(32), NAME_A))).toBeNull();
    expect(verifiedHolderName([{ ...row, name: '다른 회사' }], A.holder, issuerNameHash(SALT, NAME_A))).toBeNull();
    expect(verifiedHolderName([{ ...row, salt: null }], A.holder, issuerNameHash(SALT, NAME_A))).toBeNull();
    expect(verifiedHolderName([row], A.holder, null)).toBeNull();
    expect(verifiedHolderName([], A.holder, issuerNameHash(SALT, NAME_A))).toBeNull();
    expect(verifiedHolderName(null, A.holder, issuerNameHash(SALT, NAME_A))).toBeNull();
  });
});

describe('loadMarket: API-02 + 소개 칸 + 확인된 회사 이름', () => {
  it('자산마다 판정 결과는 서버 답 그대로, 소개 칸을 합치고, 이름은 체인 지문과 맞는 보유자만', async () => {
    const s = source({
      metas: { [A.asset]: metaOf('모의 위스키 숙성고'), [B.asset]: metaOf('모의 선박 엔진') },
      names: [
        { pubkey: A.holder, name: NAME_A, salt: toHex(SALT) },
        { pubkey: B.holder, name: '모의 선박 B사', salt: toHex(SALT) }, // 체인 지문과 다름
      ],
      chainHashes: { [A.holder]: issuerNameHash(SALT, NAME_A), [B.holder]: issuerNameHash(SALT, '다른 이름') },
    });
    const es = await loadMarket(s.src);
    expect(es.map((e) => e.result)).toEqual(results);
    const byAsset = new Map(es.map((e) => [e.result.asset, e.meta]));
    expect(byAsset.get(A.asset)).toEqual({ name: '모의 위스키 숙성고', region: '경기', howItEarns: '모의 설명', holderName: NAME_A });
    expect(byAsset.get(B.asset)).toMatchObject({ name: '모의 선박 엔진', holderName: null });
    expect(s.get.mock.calls.map((c) => c[0]).sort()).toEqual(['/api/asset-meta', '/api/assets']);
  });

  it('소개 칸이 없는 자산도 빼지 않고 이름 자리는 줄인 주소, 지역 빈칸', async () => {
    const es = await loadMarket(source().src);
    expect(es.map((e) => e.result.asset)).toEqual(results.map((r) => r.asset));
    expect(es.find((e) => e.result.asset === C.asset)!.meta).toEqual({ name: shortAddr(C.asset), region: '', howItEarns: null, holderName: null });
  });

  it('이름·소금을 받지 못하면(로그인 안 함·자격 없음) 회사 이름 없음, 체인 지문도 읽지 않음', async () => {
    const s = source({ names: null, metas: { [A.asset]: metaOf('x') }, chainHashes: { [A.holder]: issuerNameHash(SALT, NAME_A) } });
    const es = await loadMarket(s.src);
    expect(es.every((e) => e.meta.holderName === null)).toBe(true);
    expect(s.chainNameHashes).not.toHaveBeenCalled();
  });

  it('이름 줄이 있는 보유자만 체인 지문을 읽고, 같은 보유자는 한 번', async () => {
    const s = source({ names: [{ pubkey: A.holder, name: NAME_A, salt: toHex(SALT) }], chainHashes: { [A.holder]: issuerNameHash(SALT, NAME_A) } });
    await loadMarket(s.src);
    expect(s.chainNameHashes.mock.calls.map((c) => c[0])).toEqual([[A.holder]]);
  });

  it('보유자가 여럿이어도 체인 지문은 한 번에 묶어 물음(D-LIVE-36: 공개 개발망의 요청 제한)', async () => {
    const s = source({
      names: [A, B, C].map((r, i) => ({ pubkey: r.holder, name: `모의 ${i}사`, salt: toHex(SALT) })),
      chainHashes: { [A.holder]: issuerNameHash(SALT, '모의 0사'), [C.holder]: issuerNameHash(SALT, '모의 2사') },
    });
    const es = await loadMarket(s.src);
    expect(s.chainNameHashes).toHaveBeenCalledTimes(1);
    expect([...s.chainNameHashes.mock.calls[0]![0]].sort()).toEqual([...new Set([A.holder, B.holder, C.holder])].sort());
    expect(es.map((e) => e.meta.holderName)).toEqual(results.map((r) => (r.holder === B.holder ? null : r.holder === A.holder ? '모의 0사' : '모의 2사')));
  });

  it('체인 지문을 읽지 못해도 목록은 그대로(이름만 없음)', async () => {
    const s = source({ names: [{ pubkey: A.holder, name: NAME_A, salt: toHex(SALT) }] });
    s.chainNameHashes.mockRejectedValueOnce(new Error('429'));
    const es = await loadMarket(s.src);
    expect(es.map((e) => e.result.asset)).toEqual(results.map((r) => r.asset));
    expect(es.every((e) => e.meta.holderName === null)).toBe(true);
  });
});

describe('loadMarketAsset: API-03 + 그 자산의 소개 칸', () => {
  it('있으면 판정 결과 + 소개 칸 + 확인된 이름', async () => {
    const s = source({
      metas: { [A.asset]: metaOf('모의 위스키 숙성고') },
      names: [{ pubkey: A.holder, name: NAME_A, salt: toHex(SALT) }],
      chainHashes: { [A.holder]: issuerNameHash(SALT, NAME_A) },
    });
    const e = await loadMarketAsset(s.src, A.asset);
    expect(e!.result).toEqual(A);
    expect(e!.meta).toEqual({ name: '모의 위스키 숙성고', region: '경기', howItEarns: '모의 설명', holderName: NAME_A });
    expect(s.get.mock.calls.map((c) => c[0]).sort()).toEqual([`/api/assets/${A.asset}`, `/api/assets/${A.asset}/meta`]);
  });

  it('서버가 404(없는 자산)면 null', async () => {
    const other = getAddressDecoder().decode(new Uint8Array(32).fill(250));
    expect(await loadMarketAsset(source().src, other)).toBeNull();
  });
});

// ---- PF-9: 서버가 꺼졌을 때의 체인 직접 목록 = 중계 서버 API-02 ----

const PROGRAM = REGISTRY_PROGRAM_ADDRESS;
const SAS = SAS_PROGRAM_ADDRESS as Address;
const LOADER = 'BPFLoaderUpgradeab1e11111111111111111111111' as Address;
const CLOCK = 'SysvarC1ock11111111111111111111111111111111' as Address;
const addr = (n: number): Address => getAddressDecoder().decode(new Uint8Array(32).fill(n));
const bytesOf = (a: Address) => new Uint8Array(getBase58Encoder().encode(a));
type Acct = { address: Address; owner: Address; data: Uint8Array };

async function v2Chain() {
  const CRED = addr(1), SCHEMA = addr(11), H1 = addr(51), H2 = addr(52);
  const attester = await attesterPda(PROGRAM);
  const authority = await authorityPda(PROGRAM);
  const issuer = async (signer: Address): Promise<Acct> => ({
    address: await issuer2Pda(signer, PROGRAM), owner: PROGRAM,
    data: new Uint8Array(getIssuerV2Encoder().encode({ signer, kind: 6, nameHash: new Uint8Array(32), registeredAt: 800n, revokedAt: 0n, revokeReason: 0, reserved: new Uint8Array(64) })),
  });
  const asset = (address: Address, holder: Address, assetType: number, idFill: number, registeredAt: bigint): Acct => ({
    address, owner: PROGRAM, data: new Uint8Array(getAssetV2Encoder().encode({ holder, assetType, idHash: new Uint8Array(32).fill(idFill), registeredAt })),
  });
  const record = (address: Address, of: Address, docType: number, seq: number, createdAt: number): Acct => {
    const b = new Uint8Array(ATTESTATION_ACCOUNT_SIZE_V2);
    b[0] = 2;
    b.set(bytesOf(CRED), ATTESTATION_OFFSETS_V2.credential);
    b.set(bytesOf(SCHEMA), ATTESTATION_OFFSETS_V2.schema);
    const d = encodeRecordDataV2(bytesOf(of), docType, seq, 0, new Uint8Array(32).fill(0xab), 0, createdAt);
    new DataView(b.buffer).setUint32(ATTESTATION_OFFSETS_V2.dataLen, d.length, true);
    b.set(d, ATTESTATION_OFFSETS_V2.data);
    b.set(bytesOf(attester), ATTESTATION_OFFSETS_V2.signer);
    return { address, owner: SAS, data: b };
  };
  const cred = (() => {
    const name = new TextEncoder().encode('ppr');
    const b = new Uint8Array(1 + 32 + 4 + name.length + 4 + 32);
    const dv = new DataView(b.buffer);
    b.set(bytesOf(authority), 1);
    dv.setUint32(33, name.length, true);
    b.set(name, 37);
    dv.setUint32(37 + name.length, 1, true);
    b.set(bytesOf(attester), 41 + name.length);
    return { address: CRED, owner: SAS, data: b };
  })();
  const pd = new Uint8Array(45 + 64);
  new DataView(pd.buffer).setUint32(0, 3, true);
  new DataView(pd.buffer).setBigUint64(4, 600n, true);
  const clock = new Uint8Array(40);
  new DataView(clock.buffer).setBigUint64(0, 77n, true);
  new DataView(clock.buffer).setBigInt64(32, 5000n, true);
  const all: Acct[] = [
    { address: await config2Pda(PROGRAM), owner: PROGRAM, data: new Uint8Array(getConfigV2Encoder().encode({ admin: addr(80), pendingAdmin: addr(0), credential: CRED, schema: SCHEMA })) },
    await issuer(H1), await issuer(H2),
    asset(addr(30), H1, 1, 9, 1000n), asset(addr(31), H2, 1, 9, 1200n), asset(addr(32), H1, 3, 7, 900n),
    record(addr(40), addr(30), 1, 0, 1300), record(addr(41), addr(30), 2, 0, 1400), record(addr(42), addr(32), 1, 0, 950),
    cred, { address: await programDataPda(PROGRAM), owner: LOADER, data: pd }, { address: CLOCK, owner: addr(99), data: clock },
  ];
  const wire = (a: Acct) => ({ lamports: 1n, owner: a.owner, executable: false, space: BigInt(a.data.length), rentEpoch: 0n, data: [Buffer.from(a.data).toString('base64'), 'base64'] as const });
  type F = { dataSize?: bigint; memcmp?: { offset: bigint; bytes: string } };
  const rpc = {
    getAccountInfo: (a: Address, cfg?: { dataSlice?: { offset: number; length: number } }) => ({
      send: async () => {
        const x = all.find((y) => y.address === a);
        const ds = cfg?.dataSlice;
        return { context: { slot: 77n }, value: x ? wire(ds ? { ...x, data: x.data.slice(ds.offset, ds.offset + ds.length) } : x) : null };
      },
    }),
    getProgramAccounts: (program: Address, cfg: { filters: F[] }) => ({
      send: async () => all.filter((x) => x.owner === program && cfg.filters.every((f) => {
        if (f.dataSize !== undefined) return BigInt(x.data.length) === f.dataSize;
        const want = new Uint8Array(getBase58Encoder().encode(f.memcmp!.bytes));
        return want.every((v, i) => x.data[Number(f.memcmp!.offset) + i] === v);
      })).map((x) => ({ pubkey: x.address, account: wire(x) })),
    }),
    getBlockTime: () => ({ send: async () => 1050n }),
  };
  return { rpc };
}

describe('서버가 꺼졌을 때: 체인 직접 목록(listMarketFromChain)', () => {
  it('같은 가짜 체인에서 중계 서버 GET /api/assets와 결과가 같다(PF-9, 2판)', async () => {
    const { rpc } = await v2Chain();
    const app = buildServer({ db: openDb(':memory:'), rpc: rpc as never, feePayer: null, addresses: { program: PROGRAM }, clock: { now: () => 1 }, siteOrigin: 'http://localhost' });
    const res = await app.inject({ method: 'GET', url: '/api/assets' });
    expect(res.statusCode, res.body).toBe(200);
    const fromRelay = res.json() as JudgeResultV2[];
    const fromChain = await listMarketFromChain(rpc as never, PROGRAM);
    expect(fromChain).toEqual(fromRelay);
    expect(fromChain.map((r) => r.asset)).toEqual([addr(32), addr(30), addr(31)]); // 등록 순
  });

  it('loadMarket이 서버에 닿지 않으면 체인 직접 목록을 씀(소개 칸·회사 이름 없음)', async () => {
    const { rpc } = await v2Chain();
    const src: MarketSource = {
      get: async () => { throw new ServerUnreachableError(); },
      issuerNames: async () => { throw new ServerUnreachableError(); },
      chainNameHashes: async () => new Map(),
    };
    const es = await loadMarket(src, { rpc: rpc as never, program: PROGRAM });
    expect(es.map((e) => e.result.asset)).toEqual([addr(32), addr(30), addr(31)]);
    expect(es.every((e) => e.meta.holderName === null && e.meta.name === shortAddr(e.result.asset))).toBe(true);
  });
});

describe('서버가 꺼졌을 때: 자산 하나도 체인에서 직접(2판 M3, 시연 장면 4 "저희를 믿지 않아도 된다")', () => {
  const unreachable: MarketSource = {
    get: async () => { throw new ServerUnreachableError(); },
    issuerNames: async () => { throw new ServerUnreachableError(); },
    chainNameHashes: async () => new Map(),
  };
  it('loadMarketAsset이 서버에 닿지 않으면 체인에서 그 자산을 직접 판정(중계 서버 API-03과 같은 결과, 소개 칸·회사 이름 없음)', async () => {
    const { rpc } = await v2Chain();
    const app = buildServer({ db: openDb(':memory:'), rpc: rpc as never, feePayer: null, addresses: { program: PROGRAM }, clock: { now: () => 1 }, siteOrigin: 'http://localhost' });
    const fromRelay = (await app.inject({ method: 'GET', url: `/api/assets/${addr(30)}` })).json() as JudgeResultV2;
    const e = await loadMarketAsset(unreachable, addr(30), { rpc: rpc as never, program: PROGRAM });
    expect(e!.result).toEqual(fromRelay);
    expect(e!.result.records.length).toBe(2);
    expect(e!.meta).toEqual({ name: shortAddr(addr(30)), region: '', howItEarns: null, holderName: null });
  });
  it('체인 자리를 주지 않으면 그대로 던짐, 체인에도 없는 자산이면 null', async () => {
    await expect(loadMarketAsset(unreachable, addr(30))).rejects.toBeInstanceOf(ServerUnreachableError);
    const { rpc } = await v2Chain();
    expect(await loadMarketAsset(unreachable, addr(77), { rpc: rpc as never, program: PROGRAM })).toBeNull();
  });
});

describe('해지된 보유자의 자산은 둘러보기 목록에서 빠짐(2판 M2 판정): 주소로 연 자산 화면은 그대로 해지 사실을 보임', () => {
  it('중계 서버 API-02와 체인 직접 목록 모두 빼고, API-03은 그대로(holderRevoked 있음)', async () => {
    const { v2Chain: chainOf, addrV2 } = await import('./fake-chain-v2');
    const H1 = addrV2(51), H3 = addrV2(53);
    const { rpc } = await chainOf({
      issuers: [{ signer: H1 }, { signer: H3, revokedAt: 1500, revokeReason: 3 }],
      assets: [
        { address: addrV2(30), holder: H1, assetType: 1, idFill: 9, registeredAt: 1000 },
        { address: addrV2(33), holder: H3, assetType: 2, idFill: 8, registeredAt: 1100 },
      ],
      records: [],
    });
    const app = buildServer({ db: openDb(':memory:'), rpc: rpc as never, feePayer: null, addresses: { program: PROGRAM }, clock: { now: () => 1 }, siteOrigin: 'http://localhost' });
    const list = await app.inject({ method: 'GET', url: '/api/assets' });
    expect((list.json() as JudgeResultV2[]).map((r) => r.asset)).toEqual([addrV2(30)]);
    expect((await listMarketFromChain(rpc as never, PROGRAM)).map((r) => r.asset)).toEqual([addrV2(30)]);
    const one = await app.inject({ method: 'GET', url: `/api/assets/${addrV2(33)}` });
    expect(one.statusCode).toBe(200);
    expect((one.json() as JudgeResultV2).holderRevoked).toEqual({ at: 1500, reason: 3 });
  });
});

describe('sharedFlight: 같은 때에 부른 읽기는 하나만 나감(D-LIVE-36)', () => {
  it('끝나기 전에 또 부르면 같은 답을 함께 기다리고, 끝난 뒤에는 새로 읽음', async () => {
    let n = 0;
    let done!: (v: number) => void;
    const read = sharedFlight(() => { n++; return new Promise<number>((r) => { done = r; }); });
    const [a, b, c] = [read('k'), read('k'), read('k')];
    expect(n).toBe(1);
    done(7);
    expect(await Promise.all([a, b, c])).toEqual([7, 7, 7]);
    const d = read('k');
    expect(n).toBe(2);
    done(8);
    expect(await d).toBe(8);
  });

  it('열쇠가 다르면(로그인 여부) 따로 읽고, 실패는 함께 받되 다음에는 다시 읽음', async () => {
    let n = 0;
    const read = sharedFlight(async () => { n++; if (n === 2) throw new Error('boom'); return n; });
    expect(await read('in')).toBe(1);
    const [x, y, z] = [read('in'), read('in'), read('out')];
    await expect(x).rejects.toThrow('boom');
    await expect(y).rejects.toThrow('boom');
    expect(await z).toBe(3);
    expect(await read('in')).toBe(4);
  });
});
