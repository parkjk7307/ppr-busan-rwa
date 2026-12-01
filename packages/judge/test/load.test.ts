// load.ts의 닫힌 기록 찾기(7-1번 탭 6.5절, D-11)를 체인 없이 확인한다.
// 체인 대신 load.ts가 부르는 조회만 흉내 내는 가짜 RPC를 넣는다(apps/relay/test/util.ts의 가짜 읽기와 같은 생각).
// 계정의 바이트는 core의 해석 함수(decodeAsset, decodeRecordData)와 constants.ts의 칸 자리에 맞춰 직접 만든다.
import { describe, expect, it } from "vitest";
import { getAddressDecoder, getAddressEncoder, getBase58Decoder, type Address } from "@solana/kit";
import {
  CLOSE_ATTESTATION_DISCRIMINATOR, CREATE_ATTESTATION_DISCRIMINATOR, SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS, deriveAttestationPda,
} from "sas-lib";
import {
  ASSET_SIZE, RECORD_ACCOUNT, RECORD_DATA_SIZE, accountDisc, assetPda, encodeRecordData, recordNonce, type ConfigAccount,
} from "@ppr/core";
import { judgeAsset, loadJudgeInput, type JudgeRpc } from "../src/index";

const addrDec = getAddressDecoder();
const addrEnc = getAddressEncoder();
const b58 = getBase58Decoder();
const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const fakeAddr = (n: number) => addrDec.decode(new Uint8Array(32).fill(n));
const bytesOf = (a: Address) => Uint8Array.from(addrEnc.encode(a));

const PROGRAM = fakeAddr(1);
const HOLDER = fakeAddr(2);
const CREDENTIAL = fakeAddr(3);
const SCHEMA_OP = fakeAddr(4);
const EMPTY = "11111111111111111111111111111111" as Address;
const config: ConfigAccount = { admin: fakeAddr(5), credential: CREDENTIAL, schemas: [SCHEMA_OP, ...Array(7).fill(EMPTY)] };
const ID_HASH = new Uint8Array(32).fill(0x0a);
const T = 1_764_547_200;
const P = 60;
const NOW = T + 10 * P + 30; // 끝난 주기 10개

/** 자산 계정 226바이트 (7-1번 탭 4.1절의 순서, core decodeAsset과 같은 자리) */
function assetBytes(): Uint8Array {
  const b = new Uint8Array(ASSET_SIZE);
  const v = new DataView(b.buffer);
  b.set(accountDisc("Asset"), 0);
  b.set(bytesOf(HOLDER), 8);
  v.setUint8(40, 1);
  b.set(ID_HASH, 41);
  v.setBigInt64(73, BigInt(T), true);
  v.setUint8(81, 1); // 판 수
  v.setBigInt64(82, BigInt(T), true); // 0판 시작
  v.setBigInt64(90, 0n, true); // 0판 끝 (지금 판)
  v.setUint8(98, 1); // 항목 코드
  v.setUint32(99, P, true); // 주기
  return b;
}

/** 기록 계정 244바이트 (constants.ts RECORD_ACCOUNT의 칸 자리) */
function recordBytes(asset: Address, period: number, correction: number): Uint8Array {
  const o = RECORD_ACCOUNT.offsets;
  const b = new Uint8Array(RECORD_ACCOUNT.size);
  const v = new DataView(b.buffer);
  b.set(bytesOf(CREDENTIAL), o.credential);
  b.set(bytesOf(SCHEMA_OP), o.schema);
  v.setUint32(o.dataLength, RECORD_DATA_SIZE, true);
  b.set(encodeRecordData({ asset: bytesOf(asset), version: 0, period, correction, docHash: new Uint8Array(32).fill(0x33), reason: correction ? 2 : 0 }), o.data);
  b.set(bytesOf(HOLDER), o.signer);
  return b;
}

async function recordAddress(asset: Address, period: number, correction: number): Promise<Address> {
  const nonce = recordNonce(bytesOf(asset), 1, 0, period, correction, bytesOf(HOLDER));
  const [a] = await deriveAttestationPda({ credential: CREDENTIAL, schema: SCHEMA_OP, nonce: addrDec.decode(nonce) });
  return a;
}

type Ev = { kind: "create" | "close"; at: number };

