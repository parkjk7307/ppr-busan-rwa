/**
 * 조회 API(W5-3): API-02 자산 목록, API-03 자산 하나(= 2판 판정기 결과 그대로), API-09 보유자 이름 + 소금. 시험용 체인에서 buildServer + inject.
 * 2판(Task C3): API-03 = toCanonicalJson(JudgeResultV2), API-02 = 자산마다 그 결과의 배열(등록 순), API-09 = {pubkey, name, salt}.
 * 새 열쇠만 쓴다(record.ts가 holder-2를 해지한 채 끝남, D-29). relay.ts 뒤에 돈다.
 */
import { describe, it, expect } from 'vitest';
import {
  appendTransactionMessageInstructions, createTransactionMessage, getBase64EncodedWireTransaction, partiallySignTransactionMessageWithSigners, pipe,
  setTransactionMessageFeePayerSigner, setTransactionMessageLifetimeUsingBlockhash, generateKeyPairSigner, signBytes, type Address, type KeyPairSigner } from '@solana/kit';
import { fromHex, idHash, issuerNameHash, sha256, toHex, verifyIssuerName } from '@ppr/core';
import { asset2Pda, fetchIssuerV2, getRegisterAssetInstruction, getRegisterIssuerInstruction, issuer2Pda } from '@ppr/registry-client';
import { judge, load, toCanonicalJson, type JudgeResultV2, type JudgeRpcV2 } from '@ppr/judge';
import { buildServer, type ServerDeps } from '../apps/relay/src/server';
import { openDb } from '../apps/relay/src/db';
import { buildCreateRecordIxV2, nextSeq } from '../scripts/lib/records-v2';
import { COMMITMENT, advanceChainTo, chainClock, ctx, newAssetV2, putRecordV2, setupLocal, type TestCtx } from './helpers';

const cfg = { commitment: COMMITMENT };
const utf8 = (s: string) => new TextEncoder().encode(s);
const SALT = new Uint8Array(32).map((_, i) => (i * 7 + 3) & 0xff);

let t = 1_800_100_000;
const clock = { now: () => t };

type H = { app: ReturnType<typeof buildServer>; calls: string[]; recorded: Address[] };
function server(c: TestCtx, over: Partial<ServerDeps> = {}): H {
  const calls: string[] = [];
  const recorded: Address[] = [];
  const rpc = new Proxy(c.rpc, {
    get(target, prop, receiver) {
      const v = Reflect.get(target, prop, receiver);
      if (typeof v !== 'function') return v;
      return (...args: unknown[]) => { calls.push(String(prop)); return (v as (...a: unknown[]) => unknown).apply(target, args); };
    },
  });
  const app = buildServer({
    db: openDb(':memory:'), rpc, feePayer: c.feePayer, addresses: { program: c.programId }, clock, siteOrigin: 'http://localhost:3000',
    onRecorded: (a) => recorded.push(a), log: () => {}, ...over,
  });
  return { app, calls, recorded };
}

async function registerIssuer(c: TestCtx, signer: Address, name = '시험 보유자'): Promise<void> {
  await setupLocal();
  const issuer = await issuer2Pda(signer);
  await c.sendIx([getRegisterIssuerInstruction({ admin: c.admin, payer: c.feePayer, config: c.configPda, issuer, signer, nameHash: issuerNameHash(SALT, name) })], [c.admin]);
}
async function newAsset(c: TestCtx, holder: KeyPairSigner, tag: string, assetType = 1): Promise<{ asset: Address; hash: Uint8Array }> {
  return newAssetV2(c, holder, { hash: idHash(assetType, `QRY-${tag}-${Date.now()}`), assetType });
}
/** API-01을 거쳐 기록 하나(납부자 = 서버) */
async function relayRecord(c: TestCtx, h: H, holder: KeyPairSigner, asset: Address): Promise<void> {
  const s = await setupLocal();
  const seq = await nextSeq(c.rpc, asset, 1);
  const { ix } = await buildCreateRecordIxV2({
    holder, payer: c.payerNoop, asset, credential: s.credential, schema: s.schema, docType: 1, seq, docHash: sha256(utf8(`조회 중계 ${asset}-${seq}`)),
  });
  const { value: bh } = await c.rpc.getLatestBlockhash(cfg).send();
  const msg = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(c.payerNoop, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(bh, m),
    (m) => appendTransactionMessageInstructions([ix], m),
  );
  const tx = getBase64EncodedWireTransaction(await partiallySignTransactionMessageWithSigners(msg));
  const res = await h.app.inject({ method: 'POST', url: '/api/relay', payload: { tx } });
  expect(res.statusCode, res.body).toBe(200);
}
const putRecord = (c: TestCtx, holder: KeyPairSigner, asset: Address) => putRecordV2(c, holder, asset, 1, 'query');

