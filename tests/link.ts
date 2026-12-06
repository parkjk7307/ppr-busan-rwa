/**
 * 자산 잇기(Task C2, ADR-0006 결정 5, 설계서 5.5절·9-1절 3).
 * link_asset: 새 자산의 보유자 + 관리 열쇠가 서명. 옛 보유자가 서명할 수 있으면 함께 서명하고 그 사실(old_holder_signed)을 남김.
 * 잇기 계정 ["link", old_asset](old_asset, new_asset, old_holder_signed, linked_at)은 한 번만 만들고, 바꾸거나 닫는 명령은 없다.
 * 기록·순번은 합치지 않는다(안내와 링크만). 새 열쇠·새 식별값만 쓰므로 파일 순서와 상관없이 돈다(관리 열쇠 = c.admin).
 */
import { describe, it, expect } from 'vitest';
import { generateKeyPairSigner, getAddressEncoder, type Address, type KeyPairSigner } from '@solana/kit';
import { idHash } from '@ppr/core';
import {
  ASSET_LINK_NEW_ASSET_OFFSET,
  ASSET_LINK_SIZE,
  REGISTRY_ERROR__INVALID_LINK,
  REGISTRY_ERROR__NOT_ADMIN,
  REGISTRY_ERROR__NOT_HOLDER,
  REGISTRY_ERROR__NOT_REGISTERED,
  asset2Pda,
  fetchAssetLink,
  fetchMaybeAssetLink,
  getLinkAssetInstruction,
  getRegisterAssetInstruction,
  getRevokeIssuerInstruction,
  issuer2Pda,
  linkPda,
} from '@ppr/registry-client';
import { COMMITMENT, chainClock, ctx, ensureIssuer, failureText, hasCode, setupLocal, type TestCtx } from './helpers';

const cfg = { commitment: COMMITMENT };
let n = 0;
const freshId = (tag: string) => idHash(1, `LNK-${tag}-${Date.now()}-${n++}`);

type Owned = { holder: KeyPairSigner; asset: Address; issuer: Address };

/** 새 보유자(등록됨)와 그 자산 */
async function owned(c: TestCtx, tag: string): Promise<Owned> {
  const holder = await generateKeyPairSigner();
  const issuer = await ensureIssuer(c, holder.address);
  const hash = freshId(tag);
  const asset = await asset2Pda(holder.address, hash);
  await c.sendIx([getRegisterAssetInstruction({ holder, payer: c.feePayer, issuer, asset, assetType: 1, idHash: hash })], [holder]);
  return { holder, asset, issuer };
}

type LinkArgs = { oldAsset: Address; newAsset: Address; newHolder: KeyPairSigner; admin?: KeyPairSigner; oldHolder?: KeyPairSigner; newIssuer?: Address };

async function linkIx(c: TestCtx, a: LinkArgs) {
  const link = await linkPda(a.oldAsset);
  const ix = getLinkAssetInstruction({
    admin: a.admin ?? c.admin,
    payer: c.feePayer,
    config: c.configPda,
    oldAsset: a.oldAsset,
    newAsset: a.newAsset,
    newHolder: a.newHolder,
    newIssuer: a.newIssuer ?? (await issuer2Pda(a.newHolder.address)),
    oldHolder: a.oldHolder,
    link,
  });
  const signers = [a.admin ?? c.admin, a.newHolder, ...(a.oldHolder ? [a.oldHolder] : [])];
  return { ix, link, send: () => c.sendIx([ix], signers) };
}

const noLink = async (c: TestCtx, oldAsset: Address) => expect((await fetchMaybeAssetLink(c.rpc, await linkPda(oldAsset), cfg)).exists).toBe(false);

