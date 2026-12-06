/**
 * 접촉 요청 API-06~08(P3 Task 9, W13-1)을 시험용 체인에 붙여 돌림: buildServer + inject.
 * 단위 시험(apps/relay/test/contact.test.ts)은 가짜 rpc를 씀. 여기서는 체인에 실제로 등록한 자산 계정에서
 * 보유자(owner)를 읽는지, 등록부의 다른 계정(설정·서명자 정보)은 자산이 아니라고(NOT_FOUND) 보는지를 확인한다.
 * 새 열쇠만 쓴다(record.ts가 holder-2를 해지한 채 끝남, D-29). query.ts 뒤에 돈다.
 */
import { describe, it, expect } from 'vitest';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateKeyPairSigner, signBytes, type KeyPairSigner } from '@solana/kit';
import { buildBundle } from '@ppr/core';
import { createEncKeyPair, decryptBundle, encKeyMessage, encryptBundle, exportPublicSpki, unwrapKey, wrapKey } from '@ppr/crypto';
import { issuer2Pda } from '@ppr/registry-client';
import { buildServer } from '../apps/relay/src/server';
import { openDb } from '../apps/relay/src/db';
import { SEVEN_DAYS_SEC } from '../apps/relay/src/clock';
import { ctx, newAssetV2, newHolderV2, setupLocal } from './helpers';
import { seedAccount } from '../apps/relay/test/accounts-helper';

let t = 1_800_200_000;
const clock = { now: () => t };

/**
 * 계정 표(최종 검토 I-1 뒤 접촉 요청·전달함은 계정 표만 받음). 보유자 열쇠는 그 주소를 서명 열쇠로 묶은 승인된 보유자 계정,
 * 요청자 열쇠는 계정 번호가 그 주소인 승인된 증권사 계정(requester 칸의 값이 옛 시험과 같게). 로그인 길 자체는 apps/relay 단위 시험이 봄
 */
async function login(app: ReturnType<typeof buildServer>, w: KeyPairSigner, role: 'holder' | 'firm'): Promise<string> {
  return role === 'holder'
    ? seedAccount(app, { id: `holder-${w.address}`, role: 'holder', signer: w.address, company: '모의 보유사' })
    : seedAccount(app, { id: w.address, role: 'firm', company: '모의 증권사' });
}

describe('접촉 요청(시험용 체인)', () => {
  it('체인 자산의 보유자가 owner가 되고, 그 보유자만 승인함. 설정·서명자 정보 계정은 NOT_FOUND. 7일 뒤 연락 방법을 지움', async () => {
    const c = await ctx();
    await setupLocal();
    const holder = await newHolderV2(c, '접촉 시험 보유자');
    const viewer = await generateKeyPairSigner();
    const { asset } = await newAssetV2(c, holder, { tag: 'CON' });

    const db = openDb(':memory:');
    const app = buildServer({ db, rpc: c.rpc, feePayer: c.feePayer, addresses: { program: c.programId }, clock, siteOrigin: 'http://localhost:3000', log: () => {}, testMode: true });
    const v = await login(app, viewer, 'firm');
    const post = (payload: Record<string, unknown>) =>
      app.inject({ method: 'POST', url: '/api/contact-requests', payload, headers: { authorization: `Bearer ${v}` } });

    // 등록부 소유지만 자산이 아닌 계정
    for (const other of [c.configPda, await issuer2Pda(holder.address)]) {
      const r = await post({ asset: other, memo: '' });
      expect(r.statusCode, r.body).toBe(404);
      expect(r.json().code).toBe('NOT_FOUND');
    }
    const r = await post({ asset, memo: '체인 시험' });
    expect(r.statusCode, r.body).toBe(200);
    const id = r.json().id as number;
    expect((db.prepare('SELECT owner, requester, status FROM contact_requests WHERE id=?').get(id))).toEqual({ owner: holder.address, requester: viewer.address, status: 'pending' });

    // 요청자는 승인할 수 없음, 체인의 보유자는 승인함
    const decide = (token: string) => app.inject({ method: 'POST', url: `/api/contact-requests/${id}/decision`, payload: { approve: true, contact: '시험 연락처' }, headers: { authorization: `Bearer ${token}` } });
    expect((await decide(v)).json().code).toBe('NOT_HOLDER');
    const h = await login(app, holder, 'holder');
    expect((await decide(h)).json()).toEqual({ status: 'approved' });
    const holderRows = (await app.inject({ method: 'GET', url: '/api/contact-requests?role=holder', headers: { authorization: `Bearer ${h}` } })).json();
    expect(holderRows.map((x: { id: number }) => x.id)).toEqual([id]);

    // 7일 뒤 지우기(시험 모드의 POST /api/test/cleanup)
    t += SEVEN_DAYS_SEC;
    expect((await app.inject({ method: 'POST', url: '/api/test/cleanup' })).json()).toEqual({ contactsCleared: 1 });
    const v2 = await login(app, viewer, 'firm');
    const [row] = (await app.inject({ method: 'GET', url: '/api/contact-requests?role=viewer', headers: { authorization: `Bearer ${v2}` } })).json();
    expect(row).toMatchObject({ id, status: 'approved', contact: null });
  });
});

