/**
 * 보유자 등록과 해지(CH-01, CH-02, 2판 ["issuer2", signer]): TC-ISS-01, TC-ISS-02, TC-N-05. ADR-0001: SAS 서명자 목록은 건드리지 않는다.
 * 파일 순서와 상관없이 돌도록 setupLocal()만 지나고, 해지 시험은 새 공개키를 쓴다.
 */
import { describe, it, expect } from 'vitest';
import { generateKeyPairSigner, type Address, type KeyPairSigner } from '@solana/kit';
import { fetchCredential } from 'sas-lib';
import {
  REGISTRY_ERROR__ALREADY_REVOKED,
  REGISTRY_ERROR__INVALID_REASON,
  REGISTRY_ERROR__NOT_ADMIN,
  fetchIssuerV2,
  fetchMaybeIssuerV2,
  getRegisterIssuerInstruction,
  getRevokeIssuerInstruction,
  issuer2Pda,
} from '@ppr/registry-client';
import { COMMITMENT, ctx, failureText, setupLocal, type TestCtx } from './helpers';

const nameHash = (n: number) => new Uint8Array(32).fill(n);
const hex = (code: number) => `0x${code.toString(16)}`;
/** 거래 실패 글자에 프로그램 오류 번호가 들어 있는가(Anchor 사용자 오류는 custom program error: 0x…로 나옴) */
const hasCode = (text: string, code: number) => text.includes(`custom program error: ${hex(code)}`) || text.includes(`"Custom":${code}`);

async function register(c: TestCtx, admin: KeyPairSigner, signer: Address, hashByte = 1) {
  const issuer = await issuer2Pda(signer);
  const ix = getRegisterIssuerInstruction({ admin, payer: c.feePayer, config: c.configPda, issuer, signer, nameHash: nameHash(hashByte) });
  return { issuer, run: () => c.sendIx([ix], [admin]) };
}
async function revoke(c: TestCtx, issuer: Address, reason: number) {
  const ix = getRevokeIssuerInstruction({ admin: c.admin, config: c.configPda, issuer, reason });
  return c.sendIx([ix], [c.admin]);
}
const fresh = async () => (await generateKeyPairSigner()).address;

describe('보유자 등록(CH-01)', () => {
  it('TC-ISS-01: admin이 holder-1을 등록하면 Issuer가 생기고 SAS 서명자 목록은 그대로', async () => {
    const c = await ctx();
    const s = await setupLocal();
    const holder = c.holders[0].address;
    const { issuer, run } = await register(c, c.admin, holder, 9);
    await run();
    const acc = await fetchIssuerV2(c.rpc, issuer, { commitment: COMMITMENT });
    expect(acc.data.signer).toBe(holder);
    expect(acc.data.kind).toBe(6);
    expect(Array.from(acc.data.nameHash)).toEqual(Array.from(nameHash(9)));
    expect(acc.data.registeredAt).toBeGreaterThan(0n);
    expect(acc.data.revokedAt).toBe(0n);
    expect(acc.data.revokeReason).toBe(0);
    // ADR-0001: 서명자 목록은 [attester PDA] 그대로
    const cred = await fetchCredential(c.rpc, s.credential, { commitment: COMMITMENT });
    expect([...cred.data.authorizedSigners]).toEqual([c.attester]);
  });

  it('TC-ISS-02: admin이 아닌 열쇠(holder-2)는 NotAdmin(6000)으로 실패하고 계정이 안 생김', async () => {
    const c = await ctx();
    await setupLocal();
    const target = await fresh();
    const { issuer, run } = await register(c, c.holders[1], target);
    const text = await failureText(run());
    expect(hasCode(text, REGISTRY_ERROR__NOT_ADMIN)).toBe(true);
    const after = await fetchMaybeIssuerV2(c.rpc, issuer, { commitment: COMMITMENT });
    expect(after.exists).toBe(false);
  });

  it('같은 공개키를 두 번 등록하면 실패하고 첫 등록은 그대로', async () => {
    const c = await ctx();
    await setupLocal();
    const target = await fresh();
    const first = await register(c, c.admin, target, 3);
    await first.run();
    const before = await fetchIssuerV2(c.rpc, first.issuer, { commitment: COMMITMENT });
    const second = await register(c, c.admin, target, 4);
    expect(await failureText(second.run())).toMatch(/already in use/);
    const after = await fetchIssuerV2(c.rpc, first.issuer, { commitment: COMMITMENT });
    expect(after.data).toEqual(before.data);
  });
});

