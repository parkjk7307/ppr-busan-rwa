// 7-1번 탭 11절 tests/record.ts: TC-REC-01, 02, 03, 04, 06, TC-JDG-02의 체인 부분, TC-N-04.
// 기록은 화면과 같은 길로 올린다: 보유자가 서명한 거래(수수료 납부자 = 중계 서버 주소)를 API-01(POST /api/relay)로 보내고,
// 서버가 검사한 뒤 수수료 서명만 더해 체인에 보낸다(7-1번 탭 5.3절, 8.3절). 중계 서버는 이 시험 안에서 띄운다(apps/relay의 buildServer).
// 주기는 5초(6번 탭 3.1절). 자산은 매번 새로 만든다(함께 쓰는 시험용 체인).
// 보유자는 시험용 열쇠 holder-1·holder-2(keys/, 잔액 0)를 쓰고, 등록돼 있지 않을 때만 등록한다.
// 시험마다 새 보유자를 등록하면 증명 규격의 서명자 목록이 끝없이 늘어, 목록 전체를 담는 등록 거래가 거래 크기 한도(1232바이트)를 넘기 때문이다.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  appendTransactionMessageInstructions, createNoopSigner, createTransactionMessage, generateKeyPairSigner, getAddressDecoder,
  getAddressEncoder, getBase64EncodedWireTransaction, getCompiledTransactionMessageDecoder, getTransactionDecoder,
  partiallySignTransactionMessageWithSigners, pipe, setTransactionMessageFeePayer, setTransactionMessageLifetimeUsingBlockhash,
  type Address, type Instruction, type KeyPairSigner, type Transaction,
} from "@solana/kit";
import {
  SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS, deriveAttestationPda, fetchAttestation, fetchCredential, getCreateAttestationInstruction,
} from "sas-lib";
import {
  EMPTY_HASH, RECORD_ACCOUNT, assetPda, decodeAsset, decodeIssuer, docHash, encodeRecordData, idHash, issuerPda, recordAttestationArgs,
  recordNonce, registerAssetIx, toHex,
} from "@ppr/core";
// @ppr/judge는 저장소 맨 위 package.json의 의존성에 없어(고칠 권한 없음) 경로로 부른다. 같은 패키지의 같은 코드다
import { judgeAsset, loadJudgeInput } from "../packages/judge/src/index";
import { buildServer, type RelayServer } from "../apps/relay/src/server";
import { chainReader } from "../apps/relay/src/assets";
import { rpcSender } from "../apps/relay/src/relay";
import { accountBytes, fund, key, newHolder, registerHolderIxs, rpc, send, setupChain, type Chain } from "./helpers";

/** 시험용 열쇠의 보유자. 서명자 목록에 없거나 해지됐으면 등록 (이름은 seed와 같음: scripts/lib/demo-data.ts) */
async function registeredHolder(c: Chain, name: "holder-1" | "holder-2"): Promise<KeyPairSigner> {
  const h = await key(name);
  const listed = (await fetchCredential(rpc, c.credential)).data.authorizedSigners.includes(h.address);
  const raw = await accountBytes(await issuerPda(c.program, h.address));
  const active = raw !== null && decodeIssuer(raw).revokedAt === 0;
  if (!listed || !active) {
    if (raw !== null) throw new Error(`${name}이 해지된 상태라 다시 등록할 수 없음 (시험의 전제)`);
    await send(c.admin, await registerHolderIxs(c, h.address, name === "holder-1" ? "모의 선사 A" : "모의 선사 B"));
  }
  return h;
}

const PERIOD_SEC = 5;
/** 증명 규격 프로그램의 오류 SignerNotAuthorized의 번호 (program/src/error.rs의 차례, 0부터) */
const SAS_SIGNER_NOT_AUTHORIZED = 5;
const addrBytes = (a: Address) => Uint8Array.from(getAddressEncoder().encode(a));
const asAddr = (b: Uint8Array) => getAddressDecoder().decode(b);

interface Relay { app: RelayServer; server: KeyPairSigner }

/** 중계 서버를 띄움. 수수료용 열쇠는 새로 만들어 이 시험만 씀(잔액 차이를 다른 시험과 섞지 않기 위해) */
async function startRelay(c: Chain): Promise<Relay> {
  const server = await generateKeyPairSigner();
  await fund(server);
  const app = await buildServer({
    dataDir: mkdtempSync(join(tmpdir(), "ppr-relay-chain-")), feePayer: server, registry: c.program,
    reader: chainReader(rpc, c.program), sender: rpcSender(rpc), cleanupTimer: false, logToStdout: false,
  });
  return { app, server };
}