describe('전달함(시험용 체인, P4 Task 8 W7-2)', () => {
  it('체인 자산의 보유자만 승인된 요청의 전달함에 올리고, 요청자만 받아 풀며, 받으면·7일 뒤 지움. DB·폴더에 평문이 없음', async () => {
    const c = await ctx();
    await setupLocal();
    const holder = await newHolderV2(c, '전달함 시험 보유자');
    const viewer = await generateKeyPairSigner();
    const { asset } = await newAssetV2(c, holder, { tag: 'HND' });

    const work = mkdtempSync(join(tmpdir(), 'ppr-chain-handoff-'));
    try {
      const dbPath = join(work, 'relay.sqlite');
      const hdir = join(work, 'handoffs');
      const db = openDb(dbPath);
      const app = buildServer({ db, rpc: c.rpc, feePayer: c.feePayer, addresses: { program: c.programId }, clock, siteOrigin: 'http://localhost:3000', log: () => {}, testMode: true, handoffDir: hdir });
      const authz = (tok: string) => ({ authorization: `Bearer ${tok}` });
      // 열람자: 암호화 열쇠를 만들고 공개키에 지갑 서명(14.3절 첫 줄) → API-06
      const pair = await createEncKeyPair();
      const spki = await exportPublicSpki(pair.publicKey);
      const sig = await signBytes(viewer.keyPair.privateKey, encKeyMessage(spki));
      const v = await login(app, viewer, 'firm');
      const created = await app.inject({ method: 'POST', url: '/api/contact-requests', headers: authz(v), payload: { asset, memo: '전달함 시험', encPubkey: Buffer.from(spki).toString('base64'), encPubkeySig: Buffer.from(sig).toString('base64') } });
      expect(created.statusCode, created.body).toBe(200);
      const id = created.json().id as number;
      const h = await login(app, holder, 'holder');
      const box = { method: 'PUT' as const, url: `/api/handoffs/${id}` };
      const bundle = buildBundle([{ meta: { asset, item: 1, commitmentVersion: 0, period: 0, amendSeq: 0, signer: holder.address, nonce: 'a'.repeat(64), salt: 'b'.repeat(64), fileName: 'deposit-secret.csv', fileSize: 25, docHash: 'c'.repeat(64) }, bytes: new TextEncoder().encode('PPR-PLAINTEXT-CHECK,12345') }]);
      const { blob, fileKey } = await encryptBundle(bundle);
      const wk = Buffer.from(await wrapKey(fileKey, spki)).toString('base64');
      const upload = () => app.inject({ ...box, headers: { ...authz(h), 'content-type': 'application/octet-stream', 'x-wrapped-key': wk }, payload: Buffer.from(blob) });
      // 승인 전에는 올릴 수 없음(NOT_APPROVED). 요청자는 올릴 수 없음(NOT_HOLDER)
      expect((await upload()).json().code).toBe('NOT_APPROVED');
      expect((await app.inject({ ...box, headers: { ...authz(v), 'content-type': 'application/octet-stream', 'x-wrapped-key': wk }, payload: Buffer.from(blob) })).json().code).toBe('NOT_HOLDER');
      expect((await app.inject({ method: 'POST', url: `/api/contact-requests/${id}/decision`, headers: authz(h), payload: { approve: true, contact: '시험 연락처' } })).json()).toEqual({ status: 'approved' });
      const up = await upload();
      expect(up.statusCode, up.body).toBe(200);
      expect(up.json()).toEqual({ uploadedAt: t, expiresAt: t + SEVEN_DAYS_SEC });
      // 보유자는 받지 못함, 요청자는 받아 자기 개인키로 풂(14.3절 셋째 줄)
      expect((await app.inject({ method: 'GET', url: `/api/handoffs/${id}`, headers: authz(h) })).json().code).toBe('NOT_ALLOWED');
      const got = await app.inject({ method: 'GET', url: `/api/handoffs/${id}`, headers: authz(v) });
      expect(got.statusCode).toBe(200);
      const key = await unwrapKey(new Uint8Array(Buffer.from(String(got.headers['x-wrapped-key']), 'base64')), pair.privateKey);
      expect(Buffer.from(await decryptBundle(new Uint8Array(got.rawPayload), key)).equals(Buffer.from(bundle))).toBe(true);
      // 서버 저장물(DB·-wal·전달함 폴더)에 평문과 파일 이름이 없음(TC-ENC-05 서버)
      for (const f of [dbPath, `${dbPath}-wal`, ...readdirSync(hdir).map((x) => join(hdir, x))].filter((x) => existsSync(x))) {
        const bytes = readFileSync(f);
        expect(bytes.includes('PPR-PLAINTEXT-CHECK'), f).toBe(false);
        expect(bytes.includes('deposit-secret.csv'), f).toBe(false);
      }
      // 받았음 → 파일 없음, 다시 받으면 EMPTY, 목록은 received
      expect((await app.inject({ method: 'POST', url: `/api/handoffs/${id}/received`, headers: authz(v) })).json()).toEqual({ state: 'received' });
      expect(readdirSync(hdir)).toEqual([]);
      expect((await app.inject({ method: 'GET', url: `/api/handoffs/${id}`, headers: authz(v) })).json().code).toBe('EMPTY');
      // 다시 올린 뒤 7일이 지나면 지움(시험 경로가 ① 전달함 ② 연락 방법을 함께)
      expect((await upload()).statusCode).toBe(200);
      const T = t;
      t = T + SEVEN_DAYS_SEC;
      expect((await app.inject({ method: 'POST', url: '/api/test/cleanup' })).json()).toEqual({ handoffsExpired: 1, contactsCleared: 1 });
      const v2 = await login(app, viewer, 'firm');
      const [row] = (await app.inject({ method: 'GET', url: '/api/contact-requests?role=viewer', headers: authz(v2) })).json();
      expect(row).toMatchObject({ id, status: 'approved', contact: null, handoff: { state: 'expired', uploadedAt: T, expiresAt: T + SEVEN_DAYS_SEC } });
      expect(readdirSync(hdir)).toEqual([]);
      db.close();
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });
});
