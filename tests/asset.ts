// 7-1번 탭 11절: TC-AST-01, 02, 03 (TC-AST-03은 W9-1에서 더함). W1-4: change_commitment가 호출됨
import { describe, expect, it } from "vitest";
import {
  ASSET_SIZE, EMPTY_HASH, assetPda, changeCommitmentIx, decodeAsset, decodeIssuer, encodeRecordData, idHash, issuerPda, recordNonce,
  registerAssetIx, toHex, type Item,
} from "@ppr/core";
import { SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS, deriveAttestationPda, fetchCredential, getCreateAttestationInstruction } from "sas-lib";
import { getAddressDecoder, getAddressEncoder, type Address, type KeyPairSigner } from "@solana/kit";
// @ppr/judge는 저장소 맨 위 package.json의 의존성에 없어 경로로 부른다 (tests/record.ts와 같음)
import { judgeAsset, loadJudgeInput } from "../packages/judge/src/index";
import { accountBytes, anchorCode, blockTimeOf, failureOf, fund, key, newHolder, rpc, send, setupChain, type Chain } from "./helpers";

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
    const { asset } = await register(c, h, raw, [{ code: 1, periodSec: 60 }]);
    const before = Buffer.from((await accountBytes(asset))!);
    // 거부의 이유가 "같은 주소의 계정이 이미 있음"인지 확인한다 (아무 오류나 통과시키지 않음).
    // 자산 주소는 (보유자, 식별값 해시)로 정해지고, 계정 만들기(init)는 시스템 프로그램의 AccountAlreadyInUse(오류 번호 0)로 거부된다
    for (const again of [raw, raw.toLowerCase().replace(/-/g, " ")]) {
      expect(await assetPda(c.program, h.address, idHash(1, again))).toBe(asset); // 표기를 바꿔도 같은 주소
      const f = await failureOf(register(c, h, again, [{ code: 1, periodSec: 60 }]));
      expect(f, `두 번째 등록(${again})이 거부되지 않음`).toBeDefined();
      expect(f!.code, f!.text.slice(0, 600)).toBe(0);
      expect(f!.text).toMatch(new RegExp(`account Address \\{ address: ${asset}, base: None \\} already in use`));
    }
    expect(Buffer.from((await accountBytes(asset))!).equals(before)).toBe(true); // 첫 등록은 그대로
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

// ───────── TC-AST-03 (W9-1) ─────────
// 6번 탭 TC-AST-03: "주기 60초로 3주기를 보낸 뒤 120초로 변경 → 앞의 3주기 기록은 그대로. 바꾼 뒤에는 주기를 0번부터 다시 셈.
// 바꾸기 전과 후의 주기가 둘 다 보임". 체인 시험의 주기는 5초(6번 탭 3.1절)라 60초 → 5초, 120초 → 10초로 줄여 같은 비율로 돌린다.
// 보유자는 seed가 등록한 holder-3을 쓴다. 새 보유자를 등록하면 서명자 목록이 늘어나므로 등록하지 않는다(DECISIONS.md D-35).
// holder-3은 잔액이 없어도 되고, 수수료와 계정 비용은 fee-payer가 낸다.
const P0 = 5;
const P1 = 10;
const ab = (a: Address) => Uint8Array.from(getAddressEncoder().encode(a));

/** 서명자 목록에 있고 해지되지 않은 시험용 보유자. 아니면 시험의 전제가 깨진 것이라 멈춤 (등록하지 않음) */
async function listedHolder(c: Chain, name: "holder-3"): Promise<KeyPairSigner> {
  const h = await key(name);
  const listed = (await fetchCredential(rpc, c.credential)).data.authorizedSigners.includes(h.address);
  const raw = await accountBytes(await issuerPda(c.program, h.address));
  if (!listed || raw === null || decodeIssuer(raw).revokedAt !== 0)
    throw new Error(`${name}이 서명자 목록에 없거나 해지됨. pnpm seed로 등록한 뒤 다시 돌리세요 (시험의 전제)`);
  return h;
}

/** 체인 시계(블록 시각)가 t를 넘을 때까지 기다림 */
async function waitBlockTime(t: number) {
  for (let i = 0; i < 160; i++) {
    const slot = await rpc.getSlot({ commitment: "confirmed" }).send();
    const bt = await rpc.getBlockTime(slot).send();
    if (bt !== null && Number(bt) > t) return;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`블록 시각이 ${t}를 넘지 않음`);
}

