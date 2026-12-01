// 7-1번 탭 10절 `pnpm w0`: 12절의 W0 확인을 차례로 실행하고 결과를 표로 출력한다.
// 9번(조건으로 걸러 읽기)은 7번 탭 7절 위험 R3가 "W0에서 함께 확인"으로 둔 것을 더한 것 (DECISIONS.md D-04)
//
// 환경 변수: RPC_URL (기본 개발망), ADMIN_KEY_FILE, FEE_PAYER_KEY_FILE (7-1번 탭 2.2절)
// W0는 개발망에서 돌리는 것이 기준이다. 시험용 체인(RPC_URL=http://127.0.0.1:8899)에서 돌린 결과는 미리 보기다.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  appendTransactionMessageInstructions, createKeyPairSignerFromBytes, createNoopSigner, createSolanaRpc,
  createSolanaRpcSubscriptions, createTransactionMessage, getAddressDecoder, getAddressEncoder,
  getSignatureFromTransaction, partiallySignTransactionMessageWithSigners, pipe,
  sendAndConfirmTransactionFactory, setTransactionMessageFeePayer, setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash, signTransactionMessageWithSigners,
  type Address, type Instruction, type KeyPairSigner, type Transaction,
} from "@solana/kit";
import {
  SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS, deriveAttestationPda, deriveCredentialPda, deriveSchemaPda,
  fetchCredential, fetchMaybeCredential, fetchMaybeSchema, fetchAttestation,
  getChangeAuthorizedSignersInstruction, getCloseAttestationInstruction, getCreateAttestationInstruction,
  getCreateCredentialInstruction, getCreateSchemaInstruction,
} from "sas-lib";
import {
  EMPTY_HASH, FAR_EXPIRY, ITEM, RECORD_ACCOUNT, RECORD_DATA_SIZE, encodeRecordData, recordNonce, toHex,
} from "@ppr/core";
// 양식의 칸(7-1번 탭 5.2절)은 setup:chain과 같은 값 하나만 씀 (CLAUDE.md 7절 "값을 코드 여러 곳에 흩어 적지 않습니다")
import { FIELD_NAMES, LAYOUT, assertChainWriteAllowed } from "./lib/chain";

const ROOT = join(import.meta.dirname, "..");
const RPC_URL = process.env.RPC_URL ?? "https://api.devnet.solana.com";
const WS_URL = RPC_URL.replace(/^http/, "ws").replace(":8899", ":8900");
const LOCAL = /127\.0\.0\.1|localhost/.test(RPC_URL);
const DOC_PROGRAM_ADDRESS = "22zoJMtdu4tQc2PzL74ZUT7FrwgB1Udec8DdW4yw4BdG"; // 7-1번 탭 1절
// W0 전용 이름. 실제 서비스의 발급 권한(ppr-registry-v1)과 섞이지 않게 함 (DECISIONS.md D-07)
const W0_CREDENTIAL = "ppr-w0-check-v1";
const W0_SCHEMA = "ppr-w0-operation-v1";

const rpc = createSolanaRpc(RPC_URL);
const rpcSubscriptions = createSolanaRpcSubscriptions(WS_URL);
const sendAndConfirm = sendAndConfirmTransactionFactory({ rpc, rpcSubscriptions });

async function loadKey(name: string, envFile?: string): Promise<KeyPairSigner> {
  const file = envFile ?? join(ROOT, "keys", `${name}.json`);
  return createKeyPairSignerFromBytes(Uint8Array.from(JSON.parse(readFileSync(file, "utf8"))));
}

type Row = { no: string; what: string; expect: string; got: string; ok: boolean | null; chk: string };
const rows: Row[] = [];
const report = (r: Row) => { rows.push(r); console.log(`[${r.ok === null ? "사람" : r.ok ? "같음" : "다름"}] ${r.no}. ${r.got}`); };

async function send(feePayer: KeyPairSigner, ixs: Instruction[]): Promise<string> {
  assertChainWriteAllowed(RPC_URL);
  const { value: bh } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
  const msg = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(feePayer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(bh, m),
    (m) => appendTransactionMessageInstructions(ixs, m),
  );
  const tx = await signTransactionMessageWithSigners(msg);
  await sendAndConfirm(tx as Parameters<typeof sendAndConfirm>[0], { commitment: "confirmed" });
  return getSignatureFromTransaction(tx);
}

