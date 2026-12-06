/**
 * 내 소싱(2판 S3, 설계서 6.2~6.4): 저장·제외(서로 배타), 다시 보기, 마지막 방문 뒤 새 문서 수, 알림은 켠 사람만.
 * 증권사만(requireRole 'firm'). 체인 없이 돎(rpc null).
 */
import { describe, it, expect, beforeEach } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { getAddressDecoder } from '@solana/kit';
import { buildServer } from '../src/server';
import { openDb, type Db } from '../src/db';
import { recordUploaded } from '../src/sourcing';
import { call, enrollFirm, enrollHolder, operator, type TestAccount } from './accounts-helper';

const T0 = 1_796_187_785;
let t = T0;
const clock = { now: () => t };
let db: Db;
let app: FastifyInstance;
let op: TestAccount, firmA: TestAccount, firmB: TestAccount, holder: TestAccount;
const addr = (n: number) => getAddressDecoder().decode(new Uint8Array(32).fill(n));
const A1 = addr(41);
const A2 = addr(42);

beforeEach(async () => {
  t = T0;
  db = openDb(':memory:');
  app = buildServer({ db, rpc: null, feePayer: null, addresses: null, clock, siteOrigin: 'https://ppr.example', operatorEmails: ['ops@ppr.example'], testMode: true });
  op = await operator(app);
  firmA = await enrollFirm(app, op, 'a@firm.example', '모의 증권사 A');
  firmB = await enrollFirm(app, op, 'b@firm.example', '모의 증권사 B');
  holder = await enrollHolder(app, op, 'h@holder.example');
});

const sourcing = async (a: TestAccount) => (await call(app, 'GET', '/api/sourcing', a.token)).json() as { saved: any[]; contacting: any[]; past: any[] };
const addrs = (rows: { asset: string }[]) => rows.map((r) => r.asset);

describe('역할: 증권사만', () => {
  it('표 없음 401, 보유자 403 ROLE_FORBIDDEN', async () => {
    for (const [m, u] of [['GET', '/api/sourcing'], ['PUT', `/api/saved/${A1}`], ['PUT', `/api/exclusions/${A1}`], ['PUT', `/api/watch/${A1}`], ['POST', `/api/visit/${A1}`], ['GET', '/api/notifications']] as const) {
      expect((await call(app, m, u, null, {})).statusCode, u).toBe(401);
      const r = await call(app, m, u, holder.token, {});
      expect(r.statusCode, u).toBe(403);
      expect(r.json().code).toBe('ROLE_FORBIDDEN');
    }
  });
  it('주소 모양이 아니면 400 BAD_ADDRESS', async () => {
    const r = await call(app, 'PUT', '/api/saved/not-an-address!', firmA.token, {});
    expect(r.statusCode).toBe(400);
    expect(r.json().code).toBe('BAD_ADDRESS');
  });
});

