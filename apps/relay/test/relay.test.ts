// API-01 거래 중계의 검사 (7-1번 탭 8.3절 ①~⑦, 5번 탭 2.3절). TC-REC-04의 서버 부분:
// 서버는 수수료 서명만 더하고, 누구의 서명도 대신하지 않으며, 거래의 내용(메시지 바이트)을 바꾸지 않는다(CLAUDE.md 5절).
// 체인에 실제로 올리는 부분은 tests/record.ts.
import { describe, expect, it } from "vitest";
import {
  address, appendTransactionMessageInstructions, compileTransaction, compressTransactionMessageUsingAddressLookupTables,
  createNoopSigner, createTransactionMessage, generateKeyPairSigner, getAddressEncoder, getBase64EncodedWireTransaction,
  getPublicKeyFromAddress, partiallySignTransactionMessageWithSigners, pipe, setTransactionMessageFeePayer,
  setTransactionMessageFeePayerSigner, setTransactionMessageLifetimeUsingBlockhash, signTransactionMessageWithSigners,
  verifySignature, type Address, type Blockhash, type Instruction, type KeyPairSigner, type Transaction,
} from "@solana/kit";
import {
  deriveAttestationPda, getCloseAttestationInstruction, getCloseTokenizedAttestationInstruction, getCreateAttestationInstruction,
} from "sas-lib";
import { EMPTY_HASH, assetPda, changeCommitmentIx, encodeRecordData, idHash, recordNonce, registerAssetIx } from "@ppr/core";
import { REGISTRY, makeApp } from "./util";
import { ApiError } from "../src/errors";

process.env.PPR_TEST = "1";

const BLOCKHASH = { blockhash: "4uQeVj5tqViQh7yWWGStvkEG1Zmhx6uasJtWCJziofM" as Blockhash, lastValidBlockHeight: 1000n };
const CREDENTIAL = address("KUjsHqUK6hyCezggFsbdtGEKukUQGJVf1xKgVFuPre6");
const SCHEMA = address("ABQw1iewhuwHQhGdiv7zJwor4nDd8uHqSfutAr6s2jUV");
const COMPUTE_BUDGET = address("ComputeBudget111111111111111111111111111111");
const MEMO = address("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");

/** 화면(7-1번 탭 5.3절)처럼 기록 올리기 명령을 만든다. payer는 서버 주소만(서명은 서버가 나중에) */
async function recordIx(server: Address, holder: KeyPairSigner, period = 0): Promise<Instruction> {
  const asset = new Uint8Array(32).fill(0x11);
  const nonce = recordNonce(asset, 1, 0, period, 0, Uint8Array.from(getAddressEncoder().encode(holder.address)));
  const { getAddressDecoder } = await import("@solana/kit");
  const n = getAddressDecoder().decode(nonce);
  const [attestation] = await deriveAttestationPda({ credential: CREDENTIAL, schema: SCHEMA, nonce: n });
  return getCreateAttestationInstruction({
    payer: createNoopSigner(server), authority: holder, credential: CREDENTIAL, schema: SCHEMA, attestation, nonce: n,
    data: encodeRecordData({ asset, version: 0, period, correction: 0, docHash: EMPTY_HASH, reason: 0 }), expiry: 0,
  });
}

/** 수수료 납부자는 주소만 넣고, 보유자만 서명한 거래 (지갑의 부분 서명과 같음) */
async function partial(feePayer: Address, ixs: Instruction[]): Promise<Transaction> {
  const msg = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayer(feePayer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(BLOCKHASH, m),
    (m) => appendTransactionMessageInstructions(ixs, m),
  );
  return (await partiallySignTransactionMessageWithSigners(msg)) as unknown as Transaction;
}

const wire = (tx: Transaction) => getBase64EncodedWireTransaction(tx as Parameters<typeof getBase64EncodedWireTransaction>[0]);

async function relay(app: Awaited<ReturnType<typeof makeApp>>["app"], tx: Transaction | string) {
  const res = await app.inject({ method: "POST", url: "/api/relay", payload: { transaction: typeof tx === "string" ? tx : wire(tx) } });
  return { status: res.statusCode, body: res.json() };
}