function errText(e: unknown): string {
  const any = e as { message?: string; context?: unknown; cause?: { message?: string; context?: unknown } };
  const logs = JSON.stringify(any?.cause?.context ?? any?.context ?? "").match(/Program log: [^"]+/g) ?? [];
  return [any?.message, any?.cause?.message, ...logs].filter(Boolean).join(" | ").slice(0, 400);
}

const asAddress = (b: Uint8Array): Address => getAddressDecoder().decode(b);
const addrBytes = (a: Address): Uint8Array => Uint8Array.from(getAddressEncoder().encode(a));
const balance = async (a: Address) => (await rpc.getBalance(a, { commitment: "confirmed" }).send()).value;

async function main() {
  console.log(`W0 확인 · ${RPC_URL}${LOCAL ? " (시험용 체인: 미리 보기)" : ""}\n`);
  const admin = await loadKey("admin", process.env.ADMIN_KEY_FILE);
  const feePayer = await loadKey("fee-payer", process.env.FEE_PAYER_KEY_FILE);
  const holder1 = await loadKey("holder-1");
  const holder2 = await loadKey("holder-2");

  // 1. 프로그램 주소
  const libAddr = SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS;
  const prog = await rpc.getAccountInfo(libAddr, { encoding: "base64" }).send();
  report({ no: "1", what: "sas-lib이 내보내는 프로그램 주소", expect: DOC_PROGRAM_ADDRESS,
    got: `${libAddr}${prog.value?.executable ? " (체인에 실행 가능한 프로그램 있음)" : " (체인에 프로그램 없음)"}`,
    ok: libAddr === DOC_PROGRAM_ADDRESS && !!prog.value?.executable, chk: "" });

  // 2. 발급 권한과 양식 하나 (5.1절, 5.2절)
  const [credential] = await deriveCredentialPda({ authority: admin.address, name: W0_CREDENTIAL });
  const [schema] = await deriveSchemaPda({ credential, name: W0_SCHEMA, version: 1 });
  try {
    const ixs: Instruction[] = [];
    if (!(await fetchMaybeCredential(rpc, credential)).exists)
      ixs.push(getCreateCredentialInstruction({ payer: admin, credential, authority: admin, name: W0_CREDENTIAL, signers: [] }));
    if (!(await fetchMaybeSchema(rpc, schema)).exists)
      ixs.push(getCreateSchemaInstruction({ payer: admin, authority: admin, credential, schema, name: W0_SCHEMA,
        description: "W0 check", fieldNames: FIELD_NAMES, layout: LAYOUT }));
    if (ixs.length) await send(admin, ixs);
    const s = await fetchMaybeSchema(rpc, schema);
    report({ no: "2", what: "발급 권한과 5.2절의 양식(layout [4,4,0,2,0,4,4,0])", expect: "만들어짐",
      got: s.exists ? `만들어짐 credential=${credential} schema=${schema} layout=[${[...s.data.layout]}]` : "양식 없음",
      ok: s.exists, chk: "" });
  } catch (e) {
    report({ no: "2", what: "발급 권한과 양식", expect: "만들어짐", got: `실패: ${errText(e)}`, ok: false, chk: "" });
    return finish();
  }

  // 서명자 목록 바꾸기: 8번의 "명령 이름과 인자"를 여기서 쓴다 (3번이 보유자를 목록에 넣어야 하므로 순서를 당김)
  const cred = await fetchCredential(rpc, credential);
  const want = [holder1.address, holder2.address].filter((a) => !cred.data.authorizedSigners.includes(a));
  if (want.length) {
    await send(admin, [getChangeAuthorizedSignersInstruction({ payer: admin, authority: admin, credential,
      signers: [...cred.data.authorizedSigners, ...want] })]);
  }
  const signersNow = (await fetchCredential(rpc, credential)).data.authorizedSigners;

  // 시험용 자산 주소와 주기. 실행할 때마다 새 자산이라 다시 돌려도 같은 결과
  const asset = globalThis.crypto.getRandomValues(new Uint8Array(32));
  const item = ITEM.OPERATION;
  const mkRecord = async (signer: KeyPairSigner, period: number, correction: number, expiry: number, payerAddressOnly = false) => {
    const nonce = recordNonce(asset, item, 0, period, correction, addrBytes(signer.address));
    const [attestation] = await deriveAttestationPda({ credential, schema, nonce: asAddress(nonce) });
    const data = encodeRecordData({ asset, version: 0, period, correction, docHash: EMPTY_HASH, reason: 0 });
    // payerAddressOnly: 화면처럼 납부자는 주소만 넣고 서명은 나중에 서버가 더함 (5.3절 5·8·9번)
    const payer = payerAddressOnly ? createNoopSigner(feePayer.address) : feePayer;
    const ix = getCreateAttestationInstruction({ payer, authority: signer, credential, schema, attestation,
      nonce: asAddress(nonce), data, expiry });
    return { nonce, attestation, ix };
  };

  // 3. 보유자 서명 + 다른 납부자로 기록 1건 (만료는 6번과 섞이지 않게 FAR_EXPIRY)
  const r3 = await mkRecord(holder1, 0, 0, FAR_EXPIRY);
  const payerBefore = await balance(feePayer.address);
  let made3 = false;
  try {
    await send(feePayer, [r3.ix]);
    const a = await fetchAttestation(rpc, r3.attestation);
    made3 = true;
    report({ no: "3", what: "보유자 열쇠를 목록에 넣고 71바이트 자료·우리 nonce로 기록, payer는 다른 열쇠",
      expect: "만들어지고 서명자 칸에 보유자", ok: a.data.signer === holder1.address && a.data.data.length === RECORD_DATA_SIZE,
      got: `만들어짐 signer=${a.data.signer === holder1.address ? "보유자" : a.data.signer} 자료=${a.data.data.length}바이트 nonce일치=${a.data.nonce === asAddress(r3.nonce)}`,
      chk: "CHK-T01, T02" });
  } catch (e) {
    report({ no: "3", what: "기록 1건", expect: "만들어짐", got: `실패: ${errText(e)}`, ok: false, chk: "CHK-T01, T02" });
  }

  // 4. 같은 nonce로 한 번 더
  if (made3) {
    try {
      const again = await mkRecord(holder1, 0, 0, FAR_EXPIRY);
      await send(feePayer, [again.ix]);
      report({ no: "4", what: "같은 nonce로 한 번 더", expect: "실패", got: "만들어짐 (막지 못함)", ok: false, chk: "CHK-T01" });
    } catch (e) {
      report({ no: "4", what: "같은 nonce로 한 번 더", expect: "실패", got: `실패함: ${errText(e).slice(0, 160)}`, ok: true, chk: "CHK-T01" });
    }
  }

  // 5. 기록 계정의 크기와 칸 자리, 보증금
  if (made3) {
    const info = await rpc.getAccountInfo(r3.attestation, { encoding: "base64" }).send();
    const raw = Uint8Array.from(Buffer.from(info.value!.data[0], "base64"));
    const payerAfter = await balance(feePayer.address);
    const rent = Number(info.value!.lamports);
    const fee = Number(payerBefore - payerAfter) - rent;
    const find = (needle: Uint8Array) => {
      for (let i = 0; i + needle.length <= raw.length; i++) if (needle.every((b, j) => raw[i + j] === b)) return i;
      return -1;
    };
    const got = {
      size: raw.length,
      nonce: find(r3.nonce),
      credential: find(addrBytes(credential)),
      schema: find(addrBytes(schema)),
      data: find(encodeRecordData({ asset, version: 0, period: 0, correction: 0, docHash: EMPTY_HASH, reason: 0 })),
      signer: find(addrBytes(holder1.address)),
    };
    const dataLen = got.data >= 4 ? new DataView(raw.buffer).getUint32(got.data - 4, true) : -1;
    const o = RECORD_ACCOUNT.offsets;
    const ok = got.size === RECORD_ACCOUNT.size && got.nonce === o.nonce && got.credential === o.credential &&
      got.schema === o.schema && got.data === o.data && got.signer === o.signer && dataLen === RECORD_DATA_SIZE;
    report({ no: "5", what: "기록 계정 크기와 칸의 시작 자리, 보증금", expect: "244바이트, 5.5절의 자리, 약 0.0026 SOL", ok,
      got: `${got.size}바이트, nonce ${got.nonce}, 발급 권한 ${got.credential}, 양식 ${got.schema}, 자료 길이표시 ${got.data - 4}(값 ${dataLen}), 자료 ${got.data}, 서명자 ${got.signer}, 만료 ${got.signer + 32}, 토큰 계정 ${got.signer + 40}; 보증금 ${rent} lamports (${(rent / 1e9).toFixed(6)} SOL), 거래 수수료 ${fee} lamports`,
      chk: "CHK-T03, T04" });
  }

  // 6. 만료에 0
  try {
    const r6 = await mkRecord(holder1, 1, 0, 0);
    await send(feePayer, [r6.ix]);
    const a = await fetchAttestation(rpc, r6.attestation);
    report({ no: "6", what: "만료에 0", expect: "만들어짐", got: `만들어짐 (expiry=${a.data.expiry})`, ok: true, chk: "CHK-T05" });
  } catch (e) {
    report({ no: "6", what: "만료에 0", expect: "만들어짐", got: `거부됨 → FAR_EXPIRY를 씀: ${errText(e).slice(0, 160)}`, ok: false, chk: "CHK-T05" });
  }

  // 7. 보유자가 자기 기록을 닫음 → 거래 목록 → 같은 nonce로 다시 만듦
  if (made3) {
    const r7 = await mkRecord(holder1, 2, 0, FAR_EXPIRY);
    try {
      await send(feePayer, [r7.ix]);
      let closed = false; let closeErr = "";
      try {
        await send(feePayer, [getCloseAttestationInstruction({ payer: feePayer, authority: holder1, credential, attestation: r7.attestation })]);
        closed = !(await rpc.getAccountInfo(r7.attestation, { encoding: "base64" }).send()).value;
      } catch (e) { closeErr = errText(e); }
      const sigs = await rpc.getSignaturesForAddress(r7.attestation, { commitment: "confirmed" }).send();
      let recreated = false;
      if (closed) {
        try { await send(feePayer, [(await mkRecord(holder1, 2, 0, FAR_EXPIRY)).ix]); recreated = true; } catch { recreated = false; }
      }
      report({ no: "7", what: "보유자가 자기 기록을 닫음, 거래 목록, 같은 nonce로 다시 만듦", expect: "닫히고, 거래 목록은 남음",
        ok: closed && sigs.length >= 2 && !recreated,
        got: closed
          ? `닫힘. 닫은 뒤 거래 목록 ${sigs.length}건 남음. 같은 nonce로 다시 만들기: ${recreated ? "됨 (막지 못함 → 바로 알림)" : "안 됨"}`
          : `닫을 수 없음 (${closeErr.slice(0, 160)}) → 6.5절이 필요 없음`,
        chk: "CHK-T11" });
    } catch (e) {
      report({ no: "7", what: "닫기", expect: "닫히고 거래 목록은 남음", got: `준비 기록 실패: ${errText(e)}`, ok: false, chk: "CHK-T11" });
    }
  }

  // 8. 다른 보유자의 열쇠로 같은 자산·항목·주기 + 명령 이름 + 부분 서명
  try {
    const r8 = await mkRecord(holder2, 0, 0, FAR_EXPIRY, true);
    // 부분 서명: 보유자 서명만 넣은 거래를 먼저 만들고, 납부자 서명을 나중에 더해 보냄 (5.3절 8~9번의 흐름)
    const { value: bh } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
    const msg = pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayer(feePayer.address, m),
      (m) => setTransactionMessageLifetimeUsingBlockhash(bh, m),
      (m) => appendTransactionMessageInstructions([r8.ix], m),
    );
    const partial = await partiallySignTransactionMessageWithSigners(msg as never) as Transaction;
    const holderSigned = partial.signatures[holder2.address] != null;
    const payerEmpty = partial.signatures[feePayer.address] == null;
    if (!(holderSigned && payerEmpty)) throw new Error(`부분 서명이 기대와 다름: 보유자 ${holderSigned}, 납부자 비어 있음 ${payerEmpty}`);
    const [payerSig] = await feePayer.signTransactions([partial as Parameters<typeof feePayer.signTransactions>[0][number]]);
    const full = { ...partial, signatures: { ...partial.signatures, ...payerSig } } as Transaction;
    assertChainWriteAllowed(RPC_URL);
    await sendAndConfirm(full as Parameters<typeof sendAndConfirm>[0], { commitment: "confirmed" });
    const a = await fetchAttestation(rpc, r8.attestation);
    report({ no: "8", what: "다른 보유자 열쇠로 같은 자산·항목·주기, 서명자 목록 명령, 부분 서명",
      expect: "주소가 달라 따로 만들어짐", ok: r8.attestation !== r3.attestation && a.data.signer === holder2.address,
      got: `따로 만들어짐(주소 ${r8.attestation !== r3.attestation ? "다름" : "같음"}, signer=holder-2). ` +
        `서명자 목록 명령 = getChangeAuthorizedSignersInstruction({payer, authority, credential, signers: 새 목록 전체}) — 지금 목록 ${signersNow.length}개. ` +
        `부분 서명: 보유자 서명만 든 거래(${holderSigned && payerEmpty ? "됨" : "안 됨"})에 납부자 서명을 나중에 더해 보냄`,
      chk: "CHK-T12" });
  } catch (e) {
    report({ no: "8", what: "다른 보유자 열쇠로 기록", expect: "주소가 달라 따로 만들어짐", got: `실패: ${errText(e)}`, ok: false, chk: "CHK-T12" });
  }
  report({ no: "8-사람", what: "실제 지갑(브라우저 확장)이 납부자가 남인 거래에 자기 서명만 넣어 돌려주는가",
    expect: "됨", got: "스크립트로 확인할 수 없음. W6-1에서 실제 지갑 창으로 사람이 확인", ok: null, chk: "CHK-T02" });

  // 9. 조건으로 걸러 읽기 (위험 R3)
  try {
    const res = await rpc.getProgramAccounts(SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS, {
      encoding: "base64",
      filters: [
        { memcmp: { offset: BigInt(RECORD_ACCOUNT.offsets.credential), bytes: credential as unknown as never, encoding: "base58" } },
        { memcmp: { offset: BigInt(RECORD_ACCOUNT.offsets.data), bytes: asAddress(asset) as unknown as never, encoding: "base58" } },
      ],
    }).send();
    report({ no: "9", what: "발급 권한 + 자료 첫 32바이트로 걸러 읽기 (R3)", expect: "이 자산의 기록이 모두 읽힘",
      got: `${res.length}건 읽힘${LOCAL ? " (시험용 체인이라 개발망 접속점의 제한은 확인되지 않음)" : ""}`, ok: res.length >= 2, chk: "R3" });
  } catch (e) {
    report({ no: "9", what: "조건으로 걸러 읽기", expect: "읽힘", got: `막힘: ${errText(e)}`, ok: false, chk: "R3" });
  }

  return finish();
}

function finish() {
  console.log("\n| 순서 | 해 볼 것 | 기대 | 결과 | 판정 | 번호 |\n|---|---|---|---|---|---|");
  for (const r of rows)
    console.log(`| ${r.no} | ${r.what} | ${r.expect} | ${r.got.replace(/\|/g, "/")} | ${r.ok === null ? "사람 확인" : r.ok ? "같음" : "다름"} | ${r.chk} |`);
  const diff = rows.filter((r) => r.ok === false).length;
  console.log(`\n요약: 같음 ${rows.filter((r) => r.ok).length}, 다름 ${diff}, 사람 확인 ${rows.filter((r) => r.ok === null).length}`);
  process.exit(diff ? 1 : 0);
}

main().catch((e) => { console.error(errText(e)); process.exit(2); });