/** 지갑으로 로그인해 표를 받음(서명할 글 전체에 서명) */
async function login(h: H, w: KeyPairSigner): Promise<string> {
  const ch = await h.app.inject({ method: 'POST', url: '/api/auth/challenge', payload: { wallet: w.address } });
  const { message } = ch.json() as { message: string };
  const sig = Buffer.from(await signBytes(w.keyPair.privateKey, utf8(message))).toString('base64');
  const v = await h.app.inject({ method: 'POST', url: '/api/auth/verify', payload: { wallet: w.address, signature: sig } });
  expect(v.statusCode, v.body).toBe(200);
  return (v.json() as { token: string }).token;
}

type Row = JudgeResultV2;

describe('API-03 자산 하나(= 판정기 결과)', () => {
  it('M2: 응답 글자 = toCanonicalJson(판정기 결과)(같은 now·slot), 10초 안 두 번째는 임시 저장, 10초 뒤·API-01 성공 뒤는 새로 계산', async () => {
    const c = await ctx();
    const h = server(c);
    const holder = await generateKeyPairSigner();
    await registerIssuer(c, holder.address);
    const { asset } = await newAsset(c, holder, 'a03');
    await putRecord(c, holder, asset);
    await putRecord(c, holder, asset);
    await advanceChainTo(c, (await chainClock(c)) + 2);

    const res = await h.app.inject({ method: 'GET', url: `/api/assets/${asset}` });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers['content-type']).toMatch(/^application\/json/);
    const body = JSON.parse(res.body) as JudgeResultV2;
    expect(body.intro).toBeNull();
    expect(body.records).toHaveLength(2);
    expect(body.trust.ok).toBe(true);

    const input = await load(c.rpc as unknown as JudgeRpcV2, asset);
    expect(res.body).toBe(toCanonicalJson(judge({ ...input, now: body.computedAt, slot: body.slot })));

    // 10초 안 두 번째: 체인을 읽지 않고 같은 글자
    h.calls.length = 0;
    t += 9;
    const again = await h.app.inject({ method: 'GET', url: `/api/assets/${asset}` });
    expect(again.body).toBe(res.body);
    expect(h.calls).toEqual([]);

    // 10초 뒤: 새로 계산(체인 시계가 흘렀으므로 computedAt이 다를 수 있으나 읽기가 일어남)
    t += 2;
    const later = await h.app.inject({ method: 'GET', url: `/api/assets/${asset}` });
    expect(later.statusCode).toBe(200);
    expect(h.calls.length).toBeGreaterThan(0);

    // API-01 성공 뒤: 임시 저장을 지우고 새로 계산(10초 안이어도)
    const cached = await h.app.inject({ method: 'GET', url: `/api/assets/${asset}` });
    h.calls.length = 0;
    await h.app.inject({ method: 'GET', url: `/api/assets/${asset}` });
    expect(h.calls).toEqual([]);
    await relayRecord(c, h, holder, asset);
    expect(h.recorded).toContain(asset);
    h.calls.length = 0;
    const fresh = await h.app.inject({ method: 'GET', url: `/api/assets/${asset}` });
    expect(h.calls.length).toBeGreaterThan(0);
    expect((JSON.parse(fresh.body) as JudgeResultV2).records).toHaveLength(3);
    expect((JSON.parse(cached.body) as JudgeResultV2).records).toHaveLength(2);
    await h.app.inject({ method: 'GET', url: `/api/assets/${asset}` });
    expect(h.calls.length).toBeGreaterThan(0);
  });

  it('잘못된 주소 → 400 BAD_ADDRESS, 없는 자산 → 404 NOT_FOUND(7-1번 8.3절)', async () => {
    const c = await ctx();
    const h = server(c);
    const bad = await h.app.inject({ method: 'GET', url: '/api/assets/not-an-address' });
    expect(bad.statusCode).toBe(400);
    expect(bad.json()).toMatchObject({ code: 'BAD_ADDRESS' });
    const none = await h.app.inject({ method: 'GET', url: `/api/assets/${(await generateKeyPairSigner()).address}` });
    expect(none.statusCode).toBe(404);
    expect(none.json()).toMatchObject({ code: 'NOT_FOUND' });
  });

  it('없는 자산: 걸러 읽기 없이 404, 10초 안의 두 번째는 체인을 읽지 않음, 그 자산을 서버를 거쳐 등록하면 곧바로 200(P2 코드 리뷰 1·4)', async () => {
    const c = await ctx();
    const h = server(c);
    const holder = await generateKeyPairSigner();
    await registerIssuer(c, holder.address);
    const hash = idHash(1, `QRY-later-${Date.now()}`);
    const asset = await asset2Pda(holder.address, hash);
    await h.app.inject({ method: 'GET', url: '/api/issuers' }); // 서버 준비(시작할 때의 읽기)는 빼고 봄
    h.calls.length = 0;
    expect((await h.app.inject({ method: 'GET', url: `/api/assets/${asset}` })).statusCode).toBe(404);
    expect(h.calls).not.toContain('getProgramAccounts');
    h.calls.length = 0;
    expect((await h.app.inject({ method: 'GET', url: `/api/assets/${asset}` })).statusCode).toBe(404);
    expect(h.calls).toEqual([]);

    const ix = getRegisterAssetInstruction({ holder, payer: c.payerNoop, issuer: await issuer2Pda(holder.address), asset, assetType: 1, idHash: hash });
    const { value: bh } = await c.rpc.getLatestBlockhash(cfg).send();
    const msg = pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayerSigner(c.payerNoop, m),
      (m) => setTransactionMessageLifetimeUsingBlockhash(bh, m),
      (m) => appendTransactionMessageInstructions([ix], m),
    );
    const tx = getBase64EncodedWireTransaction(await partiallySignTransactionMessageWithSigners(msg));
    const reg = await h.app.inject({ method: 'POST', url: '/api/relay', payload: { tx } });
    expect(reg.statusCode, reg.body).toBe(200);
    const now = await h.app.inject({ method: 'GET', url: `/api/assets/${asset}` }); // 시계는 그대로(10초 안)
    expect(now.statusCode, now.body).toBe(200);
    expect((now.json() as { asset: string }).asset).toBe(asset);
  });
});