describe("API-01 거래 중계 (TC-REC-04의 서버 부분)", () => {
  it("검사를 지나면 서버 서명만 더해 보내고, 메시지 바이트와 보유자 서명은 그대로", async () => {
    const t = await makeApp();
    const holder = await generateKeyPairSigner();
    const tx = await partial(t.feePayer.address, [await recordIx(t.feePayer.address, holder)]);
    expect(tx.signatures[t.feePayer.address]).toBeNull();
    const r = await relay(t.app, tx);
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ signature: "fakeSig1" });
    expect(t.sender.sent).toHaveLength(1);
    const sent = t.sender.sent[0];
    // 내용을 바꾸지 않음: 보낸 메시지 바이트가 보유자가 서명한 바이트와 한 바이트도 다르지 않음
    expect(Buffer.from(sent.messageBytes).equals(Buffer.from(tx.messageBytes))).toBe(true);
    // 보유자의 서명은 그대로, 서버 서명은 그 메시지에 대해 맞음
    expect(Buffer.from(sent.signatures[holder.address]!).equals(Buffer.from(tx.signatures[holder.address]!))).toBe(true);
    const serverSig = sent.signatures[t.feePayer.address]!;
    expect(serverSig).not.toBeNull();
    expect(await verifySignature(await getPublicKeyFromAddress(t.feePayer.address), serverSig, sent.messageBytes)).toBe(true);
    // 서명자는 둘뿐(서버, 보유자). 서버가 다른 사람의 자리에 서명하지 않음
    expect(Object.keys(sent.signatures).sort()).toEqual([holder.address, t.feePayer.address].sort());
  });

  it("자산 등록(CH-04)과 연산 한도 설정 명령도 받음", async () => {
    const t = await makeApp();
    const holder = await generateKeyPairSigner();
    const id = idHash(1, "SCR-2024-0417");
    const asset = await assetPda(REGISTRY, holder.address, id);
    const limit = { programAddress: COMPUTE_BUDGET, data: Uint8Array.from([2, 0x40, 0x0d, 0x03, 0x00]) } as Instruction; // SetComputeUnitLimit(200000)
    const ix = registerAssetIx({ programId: REGISTRY, holder, payer: t.feePayer.address, asset, assetType: 1, idHash: id, items: [{ code: 1, periodSec: 60 }] });
    const r = await relay(t.app, await partial(t.feePayer.address, [limit, ix]));
    expect(r.status).toBe(200);
  });

  it("① base64가 아니거나 거래로 풀리지 않으면 BAD_TX", async () => {
    const t = await makeApp();
    expect((await relay(t.app, "@@@not-base64")).body.code).toBe("BAD_TX");
    expect((await relay(t.app, Buffer.from("hello").toString("base64"))).body.code).toBe("BAD_TX");
    const res = await t.app.inject({ method: "POST", url: "/api/relay", payload: {} });
    expect(res.json().code).toBe("BAD_TX");
    expect(t.sender.sent).toHaveLength(0);
  });

  it("② 수수료 납부자가 서버가 아니면 PAYER_MISMATCH", async () => {
    const t = await makeApp();
    const holder = await generateKeyPairSigner();
    const msg = pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayerSigner(holder, m),
      (m) => setTransactionMessageLifetimeUsingBlockhash(BLOCKHASH, m),
      (m) => appendTransactionMessageInstructions([changeCommitmentIx({ programId: REGISTRY, holder, asset: holder.address, items: [{ code: 1, periodSec: 5 }] })], m),
    );
    const tx = (await signTransactionMessageWithSigners(msg)) as unknown as Transaction;
    const r = await relay(t.app, tx);
    expect(r.status).toBe(400);
    expect(r.body.code).toBe("PAYER_MISMATCH");
    expect(t.sender.sent).toHaveLength(0);
  });

  it("③ 증명 규격·등록부가 아닌 프로그램, 연산 한도 말고 다른 연산 예산 명령(수수료 단가)은 PROGRAM_NOT_ALLOWED", async () => {
    const t = await makeApp();
    const holder = await generateKeyPairSigner();
    const memo = { programAddress: MEMO, accounts: [{ address: holder.address, role: 2, signer: holder }], data: new TextEncoder().encode("x") } as unknown as Instruction;
    const r1 = await relay(t.app, await partial(t.feePayer.address, [await recordIx(t.feePayer.address, holder), memo]));
    expect(r1.body.code).toBe("PROGRAM_NOT_ALLOWED");
    const price = { programAddress: COMPUTE_BUDGET, data: Uint8Array.from([3, 1, 0, 0, 0, 0, 0, 0, 0]) } as Instruction; // SetComputeUnitPrice
    const r2 = await relay(t.app, await partial(t.feePayer.address, [price, await recordIx(t.feePayer.address, holder)]));
    expect(r2.body.code).toBe("PROGRAM_NOT_ALLOWED");
    expect(t.sender.sent).toHaveLength(0);
  });

  it("④ 서버 공개키가 payer 말고 다른 자리(보유자·서명 권한)에 있으면 PAYER_MISUSE — 서버가 남의 서명을 대신하지 않음", async () => {
    const t = await makeApp();
    // 약속 변경의 holder 자리에 서버 (서버가 보유자로 서명하게 만드는 거래)
    const r1 = await relay(t.app, await partial(t.feePayer.address, [
      changeCommitmentIx({ programId: REGISTRY, holder: t.feePayer.address, asset: t.feePayer.address, items: [{ code: 1, periodSec: 5 }] }),
    ]));
    expect(r1.body.code).toBe("PAYER_MISUSE");
    // 기록의 authority 자리에 서버
    const n = (await generateKeyPairSigner()).address;
    const [attestation] = await deriveAttestationPda({ credential: CREDENTIAL, schema: SCHEMA, nonce: n });
    const serverNoop = createNoopSigner(t.feePayer.address);
    const ix = getCreateAttestationInstruction({
      payer: serverNoop, authority: serverNoop, credential: CREDENTIAL, schema: SCHEMA,
      attestation, nonce: n, data: new Uint8Array(71), expiry: 0,
    });
    const r2 = await relay(t.app, await partial(t.feePayer.address, [ix]));
    expect(r2.body.code).toBe("PAYER_MISUSE");
    expect(t.sender.sent).toHaveLength(0);
  });

  it("③ 기록 닫기(closeAttestation, closeTokenizedAttestation)의 payer 자리에 서버가 있어도 PROGRAM_NOT_ALLOWED — ③에서 먼저 거부되어 ④까지 가지 않음 (1번 탭 5.3절, D-89)", async () => {
    const t = await makeApp();
    const holder = await generateKeyPairSigner();
    const server = createNoopSigner(t.feePayer.address);
    const attestation = (await generateKeyPairSigner()).address;
    const close = getCloseAttestationInstruction({ payer: server, authority: holder, credential: CREDENTIAL, attestation });
    const r1 = await relay(t.app, await partial(t.feePayer.address, [close]));
    expect(r1.status).toBe(400);
    expect(r1.body.code).toBe("PROGRAM_NOT_ALLOWED");
    const any = async () => (await generateKeyPairSigner()).address;
    const closeTok = getCloseTokenizedAttestationInstruction({
      payer: server, authority: holder, credential: CREDENTIAL, attestation,
      attestationMint: await any(), sasPda: await any(), attestationTokenAccount: await any(),
    });
    const r2 = await relay(t.app, await partial(t.feePayer.address, [closeTok]));
    expect(r2.status).toBe(400);
    expect(r2.body.code).toBe("PROGRAM_NOT_ALLOWED");
    expect(t.sender.sent).toHaveLength(0);
  });

  it("③ 기록 닫기 명령은 보유자가 payer여도(서버는 거래 수수료만) 받지 않음 — 서버는 기록을 지우는 거래를 중계하지 않음 (1번 탭 5.3절, CLAUDE.md 5절, D-89)", async () => {
    const t = await makeApp();
    const holder = await generateKeyPairSigner();
    const attestation = (await generateKeyPairSigner()).address;
    const close = getCloseAttestationInstruction({ payer: holder, authority: holder, credential: CREDENTIAL, attestation });
    const r1 = await relay(t.app, await partial(t.feePayer.address, [close]));
    expect(r1.status).toBe(400);
    expect(r1.body.code).toBe("PROGRAM_NOT_ALLOWED");
    const any = async () => (await generateKeyPairSigner()).address;
    const closeTok = getCloseTokenizedAttestationInstruction({
      payer: holder, authority: holder, credential: CREDENTIAL, attestation,
      attestationMint: await any(), sasPda: await any(), attestationTokenAccount: await any(),
    });
    const r2 = await relay(t.app, await partial(t.feePayer.address, [closeTok]));
    expect(r2.status).toBe(400);
    expect(r2.body.code).toBe("PROGRAM_NOT_ALLOWED");
    expect(t.sender.sent).toHaveLength(0);
  });

  it("서버가 아닌 서명자의 서명이 빠졌거나 틀리면 BAD_TX (서버는 빠진 서명을 채우지 않음)", async () => {
    const t = await makeApp();
    const holder = await generateKeyPairSigner();
    const msg = pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayer(t.feePayer.address, m),
      (m) => setTransactionMessageLifetimeUsingBlockhash(BLOCKHASH, m),
      (m) => appendTransactionMessageInstructions([registerAssetIx({
        programId: REGISTRY, holder: holder.address, payer: t.feePayer.address, asset: holder.address, assetType: 1,
        idHash: new Uint8Array(32), items: [{ code: 1, periodSec: 5 }],
      })], m),
    );
    const unsigned = compileTransaction(msg) as unknown as Transaction;
    expect((await relay(t.app, unsigned)).body.code).toBe("BAD_TX");
    // 서명 자리에 엉뚱한 64바이트
    const forged = { ...unsigned, signatures: { ...unsigned.signatures, [holder.address]: new Uint8Array(64).fill(9) } } as Transaction;
    expect((await relay(t.app, forged)).body.code).toBe("BAD_TX");
    expect(t.sender.sent).toHaveLength(0);
  });

  it("주소 조회표(lookup table)를 쓰는 거래는 BAD_TX (서버 공개키가 숨을 수 있어 검사할 수 없음)", async () => {
    const t = await makeApp();
    const holder = await generateKeyPairSigner();
    const ix = await recordIx(t.feePayer.address, holder);
    const table = address("AddressLookupTab1e1111111111111111111111111");
    const nonSigners = (ix.accounts ?? []).filter((a) => !("signer" in a)).map((a) => a.address);
    const msg = pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayer(t.feePayer.address, m),
      (m) => setTransactionMessageLifetimeUsingBlockhash(BLOCKHASH, m),
      (m) => appendTransactionMessageInstructions([ix], m),
      (m) => compressTransactionMessageUsingAddressLookupTables(m, { [table]: nonSigners }),
    );
    const tx = (await partiallySignTransactionMessageWithSigners(msg)) as unknown as Transaction;
    expect((await relay(t.app, tx)).body.code).toBe("BAD_TX");
  });

  it("⑤ 같은 서명자가 1분에 30건을 넘으면 RATE_LIMITED, 1분이 지나면 다시 받음", async () => {
    const t = await makeApp();
    const holder = await generateKeyPairSigner();
    for (let i = 0; i < 30; i++) {
      const r = await relay(t.app, await partial(t.feePayer.address, [await recordIx(t.feePayer.address, holder, i)]));
      expect(r.status).toBe(200);
    }
    const r31 = await relay(t.app, await partial(t.feePayer.address, [await recordIx(t.feePayer.address, holder, 30)]));
    expect(r31.status).toBe(429);
    expect(r31.body.code).toBe("RATE_LIMITED");
    // 다른 보유자는 막히지 않음
    const other = await generateKeyPairSigner();
    expect((await relay(t.app, await partial(t.feePayer.address, [await recordIx(t.feePayer.address, other)]))).status).toBe(200);
    // 시험용 시계를 61초 앞으로
    process.env.PPR_TEST_NOW_OFFSET_SEC = "61";
    try {
      expect((await relay(t.app, await partial(t.feePayer.address, [await recordIx(t.feePayer.address, holder, 31)]))).status).toBe(200);
    } finally {
      delete process.env.PPR_TEST_NOW_OFFSET_SEC;
    }
  });

  it("본문이 너무 크면 413 TOO_LARGE. 전달함이 아닌 주소에서는 전달함 문구가 아니라 거부·이유·할 일 순서의 일반 문구 (CLAUDE.md 6절)", async () => {
    const t = await makeApp();
    const res = await t.app.inject({ method: "POST", url: "/api/relay", payload: { transaction: "A".repeat(2 * 1024 * 1024) } });
    expect(res.statusCode).toBe(413);
    const body = res.json();
    expect(body.code).toBe("TOO_LARGE");
    expect(body.message).not.toContain("전달함");
    expect(body.message).not.toContain("20MB");
    // 무엇이 거부됐는가 → 왜인가 → 이제 무엇을 하면 되는가
    const [what, why, next] = ["받지 않았습니다", "너무 큽니다", "다시 보내세요"].map((s) => body.message.indexOf(s));
    expect(what).toBeGreaterThanOrEqual(0);
    expect(why).toBeGreaterThan(what);
    expect(next).toBeGreaterThan(why);
    expect(t.sender.sent).toHaveLength(0);
  });

  it("⑥ 체인이 거부하면 CHAIN_REJECTED를 체인의 오류 내용과 함께 그대로 돌려줌", async () => {
    const t = await makeApp();
    t.sender.send = async () => { throw new ApiError(422, "CHAIN_REJECTED", "custom program error: 0x0", { logs: ["Program log: already in use"] }); };
    const holder = await generateKeyPairSigner();
    const r = await relay(t.app, await partial(t.feePayer.address, [await recordIx(t.feePayer.address, holder)]));
    expect(r.status).toBe(422);
    expect(r.body).toEqual({ code: "CHAIN_REJECTED", message: "custom program error: 0x0", logs: ["Program log: already in use"] });
  });
});
