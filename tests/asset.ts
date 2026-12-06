/**
 * 자산 등록(CH-04, 2판 ADR-0006): TC-AST-01, TC-AST-02(체인 부분), 미등록·해지 보유자 거부(결정 4), 같은 식별값의 다른 보유자.
 * 약속 판과 change_commitment는 없앴다(ADR-0006 결정 2). 파일 순서와 상관없이 돌도록 setupLocal()만 지나고, 거부 시험은 새 열쇠·식별값을 쓴다.
 */
import { describe, it, expect } from 'vitest';
import { generateKeyPairSigner, getBase64Encoder, type Address, type ReadonlyUint8Array, type KeyPairSigner, type Signature } from '@solana/kit';
import { idHash } from '@ppr/core';
import {
  REGISTRY_ERROR__NOT_REGISTERED,
  asset2Pda,
  fetchAssetV2,
  fetchMaybeAssetV2,
  getRegisterAssetInstruction,
  getRevokeIssuerInstruction,
  issuer2Pda,
} from '@ppr/registry-client';
import { COMMITMENT, SYSTEM_PROGRAM, ctx, ensureIssuer, failureText, hasCode, setupLocal, transferIx, type TestCtx } from './helpers';

const cfg = { commitment: COMMITMENT };
const utf8 = (s: string) => new TextEncoder().encode(s);
const contains = (hay: ReadonlyUint8Array, needle: Uint8Array) => Buffer.from(hay).includes(Buffer.from(needle));

let n = 0;
/** 이 파일만 쓰는 새 식별값(시험마다 다른 자산) */
const freshId = (tag: string) => idHash(1, `AST-${tag}-${Date.now()}-${n++}`);

async function register(c: TestCtx, holder: KeyPairSigner, hash: Uint8Array, assetType = 1) {
  const asset = await asset2Pda(holder.address, hash);
  const ix = getRegisterAssetInstruction({ holder, payer: c.feePayer, issuer: await issuer2Pda(holder.address), asset, assetType, idHash: hash });
  return { asset, run: (): Promise<Signature> => c.sendIx([ix], [holder]) };
}