/** 항목 1(가동)의 기록을 올림. 원본 없음, 정정 순번 0 */
async function putRecord(c: Chain, h: KeyPairSigner, asset: Address, version: number, period: number): Promise<Address> {
  const nonce = recordNonce(ab(asset), 1, version, period, 0, ab(h.address));
  const [attestation] = await deriveAttestationPda({ credential: c.credential, schema: c.schemas[0], nonce: getAddressDecoder().decode(nonce) });
  const data = encodeRecordData({ asset: ab(asset), version, period, correction: 0, docHash: EMPTY_HASH, reason: 0 });
  await send(c.feePayer, [getCreateAttestationInstruction({
    payer: c.feePayer, authority: h, credential: c.credential, schema: c.schemas[0], attestation,
    nonce: getAddressDecoder().decode(nonce), data, expiry: 0,
  }) as never]);
  return attestation;
}

describe("2.2 자산: 약속 변경 (W9-1)", () => {
  it("TC-AST-03 약속 변경이 과거를 바꾸지 않음: 앞의 3주기 기록은 그대로, 바꾼 뒤에는 0번부터 다시 셈, 바꾸기 전과 후의 주기가 둘 다 보임", async () => {
    const c = await setupChain();
    const h = await listedHolder(c, "holder-3");
    const { asset } = await register(c, h, `AST03-${Date.now()}-${Math.random()}`, [{ code: 1, periodSec: P0 }]);
    const reg = decodeAsset((await accountBytes(asset))!).registeredAt;

    // 3주기를 보냄: 0~2번 주기의 기록을 올림
    await waitBlockTime(reg + 3 * P0);
    const before: Address[] = [];
    for (const k of [0, 1, 2]) before.push(await putRecord(c, h, asset, 0, k));
    const snapshot = await Promise.all(before.map(async (a) => Buffer.from((await accountBytes(a))!)));

    // 주기를 두 배로 바꿈 (60초 → 120초에 해당)
    const sig = await send(c.feePayer, [changeCommitmentIx({ programId: c.program, holder: h, asset, items: [{ code: 1, periodSec: P1 }] })]);
    const t = await blockTimeOf(sig);
    const a = decodeAsset((await accountBytes(asset))!);
    expect(a.versionCount).toBe(2);
    expect(a.versions[0]).toEqual({ startsAt: reg, endsAt: t, items: [{ code: 1, periodSec: P0 }] }); // 옛 판의 내용은 그대로, 끝 시각만
    expect(a.versions[1]).toEqual({ startsAt: t, endsAt: 0, items: [{ code: 1, periodSec: P1 }] });

    // 바꾼 뒤 첫 주기(새 판의 0번)가 끝나면 기록을 올림
    await waitBlockTime(t + P1);
    const after0 = await putRecord(c, h, asset, 1, 0);

    // 앞의 3주기 기록은 바이트 하나 바뀌지 않음
    for (let i = 0; i < 3; i++) expect(Buffer.from((await accountBytes(before[i]))!).equals(snapshot[i])).toBe(true);

    // 판정: 바꾸기 전(판 0)과 바꾼 뒤(판 1)의 주기가 둘 다 periods에 보이고, 판 1은 0번부터 셈
    const input = await loadJudgeInput(rpc as never, { programId: c.program, asset, closed: false });
    const j = judgeAsset(input);
    const v0 = j.periods.filter((p) => p.version === 0);
    const v1 = j.periods.filter((p) => p.version === 1);
    const v0Ended = Math.floor((t - reg) / P0); // 옛 판의 끝 시각에 걸친 주기는 세지 않음 (5번 탭 3.4절)
    expect(v0.length).toBe(v0Ended);
    expect(v0.slice(0, 3).map((p) => [p.index, p.record])).toEqual([[0, before[0]], [1, before[1]], [2, before[2]]]);
    expect(v0.every((p) => p.endsAt <= t)).toBe(true);
    expect(v1.length).toBeGreaterThanOrEqual(1);
    expect(v1[0].index).toBe(0);
    expect(v1[0].endsAt).toBe(t + P1);
    expect(v1[0].record).toBe(after0);
    expect(v1.map((p) => p.index)).toEqual(v1.map((_, i) => i));
    // 요약: 지금 약속의 주기는 10초, 끝난 주기 수는 두 판을 더한 값, 기록 수는 4
    expect(j.items).toHaveLength(1);
    expect(j.items[0].periodSec).toBe(P1);
    expect(j.items[0].due).toBe(v0.length + v1.length);
    expect(j.items[0].records).toBe(4);
    expect(j.outOfRule).toBe(0);
  });
});