describe('저장·제외', () => {
  it('저장은 GET으로 확인되고, DELETE로 빠짐', async () => {
    expect((await call(app, 'GET', `/api/saved/${A1}`, firmA.token)).json()).toEqual({ saved: false });
    expect((await call(app, 'PUT', `/api/saved/${A1}`, firmA.token, {})).statusCode).toBe(200);
    expect((await call(app, 'GET', `/api/saved/${A1}`, firmA.token)).json()).toEqual({ saved: true });
    expect(addrs((await sourcing(firmA)).saved)).toEqual([A1]);
    await call(app, 'DELETE', `/api/saved/${A1}`, firmA.token);
    expect((await sourcing(firmA)).saved).toEqual([]);
  });

  it('저장·제외는 서로 배타(제외하면 저장함에서 빠짐)', async () => {
    await call(app, 'PUT', `/api/saved/${A1}`, firmA.token, {});
    await call(app, 'PUT', `/api/saved/${A2}`, firmA.token, {});
    await call(app, 'PUT', `/api/exclusions/${A1}`, firmA.token, { memo: '구조가 달라서' });
    const s = await sourcing(firmA);
    expect(addrs(s.saved)).toEqual([A2]);
    expect(s.past).toHaveLength(1);
    expect(s.past[0]).toMatchObject({ asset: A1, memo: '구조가 달라서' });
    expect(typeof s.past[0].excludedAt).toBe('number');
    // 제외한 것을 다시 저장하면 제외에서 빠짐
    await call(app, 'PUT', `/api/saved/${A1}`, firmA.token, {});
    const s2 = await sourcing(firmA);
    expect(addrs(s2.saved).sort()).toEqual([A1, A2]);
    expect(s2.past).toEqual([]);
    expect((await call(app, 'GET', `/api/exclusions/${A1}`, firmA.token)).json()).toEqual({ excluded: false, memo: null });
  });

  it('다시 보기로 복귀(제외 해제하면 저장함으로)', async () => {
    await call(app, 'PUT', `/api/exclusions/${A1}`, firmA.token, {});
    expect(addrs((await sourcing(firmA)).past)).toEqual([A1]);
    expect((await call(app, 'DELETE', `/api/exclusions/${A1}`, firmA.token)).statusCode).toBe(200);
    const s = await sourcing(firmA);
    expect(s.past).toEqual([]);
    expect(addrs(s.saved)).toEqual([A1]);
  });

  it('메모는 고칠 수 있고 제외한 때는 그대로, 500자(코드 포인트) 넘으면 400 TOO_LONG', async () => {
    await call(app, 'PUT', `/api/exclusions/${A1}`, firmA.token, { memo: '처음' });
    const first = (await sourcing(firmA)).past[0];
    t += 100;
    await call(app, 'PUT', `/api/exclusions/${A1}`, firmA.token, { memo: '고침' });
    const second = (await sourcing(firmA)).past[0];
    expect(second.memo).toBe('고침');
    expect(second.excludedAt).toBe(first.excludedAt);
    expect((await call(app, 'GET', `/api/exclusions/${A1}`, firmA.token)).json()).toEqual({ excluded: true, memo: '고침' });
    expect((await call(app, 'PUT', `/api/exclusions/${A1}`, firmA.token, { memo: '😀'.repeat(500) })).statusCode).toBe(200);
    const r = await call(app, 'PUT', `/api/exclusions/${A1}`, firmA.token, { memo: '😀'.repeat(501) });
    expect(r.statusCode).toBe(400);
    expect(r.json().code).toBe('TOO_LONG');
  });

  it('증권사마다 따로(다른 증권사의 저장·제외가 보이지 않음)', async () => {
    await call(app, 'PUT', `/api/saved/${A1}`, firmA.token, {});
    await call(app, 'PUT', `/api/exclusions/${A2}`, firmA.token, {});
    const b = await sourcing(firmB);
    expect(b).toEqual({ saved: [], contacting: [], past: [] });
  });
});