/** 화면처럼: 수수료 납부자는 서버 주소만, 서명은 보유자만 한 거래를 API-01로 보냄 */
async function viaRelay(r: Relay, ixs: Instruction[]): Promise<{ status: number; body: Record<string, unknown>; tx: Transaction }> {
  const { value: bh } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
  const msg = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayer(r.server.address, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(bh, m),
    (m) => appendTransactionMessageInstructions(ixs, m),
  );
  const tx = (await partiallySignTransactionMessageWithSigners(msg)) as unknown as Transaction;
  const res = await r.app.inject({ method: "POST", url: "/api/relay",
    payload: { transaction: getBase64EncodedWireTransaction(tx as Parameters<typeof getBase64EncodedWireTransaction>[0]) } });
  return { status: res.statusCode, body: res.json(), tx };
}

/** CH-04 자산 등록을 API-01로 (payer = 서버) */
async function registerAssetViaRelay(c: Chain, r: Relay, holder: KeyPairSigner, raw: string, periodSec = PERIOD_SEC) {
  const id = idHash(1, raw);
  const asset = await assetPda(c.program, holder.address, id);
  const res = await viaRelay(r, [registerAssetIx({ programId: c.program, holder, payer: r.server.address, asset, assetType: 1, idHash: id, items: [{ code: 1, periodSec }] })]);
  if (res.status !== 200) throw new Error(`자산 등록 실패: ${JSON.stringify(res.body)}`);
  const a = decodeAsset((await accountBytes(asset))!);
  return { asset, id, registeredAt: a.registeredAt, signature: res.body.signature as string };
}

/** CH-06 기록 올리기 명령 (7-1번 탭 5.3절의 1~6번). payer는 서버 주소만. 인자는 화면·스크립트와 같은 core의 recordAttestationArgs */
async function recordIx(c: Chain, r: Relay, signer: KeyPairSigner, asset: Address, p: { period: number; correction?: number; doc?: Uint8Array; reason?: number }) {
  const correction = p.correction ?? 0;
  const { nonce, nonceAddress, credential, schema, data, expiry } = recordAttestationArgs({
    credential: c.credential, schemas: c.schemas, asset, item: 1, version: 0, period: p.period, correction, signer: signer.address,
    docHash: p.doc ?? EMPTY_HASH, reason: p.reason ?? 0,
  });
  // 고유 번호와 자료가 7-1번 탭 3.2절의 계산 그대로인지 (core 함수가 다른 값을 내면 여기서 드러남)
  expect(toHex(nonce)).toBe(toHex(recordNonce(addrBytes(asset), 1, 0, p.period, correction, addrBytes(signer.address))));
  expect(toHex(data)).toBe(toHex(encodeRecordData({ asset: addrBytes(asset), version: 0, period: p.period, correction, docHash: p.doc ?? EMPTY_HASH, reason: p.reason ?? 0 })));
  const [attestation] = await deriveAttestationPda({ credential, schema, nonce: nonceAddress });
  const ix = getCreateAttestationInstruction({
    payer: createNoopSigner(r.server.address), authority: signer, credential, schema, attestation, nonce: nonceAddress, data, expiry,
  });
  return { ix, attestation, data, nonce };
}

/** 체인 시계(블록 시각)가 t를 넘을 때까지 기다림 */
async function waitBlockTime(t: number) {
  for (let i = 0; i < 120; i++) {
    const slot = await rpc.getSlot({ commitment: "confirmed" }).send();
    const bt = await rpc.getBlockTime(slot).send();
    if (bt !== null && Number(bt) > t) return;
    await new Promise((res) => setTimeout(res, 500));
  }
  throw new Error(`블록 시각이 ${t}를 넘지 않음`);
}

const balance = async (a: Address) => (await rpc.getBalance(a, { commitment: "confirmed" }).send()).value;
const salted = (text: string) => {
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(32));
  return docHash(salt, new TextEncoder().encode(text));
};