describe('API-02 자산 목록', () => {
  it('type만 → 그 종류 전부, 등록 시각 오래된 순(기록 많은 순이 아님), idHash까지 → 그 자산만, 잘못된 형식 → BAD_QUERY', async () => {
    const c = await ctx();
    const h = server(c);
    const holder = await generateKeyPairSigner();
    await registerIssuer(c, holder.address);
    const a = await newAsset(c, holder, 'a02-first', 2); // 기록 0건, 먼저 등록
    await advanceChainTo(c, (await chainClock(c)) + 2);
    const b = await newAsset(c, holder, 'a02-second', 2); // 기록 2건, 나중에 등록
    await putRecord(c, holder, b.asset);
    await putRecord(c, holder, b.asset);

    const res = await h.app.inject({ method: 'GET', url: '/api/assets?type=2' });
    expect(res.statusCode, res.body).toBe(200);
    const rows = res.json() as Row[];
    expect(Object.keys(rows[0]!)).toEqual(['asset', 'holder', 'assetType', 'registeredAt', 'computedAt', 'slot', 'linkedFrom', 'duplicates', 'docs', 'required', 'records', 'gaps', 'trust', 'holderRevoked', 'intro']);
    // 목록의 computedAt·slot은 API-03(같은 임시 저장)과 같고, 10초 안의 API-03은 체인을 다시 읽지 않음(D-51)
    h.calls.length = 0;
    const detailB = JSON.parse((await h.app.inject({ method: 'GET', url: `/api/assets/${b.asset}` })).body) as { computedAt: number; slot: number };
    expect(h.calls).toEqual([]);
    expect(rows.find((r) => r.asset === b.asset)).toMatchObject({ computedAt: detailB.computedAt, slot: detailB.slot });
    // 10초 안의 목록 다시 부르기: 자산 계정 걸러 읽기 한 번뿐(자산마다 다시 판정하지 않음)
    await h.app.inject({ method: 'GET', url: '/api/assets?type=2' });
    expect(h.calls).toEqual(['getProgramAccounts']);
    const ia = rows.findIndex((r) => r.asset === a.asset);
    const ib = rows.findIndex((r) => r.asset === b.asset);
    expect(ia).toBeGreaterThanOrEqual(0);
    expect(ib).toBeGreaterThan(ia); // 기록이 더 많은 b가 뒤
    expect(rows[ia]).toMatchObject({ assetType: 2, records: [], docs: [], duplicates: [] });
    expect(rows[ib]).toMatchObject({ assetType: 2 });
    expect(rows[ib]!.records).toHaveLength(2);
    expect(rows[ib]!.docs[0]!.lastAt).not.toBeNull();
    for (const r of rows) expect(r.assetType).toBe(2);
    for (let i = 1; i < rows.length; i++) {
      expect(rows[i - 1]!.registeredAt < rows[i]!.registeredAt || (rows[i - 1]!.registeredAt === rows[i]!.registeredAt && rows[i - 1]!.asset < rows[i]!.asset)).toBe(true);
    }

    const one = await h.app.inject({ method: 'GET', url: `/api/assets?type=2&idHash=${toHex(b.hash)}` });
    expect((one.json() as Row[]).map((r) => r.asset)).toEqual([b.asset]);
    const none = await h.app.inject({ method: 'GET', url: `/api/assets?type=2&idHash=${'0'.repeat(64)}` });
    expect(none.json()).toEqual([]);

    // type 없이: idHash만 → 그 자산만, 아무 조건 없음 → 모든 자산(같은 정렬)
    const byHash = await h.app.inject({ method: 'GET', url: `/api/assets?idHash=${toHex(b.hash)}` });
    expect(byHash.statusCode, byHash.body).toBe(200);
    expect((byHash.json() as Row[]).map((r) => r.asset)).toEqual([b.asset]);
    const all = await h.app.inject({ method: 'GET', url: '/api/assets' });
    expect(all.statusCode, all.body).toBe(200);
    const allRows = all.json() as Row[];
    expect(allRows.map((r) => r.asset)).toEqual(expect.arrayContaining([a.asset, b.asset]));
    expect(new Set(allRows.map((r) => r.assetType)).size).toBeGreaterThan(1);
    for (let i = 1; i < allRows.length; i++) {
      expect(allRows[i - 1]!.registeredAt < allRows[i]!.registeredAt || (allRows[i - 1]!.registeredAt === allRows[i]!.registeredAt && allRows[i - 1]!.asset < allRows[i]!.asset)).toBe(true);
    }

    for (const q of ['type=2&idHash=ABC', `type=2&idHash=${toHex(b.hash).toUpperCase()}`, `type=2&idHash=${'0'.repeat(63)}`, 'type=x', 'type=256', 'type=']) {
      const bad = await h.app.inject({ method: 'GET', url: `/api/assets?${q}` });
      expect(bad.statusCode, q).toBe(400);
      expect(bad.json()).toMatchObject({ code: 'BAD_QUERY' });
    }
  });

  it('같은 식별값을 다른 보유자가 등록하면 duplicates 개수로 보임', async () => {
    const c = await ctx();
    const h = server(c);
    const h1 = await generateKeyPairSigner();
    const h2 = await generateKeyPairSigner();
    await registerIssuer(c, h1.address);
    await registerIssuer(c, h2.address);
    const first = await newAsset(c, h1, 'a02-dup', 3);
    const { asset: dupAsset } = await newAssetV2(c, h2, { hash: first.hash, assetType: 3 });
    const rows = (await h.app.inject({ method: 'GET', url: `/api/assets?type=3&idHash=${toHex(first.hash)}` })).json() as Row[];
    expect(rows.map((r) => r.asset).sort()).toEqual([first.asset, dupAsset].sort());
    expect(rows.every((r) => r.duplicates.length === 1)).toBe(true);
  });
});