describe('새 문서 수(마지막 방문 뒤)와 알림', () => {
  it('newDocs = 마지막 방문 뒤 올라온 기록 수, lastUploadAt = 가장 늦은 올림', async () => {
    recordUploaded(db, A1, 1, T0 - 10); // 저장하기 전 올림은 세지 않음
    await call(app, 'PUT', `/api/saved/${A1}`, firmA.token, {});
    t = T0 + 20;
    recordUploaded(db, A1, 2, T0 + 30);
    recordUploaded(db, A1, 3, T0 + 40);
    recordUploaded(db, A2, 1, T0 + 45); // 다른 자산
    t = T0 + 50;
    let row = (await sourcing(firmA)).saved[0];
    // since: 화면이 공개 장부 기록으로 다시 셀 기준 시각(저장한 시각 T0, 최종 검토 Minor 7)
    expect(row).toMatchObject({ asset: A1, newDocs: 2, lastUploadAt: T0 + 40, watching: true, since: T0 });
    expect(Object.keys(row).sort()).toEqual(['asset', 'lastUploadAt', 'newDocs', 'since', 'watching']);
    // 방문하면 0으로
    t = T0 + 60;
    expect((await call(app, 'POST', `/api/visit/${A1}`, firmA.token)).statusCode).toBe(200);
    expect((await sourcing(firmA)).saved[0].newDocs).toBe(0);
    recordUploaded(db, A1, 2, T0 + 70);
    row = (await sourcing(firmA)).saved[0];
    expect(row.newDocs).toBe(1);
    expect(row.lastUploadAt).toBe(T0 + 70);
  });

  it('올린 문서가 없으면 lastUploadAt은 null, newDocs 0', async () => {
    await call(app, 'PUT', `/api/saved/${A1}`, firmA.token, {});
    expect((await sourcing(firmA)).saved[0]).toMatchObject({ newDocs: 0, lastUploadAt: null });
  });

  it('알림은 watch 켠 사람만 받음(저장하면 켜짐, 끄면 안 받음), 제외한 자산은 받지 않음', async () => {
    await call(app, 'PUT', `/api/saved/${A1}`, firmA.token, {}); // 켜짐
    await call(app, 'PUT', `/api/saved/${A1}`, firmB.token, {});
    await call(app, 'PUT', `/api/watch/${A1}`, firmB.token, { on: false }); // 끔
    const c = await enrollFirm(app, op, 'c@firm.example');
    await call(app, 'PUT', `/api/watch/${A1}`, c.token, { on: true }); // 저장 없이 알림만
    const d = await enrollFirm(app, op, 'd@firm.example');
    await call(app, 'PUT', `/api/exclusions/${A1}`, d.token, {});
    await call(app, 'PUT', `/api/watch/${A1}`, d.token, { on: true }); // 제외 + 켬 → 받지 않음
    const e = await enrollFirm(app, op, 'e@firm.example'); // 아무것도 안 함
    recordUploaded(db, A1, 5, T0 + 99);
    const items = async (a: TestAccount) => (await call(app, 'GET', '/api/notifications', a.token)).json().items as any[];
    expect(await items(firmA)).toEqual([{ asset: A1, docType: 5, at: T0 + 99, read: false }]);
    expect(await items(firmB)).toEqual([]);
    expect(await items(c)).toHaveLength(1);
    expect(await items(d)).toEqual([]);
    expect(await items(e)).toEqual([]);
  });

  it('watch를 끄면 sourcing 줄의 watching이 false, 모두 읽음으로 바꾸면 read true, 최신순', async () => {
    await call(app, 'PUT', `/api/saved/${A1}`, firmA.token, {});
    recordUploaded(db, A1, 1, T0 + 1);
    recordUploaded(db, A1, 2, T0 + 2);
    const list = (await call(app, 'GET', '/api/notifications', firmA.token)).json().items;
    expect(list.map((x: { at: number }) => x.at)).toEqual([T0 + 2, T0 + 1]);
    expect(list.every((x: { read: boolean }) => x.read === false)).toBe(true);
    expect((await call(app, 'POST', '/api/notifications/read', firmA.token, {})).statusCode).toBe(200);
    expect((await call(app, 'GET', '/api/notifications', firmA.token)).json().items.every((x: { read: boolean }) => x.read)).toBe(true);
    await call(app, 'PUT', `/api/watch/${A1}`, firmA.token, { on: false });
    expect((await sourcing(firmA)).saved[0].watching).toBe(false);
    expect((await call(app, 'PUT', `/api/watch/${A1}`, firmA.token, { on: 'yes' })).statusCode).toBe(400);
  });

  it('시험 모드 경로 POST /api/test/uploaded가 recordUploaded를 부름(시험 모드 아니면 없음)', async () => {
    await call(app, 'PUT', `/api/saved/${A1}`, firmA.token, {});
    const r = await call(app, 'POST', '/api/test/uploaded', null, { asset: A1, docType: 3 });
    expect(r.statusCode).toBe(200);
    expect((await call(app, 'GET', '/api/notifications', firmA.token)).json().items).toEqual([{ asset: A1, docType: 3, at: T0, read: false }]);
    const plain = buildServer({ db: openDb(':memory:'), rpc: null, feePayer: null, addresses: null, clock, siteOrigin: 'https://ppr.example' });
    expect((await call(plain, 'POST', '/api/test/uploaded', null, { asset: A1, docType: 3 })).statusCode).toBe(404);
  });
});