describe('보유자 해지(CH-02)', () => {
  it('사유 1이면 revoked_at > 0, revoke_reason 1이고 계정은 남음', async () => {
    const c = await ctx();
    await setupLocal();
    const r = await register(c, c.admin, await fresh());
    await r.run();
    await revoke(c, r.issuer, 1);
    const acc = await fetchIssuerV2(c.rpc, r.issuer, { commitment: COMMITMENT });
    expect(acc.data.revokedAt).toBeGreaterThan(0n);
    expect(acc.data.revokedAt).toBeGreaterThanOrEqual(acc.data.registeredAt);
    expect(acc.data.revokeReason).toBe(1);
    expect(acc.data.kind).toBe(6);
  });

  it('다시 해지하면 AlreadyRevoked(6001)이고 첫 해지는 그대로', async () => {
    const c = await ctx();
    await setupLocal();
    const r = await register(c, c.admin, await fresh());
    await r.run();
    await revoke(c, r.issuer, 2);
    const before = await fetchIssuerV2(c.rpc, r.issuer, { commitment: COMMITMENT });
    const text = await failureText(revoke(c, r.issuer, 3));
    expect(hasCode(text, REGISTRY_ERROR__ALREADY_REVOKED)).toBe(true);
    const after = await fetchIssuerV2(c.rpc, r.issuer, { commitment: COMMITMENT });
    expect(after.data).toEqual(before.data);
  });

  it.each([0, 4])('사유 %i은 InvalidReason(6002)이고 해지되지 않음', async (reason) => {
    const c = await ctx();
    await setupLocal();
    const r = await register(c, c.admin, await fresh());
    await r.run();
    const text = await failureText(revoke(c, r.issuer, reason));
    expect(hasCode(text, REGISTRY_ERROR__INVALID_REASON)).toBe(true);
    const acc = await fetchIssuerV2(c.rpc, r.issuer, { commitment: COMMITMENT });
    expect(acc.data.revokedAt).toBe(0n);
  });

  it('admin이 아닌 열쇠의 해지는 NotAdmin(6000)', async () => {
    const c = await ctx();
    await setupLocal();
    const r = await register(c, c.admin, await fresh());
    await r.run();
    const ix = getRevokeIssuerInstruction({ admin: c.holders[1], config: c.configPda, issuer: r.issuer, reason: 1 });
    const text = await failureText(c.sendIx([ix], [c.holders[1]]));
    expect(hasCode(text, REGISTRY_ERROR__NOT_ADMIN)).toBe(true);
    expect((await fetchIssuerV2(c.rpc, r.issuer, { commitment: COMMITMENT })).data.revokedAt).toBe(0n);
  });
});

describe('기록의 시각', () => {
  it('TC-N-05: 등록하고 해지한 뒤 issuer 주소의 거래 2건이 blockTime과 함께 보임', async () => {
    const c = await ctx();
    await setupLocal();
    const r = await register(c, c.admin, await fresh());
    const sigReg = await r.run();
    const sigRev = await revoke(c, r.issuer, 1);
    const list = await c.rpc.getSignaturesForAddress(r.issuer, { commitment: COMMITMENT }).send();
    expect(list.length).toBeGreaterThanOrEqual(2);
    const bySig = new Map(list.map((e) => [e.signature as string, e]));
    for (const sig of [sigReg, sigRev]) {
      const e = bySig.get(sig);
      expect(e).toBeDefined();
      expect(e!.blockTime).not.toBeNull();
    }
    expect(list.filter((e) => e.blockTime !== null).length).toBeGreaterThanOrEqual(2);
  });
});
