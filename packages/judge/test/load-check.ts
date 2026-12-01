// W4-1 확인 (7번 탭 4.5절 "심어 둔 자산의 기록이 읽힘"): load.ts가 시험용 체인에서 기록을 바르게 읽는지 한 번 돌려 본다.
// 단위 시험(pnpm test)에는 넣지 않는다. 체인이 필요하기 때문이다 (6번 탭 1.4절).
//
// 실행: 저장소 맨 위에서  pnpm exec tsx packages/judge/test/load-check.ts
//
// 시험용 체인은 여러 사람이 함께 쓰므로, 공용 발급 권한(ppr-registry-v1)의 서명자 목록은 건드리지 않는다.
// 이 확인 전용 발급 권한과 양식을 따로 만들고(D-07과 같은 방식), 그 주소를 설정 대신 loadJudgeInput에 넘긴다.
// 자산·보유자는 실행할 때마다 새로 만든다.
import { generateKeyPairSigner, getAddressDecoder, getAddressEncoder, type Address, type Instruction, type KeyPairSigner } from "@solana/kit";
import {
  deriveAttestationPda, deriveCredentialPda, deriveSchemaPda, fetchCredential, fetchMaybeCredential, fetchMaybeSchema,
  getChangeAuthorizedSignersInstruction, getCloseAttestationInstruction, getCreateAttestationInstruction,
  getCreateCredentialInstruction, getCreateSchemaInstruction,
} from "sas-lib";
import {
  EMPTY_HASH, SCHEMA_NAME, assetPda, encodeRecordData, idHash, issuerPda, nameHash, recordNonce,
  registerAssetIx, registerIssuerIx, revokeIssuerIx, type ConfigAccount,
} from "@ppr/core";
import { FIELD_NAMES, LAYOUT, blockTimeOf, fund, rpc, send, setupChain } from "../../../tests/helpers";
import { judgeAsset, loadJudgeInput, readClock } from "../src/index";

const CHECK_CREDENTIAL = "ppr-w4-load-check-v1"; // 이 확인 전용. 서비스용 아님
const P = 2; // 주기 2초
const asAddress = (b: Uint8Array) => getAddressDecoder().decode(b);
const bytes = (a: Address) => Uint8Array.from(getAddressEncoder().encode(a));
const DOC1 = new Uint8Array(32).fill(0x33);
const DOC2 = new Uint8Array(32).fill(0x44);

let failures = 0;
function check(what: string, ok: boolean, got?: unknown) {
  if (!ok) failures++;
  console.log(`${ok ? "통과" : "실패"} · ${what}${got === undefined ? "" : ` → ${JSON.stringify(got)}`}`);
}

