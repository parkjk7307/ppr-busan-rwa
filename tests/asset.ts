// 7-1번 탭 11절: TC-AST-01, 02 (TC-AST-03은 W9). W1-4: change_commitment가 호출됨
import { describe, expect, it } from "vitest";
import { ASSET_SIZE, assetPda, changeCommitmentIx, decodeAsset, idHash, registerAssetIx, toHex, type Item } from "@ppr/core";
import { SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS } from "sas-lib";
import { type KeyPairSigner } from "@solana/kit";
import { accountBytes, anchorCode, blockTimeOf, fund, newHolder, rpc, send, setupChain, type Chain } from "./helpers";

async function register(c: Chain, h: KeyPairSigner, raw: string, items: Item[]) {
  const id = idHash(1, raw);
  const asset = await assetPda(c.program, h.address, id);
  const sig = await send(c.feePayer, [registerAssetIx({ programId: c.program, holder: h, payer: c.feePayer, asset, assetType: 1, idHash: id, items })]);
  return { asset, sig, id };
}

async function codeOf(p: Promise<unknown>) { try { await p; return undefined; } catch (e) { return anchorCode(e) ?? -1; } }

describe("2.2 자산", () => {
  it("TC-AST-01 자산 등록, 일련번호가 체인에 드러나지 않음, 등록 시각이 체인 시각과 같음", async () => {
    const c = await setupChain();
    const h = await newHolder();
    const { asset, sig, id } = await register(c, h, "SCR-2024-0417", [{ code: 1, periodSec: 60 }, { code: 2, periodSec: 60 }]);
    const a = decodeAsset((await accountBytes(asset))!);
    expect(a.holder).toBe(h.address);
    expect(toHex(a.idHash)).toBe(toHex(id));
    expect(a.registeredAt).toBe(await blockTimeOf(sig));
    expect(a.versionCount).toBe(1);
    expect(a.versions[0]).toEqual({ startsAt: a.registeredAt, endsAt: 0, items: [{ code: 1, periodSec: 60 }, { code: 2, periodSec: 60 }] });

    // 체인에 올라간 내용 전부(우리 프로그램의 계정, 증명 규격의 계정, 등록 거래)를 뒤져도 일련번호가 없음
    const needles = ["SCR-2024-0417", "SCR20240417", "scr 2024 0417", "2024-0417", "20240417"].map((s) => Buffer.from(s, "utf8"));
    const dump: Buffer[] = [];
    for (const prog of [c.program, SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS]) {
      const accs = await rpc.getProgramAccounts(prog, { encoding: "base64" }).send();
      for (const x of accs) dump.push(Buffer.from((x.account.data as unknown as [string])[0], "base64"));
    }
    const tx = await rpc.getTransaction(sig as never, { commitment: "confirmed", maxSupportedTransactionVersion: 0, encoding: "base64" }).send();
    dump.push(Buffer.from((tx!.transaction as unknown as [string])[0], "base64"));
    expect(dump.length).toBeGreaterThan(2);
    for (const d of dump) for (const n of needles) expect(d.includes(n)).toBe(false);
  });

  it("TC-AST-02 같은 보유자가 같은 자산을 두 번 등록하면 거부 (표기를 바꿔도)", async () => {
    const c = await setupChain();
    const h = await newHolder();
    const raw = `SCR-2024-${Date.now() % 10000}`;
    await register(c, h, raw, [{ code: 1, periodSec: 60 }]);
    expect(await codeOf(register(c, h, raw, [{ code: 1, periodSec: 60 }]))).toBeDefined();
    expect(await codeOf(register(c, h, raw.toLowerCase().replace(/-/g, " "), [{ code: 1, periodSec: 60 }]))).toBeDefined();
  });
});

describe("7-1번 탭 4.2절 CH-04의 거부", () => {
  it("NoItems 6003, TooManyItems 6004, ZeroPeriod 6005, InvalidItem 6006", async () => {
    const c = await setupChain();
    const h = await newHolder();
    const five = [1, 2, 3, 4, 5].map((code) => ({ code, periodSec: 60 }));
    expect(await codeOf(register(c, h, "E1", []))).toBe(6003);
    expect(await codeOf(register(c, h, "E2", five))).toBe(6004);
    expect(await codeOf(register(c, h, "E3", [{ code: 1, periodSec: 0 }]))).toBe(6005);
    expect(await codeOf(register(c, h, "E4", [{ code: 1, periodSec: 60 }, { code: 1, periodSec: 30 }]))).toBe(6006);
    expect(await codeOf(register(c, h, "E5", [{ code: 9, periodSec: 60 }]))).toBe(6006);
  });
});

describe("W1-4 change_commitment (TC-AST-03은 W9)", () => {
  it("명령이 호출됨: 지금 판에 끝 시각, 새 판 덧붙임. 보유자가 아니면 NotHolder 6007, 4판이면 TooManyVersions 6008", async () => {
    const c = await setupChain();
    const h = await newHolder();
    const other = await newHolder();
    await fund(h, other);
    const { asset } = await register(c, h, `CC-${Date.now()}`, [{ code: 1, periodSec: 60 }]);
    const sig = await send(h, [changeCommitmentIx({ programId: c.program, holder: h, asset, items: [{ code: 1, periodSec: 120 }] })]);
    const a = decodeAsset((await accountBytes(asset))!);
    const t = await blockTimeOf(sig);
    expect(a.versionCount).toBe(2);
    expect(a.versions[0].endsAt).toBe(t);
    expect(a.versions[1]).toEqual({ startsAt: t, endsAt: 0, items: [{ code: 1, periodSec: 120 }] });
    expect(await codeOf(send(other, [changeCommitmentIx({ programId: c.program, holder: other, asset, items: [{ code: 1, periodSec: 30 }] })]))).toBe(6007);
    await send(h, [changeCommitmentIx({ programId: c.program, holder: h, asset, items: [{ code: 2, periodSec: 30 }] })]);
    await send(h, [changeCommitmentIx({ programId: c.program, holder: h, asset, items: [{ code: 3, periodSec: 30 }] })]);
    expect(await codeOf(send(h, [changeCommitmentIx({ programId: c.program, holder: h, asset, items: [{ code: 1, periodSec: 30 }] })]))).toBe(6008);
    expect((await accountBytes(asset))!.length).toBe(ASSET_SIZE);
  });
});
