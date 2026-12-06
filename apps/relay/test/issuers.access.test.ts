/**
 * 2판 M0 판정(progress.md Ruling): API-09 이름·소금은 "자격 있는 사람"(설계서 5.7절)에게만.
 * - 승인된 증권사·운영자 계정: 모든 줄. 승인된 보유자 계정: 자기 줄만(묶인 서명 열쇠 주소). 관리 열쇠 지갑 표: 모든 줄(SCR-07·holder:register)
 * - 로그인 안 함: 401(이름도 소금도 없음). 승인 전 계정·관리 열쇠가 아닌 지갑: 403
 * 소금의 원본은 issuers.salt 하나(Ruling): 보유자 승인 때 issuers 줄(서명 열쇠 주소, 회사명, 소금)을 만들고 accounts에는 소금을 두지 않음.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { generateKeyPair, getAddressDecoder, getAddressFromPublicKey, signBytes, type Address } from '@solana/kit';
import { fromHex, issuerNameHash, toHex } from '@ppr/core';
import { REGISTRY_PROGRAM_ADDRESS, config2Pda, getConfigV2Encoder } from '@ppr/registry-client';
import type { FastifyInstance } from 'fastify';
import { buildServer } from '../src/server';
import { openDb, type Db } from '../src/db';
import { call, enrollFirm, enrollHolder, login as accountLogin, operator, type TestAccount } from './accounts-helper';

const PROGRAM = REGISTRY_PROGRAM_ADDRESS;
const addr = (n: number): Address => getAddressDecoder().decode(new Uint8Array(32).fill(n));
type Wallet = { address: Address; sign: (m: string) => Promise<string> };
async function newWallet(): Promise<Wallet> {
  const kp = await generateKeyPair();
  const address = await getAddressFromPublicKey(kp.publicKey);
  return { address, sign: async (m) => Buffer.from(await signBytes(kp.privateKey, new TextEncoder().encode(m))).toString('base64') };
}

/** 설정 계정(관리 열쇠)만 있는 가짜 체인 */
async function fakeChain(admin: Address) {
  const cfg = { address: await config2Pda(PROGRAM), data: new Uint8Array(getConfigV2Encoder().encode({ admin, pendingAdmin: addr(0), credential: addr(1), schema: addr(2) })) };
  const wire = (d: Uint8Array) => ({ lamports: 1n, owner: PROGRAM, executable: false, space: BigInt(d.length), rentEpoch: 0n, data: [Buffer.from(d).toString('base64'), 'base64'] as const });
  return {
    getAccountInfo: (a: Address) => ({ send: async () => ({ context: { slot: 0n }, value: a === cfg.address ? wire(cfg.data) : null }) }),
    getProgramAccounts: () => ({ send: async () => [] }),
    getMinimumBalanceForRentExemption: () => ({ send: async () => 1n }),
    getBalance: () => ({ send: async () => ({ context: { slot: 0n }, value: 10n ** 12n }) }),
  };
}

let db: Db;
let app: FastifyInstance;
let admin: Wallet;
let op: TestAccount, firm: TestAccount, holderA: TestAccount, holderB: TestAccount;

async function walletLogin(w: Wallet): Promise<string> {
  const { message } = (await app.inject({ method: 'POST', url: '/api/auth/challenge', payload: { wallet: w.address } })).json();
  return (await app.inject({ method: 'POST', url: '/api/auth/verify', payload: { wallet: w.address, signature: await w.sign(message) } })).json().token;
}
const issuers = (token: string | null) => call(app, 'GET', '/api/issuers', token);
type Row = { pubkey: string; name: string; salt: string | null };

beforeEach(async () => {
  admin = await newWallet();
  db = openDb(':memory:');
  app = buildServer({
    db, rpc: (await fakeChain(admin.address)) as never, feePayer: null, addresses: null, clock: { now: () => 1_800_000_000 },
    siteOrigin: 'https://ppr.example', operatorEmails: ['ops@ppr.example'], testMode: true,
  });
  op = await operator(app);
  firm = await enrollFirm(app, op, 'a@firm.example');
  holderA = await enrollHolder(app, op, 'a@holder.example', '모의 증류소 A사');
  holderB = await enrollHolder(app, op, 'b@holder.example', '모의 선박 B사');
});

