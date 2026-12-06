/**
 * 제외·메모는 본인만(설계서 6.4, CLAUDE.md "고객사에게 알리지 않아요"). 다른 증권사·보유자·익명이 읽는
 * /api/sourcing, /api/assets, /api/assets/:a, /api/notifications 응답 전체를 글자로 찾아 다른 사람의 제외·메모가 없는지 봄.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { getAddressDecoder, getBase58Encoder, type Address } from '@solana/kit';
import { REGISTRY_PROGRAM_ADDRESS, config2Pda, getAssetV2Encoder, getConfigV2Encoder } from '@ppr/registry-client';
import { buildServer } from '../src/server';
import { openDb } from '../src/db';
import { recordUploaded } from '../src/sourcing';
import { call, enrollFirm, enrollHolder, operator, type TestAccount } from './accounts-helper';

const PROGRAM = REGISTRY_PROGRAM_ADDRESS;
const addr = (n: number): Address => getAddressDecoder().decode(new Uint8Array(32).fill(n));
const T0 = 1_796_187_785;
const clock = { now: () => T0 };
const SECRET_MEMO = '비밀메모-ZQX-엔진임대구조';
let app: FastifyInstance;
let firmA: TestAccount, firmB: TestAccount, holder: TestAccount, anon: null = null;
const ASSET = addr(31);

function assetData(holder: Address): Uint8Array {
  return new Uint8Array(getAssetV2Encoder().encode({ holder, assetType: 1, idHash: new Uint8Array(32).fill(9), registeredAt: 1000n }));
}

beforeAll(async () => {
  const db = openDb(':memory:');
  // 체인 없이는 /api/assets가 열리지 않으므로 가짜 rpc(자산 계정만)로 엶. 응답 모양이 아니라 "새는지"를 봄
  const holderOnly = buildServer({ db, rpc: null, feePayer: null, addresses: null, clock, siteOrigin: 'https://ppr.example', operatorEmails: ['ops@ppr.example'], testMode: true });
  const op = await operator(holderOnly);
  holder = await enrollHolder(holderOnly, op, 'h@holder.example');
  firmA = await enrollFirm(holderOnly, op, 'a@firm.example');
  firmB = await enrollFirm(holderOnly, op, 'b@firm.example');
  // 가짜 체인: 설정 계정 + 시계 + 자산 하나(assets.route.test.ts와 같은 모양)
  const clockBytes = new Uint8Array(40);
  new DataView(clockBytes.buffer).setBigInt64(32, 5000n, true);
  const all = [
    { address: await config2Pda(), owner: PROGRAM, data: new Uint8Array(getConfigV2Encoder().encode({ admin: addr(7), pendingAdmin: addr(0), credential: addr(1), schema: addr(11) })) },
    { address: 'SysvarC1ock11111111111111111111111111111111' as Address, owner: addr(99), data: clockBytes },
    { address: ASSET, owner: PROGRAM, data: assetData(holder.signer!) },
  ];
  const wire = (x: (typeof all)[number]) => ({ lamports: 1n, owner: x.owner, executable: false, space: BigInt(x.data.length), rentEpoch: 0n, data: [Buffer.from(x.data).toString('base64'), 'base64'] as const });
  const rpc = {
    getAccountInfo: (a: Address) => ({ send: async () => { const x = all.find((y) => y.address === a); return { context: { slot: 0n }, value: x ? wire(x) : null }; } }),
    getProgramAccounts: (program: Address, cfg: { filters: { dataSize?: bigint; memcmp?: { offset: bigint; bytes: string } }[] }) => ({
      send: async () => all.filter((x) => x.owner === program && cfg.filters.every((f) => {
        if (f.dataSize !== undefined) return BigInt(x.data.length) === f.dataSize;
        const want = new Uint8Array(getBase58Encoder().encode(f.memcmp!.bytes));
        return want.every((v, i) => x.data[Number(f.memcmp!.offset) + i] === v);
      })).map((x) => ({ pubkey: x.address, account: wire(x) })),
    }),
    getBlockTime: () => ({ send: async () => null }),
  };
  app = buildServer({ db, rpc: rpc as never, feePayer: null, addresses: { program: PROGRAM }, clock, siteOrigin: 'https://ppr.example', operatorEmails: ['ops@ppr.example'], testMode: true });
  // 증권사 A: 제외 + 메모, 저장. 증권사 B: 저장만
  await call(app, 'PUT', `/api/exclusions/${ASSET}`, firmA.token, { memo: SECRET_MEMO });
  await call(app, 'PUT', `/api/saved/${addr(32)}`, firmA.token, {});
  await call(app, 'PUT', `/api/saved/${ASSET}`, firmB.token, {});
  recordUploaded(db, ASSET, 2, T0);
});

describe('다른 사람의 제외·메모는 어떤 응답에도 없음(응답 JSON 글자 검색)', () => {
  const urls = ['/api/sourcing', '/api/assets', `/api/assets/${ASSET}`, '/api/notifications'];
  for (const [label, who] of [['다른 증권사', () => firmB], ['보유자', () => holder], ['익명', () => anon]] as const) {
    for (const u of urls) {
      it(`${label}가 ${u}를 읽어도 새지 않음`, async () => {
        const a = who();
        const r = await call(app, 'GET', u, a?.token ?? null);
        const body = r.body;
        expect(body, `${r.statusCode}`).not.toContain(SECRET_MEMO);
        expect(body).not.toContain('excludedAt');
        // 증권사 B의 /api/sourcing: 제외 목록은 비어 있고 A의 저장 주소(addr(32))도 보이지 않음
        if (u === '/api/sourcing' && a === firmB) {
          expect(r.json().past).toEqual([]);
          expect(body).not.toContain(addr(32));
        }
      });
    }
  }
  it('본인(A)에게는 메모가 보임(시험이 "항상 비어 있음"으로 통과하지 않게)', async () => {
    const r = await call(app, 'GET', '/api/sourcing', firmA.token);
    expect(r.body).toContain(SECRET_MEMO);
  });
  it('읽는 길들이 실제로 답함(검사가 오류 본문만 보고 통과하지 않게)', async () => {
    const list = await call(app, 'GET', '/api/assets', null);
    const one = await call(app, 'GET', `/api/assets/${ASSET}`, null);
    expect(list.statusCode).toBe(200);
    expect(one.statusCode).toBe(200);
    expect(list.body).toContain(ASSET);
  });
  it('연락 요청 목록(보유자·상대 증권사)에도 제외·메모는 없음', async () => {
    for (const [a, role] of [[firmB, 'viewer'], [holder, 'holder']] as const) {
      const r = await call(app, 'GET', `/api/contact-requests?role=${role}`, a.token);
      expect(r.body).not.toContain(SECRET_MEMO);
    }
  });
});
