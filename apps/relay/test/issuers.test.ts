/**
 * API-09 보유자 이름 + 소금(ADR-0007, 설계서 5.7절, Task C3)을 가짜 rpc로 돌림(체인 없음).
 * - 넣기(POST): 관리 열쇠 표만, {pubkey, name, salt(16진수 64자)}. 체인 IssuerV2의 name_hash == sha256(salt ‖ name)일 때만 받고 소금도 저장
 * - 읽기(GET): {pubkey, name, salt}. 받은 소금과 이름으로 화면이 직접 해시해 체인 값과 맞춤.
 *   2판 M0부터 읽기는 자격 있는 사람만(issuers.access.test.ts): 여기서는 관리 열쇠 지갑 표로 읽음
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { generateKeyPair, getAddressDecoder, getAddressFromPublicKey, signBytes, type Address } from '@solana/kit';
import { fromHex, issuerNameHash, toHex, verifyIssuerName } from '@ppr/core';
import { REGISTRY_PROGRAM_ADDRESS, config2Pda, getConfigV2Encoder, getIssuerV2Encoder, issuer2Pda } from '@ppr/registry-client';
import type { FastifyInstance } from 'fastify';
import { buildServer } from '../src/server';
import { openDb, type Db } from '../src/db';

const PROGRAM = REGISTRY_PROGRAM_ADDRESS;
const addr = (n: number): Address => getAddressDecoder().decode(new Uint8Array(32).fill(n));
type Wallet = { address: Address; sign: (m: string) => Promise<string> };
async function newWallet(): Promise<Wallet> {
  const kp = await generateKeyPair();
  const address = await getAddressFromPublicKey(kp.publicKey);
  return { address, sign: async (m) => Buffer.from(await signBytes(kp.privateKey, new TextEncoder().encode(m))).toString('base64') };
}
type Acct = { address: Address; owner: Address; data: Uint8Array };

const NAME = '모의 증류소 A사';
const SALT = new Uint8Array(32).map((_, i) => (i * 37 + 11) & 0xff);

async function fakeChain(admin: Address, issuers: { signer: Address; nameHash: Uint8Array }[]) {
  const all: Acct[] = [
    { address: await config2Pda(PROGRAM), owner: PROGRAM, data: new Uint8Array(getConfigV2Encoder().encode({ admin, pendingAdmin: addr(0), credential: addr(1), schema: addr(2) })) },
  ];
  for (const i of issuers) {
    all.push({
      address: await issuer2Pda(i.signer, PROGRAM), owner: PROGRAM,
      data: new Uint8Array(getIssuerV2Encoder().encode({ signer: i.signer, kind: 6, nameHash: i.nameHash, registeredAt: 1n, revokedAt: 0n, revokeReason: 0, reserved: new Uint8Array(64) })),
    });
  }
  const wire = (a: Acct) => ({ lamports: 1n, owner: a.owner, executable: false, space: BigInt(a.data.length), rentEpoch: 0n, data: [Buffer.from(a.data).toString('base64'), 'base64'] as const });
  return {
    getAccountInfo: (a: Address) => ({ send: async () => ({ context: { slot: 0n }, value: (() => { const x = all.find((y) => y.address === a); return x ? wire(x) : null; })() }) }),
    getMinimumBalanceForRentExemption: () => ({ send: async () => 1n }),
    getBalance: () => ({ send: async () => ({ context: { slot: 0n }, value: 10n ** 12n }) }),
  };
}

let db: Db;
let app: FastifyInstance;
let admin: Wallet;
let holder: Wallet;
async function login(w: Wallet): Promise<string> {
  const { message } = (await app.inject({ method: 'POST', url: '/api/auth/challenge', payload: { wallet: w.address } })).json();
  return (await app.inject({ method: 'POST', url: '/api/auth/verify', payload: { wallet: w.address, signature: await w.sign(message) } })).json().token;
}
const post = (tok: string | null, payload: unknown) =>
  app.inject({ method: 'POST', url: '/api/issuers', payload: payload as never, headers: tok ? { authorization: `Bearer ${tok}` } : {} });

beforeEach(async () => {
  [admin, holder] = await Promise.all([newWallet(), newWallet()]);
  db = openDb(':memory:');
  const rpc = await fakeChain(admin.address, [{ signer: holder.address, nameHash: issuerNameHash(SALT, NAME) }]);
  app = buildServer({ db, rpc: rpc as never, feePayer: null, addresses: null, clock: { now: () => 1_800_000_000 }, siteOrigin: 'http://localhost' });
});

describe('API-09 이름 + 소금(ADR-0007)', () => {
  it('issuers: API-09가 salt를 줌, 해시가 체인과 맞음', async () => {
    const tok = await login(admin);
    const r = await post(tok, { pubkey: holder.address, name: NAME, salt: toHex(SALT) });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toEqual({ pubkey: holder.address, name: NAME, salt: toHex(SALT) });
    const rows = (await app.inject({ method: 'GET', url: '/api/issuers', headers: { authorization: `Bearer ${tok}` } })).json() as { pubkey: string; name: string; salt: string }[];
    expect(rows).toEqual([{ pubkey: holder.address, name: NAME, salt: toHex(SALT) }]);
    // 화면이 하는 일: 받은 이름과 소금으로 직접 해시해 체인 값과 맞춤
    expect(verifyIssuerName(rows[0]!.name, fromHex(rows[0]!.salt), issuerNameHash(SALT, NAME))).toBe(true);
    // DB에는 소금이 32바이트 BLOB으로
    const raw = db.prepare('SELECT salt FROM issuers WHERE pubkey=?').get(holder.address) as { salt: Buffer };
    expect(Buffer.isBuffer(raw.salt) && raw.salt.length).toBe(32);
  });

  it('소금이 다르거나 이름이 다르면 400 NAME_MISMATCH, 소금 형식이 틀리면 400 BAD_REQUEST, 아무것도 저장하지 않음', async () => {
    const tok = await login(admin);
    const other = toHex(new Uint8Array(32).fill(1));
    expect((await post(tok, { pubkey: holder.address, name: NAME, salt: other })).json()).toMatchObject({ code: 'NAME_MISMATCH' });
    expect((await post(tok, { pubkey: holder.address, name: '다른 이름', salt: toHex(SALT) })).json()).toMatchObject({ code: 'NAME_MISMATCH' });
    for (const salt of [undefined, '', 'zz'.repeat(32), toHex(SALT).toUpperCase(), toHex(SALT).slice(2)]) {
      const r = await post(tok, { pubkey: holder.address, name: NAME, salt });
      expect(r.statusCode, String(salt)).toBe(400);
      expect(r.json().code).toBe('BAD_REQUEST');
    }
    expect((await app.inject({ method: 'GET', url: '/api/issuers', headers: { authorization: `Bearer ${tok}` } })).json()).toEqual([]);
  });

  it('소금 없는 sha256(이름)(1판 방식)은 받지 않음', async () => {
    const legacy = await fakeChain(admin.address, [{ signer: holder.address, nameHash: new Uint8Array(32) }]);
    app = buildServer({ db, rpc: legacy as never, feePayer: null, addresses: null, clock: { now: () => 1_800_000_000 }, siteOrigin: 'http://localhost' });
    const tok = await login(admin);
    expect((await post(tok, { pubkey: holder.address, name: NAME, salt: toHex(SALT) })).json()).toMatchObject({ code: 'NAME_MISMATCH' });
  });

  it('관리 열쇠가 아니면 403 NOT_ADMIN, 2판 보유자 정보(IssuerV2)가 없으면 404 ISSUER_NOT_FOUND', async () => {
    expect((await post(await login(holder), { pubkey: holder.address, name: NAME, salt: toHex(SALT) })).json()).toMatchObject({ code: 'NOT_ADMIN' });
    const stranger = await newWallet();
    expect((await post(await login(admin), { pubkey: stranger.address, name: NAME, salt: toHex(SALT) })).json()).toMatchObject({ code: 'ISSUER_NOT_FOUND' });
  });

  it('옛 DB 파일(소금 칸 없는 issuers 표)도 열면 salt 칸이 더해지고, 옛 줄의 소금은 null로 읽힘', async () => {
    const { mkdtempSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const Database = (await import('better-sqlite3')).default;
    const path = join(mkdtempSync(join(tmpdir(), 'ppr-issuers-')), 'old.db');
    const old = new Database(path);
    old.exec('CREATE TABLE issuers (pubkey TEXT PRIMARY KEY, name TEXT NOT NULL); INSERT INTO issuers VALUES (\'P\', \'옛 이름\');');
    old.close();
    const reopened = openDb(path);
    const cols = (reopened.prepare('PRAGMA table_info(issuers)').all() as { name: string }[]).map((c) => c.name);
    expect(cols).toContain('salt');
    app = buildServer({ db: reopened, rpc: (await fakeChain(admin.address, [])) as never, feePayer: null, addresses: null, clock: { now: () => 1 }, siteOrigin: 'http://localhost' });
    const tok = await login(admin);
    expect((await app.inject({ method: 'GET', url: '/api/issuers', headers: { authorization: `Bearer ${tok}` } })).json()).toEqual([{ pubkey: 'P', name: '옛 이름', salt: null }]);
    reopened.close();
  });
});