describe("2.3 기록 (API-01을 거쳐 올림)", () => {
  let c: Chain;
  let r: Relay;
  let holder: KeyPairSigner;
  let asset: Address;
  let first: Awaited<ReturnType<typeof recordIx>>;
  let firstBytes: Uint8Array;
  let doc0: Uint8Array;

  beforeAll(async () => {
    c = await setupChain();
    r = await startRelay(c);
    holder = await registeredHolder(c, "holder-1"); // 잔액 0인 등록된 보유자
    ({ asset } = await registerAssetViaRelay(c, r, holder, `REC-${Date.now()}-${Math.random()}`));
    const a = decodeAsset((await accountBytes(asset))!);
    await waitBlockTime(a.registeredAt + PERIOD_SEC); // 0번 주기가 끝날 때까지
  });
  afterAll(async () => { await r?.app.close(); });

  it("TC-REC-01 등록된 보유자가 끝난 주기의 기록을 올림: 기록이 생기고 내용이 보낸 값과 같고 올린 사람이 그 보유자", async () => {
    doc0 = salted("원본 0번 주기");
    first = await recordIx(c, r, holder, asset, { period: 0, doc: doc0 });
    const res = await viaRelay(r, [first.ix]);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(typeof res.body.signature).toBe("string");
    const att = await fetchAttestation(rpc, first.attestation);
    expect(att.data.signer).toBe(holder.address);
    expect(att.data.credential).toBe(c.credential);
    expect(att.data.schema).toBe(c.schemas[0]);
    expect(att.data.nonce).toBe(asAddr(first.nonce));
    expect(toHex(Uint8Array.from(att.data.data))).toBe(toHex(first.data));
    firstBytes = (await accountBytes(first.attestation))!;
  });

  it("TC-REC-02 같은 보유자가 같은 자산·항목·주기로 다시 올리면 실패하고 첫 기록은 바뀌지 않음", async () => {
    const again = await recordIx(c, r, holder, asset, { period: 0, doc: salted("다른 원본") });
    expect(again.attestation).toBe(first.attestation); // 같은 고유 번호 → 같은 주소
    const res = await viaRelay(r, [again.ix]);
    expect(res.status).toBe(422);
    expect(res.body.code).toBe("CHAIN_REJECTED");
    // 거부의 이유가 "그 기록 주소의 계정이 이미 있음"인지 확인 (아무 거부나 통과시키지 않음)
    expect(JSON.stringify(res.body)).toMatch(new RegExp(`account Address \\{ address: ${first.attestation}, base: None \\} already in use`));
    expect(Buffer.from((await accountBytes(first.attestation))!).equals(Buffer.from(firstBytes))).toBe(true);
  });

  it("TC-REC-03 등록되지 않은 사람이 기록을 올리면 실패하고 기록이 생기지 않음", async () => {
    const stranger = await newHolder();
    const x = await recordIx(c, r, stranger, asset, { period: 0 });
    const res = await viaRelay(r, [x.ix]);
    expect(res.status).toBe(422);
    expect(res.body.code).toBe("CHAIN_REJECTED");
    // 거부의 이유가 증명 규격의 SignerNotAuthorized(오류 번호 5, "The signer is not one of the Credential's authorized signers")인지 확인.
    // 번호는 증명 규격 프로그램 소스(program/src/error.rs, 0부터 셈)의 차례이고 시험용 체인에서 실제로 나온 값과 같다
    expect(res.body.err, JSON.stringify(res.body)).toMatchObject({ code: SAS_SIGNER_NOT_AUTHORIZED, index: 0 });
    expect(res.body.logs).toContain(`Program ${SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS} failed: custom program error: 0x${SAS_SIGNER_NOT_AUTHORIZED.toString(16)}`);
    expect(await accountBytes(x.attestation)).toBeNull();
  });

  it("TC-REC-04, TC-N-04 잔액 0인 보유자가 서명하고 서버를 거쳐 올림: 올린 사람은 보유자, 수수료와 보증금은 서버. 서버는 거래 내용을 바꾸지 않음", async () => {
    const a = decodeAsset((await accountBytes(asset))!);
    await waitBlockTime(a.registeredAt + 2 * PERIOD_SEC); // 1번 주기가 끝날 때까지
    const holderBefore = await balance(holder.address);
    const serverBefore = await balance(r.server.address);
    expect(holderBefore, "holder-1의 잔액이 0이어야 함 (TC-REC-04의 전제)").toBe(0n);
    const x = await recordIx(c, r, holder, asset, { period: 1 });
    const res = await viaRelay(r, [x.ix]);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const sig = res.body.signature as string;

    expect(await balance(holder.address)).toBe(0n);
    const att = await fetchAttestation(rpc, x.attestation);
    expect(att.data.signer).toBe(holder.address);

    // 체인에 올라간 거래: 수수료 납부자 = 서버, 메시지 바이트 = 보유자가 서명한 그대로
    const onChain = await rpc.getTransaction(sig as never, { commitment: "confirmed", maxSupportedTransactionVersion: 0, encoding: "base64" }).send();
    const wire = Uint8Array.from(Buffer.from((onChain!.transaction as unknown as [string])[0], "base64"));
    const landed = getTransactionDecoder().decode(wire);
    expect(Buffer.from(landed.messageBytes).equals(Buffer.from(res.tx.messageBytes))).toBe(true);
    expect(getCompiledTransactionMessageDecoder().decode(landed.messageBytes).staticAccounts[0]).toBe(r.server.address);
    expect(Buffer.from(landed.signatures[holder.address]!).equals(Buffer.from(res.tx.signatures[holder.address]!))).toBe(true);

    // TC-N-04: 기록 1건의 보증금 = 서버 잔액 차이 − 거래 수수료. 0.003 SOL 이하, 계정 크기 244
    const fee = BigInt(onChain!.meta!.fee);
    const deposit = serverBefore - (await balance(r.server.address)) - fee;
    const size = (await accountBytes(x.attestation))!.length;
    console.log(`TC-N-04 기록 계정 ${size}바이트, 보증금 ${deposit} lamports (${Number(deposit) / 1e9} SOL), 거래 수수료 ${fee} lamports`);
    expect(size).toBe(RECORD_ACCOUNT.size);
    expect(deposit).toBeGreaterThan(0n);
    expect(deposit).toBeLessThanOrEqual(3_000_000n);
  });

  it("TC-REC-06 정정 기록: 다른 원본으로 정정하면 새 기록이 생기고 원래 기록은 남음. 조회(API-03)는 정정 기록의 값과 정정 표시", async () => {
    const doc1 = salted("바로잡은 원본 0번 주기");
    const fix = await recordIx(c, r, holder, asset, { period: 0, correction: 1, doc: doc1, reason: 2 });
    expect(fix.attestation).not.toBe(first.attestation);
    const res = await viaRelay(r, [fix.ix]);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(Buffer.from((await accountBytes(first.attestation))!).equals(Buffer.from(firstBytes))).toBe(true);
    const att = await fetchAttestation(rpc, fix.attestation);
    expect(toHex(Uint8Array.from(att.data.data))).toBe(toHex(fix.data));

    const detail = await r.app.inject({ method: "GET", url: `/api/assets/${asset}` });
    expect(detail.statusCode).toBe(200);
    const body = detail.json();
    const p0 = body.periods.find((p: { item: number; version: number; index: number }) => p.item === 1 && p.version === 0 && p.index === 0);
    expect(p0).toMatchObject({ record: fix.attestation, signer: holder.address, hasDoc: true, corrected: true });
    expect(body.items[0].records).toBeGreaterThanOrEqual(2); // 0번(정정 포함 1), 1번
    expect(body.outOfRule).toBe(0);
  });
});