describe('소금의 원본은 issuers.salt(보유자 승인 때 만듦)', () => {
  it('승인한 보유자마다 issuers 줄(서명 열쇠 주소, 회사명, 32바이트 소금)이 있고, 승인 응답의 nameHash == issuerNameHash(그 소금, 회사명)', async () => {
    const row = db.prepare('SELECT name, salt FROM issuers WHERE pubkey=?').get(holderA.signer!) as { name: string; salt: Buffer } | undefined;
    expect(row?.name).toBe('모의 증류소 A사');
    expect(Buffer.isBuffer(row!.salt) && row!.salt.length).toBe(32);
    const list = (await call(app, 'GET', '/api/admin/kyc', op.token)).json() as { signer: string; registration?: { signer: string; nameHash: string; salt: string } }[];
    const reg = list.find((r) => r.signer === holderA.signer)!.registration!;
    expect(reg.salt).toBe(toHex(new Uint8Array(row!.salt)));
    expect(reg.nameHash).toBe(toHex(issuerNameHash(fromHex(reg.salt), '모의 증류소 A사')));
  });

  it('accounts 표에는 소금 칸이 없음(새 파일)', () => {
    const cols = (db.prepare('PRAGMA table_info(accounts)').all() as { name: string }[]).map((c) => c.name);
    expect(cols).not.toContain('salt');
  });

  it('다시 승인해도 소금은 그대로(체인에 올린 지문이 바뀌지 않게)', async () => {
    const before = db.prepare('SELECT salt FROM issuers WHERE pubkey=?').get(holderA.signer!) as { salt: Buffer };
    const again = (await call(app, 'POST', `/api/admin/kyc/${holderA.id}/approve`, op.token, {})).json();
    expect(again.registration.salt).toBe(toHex(new Uint8Array(before.salt)));
  });

  it('증권사 승인은 issuers 줄을 만들지 않음', () => {
    expect((db.prepare('SELECT COUNT(*) AS n FROM issuers').get() as { n: number }).n).toBe(2);
  });
});

describe('GET /api/issuers는 자격 있는 사람에게만(Ruling a)', () => {
  it('로그인 안 함: 401이고 이름도 소금도 없음', async () => {
    const r = await issuers(null);
    expect(r.statusCode).toBe(401);
    expect(r.body).not.toContain('모의 증류소');
    expect(r.body).not.toContain('"salt"');
  });

  it('승인된 증권사·운영자 계정: 모든 줄(이름 + 소금)', async () => {
    for (const who of [firm, op]) {
      const r = await issuers(who.token);
      expect(r.statusCode, r.body).toBe(200);
      const rows = r.json() as Row[];
      expect(rows.map((x) => x.pubkey).sort()).toEqual([holderA.signer, holderB.signer].sort());
      expect(rows.every((x) => typeof x.salt === 'string' && x.salt.length === 64)).toBe(true);
    }
  });

  it('승인된 보유자 계정: 자기 줄만', async () => {
    const rows = (await issuers(holderA.token)).json() as Row[];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ pubkey: holderA.signer, name: '모의 증류소 A사' });
    expect(JSON.stringify(rows)).not.toContain('모의 선박');
  });

  it('승인 전 계정: 403(이름·소금 없음)', async () => {
    const pending = await accountLogin(app, 'p@firm.example');
    await call(app, 'POST', '/api/kyc', pending.token, { role: 'firm', company: '모의 대기 증권사', bizNo: '1234567890', contact: '김', title: '팀장' });
    const r = await issuers(pending.token);
    expect(r.statusCode).toBe(403);
    expect(r.body).not.toContain('"salt"');
  });

  it('관리 열쇠 지갑 표: 모든 줄. 관리 열쇠가 아닌 지갑 표: 403', async () => {
    const ok = await issuers(await walletLogin(admin));
    expect(ok.statusCode, ok.body).toBe(200);
    expect((ok.json() as Row[]).length).toBe(2);
    const stranger = await issuers(await walletLogin(await newWallet()));
    expect(stranger.statusCode).toBe(403);
    expect(stranger.body).not.toContain('"salt"');
  });
});