describe('API-09 보유자 이름 + 소금(ADR-0007)', () => {
  it('관리 열쇠 표로 넣은 이름·소금이 GET에 나오고 그 둘로 해시하면 체인 IssuerV2.name_hash와 같음. 관리 열쇠가 아닌 표 403, 표 없음 401, 이름 길이·체인 이름 해시 불일치 400', async () => {
    const c = await ctx();
    await setupLocal();
    const h = server(c);
    const holder = await generateKeyPairSigner();
    const NAME = '가나다 시험 보유자';
    await registerIssuer(c, holder.address, NAME);

    // 2판 M0: 읽기는 자격 있는 사람만(로그인 안 함 401, 관리 열쇠 지갑 표는 모든 줄, D-M0-2)
    expect((await h.app.inject({ method: 'GET', url: '/api/issuers' })).statusCode).toBe(401);
    const adminToken = await login(h, c.admin);
    const getIssuers = () => h.app.inject({ method: 'GET', url: '/api/issuers', headers: { authorization: `Bearer ${adminToken}` } });
    expect((await getIssuers()).json()).toEqual([]);
    const post = (token: string | null, payload: unknown) =>
      h.app.inject({ method: 'POST', url: '/api/issuers', payload: payload as object, ...(token ? { headers: { authorization: `Bearer ${token}` } } : {}) });

    expect((await post(null, { pubkey: holder.address, name: NAME, salt: toHex(SALT) })).statusCode).toBe(401);
    const stranger = await generateKeyPairSigner();
    const strangerToken = await login(h, stranger);
    const denied = await post(strangerToken, { pubkey: holder.address, name: NAME, salt: toHex(SALT) });
    expect(denied.statusCode).toBe(403);
    expect(denied.json()).toMatchObject({ code: 'NOT_ADMIN' });
    // 보유자 본인의 표도 안 됨
    const holderToken = await login(h, holder);
    expect((await post(holderToken, { pubkey: holder.address, name: NAME, salt: toHex(SALT) })).statusCode).toBe(403);
    expect((await getIssuers()).json()).toEqual([]);

    for (const name of ['', '   ', 'x'.repeat(51)]) {
      const r = await post(adminToken, { pubkey: holder.address, name, salt: toHex(SALT) });
      expect(r.statusCode, name).toBe(400);
      expect(r.json()).toMatchObject({ code: 'BAD_NAME' });
    }
    const mismatch = await post(adminToken, { pubkey: holder.address, name: '다른 이름', salt: toHex(SALT) });
    expect(mismatch.statusCode).toBe(400);
    expect(mismatch.json()).toEqual({ code: 'NAME_MISMATCH', message: '이 이름이 등록할 때 적은 이름과 다릅니다.' });
    const unknown = await post(adminToken, { pubkey: (await generateKeyPairSigner()).address, name: NAME, salt: toHex(SALT) });
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json()).toEqual({ code: 'ISSUER_NOT_FOUND', message: '등록된 보유자가 아닙니다.' });
    expect((await post(adminToken, { pubkey: 'zzz', name: NAME, salt: toHex(SALT) })).statusCode).toBe(400);

    const ok = await post(adminToken, { pubkey: holder.address, name: `  ${NAME}  `, salt: toHex(SALT) }); // 앞뒤 공백은 issuerNameHash도 같게 다룸
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json()).toEqual({ pubkey: holder.address, name: NAME, salt: toHex(SALT) });
    const rows = (await getIssuers()).json() as { pubkey: string; name: string; salt: string }[];
    expect(rows).toEqual([{ pubkey: holder.address, name: NAME, salt: toHex(SALT) }]);
    // 화면이 하는 일: 받은 이름·소금으로 해시해 체인 값과 맞춤
    const onChain = new Uint8Array((await fetchIssuerV2(c.rpc, await issuer2Pda(holder.address), cfg)).data.nameHash);
    expect(verifyIssuerName(rows[0]!.name, fromHex(rows[0]!.salt), onChain)).toBe(true);
    // 다른 소금이면 같은 이름이어도 거부
    const wrongSalt = await post(adminToken, { pubkey: holder.address, name: NAME, salt: '00'.repeat(32) });
    expect(wrongSalt.json()).toMatchObject({ code: 'NAME_MISMATCH' });
    // 다시 넣어도 한 줄
    expect((await post(adminToken, { pubkey: holder.address, name: NAME, salt: toHex(SALT) })).statusCode).toBe(200);
    expect(((await getIssuers()).json() as unknown[]).length).toBe(1);
  });
});
