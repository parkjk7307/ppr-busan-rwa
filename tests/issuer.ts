// 7-1번 탭 11절: TC-ISS-01, 02, 03, TC-N-05
import { describe, expect, it } from "vitest";
import {
  EMPTY_HASH, decodeIssuer, encodeRecordData, issuerPda, nameHash, recordNonce, registerIssuerIx, revokeIssuerIx, toHex,
} from "@ppr/core";
import { deriveAttestationPda, fetchCredential, getCreateAttestationInstruction, fetchMaybeAttestation } from "sas-lib";
import { getAddressDecoder, getAddressEncoder, type KeyPairSigner } from "@solana/kit";
import {
  accountBytes, anchorCode, blockTimeOf, newHolder, registerHolderIxs, revokeHolderIxs, rpc, send, setupChain, type Chain,
} from "./helpers";

const asAddr = (b: Uint8Array) => getAddressDecoder().decode(b);
const bytesOf = (a: string) => Uint8Array.from(getAddressEncoder().encode(a as never));

async function uploadRecord(c: Chain, holder: KeyPairSigner, period: number) {
  const asset = globalThis.crypto.getRandomValues(new Uint8Array(32));
  const nonce = recordNonce(asset, 1, 0, period, 0, bytesOf(holder.address));
  const [attestation] = await deriveAttestationPda({ credential: c.credential, schema: c.schemas[0], nonce: asAddr(nonce) });
  await send(c.feePayer, [getCreateAttestationInstruction({ payer: c.feePayer, authority: holder, credential: c.credential,
    schema: c.schemas[0], attestation, nonce: asAddr(nonce),
    data: encodeRecordData({ asset, version: 0, period, correction: 0, docHash: EMPTY_HASH, reason: 0 }), expiry: 0 })]);
  return attestation;
}

describe("2.1 서명자", () => {
  it("TC-ISS-01 보유자 등록: 정보가 체인에 생기고 서명자 목록에 들어감. 한 번에 처리됨", async () => {
    const c = await setupChain();
    const h = await newHolder();
    const sig = await send(c.admin, await registerHolderIxs(c, h.address, "모의 선사 A"));
    const iss = decodeIssuer((await accountBytes(await issuerPda(c.program, h.address)))!);
    expect(iss.signer).toBe(h.address);
    expect(iss.kind).toBe(6);
    expect(toHex(iss.nameHash)).toBe(toHex(nameHash("모의 선사 A")));
    expect(iss.registeredAt).toBe(await blockTimeOf(sig));
    expect(iss.revokedAt).toBe(0);
    expect((await fetchCredential(rpc, c.credential)).data.authorizedSigners).toContain(h.address);
    // 정리: 함께 쓰는 시험용 체인의 서명자 목록이 쌓여 거래 크기 한도를 넘지 않게 해지해 둠 (DECISIONS.md D-35)
    await send(c.admin, await revokeHolderIxs(c, h.address, 3));
  });

  it("TC-ISS-02 운영자가 아닌 사람의 등록은 거부되고 아무것도 바뀌지 않음", async () => {
    const c = await setupChain();
    const h = await newHolder();
    const intruder = await newHolder();
    const { fund } = await import("./helpers");
    await fund(intruder);
    const before = (await fetchCredential(rpc, c.credential)).data.authorizedSigners;
    const issuer = await issuerPda(c.program, h.address);
    let code: number | undefined;
    try {
      await send(intruder, [registerIssuerIx({ programId: c.program, admin: intruder, payer: intruder, config: c.config, issuer,
        signer: h.address, nameHash: nameHash("가짜") })]);
    } catch (e) { code = anchorCode(e); }
    expect(code).toBe(6000); // NotAdmin
    expect(await accountBytes(issuer)).toBeNull();
    expect((await fetchCredential(rpc, c.credential)).data.authorizedSigners).toEqual(before);
  });

  it("TC-ISS-03 등록 취소된 보유자는 기록을 못 올림. 취소 시각·사유가 남고 취소 전 기록은 그대로", async () => {
    const c = await setupChain();
    const h = await newHolder();
    await send(c.admin, await registerHolderIxs(c, h.address, "모의 선사 B"));
    const before = await uploadRecord(c, h, 0);
    const sig = await send(c.admin, await revokeHolderIxs(c, h.address, 1));
    let failed = false;
    try { await uploadRecord(c, h, 1); } catch { failed = true; }
    expect(failed).toBe(true);
    const iss = decodeIssuer((await accountBytes(await issuerPda(c.program, h.address)))!);
    expect(iss.revokedAt).toBe(await blockTimeOf(sig));
    expect(iss.revokeReason).toBe(1);
    expect((await fetchMaybeAttestation(rpc, before)).exists).toBe(true);
    expect((await fetchCredential(rpc, c.credential)).data.authorizedSigners).not.toContain(h.address);
  });

  it("TC-N-05 운영자의 행위(등록, 해지)가 시각과 함께 체인에 남음", async () => {
    const c = await setupChain();
    const h = await newHolder();
    await send(c.admin, await registerHolderIxs(c, h.address, "모의 선사 C"));
    await send(c.admin, await revokeHolderIxs(c, h.address, 2));
    const sigs = await rpc.getSignaturesForAddress(await issuerPda(c.program, h.address), { commitment: "confirmed" }).send();
    expect(sigs.length).toBe(2);
    for (const s of sigs) { expect(s.err).toBeNull(); expect(Number(s.blockTime)).toBeGreaterThan(0); }
  });
});

describe("7-1번 탭 4.2절 CH-02의 거부", () => {
  it("이미 해지된 공개키는 AlreadyRevoked(6001), 사유가 1~3이 아니면 InvalidReason(6002)", async () => {
    const c = await setupChain();
    const h = await newHolder();
    await send(c.admin, await registerHolderIxs(c, h.address, "모의 선사 D"));
    const issuer = await issuerPda(c.program, h.address);
    let code: number | undefined;
    try { await send(c.admin, [revokeIssuerIx({ programId: c.program, admin: c.admin, config: c.config, issuer, reason: 4 })]); }
    catch (e) { code = anchorCode(e); }
    expect(code).toBe(6002);
    await send(c.admin, await revokeHolderIxs(c, h.address, 3));
    code = undefined;
    try { await send(c.admin, [revokeIssuerIx({ programId: c.program, admin: c.admin, config: c.config, issuer, reason: 1 })]); }
    catch (e) { code = anchorCode(e); }
    expect(code).toBe(6001);
  });
});
