// 7-1번 탭 11절: 계정 크기 226, 154, 328 (0번 탭 "Claude가 정한 것" ⑩)
import { describe, expect, it } from "vitest";
import { ASSET_SIZE, CONFIG_SIZE, ISSUER_SIZE, assetPda, idHash, issuerPda, registerAssetIx } from "@ppr/core";
import { accountBytes, newHolder, registerHolderIxs, revokeHolderIxs, send, setupChain } from "./helpers";

describe("등록부 계정 크기", () => {
  it("설정 328, 서명자 정보 154, 자산 226", async () => {
    const c = await setupChain();
    const h = await newHolder();
    await send(c.admin, await registerHolderIxs(c, h.address, "모의 크기 시험"));
    const id = idHash(1, `SIZE-${Date.now()}`);
    const asset = await assetPda(c.program, h.address, id);
    await send(c.feePayer, [registerAssetIx({ programId: c.program, holder: h, payer: c.feePayer, asset, assetType: 1, idHash: id,
      items: [{ code: 1, periodSec: 60 }] })]);
    expect((await accountBytes(c.config))!.length).toBe(CONFIG_SIZE);
    expect((await accountBytes(await issuerPda(c.program, h.address)))!.length).toBe(ISSUER_SIZE);
    expect((await accountBytes(asset))!.length).toBe(ASSET_SIZE);
    expect([CONFIG_SIZE, ISSUER_SIZE, ASSET_SIZE]).toEqual([328, 154, 226]);
    // 정리: 서명자 목록이 쌓이지 않게 해지 (DECISIONS.md D-35)
    await send(c.admin, await revokeHolderIxs(c, h.address, 3));
  });
});