describe('자산 등록(CH-04, 2판)', () => {
  it('TC-AST-01: 등록된 holder-1의 등록은 계정에 보유자·종류·식별값 해시·등록 시각이 적히고, 체인 어디에도 일련번호가 없음', async () => {
    const c = await ctx();
    await setupLocal();
    const holder = c.holders[0];
    await ensureIssuer(c, holder.address);
    const hash = idHash(1, 'SCR-2024-0417');
    const { asset, run } = await register(c, holder, hash, 1);
    const sig = await run();
    const acc = await fetchAssetV2(c.rpc, asset, cfg);
    expect(acc.data.holder).toBe(holder.address);
    expect(acc.data.assetType).toBe(1);
    expect(Array.from(acc.data.idHash)).toEqual(Array.from(hash));
    // registered_at(체인 시계)은 그 거래의 blockTime과 2초 안
    const tx = await c.rpc.getTransaction(sig, { commitment: COMMITMENT, encoding: 'base64', maxSupportedTransactionVersion: 0 }).send();
    expect(tx?.blockTime).not.toBeNull();
    expect(Math.abs(Number(acc.data.registeredAt) - Number(tx!.blockTime))).toBeLessThanOrEqual(2);
    // 일련번호는 어디에도 없다: 등록부 프로그램의 모든 계정과 등록 거래의 바이트
    const needles = [utf8('SCR-2024-0417'), utf8('SCR20240417')];
    const all = await c.rpc.getProgramAccounts(c.programId, { commitment: COMMITMENT, encoding: 'base64' }).send();
    expect(all.length).toBeGreaterThan(0);
    for (const a of all) {
      const bytes = getBase64Encoder().encode(a.account.data[0]);
      for (const nd of needles) expect(contains(bytes, nd)).toBe(false);
    }
    const txBytes = getBase64Encoder().encode(tx!.transaction[0]);
    for (const nd of needles) expect(contains(txBytes, nd)).toBe(false);
  });

  it('TC-AST-02(체인): 같은 보유자가 같은 식별값을 다시 등록하면 실패하고, 표기를 바꿔도 실패', async () => {
    const c = await ctx();
    await setupLocal();
    const holder = c.holders[0];
    await ensureIssuer(c, holder.address);
    const first = await register(c, holder, idHash(1, 'SCR-2024-0417'));
    if (!(await fetchMaybeAssetV2(c.rpc, first.asset, cfg)).exists) await first.run();
    const before = await fetchAssetV2(c.rpc, first.asset, cfg);
    for (const raw of ['SCR-2024-0417', 'scr 2024 0417']) {
      const again = await register(c, holder, idHash(1, raw), 3);
      expect(again.asset).toBe(first.asset);
      expect(await failureText(again.run())).toMatch(/already in use/);
    }
    expect((await fetchAssetV2(c.rpc, first.asset, cfg)).data).toEqual(before.data);
  });

  it('register_asset: 미등록 지갑 거부(NotRegistered 6017)이고 자산 계정이 안 생김', async () => {
    const c = await ctx();
    await setupLocal();
    const stranger = await generateKeyPairSigner();
    const r = await register(c, stranger, freshId('unreg'));
    expect(hasCode(await failureText(r.run()), REGISTRY_ERROR__NOT_REGISTERED)).toBe(true);
    expect((await fetchMaybeAssetV2(c.rpc, r.asset, cfg)).exists).toBe(false);
  });

  it('register_asset: 해지된 보유자 거부(NotRegistered 6017). 해지 전에는 받았음', async () => {
    const c = await ctx();
    await setupLocal();
    const holder = await generateKeyPairSigner();
    const issuer = await ensureIssuer(c, holder.address);
    const ok = await register(c, holder, freshId('before-revoke'));
    await ok.run();
    expect((await fetchMaybeAssetV2(c.rpc, ok.asset, cfg)).exists).toBe(true);
    await c.sendIx([getRevokeIssuerInstruction({ admin: c.admin, config: c.configPda, issuer, reason: 1 })], [c.admin]);
    const r = await register(c, holder, freshId('revoked'));
    expect(hasCode(await failureText(r.run()), REGISTRY_ERROR__NOT_REGISTERED)).toBe(true);
    expect((await fetchMaybeAssetV2(c.rpc, r.asset, cfg)).exists).toBe(false);
  });

  it('register_asset: 남이 보유자 정보 주소에 돈만 보내 둔 경우(시스템 소유)도 NotRegistered', async () => {
    const c = await ctx();
    await setupLocal();
    const stranger = await generateKeyPairSigner();
    const issuer = await issuer2Pda(stranger.address);
    const dust = await c.rpc.getMinimumBalanceForRentExemption(0n).send();
    await c.sendIx([transferIx(c.feePayer, issuer, dust)], []);
    expect((await c.rpc.getAccountInfo(issuer, { encoding: 'base64', commitment: COMMITMENT }).send()).value?.owner).toBe(SYSTEM_PROGRAM);
    const r = await register(c, stranger, freshId('dust'));
    expect(hasCode(await failureText(r.run()), REGISTRY_ERROR__NOT_REGISTERED)).toBe(true);
    expect((await fetchMaybeAssetV2(c.rpc, r.asset, cfg)).exists).toBe(false);
  });

  it('같은 식별값을 서로 다른 등록된 보유자가 등록하면 둘 다 막히지 않고 주소가 다름(중복 표시는 판정기, Task C3)', async () => {
    const c = await ctx();
    await setupLocal();
    const hash = idHash(1, `MOCK-DUP-${Date.now()}`);
    const made: Address[] = [];
    for (const nameByte of [11, 12]) {
      const h = await generateKeyPairSigner();
      await ensureIssuer(c, h.address, nameByte);
      const r = await register(c, h, hash);
      await r.run();
      made.push(r.asset);
    }
    expect(made[0]).not.toBe(made[1]);
    for (const a of made) expect(Array.from((await fetchAssetV2(c.rpc, a, cfg)).data.idHash)).toEqual(Array.from(hash));
  });
});