describe('자산 잇기(link_asset)', () => {
  it('link: 새 보유자+admin으로 성공(old_holder_signed=false) — 잇기 계정 81바이트에 옛·새 자산과 잇은 시각(체인 시계)', async () => {
    const c = await ctx();
    await setupLocal();
    const oldOne = await owned(c, 'old');
    const newOne = await owned(c, 'new');
    const { link, send } = await linkIx(c, { oldAsset: oldOne.asset, newAsset: newOne.asset, newHolder: newOne.holder });
    const before = await chainClock(c);
    await send();
    const after = await chainClock(c);
    const l = await fetchAssetLink(c.rpc, link, cfg);
    expect(l.data).toMatchObject({ oldAsset: oldOne.asset, newAsset: newOne.asset, oldHolderSigned: false });
    expect(Number(l.data.linkedAt)).toBeGreaterThanOrEqual(before);
    expect(Number(l.data.linkedAt)).toBeLessThanOrEqual(after);
    const raw = (await c.rpc.getAccountInfo(link, { encoding: 'base64', commitment: COMMITMENT }).send()).value!;
    expect(raw.owner).toBe(c.programId);
    const bytes = Buffer.from(raw.data[0], 'base64');
    expect(bytes.length).toBe(ASSET_LINK_SIZE);
    expect(ASSET_LINK_SIZE).toBe(81);
    // 새 자산 쪽에서 걸러 읽는 자리(새 자산 머리의 "○○에서 이어졌어요")
    expect(Array.from(bytes.subarray(ASSET_LINK_NEW_ASSET_OFFSET, ASSET_LINK_NEW_ASSET_OFFSET + 32))).toEqual(Array.from(getAddressEncoder().encode(newOne.asset)));
  });

  it('link: 옛 보유자도 서명하면 true', async () => {
    const c = await ctx();
    await setupLocal();
    const oldOne = await owned(c, 'old-signed');
    const newOne = await owned(c, 'new-signed');
    const { link, send } = await linkIx(c, { oldAsset: oldOne.asset, newAsset: newOne.asset, newHolder: newOne.holder, oldHolder: oldOne.holder });
    await send();
    expect((await fetchAssetLink(c.rpc, link, cfg)).data).toMatchObject({ oldAsset: oldOne.asset, newAsset: newOne.asset, oldHolderSigned: true });
  });

  it('link: 옛 보유자 자리에 옛 자산의 보유자가 아닌 열쇠가 서명하면 NotHolder(6007)이고 잇기 계정이 안 생김', async () => {
    const c = await ctx();
    await setupLocal();
    const oldOne = await owned(c, 'old-wrong');
    const newOne = await owned(c, 'new-wrong');
    const impostor = await generateKeyPairSigner();
    const { send } = await linkIx(c, { oldAsset: oldOne.asset, newAsset: newOne.asset, newHolder: newOne.holder, oldHolder: impostor });
    expect(hasCode(await failureText(send()), REGISTRY_ERROR__NOT_HOLDER)).toBe(true);
    await noLink(c, oldOne.asset);
  });

  it('link: 두 번 거부 — 같은 옛 자산을 다시 이으면(다른 새 자산이어도) 계정 만들기가 실패하고 첫 잇기는 그대로', async () => {
    const c = await ctx();
    await setupLocal();
    const oldOne = await owned(c, 'old-twice');
    const newOne = await owned(c, 'new-twice');
    const other = await owned(c, 'other-twice');
    const first = await linkIx(c, { oldAsset: oldOne.asset, newAsset: newOne.asset, newHolder: newOne.holder });
    await first.send();
    const before = (await fetchAssetLink(c.rpc, first.link, cfg)).data;
    for (const again of [
      await linkIx(c, { oldAsset: oldOne.asset, newAsset: newOne.asset, newHolder: newOne.holder, oldHolder: oldOne.holder }),
      await linkIx(c, { oldAsset: oldOne.asset, newAsset: other.asset, newHolder: other.holder }),
    ]) {
      expect(await failureText(again.send())).toMatch(/already in use/);
    }
    expect((await fetchAssetLink(c.rpc, first.link, cfg)).data).toEqual(before);
  });

  it('link: admin 없이 거부 — 관리 열쇠 자리에 다른 열쇠(새 보유자 자신 포함)가 서명하면 NotAdmin(6000)이고 잇기 계정이 안 생김', async () => {
    const c = await ctx();
    await setupLocal();
    const oldOne = await owned(c, 'old-noadmin');
    const newOne = await owned(c, 'new-noadmin');
    const stranger = await generateKeyPairSigner();
    for (const admin of [stranger, newOne.holder, oldOne.holder]) {
      const { send } = await linkIx(c, { oldAsset: oldOne.asset, newAsset: newOne.asset, newHolder: newOne.holder, admin, oldHolder: oldOne.holder });
      expect(hasCode(await failureText(send()), REGISTRY_ERROR__NOT_ADMIN)).toBe(true);
    }
    await noLink(c, oldOne.asset);
  });

  it('link: new_asset의 holder ≠ new_holder 거부 — 등록된 다른 보유자가 남의 자산을 새 자산으로 넘기면 NotHolder(6007)', async () => {
    const c = await ctx();
    await setupLocal();
    const oldOne = await owned(c, 'old-notholder');
    const newOne = await owned(c, 'new-notholder');
    const someone = await owned(c, 'someone');
    const { send } = await linkIx(c, { oldAsset: oldOne.asset, newAsset: newOne.asset, newHolder: someone.holder });
    expect(hasCode(await failureText(send()), REGISTRY_ERROR__NOT_HOLDER)).toBe(true);
    await noLink(c, oldOne.asset);
  });

  it('link: 같은 자산끼리 거부 — old_asset == new_asset이면 InvalidLink(6019)', async () => {
    const c = await ctx();
    await setupLocal();
    const one = await owned(c, 'self');
    for (const oldHolder of [undefined, one.holder]) {
      const { send } = await linkIx(c, { oldAsset: one.asset, newAsset: one.asset, newHolder: one.holder, oldHolder });
      expect(hasCode(await failureText(send()), REGISTRY_ERROR__INVALID_LINK)).toBe(true);
    }
    await noLink(c, one.asset);
  });

  it('link: 새 보유자가 해지됐으면 NotRegistered(6017). 옛 보유자가 해지된 것(열쇠 분실)은 잇기를 막지 않음', async () => {
    const c = await ctx();
    await setupLocal();
    const oldOne = await owned(c, 'old-revoked');
    const newOne = await owned(c, 'new-revoked');
    const fresh = await owned(c, 'fresh');
    // 옛 보유자 해지(열쇠 분실) → 새 보유자로 잇기 성공
    await c.sendIx([getRevokeIssuerInstruction({ admin: c.admin, config: c.configPda, issuer: oldOne.issuer, reason: 1 })], [c.admin]);
    // 새 보유자 해지 → 거부
    await c.sendIx([getRevokeIssuerInstruction({ admin: c.admin, config: c.configPda, issuer: newOne.issuer, reason: 1 })], [c.admin]);
    const bad = await linkIx(c, { oldAsset: oldOne.asset, newAsset: newOne.asset, newHolder: newOne.holder });
    expect(hasCode(await failureText(bad.send()), REGISTRY_ERROR__NOT_REGISTERED)).toBe(true);
    await noLink(c, oldOne.asset);
    // 새 보유자 issuer 자리에 다른(등록된) 보유자의 issuer를 넣어도 주소 재료가 맞지 않아 거부(Anchor ConstraintSeeds 2006)
    const swapped = await linkIx(c, { oldAsset: oldOne.asset, newAsset: newOne.asset, newHolder: newOne.holder, newIssuer: fresh.issuer });
    expect(hasCode(await failureText(swapped.send()), 2006)).toBe(true);
    await noLink(c, oldOne.asset);
    const ok = await linkIx(c, { oldAsset: oldOne.asset, newAsset: fresh.asset, newHolder: fresh.holder });
    await ok.send();
    expect((await fetchAssetLink(c.rpc, ok.link, cfg)).data).toMatchObject({ oldAsset: oldOne.asset, newAsset: fresh.asset, oldHolderSigned: false });
  });
});
