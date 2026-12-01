// 7-1번 탭 11절 tests/duplicate.ts: TC-JDG-11 중복 표시.
// 두 보유자가 같은 일련번호로 자산을 등록하면(화면과 같은 길: API-01), 양쪽 자산의 상세(API-03)에 상대가 등록 시각과 함께 나온다.
// 어느 쪽이 진짜인지는 판정하지 않는다(3번 탭 JDG-04). 목록(API-02)을 식별값 해시로 찾으면 둘 다 나온다.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  appendTransactionMessageInstructions, createTransactionMessage, generateKeyPairSigner, getBase64EncodedWireTransaction,
  partiallySignTransactionMessageWithSigners, pipe, setTransactionMessageFeePayer, setTransactionMessageLifetimeUsingBlockhash,
  type KeyPairSigner, type Transaction,
} from "@solana/kit";
import { assetPda, decodeAsset, idHash, registerAssetIx, toHex } from "@ppr/core";
import { buildServer, type RelayServer } from "../apps/relay/src/server";
import { chainReader } from "../apps/relay/src/assets";
import { rpcSender } from "../apps/relay/src/relay";
import { accountBytes, fund, key, rpc, setupChain, type Chain } from "./helpers";

/** 보유자가 서명하고 수수료 납부자는 중계 서버 주소만 넣은 자산 등록(CH-04)을 API-01로 보냄 */
async function registerViaRelay(c: Chain, app: RelayServer, server: KeyPairSigner, holder: KeyPairSigner, raw: string) {
  const id = idHash(1, raw);
  const asset = await assetPda(c.program, holder.address, id);
  const { value: bh } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
  const msg = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayer(server.address, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(bh, m),
    (m) => appendTransactionMessageInstructions([registerAssetIx({
      programId: c.program, holder, payer: server.address, asset, assetType: 1, idHash: id, items: [{ code: 1, periodSec: 5 }],
    })], m),
  );
  const tx = (await partiallySignTransactionMessageWithSigners(msg)) as unknown as Transaction;
  const res = await app.inject({ method: "POST", url: "/api/relay",
    payload: { transaction: getBase64EncodedWireTransaction(tx as Parameters<typeof getBase64EncodedWireTransaction>[0]) } });
  expect(res.statusCode, res.body).toBe(200);
  return { asset, id, registeredAt: decodeAsset((await accountBytes(asset))!).registeredAt };
}

describe("2.4 판정: 중복", () => {
  it("TC-JDG-11 두 보유자가 같은 일련번호를 등록하면 양쪽 자산의 상세에 상대가 등록 시각과 함께 표시됨", async () => {
    const c = await setupChain();
    const server = await generateKeyPairSigner();
    await fund(server);
    const app = await buildServer({
      dataDir: mkdtempSync(join(tmpdir(), "ppr-relay-dup-")), feePayer: server, registry: c.program,
      reader: chainReader(rpc, c.program), sender: rpcSender(rpc), cleanupTimer: false, logToStdout: false,
    });
    try {
      // 자산 등록(CH-04)은 서명자 목록을 보지 않으므로 보유자 등록 없이 시험용 열쇠 둘을 씀.
      // 시험마다 새 보유자를 등록하면 서명자 목록이 끝없이 늘기 때문 (record.ts 머리말 참고)
      const a = await key("holder-1");
      const b = await key("holder-2");
      const serial = `SCR-DUP-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
      const ra = await registerViaRelay(c, app, server, a, serial);
      // 다른 보유자가 표기를 조금 다르게 적어도 같은 식별값 (normalizeId)
      const rb = await registerViaRelay(c, app, server, b, serial.toLowerCase().replace(/-/g, " "));
      expect(toHex(rb.id)).toBe(toHex(ra.id));
      expect(rb.asset).not.toBe(ra.asset);

      const da = (await app.inject({ method: "GET", url: `/api/assets/${ra.asset}` })).json();
      const db = (await app.inject({ method: "GET", url: `/api/assets/${rb.asset}` })).json();
      expect(da.duplicates).toEqual([{ asset: rb.asset, registeredAt: rb.registeredAt }]);
      expect(db.duplicates).toEqual([{ asset: ra.asset, registeredAt: ra.registeredAt }]);

      const list = (await app.inject({ method: "GET", url: `/api/assets?type=1&idHash=${toHex(ra.id)}` })).json().assets;
      expect(list.map((x: { asset: string }) => x.asset).sort()).toEqual([ra.asset, rb.asset].sort());
      for (const row of list) expect(row.duplicates).toHaveLength(1);
    } finally {
      await app.close();
    }
  });
});