describe("2.4 판정 (체인 부분)", () => {
  it("TC-JDG-02 갑의 자산에 을이 올린 기록은 규칙 밖(RULE-04), 갑이 같은 주기에 올린 기록은 막히지 않고 정상으로 세어짐", async () => {
    const c = await setupChain();
    const r = await startRelay(c);
    try {
      const gap = await registeredHolder(c, "holder-1"); // 보유자 갑
      const eul = await registeredHolder(c, "holder-2"); // 보유자 을
      const { asset, registeredAt } = await registerAssetViaRelay(c, r, gap, `JDG02-${Date.now()}-${Math.random()}`);
      await waitBlockTime(registeredAt + PERIOD_SEC);

      const byEul = await recordIx(c, r, eul, asset, { period: 0 });
      const r1 = await viaRelay(r, [byEul.ix]);
      expect(r1.status, JSON.stringify(r1.body)).toBe(200);
      const byGap = await recordIx(c, r, gap, asset, { period: 0, doc: salted("갑의 원본") });
      expect(byGap.attestation).not.toBe(byEul.attestation); // 서명자가 달라 고유 번호가 다름
      const r2 = await viaRelay(r, [byGap.ix]);
      expect(r2.status, JSON.stringify(r2.body)).toBe(200);

      const res = await r.app.inject({ method: "GET", url: `/api/assets/${asset}` });
      const body = res.json();
      expect(body.outOfRule).toBe(1);
      expect(body.outOfRuleRecords).toEqual([expect.objectContaining({ record: byEul.attestation, signer: eul.address, rule: "RULE-04", index: 0 })]);
      expect(body.items[0].records).toBe(1);
      expect(body.periods[0]).toMatchObject({ index: 0, record: byGap.attestation, signer: gap.address, hasDoc: true });

      // API-03 응답에서 intro를 빼면, 같은 계산 시각으로 브라우저가 다시 계산한 판정기 결과와 글자 단위로 같음 (TC-JDG-10의 서버 쪽 전제)
      const input = await loadJudgeInput(rpc, { programId: c.program, asset });
      input.now = body.computedAt;
      input.slot = body.slot;
      const { intro, ...withoutIntro } = body;
      expect(intro).toBeNull();
      expect(JSON.stringify(withoutIntro)).toBe(JSON.stringify(judgeAsset(input)));
    } finally {
      await r.app.close();
    }
  });
});