/** load.ts가 부르는 조회만 흉내 내는 가짜 RPC. 이력을 조회한 주소를 순서대로 모음 */
function fakeRpc(asset: Address, accounts: { address: Address; data: Uint8Array }[], txs: Map<Address, Ev[]>) {
  const asked: Address[] = [];
  const byTx = new Map<string, { address: Address; ev: Ev }>();
  const reply = <T>(x: T) => ({ send: async () => x });
  const rpc = {
    getSlot: () => reply(77n),
    getBlockTime: () => reply(BigInt(NOW)),
    getAccountInfo: (a: Address) => reply({ value: a === asset ? { data: [b64(assetBytes()), "base64"] } : null }),
    getProgramAccounts: (program: Address) => reply(program === SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS
      ? accounts.map((r) => ({ pubkey: r.address, account: { data: [b64(r.data), "base64"] } }))
      : [{ pubkey: asset, account: { data: [b64(assetBytes()), "base64"] } }]),
    getMultipleAccounts: (as: Address[]) => reply({ value: as.map(() => null) }),
    getSignaturesForAddress: (a: Address) => {
      asked.push(a);
      const evs = txs.get(a) ?? [];
      const sigs = evs.map((ev, i) => { const signature = `${a.slice(0, 8)}-${i}`; byTx.set(signature, { address: a, ev }); return { signature, blockTime: BigInt(ev.at), err: null }; });
      return reply(sigs.reverse()); // 새것부터
    },
    getTransaction: (sig: string) => {
      const { address, ev } = byTx.get(sig)!;
      const accountsOf = ev.kind === "create" ? [HOLDER, HOLDER, CREDENTIAL, SCHEMA_OP, address] : [HOLDER, HOLDER, CREDENTIAL, address];
      const d = ev.kind === "create" ? CREATE_ATTESTATION_DISCRIMINATOR : CLOSE_ATTESTATION_DISCRIMINATOR;
      return reply({
        transaction: { message: { instructions: [{ programId: SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS, accounts: accountsOf, data: b58.decode(Uint8Array.of(d, 0)) }] } },
        meta: { innerInstructions: [] },
      });
    },
  };
  return { rpc: rpc as unknown as JudgeRpc, asked };
}

/**
 * 주기 0: 원래 기록만 있음. 주기 1: 원래 기록(순번 0)을 닫고 정정(순번 1)만 남김.
 * 주기 2: 원래 기록을 닫아 비어 있음. 주기 3~9: 기록 없음.
 */
async function scene() {
  const asset = await assetPda(PROGRAM, HOLDER, ID_HASH);
  const r0 = await recordAddress(asset, 0, 0);
  const r1orig = await recordAddress(asset, 1, 0);
  const r1fix = await recordAddress(asset, 1, 1);
  const r2 = await recordAddress(asset, 2, 0);
  const accounts = [{ address: r0, data: recordBytes(asset, 0, 0) }, { address: r1fix, data: recordBytes(asset, 1, 1) }];
  const txs = new Map<Address, Ev[]>([
    [r0, [{ kind: "create", at: T + P + 5 }]],
    [r1orig, [{ kind: "create", at: T + 2 * P + 5 }, { kind: "close", at: T + 3 * P }]],
    [r1fix, [{ kind: "create", at: T + 3 * P + 1 }]],
    [r2, [{ kind: "create", at: T + 3 * P + 5 }, { kind: "close", at: T + 4 * P }]],
  ]);
  return { asset, r0, r1orig, r1fix, r2, ...fakeRpc(asset, accounts, txs) };
}

describe("load.ts 닫힌 기록 찾기 (7-1번 탭 6.5절, D-11)", () => {
  it("원래 기록만 닫고 정정을 남긴 주기: 순번 0 주소의 이력을 읽어 closed를 붙임", async () => {
    const s = await scene();
    const input = await loadJudgeInput(s.rpc, { programId: PROGRAM, asset: s.asset, config });
    expect(input.history.find((h) => h.address === s.r1orig)).toMatchObject({ period: 1, correction: 0, events: [{ kind: "create" }, { kind: "close" }] });
    const out = judgeAsset(input);
    expect(out.periods[1]).toMatchObject({ record: s.r1fix, corrected: true, flags: ["closed"] });
    expect(out.periods[2]).toMatchObject({ record: null, flags: ["closed"] }); // 기존: 기록이 없는 주기의 닫힘
    expect(out.periods[0].flags).toEqual([]);
    expect(out.items[0]).toMatchObject({ due: 10, records: 2 });
  });

  it("조회는 기존(기록 주소 + 기록이 없는 끝난 주기마다 하나)에 남은 정정보다 작은 순번만큼만 더함", async () => {
    const s = await scene();
    await loadJudgeInput(s.rpc, { programId: PROGRAM, asset: s.asset, config });
    // 기록 주소 2 + 기록이 없는 끝난 주기 8(2~9) + 주기 1의 순번 0 하나
    expect(s.asked.length).toBe(2 + 8 + 1);
    expect(new Set(s.asked).size).toBe(s.asked.length);
    expect(s.asked).toContain(s.r1orig);
  });

  it("closed: false(목록 화면)는 지금처럼 지금 있는 기록의 이력만 읽음", async () => {
    const s = await scene();
    const input = await loadJudgeInput(s.rpc, { programId: PROGRAM, asset: s.asset, config, closed: false });
    expect([...s.asked].sort()).toEqual([s.r0, s.r1fix].sort());
    expect(judgeAsset(input).periods.every((p) => p.flags.length === 0)).toBe(true);
  });
});