async function main() {
  const c = await setupChain();
  const admin = c.admin;
  const A = await generateKeyPairSigner(); // 보유자 갑
  const B = await generateKeyPairSigner(); // 보유자 을
  await fund(A, B);

  // 1. 확인 전용 발급 권한과 양식 세 개, 서명자 목록에 갑·을
  const [credential] = await deriveCredentialPda({ authority: admin.address, name: CHECK_CREDENTIAL });
  const ixs: Instruction[] = [];
  if (!(await fetchMaybeCredential(rpc, credential)).exists)
    ixs.push(getCreateCredentialInstruction({ payer: admin, credential, authority: admin, name: CHECK_CREDENTIAL, signers: [] }));
  const schemas: Address[] = [];
  for (const code of [1, 2, 3]) {
    const [schema] = await deriveSchemaPda({ credential, name: SCHEMA_NAME[code], version: 1 });
    schemas.push(schema);
    if (!(await fetchMaybeSchema(rpc, schema)).exists)
      ixs.push(getCreateSchemaInstruction({ payer: admin, authority: admin, credential, schema, name: SCHEMA_NAME[code],
        description: SCHEMA_NAME[code], fieldNames: FIELD_NAMES, layout: LAYOUT }));
  }
  if (ixs.length) await send(admin, ixs);
  const cur = (await fetchCredential(rpc, credential)).data.authorizedSigners;
  await send(admin, [getChangeAuthorizedSignersInstruction({ payer: admin, authority: admin, credential, signers: [...cur.slice(-8), A.address, B.address] })]);
  const config: ConfigAccount = { admin: admin.address, credential, schemas: [...schemas, ...Array(5).fill("11111111111111111111111111111111")] };

  // 2. 서명자 정보(등록부만. 공용 발급 권한의 목록은 건드리지 않음)와 자산 둘(같은 식별값, 다른 보유자 → 중복)
  for (const h of [A, B]) {
    await send(admin, [registerIssuerIx({ programId: c.program, admin, payer: admin, config: c.config,
      issuer: await issuerPda(c.program, h.address), signer: h.address, nameHash: nameHash(`모의 보유자 ${h.address.slice(0, 4)}`) })]);
  }
  const rawId = `W4-LOAD-${Math.random().toString(36).slice(2, 10)}`;
  const id = idHash(1, rawId);
  const assetA = await assetPda(c.program, A.address, id);
  const assetB = await assetPda(c.program, B.address, id);
  await send(admin, [registerAssetIx({ programId: c.program, holder: A, payer: admin, asset: assetA, assetType: 1, idHash: id, items: [{ code: 1, periodSec: P }] })]);
  await send(admin, [registerAssetIx({ programId: c.program, holder: B, payer: admin, asset: assetB, assetType: 1, idHash: id, items: [{ code: 1, periodSec: P }] })]);

  // 3. 기록
  const mk = async (signer: KeyPairSigner, item: number, period: number, correction: number, doc: Uint8Array, reason = 0) => {
    const nonce = recordNonce(bytes(assetA), item, 0, period, correction, bytes(signer.address));
    const [attestation] = await deriveAttestationPda({ credential, schema: schemas[item - 1], nonce: asAddress(nonce) });
    const data = encodeRecordData({ asset: bytes(assetA), version: 0, period, correction, docHash: doc, reason });
    const sig = await send(admin, [getCreateAttestationInstruction({ payer: admin, authority: signer, credential, schema: schemas[item - 1],
      attestation, nonce: asAddress(nonce), data, expiry: 0 })]);
    return { attestation, sig };
  };
  const close = (signer: KeyPairSigner, attestation: Address) =>
    send(admin, [getCloseAttestationInstruction({ payer: admin, authority: signer, credential, attestation })]);

  const r0 = await mk(A, 1, 0, 0, DOC1);
  const r0c = await mk(A, 1, 0, 1, DOC2, 2); // 정정
  const r1 = await mk(A, 1, 1, 0, DOC1);
  await close(A, r1.attestation); // 닫힌 기록 (주기 1은 비게 됨)
  const r2 = await mk(A, 1, 2, 0, DOC1);
  await close(A, r2.attestation);
  const r2again = await mk(A, 1, 2, 0, DOC2); // 닫은 뒤 같은 고유 번호로 다시 올림
  const rB = await mk(B, 1, 3, 0, DOC1); // 보유자가 아닌 사람 (RULE-04)
  const rPay = await mk(A, 2, 0, 0, EMPTY_HASH); // 약속하지 않은 항목 (RULE-03)
  const rFuture = await mk(A, 1, 100000, 0, DOC1); // 아직 끝나지 않은 주기

  // 4. 갑을 열쇠 유출(2)로 해지 (등록부만)
  await send(admin, [revokeIssuerIx({ programId: c.program, admin, config: c.config, issuer: await issuerPda(c.program, A.address), reason: 2 })]);

  // 5. 주기 0~3이 끝날 때까지 기다림 (체인 시계 기준)
  for (;;) {
    const input0 = await loadJudgeInput(rpc, { programId: c.program, asset: assetA, config, closed: false });
    if (input0.now >= input0.asset.registeredAt + 5 * P) break;
    await new Promise((r) => setTimeout(r, 1000));
  }

  // 6. 읽기
  const input = await loadJudgeInput(rpc, { programId: c.program, asset: assetA, config });
  const byAddr = new Map(input.records.map((r) => [r.address, r]));
  check("기록 6건이 읽힘 (닫힌 1건은 계정이 없어 빠짐)", input.records.length === 6, input.records.length);
  check("읽은 기록 주소가 올린 것과 같음",
    [r0, r0c, r2again, rB, rPay, rFuture].every((x) => byAddr.has(x.attestation)) && !byAddr.has(r1.attestation));
  const g0 = byAddr.get(r0c.attestation)!;
  check("자료 해석: 정정 기록의 항목·판·주기·순번·사유·원본 해시·서명자",
    g0.item === 1 && g0.version === 0 && g0.period === 0 && g0.correction === 1 && g0.reason === 2 &&
    g0.docHash.every((b) => b === 0x44) && g0.signer === A.address && g0.schema === schemas[0]);
  check("입금 기록의 항목 코드가 양식 자리로 2", byAddr.get(rPay.attestation)!.item === 2);
  check("을의 기록 서명자가 을", byAddr.get(rB.attestation)!.signer === B.address);
  check("기록이 올라간 시각 = 만든 거래의 블록 시각", byAddr.get(r0.attestation)!.createdAt === (await blockTimeOf(r0.sig)));
  check("닫고 다시 올린 기록의 시각 = 다시 만든 거래의 블록 시각",
    byAddr.get(r2again.attestation)!.createdAt === (await blockTimeOf(r2again.sig)), byAddr.get(r2again.attestation)!.createdAt);
  const h2 = input.history.find((h) => h.address === r2again.attestation)!;
  check("다시 올린 기록의 이력: 만들기, 닫기, 만들기", h2.events.map((e) => e.kind).join(",") === "create,close,create", h2.events.map((e) => e.kind));
  const h1 = input.history.find((h) => h.address === r1.attestation);
  check("비어 있는 주기 1의 계산한 주소에서 만들기·닫기 이력을 찾음", h1?.events.map((e) => e.kind).join(",") === "create,close", h1?.events.map((e) => e.kind));
  check("자산: 보유자·종류·약속", input.asset.holder === A.address && input.asset.assetType === 1 && input.asset.versions.length === 1 && input.asset.versions[0].items[0].periodSec === P);
  check("서명자 정보: 갑은 해지(사유 2), 을은 해지 안 됨",
    input.issuers.get(A.address)!.revokeReason === 2 && input.issuers.get(A.address)!.revokedAt > 0 && input.issuers.get(B.address)!.revokedAt === 0);
  check("같은 식별값의 자산 둘(자기 자신 포함)", input.duplicates.length === 2 && input.duplicates.some((d) => d.asset === assetB), input.duplicates.map((d) => d.asset));
  const clock = await readClock(rpc);
  check("계산 시점: 블록 번호와 시각", input.slot > 0 && input.now <= clock.now && input.now > 1_700_000_000, { slot: input.slot, now: input.now });

  // 7. 판정
  const out = judgeAsset(input);
  check("규칙 밖 2건 (RULE-03 입금, RULE-04 을)", out.outOfRule === 2 &&
    out.outOfRuleRecords.some((r) => r.record === rPay.attestation && r.rule === "RULE-03") &&
    out.outOfRuleRecords.some((r) => r.record === rB.attestation && r.rule === "RULE-04"), out.outOfRuleRecords.map((r) => r.rule));
  check("기록 수 2 (주기 0, 2)", out.items[0].records === 2, out.items[0]);
  const p = (k: number) => out.periods.find((x) => x.index === k)!;
  check("주기 0: 정정 기록의 값, corrected, 해지·유출", p(0).record === r0c.attestation && p(0).corrected && p(0).flags.join() === "revokedSigner,leakDispute", p(0));
  check("주기 1: 기록 없음 + closed", p(1).record === null && p(1).flags.join() === "closed", p(1));
  check("주기 2: 다시 올린 기록 + 해지·유출·closed", p(2).record === r2again.attestation && p(2).flags.join() === "revokedSigner,leakDispute,closed", p(2));
  check("주기 3: 을의 기록은 세지 않음", p(3).record === null && p(3).flags.length === 0, p(3));
  check("중복 표시: 을의 자산", out.duplicates.length === 1 && out.duplicates[0].asset === assetB, out.duplicates);
  check("같은 입력 두 번 → 같은 글자", JSON.stringify(judgeAsset(input)) === JSON.stringify(out));

  console.log(JSON.stringify({ ...out, periods: out.periods.slice(0, 5), periodsTotal: out.periods.length }, null, 2));
  console.log(`\n요약: 실패 ${failures}`);
  process.exit(failures ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(2); });
