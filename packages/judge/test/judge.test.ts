// 7-1번 탭 11절: TC-JDG-01, 02, 09, 10(같은 입력으로 두 번), TC-AST-03의 주기 세기 부분, TC-REC-06의 정정 값 부분.
// 더해서 DECISIONS.md D-02(유출 분쟁 표시), D-11(닫힌 기록·닫고 다시 올린 기록 표시)를 확인한다.
// 6번 탭 2.4절의 약속대로 주기 60초, 등록 시각 T로 놓고 입력을 직접 만든다. 0번 주기는 T+60에 끝난다.
import { describe, expect, it } from "vitest";
import { EMPTY_HASH, ITEM, REVOKE_REASON } from "@ppr/core";
import { judgeAsset, closedProbes } from "../src/index";
import type { JudgeInput, RecordRow, RecordHistory, IssuerInfo } from "../src/types";

const T = 1_764_547_200;
const P = 60;
const ASSET = "Asset1111111111111111111111111111111111111";
const HOLDER_A = "HolderA111111111111111111111111111111111111"; // 보유자 갑
const HOLDER_B = "HolderB111111111111111111111111111111111111"; // 보유자 을
const SCHEMA = { 1: "SchemaOp", 2: "SchemaPay", 3: "SchemaVer" } as Record<number, string>;
const DOC1 = new Uint8Array(32).fill(0x33);
const DOC2 = new Uint8Array(32).fill(0x44);

let seq = 0;
/** 기록 한 줄. 기본은 보유자 갑, 가동 항목, 판 0, 정정 0, 원본 있음, 주기가 끝난 직후에 올림 */
function rec(p: Partial<RecordRow> & { period: number }): RecordRow {
  const item = p.item ?? ITEM.OPERATION;
  const version = p.version ?? 0;
  return {
    address: p.address ?? `Rec${String(++seq).padStart(4, "0")}`,
    signer: p.signer ?? HOLDER_A,
    schema: p.schema ?? SCHEMA[item] ?? "SchemaUnknown",
    createdAt: p.createdAt ?? T + (p.period + 1) * P + 5,
    item,
    version,
    period: p.period,
    correction: p.correction ?? 0,
    docHash: p.docHash ?? DOC1,
    reason: p.reason ?? 0,
  };
}

/** 가동만 약속한 자산(판 하나, 주기 60초). now는 T+600+30 → 끝난 주기 10개 */
function baseInput(over: Partial<JudgeInput> = {}): JudgeInput {
  return {
    asset: {
      address: ASSET,
      holder: HOLDER_A,
      assetType: 1,
      idHash: new Uint8Array(32).fill(0x0a),
      registeredAt: T,
      versions: [{ startsAt: T, endsAt: 0, items: [{ code: ITEM.OPERATION, periodSec: P }] }],
    },
    records: [],
    issuers: new Map<string, IssuerInfo>([[HOLDER_A, { revokedAt: 0, revokeReason: 0 }]]),
    duplicates: [],
    history: [],
    now: T + 10 * P + 30,
    slot: 412_345_678,
    ...over,
  };
}

describe("TC-JDG-01 등록할 때 정하지 않은 항목의 기록 (RULE-03)", () => {
  it("가동만 약속한 자산에 입금 기록 → 규칙 밖으로 표시되고 기록 수에서 빠짐", () => {
    const pay = rec({ period: 0, item: ITEM.PAYMENT });
    const out = judgeAsset(baseInput({ records: [pay] }));
    expect(out.outOfRule).toBe(1);
    expect(out.outOfRuleRecords).toEqual([
      { record: pay.address, item: 2, version: 0, index: 0, signer: HOLDER_A, createdAt: pay.createdAt, rule: "RULE-03" },
    ]);
    expect(out.items.map((i) => i.item)).toEqual([1]); // 입금 항목의 줄은 생기지 않음
    expect(out.items[0].records).toBe(0);
    expect(out.periods.every((p) => p.record === null)).toBe(true);
  });

  it("정해지지 않은 약속 판을 가리키는 기록도 규칙 밖 RULE-03 (7-1번 탭 13.1절 S-07)", () => {
    const r = rec({ period: 0, version: 1 });
    const out = judgeAsset(baseInput({ records: [r] }));
    expect(out.outOfRuleRecords.map((x) => x.rule)).toEqual(["RULE-03"]);
    expect(out.items[0].records).toBe(0);
  });
});

describe("TC-JDG-02 자산 주인이 아닌 사람이 올린 기록 (RULE-04)", () => {
  it("을의 기록은 규칙 밖, 갑이 같은 주기에 올린 기록은 정상으로 세어짐", () => {
    const byB = rec({ period: 3, signer: HOLDER_B, createdAt: T + 4 * P + 1 });
    const byA = rec({ period: 3, createdAt: T + 4 * P + 9 });
    const out = judgeAsset(baseInput({ records: [byB, byA] }));
    expect(out.outOfRule).toBe(1);
    expect(out.outOfRuleRecords[0]).toMatchObject({ record: byB.address, signer: HOLDER_B, rule: "RULE-04" });
    expect(out.items[0].records).toBe(1);
    const row = out.periods.find((p) => p.index === 3)!;
    expect(row).toMatchObject({ record: byA.address, signer: HOLDER_A, createdAt: byA.createdAt, corrected: false });
  });
});

describe("TC-JDG-09 요약의 수가 맞음", () => {
  it("끝난 주기 10, 유효 7, 규칙 밖 1, 끝나지 않은 주기의 기록 1 → 약속 주기 수 10, 기록 수 7, 규칙 밖 1", () => {
    const valid = [0, 1, 2, 4, 5, 7, 9].map((k) => rec({ period: k }));
    const outside = rec({ period: 3, signer: HOLDER_B });
    const future = rec({ period: 10, createdAt: T + 10 * P + 20 }); // 10번 주기는 T+660에 끝남. now는 T+630
    const input = baseInput({ records: [...valid, outside, future] });
    const out = judgeAsset(input);
    expect(out.items).toEqual([
      { item: 1, periodSec: 60, due: 10, records: 7, lastRecordAt: valid[6].createdAt },
    ]);
    expect(out.outOfRule).toBe(1);
    // periods는 끝난 주기마다 한 줄(10줄), 오래된 것부터. 끝나지 않은 주기는 넣지 않음
    expect(out.periods.map((p) => p.index)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(out.periods.map((p) => p.endsAt)).toEqual(Array.from({ length: 10 }, (_, k) => T + (k + 1) * P));
    expect(out.periods.filter((p) => p.record !== null).length).toBe(7);
    // 기록이 없는 주기: record, createdAt, signer가 null, hasDoc과 corrected는 false (5번 탭 3.4절)
    expect(out.periods[3]).toEqual({
      item: 1, version: 0, index: 3, endsAt: T + 4 * P,
      record: null, createdAt: null, signer: null, hasDoc: false, corrected: false, flags: [],
    });
    // 끝나지 않은 주기의 기록은 그 주기가 끝난 뒤부터 셈
    const later = judgeAsset({ ...input, now: T + 11 * P });
    expect(later.items[0]).toMatchObject({ due: 11, records: 8 });
  });

  it("출력의 칸 이름과 순서가 5번 탭 3.4절과 같음 (unknownValue 없음, 점검 보고서 B-5)", () => {
    const out = judgeAsset(baseInput({ records: [rec({ period: 0 })], duplicates: [{ asset: "Other", registeredAt: T - 100 }] }));
    expect(Object.keys(out)).toEqual([
      "asset", "assetType", "registeredAt", "computedAt", "slot", "duplicates", "items", "outOfRule", "outOfRuleRecords", "periods",
    ]);
    expect(Object.keys(out.duplicates[0])).toEqual(["asset", "registeredAt"]);
    expect(Object.keys(out.items[0])).toEqual(["item", "periodSec", "due", "records", "lastRecordAt"]);
    expect(Object.keys(out.periods[0])).toEqual([
      "item", "version", "index", "endsAt", "record", "createdAt", "signer", "hasDoc", "corrected", "flags",
    ]);
    expect(out).toMatchObject({ asset: ASSET, assetType: 1, registeredAt: T, computedAt: T + 630, slot: 412_345_678 });
    expect(JSON.stringify(out)).not.toContain("unknownValue");
  });

  it("현재 시각(블록 시각)보다 뒤에 올라온 기록은 빼고 계산 (5번 탭 3.4절)", () => {
    const late = rec({ period: 2, createdAt: T + 10 * P + 31 });
    const out = judgeAsset(baseInput({ records: [late, rec({ period: 2, signer: HOLDER_B, createdAt: T + 10 * P + 40 })] }));
    expect(out.items[0].records).toBe(0);
    expect(out.outOfRule).toBe(0);
  });
});

describe("TC-JDG-10 같은 입력이면 글자 단위로 같은 결과", () => {
  it("같은 입력으로 두 번 계산하면 JSON 글자가 같음", () => {
    const input = baseInput({
      records: [rec({ period: 0 }), rec({ period: 1, signer: HOLDER_B }), rec({ period: 2, correction: 1, docHash: DOC2, reason: 2 })],
      duplicates: [{ asset: "DupB", registeredAt: T + 10 }, { asset: "DupA", registeredAt: T + 10 }],
    });
    expect(JSON.stringify(judgeAsset(input))).toBe(JSON.stringify(judgeAsset(input)));
  });

  it("체인에서 읽은 순서(기록, 서명자 정보, 중복 목록)가 달라도 결과가 같음", () => {
    const records = [rec({ period: 0 }), rec({ period: 1, signer: HOLDER_B }), rec({ period: 1 }), rec({ period: 5, correction: 1 })];
    const dups = [{ asset: "DupB", registeredAt: T + 10 }, { asset: "DupA", registeredAt: T + 10 }, { asset: "DupC", registeredAt: T - 5 }];
    const issuers = new Map<string, IssuerInfo>([[HOLDER_B, { revokedAt: 0, revokeReason: 0 }], [HOLDER_A, { revokedAt: 0, revokeReason: 0 }]]);
    const a = judgeAsset(baseInput({ records, duplicates: dups }));
    const b = judgeAsset(baseInput({ records: [...records].reverse(), duplicates: [...dups].reverse(), issuers }));
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(a.duplicates.map((d) => d.asset)).toEqual(["DupC", "DupA", "DupB"]);
  });

  it("숫자는 정수로만 나감", () => {
    const out = judgeAsset(baseInput({ records: [rec({ period: 0 })] }));
    const nums: number[] = [];
    JSON.stringify(out, (_k, v) => { if (typeof v === "number") nums.push(v); return v; });
    expect(nums.every(Number.isInteger)).toBe(true);
  });
});

describe("TC-AST-03 약속 변경이 과거를 바꾸지 않음 (주기 세기 부분)", () => {
  // 60초 주기로 3주기를 보낸 뒤(T+190, 3번 주기에 걸친 채) 120초로 바꿈. now는 바꾼 뒤 250초 → 새 판의 끝난 주기 2개
  const CHANGE = T + 190;
  const input = () => baseInput({
    asset: {
      address: ASSET, holder: HOLDER_A, assetType: 1, idHash: new Uint8Array(32), registeredAt: T,
      versions: [
        { startsAt: T, endsAt: CHANGE, items: [{ code: ITEM.OPERATION, periodSec: 60 }] },
        { startsAt: CHANGE, endsAt: 0, items: [{ code: ITEM.OPERATION, periodSec: 120 }] },
      ],
    },
    records: [
      rec({ period: 0 }), rec({ period: 1 }), rec({ period: 2 }),
      rec({ version: 1, period: 0, createdAt: CHANGE + 125 }),
    ],
    now: CHANGE + 250,
  });

  it("판마다 끝난 주기만 세어 더함. 바꾼 뒤에는 0번부터 다시 셈. 두 판의 주기가 둘 다 보임", () => {
    const out = judgeAsset(input());
    expect(out.items).toEqual([{ item: 1, periodSec: 120, due: 3 + 2, records: 4, lastRecordAt: CHANGE + 125 }]);
    expect(out.periods.map((p) => [p.version, p.index, p.endsAt])).toEqual([
      [0, 0, T + 60], [0, 1, T + 120], [0, 2, T + 180],
      [1, 0, CHANGE + 120], [1, 1, CHANGE + 240],
    ]);
    expect(out.periods.map((p) => p.record !== null)).toEqual([true, true, true, true, false]);
  });

  it("앞 판의 기록은 바꾼 뒤에도 그대로 (바꾸기 전 시각으로 계산한 결과와 같은 줄)", () => {
    const base = input(); // 기록 주소가 같아야 하므로 입력을 한 번만 만듦
    const before = judgeAsset({ ...base, asset: { ...base.asset, versions: [{ startsAt: T, endsAt: 0, items: [{ code: 1, periodSec: 60 }] }] }, now: CHANGE - 5 });
    const after = judgeAsset(base);
    expect(after.periods.filter((p) => p.version === 0)).toEqual(before.periods.filter((p) => p.version === 0));
  });

  it("끝난 판의 끝 시각에 걸친 주기(0판 3번)의 기록은 세지 않고 규칙 밖 RULE-03으로 드러냄 (점검 보고서 A-11 임시 결정)", () => {
    const straddle = rec({ period: 3, createdAt: CHANGE + 30 });
    const out = judgeAsset({ ...input(), records: [...input().records, straddle] });
    expect(out.items[0]).toMatchObject({ due: 5, records: 4 });
    expect(out.outOfRuleRecords).toEqual([
      { record: straddle.address, item: 1, version: 0, index: 3, signer: HOLDER_A, createdAt: CHANGE + 30, rule: "RULE-03" },
    ]);
  });

  it("계산 시각이 약속 변경 전이면 나중에 생긴 판은 없는 것으로 봄 (서버·브라우저가 같은 결과)", () => {
    const out = judgeAsset({ ...input(), records: input().records.slice(0, 3), now: CHANGE - 3 });
    expect(out.items).toEqual([{ item: 1, periodSec: 60, due: 3, records: 3, lastRecordAt: T + 3 * P + 5 }]);
    expect(out.periods.every((p) => p.version === 0)).toBe(true);
  });
});

describe("TC-REC-06 정정 기록 (정정 값 부분)", () => {
  it("정정 순번이 가장 큰 기록이 그 주기의 값이고 corrected가 true. 정정이 있어도 한 주기는 1로 셈", () => {
    const orig = rec({ period: 4, docHash: DOC1, createdAt: T + 5 * P + 3 });
    const fix = rec({ period: 4, correction: 1, docHash: DOC2, reason: 2, createdAt: T + 7 * P });
    const out = judgeAsset(baseInput({ records: [fix, orig] }));
    expect(out.items[0]).toMatchObject({ due: 10, records: 1, lastRecordAt: fix.createdAt });
    expect(out.periods.find((p) => p.index === 4)).toEqual({
      item: 1, version: 0, index: 4, endsAt: T + 5 * P,
      record: fix.address, createdAt: fix.createdAt, signer: HOLDER_A, hasDoc: true, corrected: true, flags: [],
    });
    expect(out.outOfRule).toBe(0); // 원래 기록은 규칙 밖이 아님 (남아 있고 정정됐을 뿐)
  });

  it("새 값에 원본이 없으면 hasDoc도 새 값을 따름", () => {
    const out = judgeAsset(baseInput({
      records: [rec({ period: 1, docHash: DOC1 }), rec({ period: 1, correction: 1, docHash: EMPTY_HASH, reason: 1 })],
    }));
    expect(out.periods[1]).toMatchObject({ hasDoc: false, corrected: true });
  });

  it("다른 서명자의 정정 순번 기록은 정정으로 이어지지 않고 규칙 밖 (D-03)", () => {
    const out = judgeAsset(baseInput({
      records: [rec({ period: 1 }), rec({ period: 1, correction: 1, signer: HOLDER_B, docHash: DOC2 })],
    }));
    expect(out.periods[1]).toMatchObject({ corrected: false, signer: HOLDER_A });
    expect(out.outOfRuleRecords.map((r) => r.rule)).toEqual(["RULE-04"]);
  });
});

describe("D-02 해지된 보유자와 유출 분쟁 표시", () => {
  const records = [rec({ period: 0 }), rec({ period: 1 })];
  it("해지 사유가 열쇠 유출(2)이면 그 서명자의 기록 전부에 revokedSigner와 leakDispute. 기록 수에는 그대로 들어감", () => {
    const issuers = new Map([[HOLDER_A, { revokedAt: T + 3 * P, revokeReason: REVOKE_REASON.KEY_LEAK }]]);
    const out = judgeAsset(baseInput({ records, issuers }));
    expect(out.items[0].records).toBe(2);
    expect(out.periods.slice(0, 2).map((p) => p.flags)).toEqual([["revokedSigner", "leakDispute"], ["revokedSigner", "leakDispute"]]);
    expect(out.periods[2].flags).toEqual([]); // 기록이 없는 주기에는 붙지 않음
  });

  it("다른 사유로 해지되면 revokedSigner만", () => {
    const issuers = new Map([[HOLDER_A, { revokedAt: T + 3 * P, revokeReason: REVOKE_REASON.CONTRACT_END }]]);
    expect(judgeAsset(baseInput({ records, issuers })).periods[0].flags).toEqual(["revokedSigner"]);
  });

  it("해지 시각이 계산 시각보다 뒤면 아직 표시하지 않음", () => {
    const issuers = new Map([[HOLDER_A, { revokedAt: T + 10 * P + 31, revokeReason: REVOKE_REASON.KEY_LEAK }]]);
    expect(judgeAsset(baseInput({ records, issuers })).periods[0].flags).toEqual([]);
  });
});

describe("D-11 닫힌 기록 찾기 (7-1번 탭 6.5절)", () => {
  const hist = (p: Partial<RecordHistory> & { period: number; events: RecordHistory["events"] }): RecordHistory => ({
    address: p.address ?? `Probe${p.period}`, signer: p.signer ?? HOLDER_A, item: p.item ?? 1,
    version: p.version ?? 0, period: p.period, correction: p.correction ?? 0, events: p.events,
  });

  it("closedProbes는 유효한 기록이 없는 끝난 주기마다 보유자의 정정 순번 0을 고름", () => {
    const input = baseInput({ records: [rec({ period: 0 }), rec({ period: 2, signer: HOLDER_B }), rec({ period: 10, createdAt: T + 625 })] });
    expect(closedProbes(input)).toEqual(
      [1, 2, 3, 4, 5, 6, 7, 8, 9].map((k) => ({ item: 1, version: 0, period: k, correction: 0, signer: HOLDER_A })),
    );
  });

  it("기록이 없는 주기의 계산한 주소에 만들고 닫은 거래가 있으면 closed", () => {
    const out = judgeAsset(baseInput({
      history: [hist({ period: 2, events: [
        { kind: "create", at: T + 3 * P + 1, signature: "s1" }, { kind: "close", at: T + 4 * P, signature: "s2" },
      ] })],
    }));
    expect(out.periods[2]).toMatchObject({ record: null, flags: ["closed"] });
    expect(out.items[0].records).toBe(0);
    expect(out.periods.filter((p) => p.flags.length).length).toBe(1);
  });

  it("닫은 뒤 같은 고유 번호로 다시 올린 기록은 세되 closed 표시가 붙음", () => {
    const again = rec({ period: 5, docHash: DOC2, createdAt: T + 9 * P });
    const out = judgeAsset(baseInput({
      records: [again],
      history: [hist({ period: 5, address: again.address, events: [
        { kind: "create", at: T + 6 * P + 2, signature: "c1" },
        { kind: "close", at: T + 8 * P, signature: "x1" },
        { kind: "create", at: T + 9 * P, signature: "c2" },
      ] })],
    }));
    expect(out.items[0].records).toBe(1);
    expect(out.periods[5]).toMatchObject({ record: again.address, createdAt: T + 9 * P, flags: ["closed"] });
  });

  it("거래가 만들기 하나뿐이면 표시 없음. 닫은 거래가 계산 시각보다 뒤면 아직 표시 없음", () => {
    const r = rec({ period: 1 });
    const out = judgeAsset(baseInput({
      records: [r],
      history: [
        hist({ period: 1, address: r.address, events: [{ kind: "create", at: r.createdAt, signature: "c" }] }),
        hist({ period: 2, events: [{ kind: "create", at: T + 200, signature: "a" }, { kind: "close", at: T + 10 * P + 31, signature: "b" }] }),
      ],
    }));
    expect(out.periods.every((p) => p.flags.length === 0)).toBe(true);
  });

  it("다른 서명자 주소의 닫힘은 보유자 주기에 표시하지 않음 (규칙 밖 기록은 세지 않으므로)", () => {
    const out = judgeAsset(baseInput({
      history: [hist({ period: 2, signer: HOLDER_B, events: [{ kind: "create", at: T + 200, signature: "a" }, { kind: "close", at: T + 300, signature: "b" }] })],
    }));
    expect(out.periods[2].flags).toEqual([]);
  });

  it("해지·유출 표시와 함께 붙을 때의 순서는 revokedSigner, leakDispute, closed", () => {
    const r = rec({ period: 0 });
    const out = judgeAsset(baseInput({
      records: [r],
      issuers: new Map([[HOLDER_A, { revokedAt: T + 500, revokeReason: 2 }]]),
      history: [hist({ period: 0, address: r.address, events: [
        { kind: "create", at: T + 61, signature: "a" }, { kind: "close", at: T + 62, signature: "b" }, { kind: "create", at: r.createdAt, signature: "c" },
      ] })],
    }));
    expect(out.periods[0].flags).toEqual(["revokedSigner", "leakDispute", "closed"]);
  });
});

describe("JDG-04 중복 표시 (판정기 쪽 정리)", () => {
  it("자기 자신은 빼고, 계산 시각 뒤의 등록은 빼고, 등록 시각 순", () => {
    const out = judgeAsset(baseInput({
      duplicates: [
        { asset: ASSET, registeredAt: T },
        { asset: "Later", registeredAt: T + 10 * P + 31 },
        { asset: "Dup2", registeredAt: T + 50 },
        { asset: "Dup1", registeredAt: T - 50 },
      ],
    }));
    expect(out.duplicates).toEqual([{ asset: "Dup1", registeredAt: T - 50 }, { asset: "Dup2", registeredAt: T + 50 }]);
  });
});

describe("RULE-03 등록 전에 올라간 기록 (1번 탭 5.1절 \"자산이 등록돼 있고\", 1절 \"등록하기 전의 실적은 이 기록에 담기지 않습니다\")", () => {
  it("올라간 시각이 등록 시각보다 앞선 보유자의 기록 → 규칙 밖 RULE-03, 기록 수에서 빠짐", () => {
    const early = rec({ period: 0, createdAt: T - 1 });
    const out = judgeAsset(baseInput({ records: [early, rec({ period: 1 })] }));
    expect(out.outOfRuleRecords).toEqual([
      { record: early.address, item: 1, version: 0, index: 0, signer: HOLDER_A, createdAt: T - 1, rule: "RULE-03" },
    ]);
    expect(out.items[0]).toMatchObject({ due: 10, records: 1 });
    expect(out.periods[0]).toMatchObject({ record: null, createdAt: null });
  });

  it("등록과 같은 초에 올라간 기록은 등록 전이 아님 (createdAt < registeredAt만 규칙 밖)", () => {
    const same = rec({ period: 0, createdAt: T });
    const out = judgeAsset(baseInput({ records: [same] }));
    expect(out.outOfRule).toBe(0);
    expect(out.periods[0].record).toBe(same.address);
  });

  it("보유자가 아닌 사람이 등록 전에 올린 기록은 RULE-03 (3번 탭 JDG-01: RULE-03을 RULE-04보다 먼저 검사)", () => {
    const out = judgeAsset(baseInput({ records: [rec({ period: 2, signer: HOLDER_B, createdAt: T - 100 })] }));
    expect(out.outOfRuleRecords.map((r) => r.rule)).toEqual(["RULE-03"]);
  });

  it("등록 전의 기록은 그 주기를 채우지 않으므로 closedProbes가 그 주기의 정정 순번 0 주소를 고름", () => {
    const input = baseInput({ records: [rec({ period: 0, createdAt: T - 1 }), ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((k) => rec({ period: k }))] });
    expect(closedProbes(input)).toEqual([{ item: 1, version: 0, period: 0, correction: 0, signer: HOLDER_A }]);
  });
});

describe("D-11 닫힌 기록 찾기: 원래 기록만 닫고 정정을 남긴 주기", () => {
  it("closedProbes는 남은 보유자 기록의 가장 작은 정정 순번보다 작은 순번(0..min-1)도 고름. 주기 순, 같은 주기는 순번 순", () => {
    const records = [
      rec({ period: 3, correction: 1 }), rec({ period: 3, correction: 2 }), // 0이 닫힘 → 0
      rec({ period: 4, correction: 3 }), rec({ period: 4, correction: 2 }), // 0, 1이 닫힘 → 0, 1
      rec({ period: 5, correction: 0 }), rec({ period: 5, correction: 1 }), // 원래 기록이 있음 → 고르지 않음
      rec({ period: 6, correction: 1, signer: HOLDER_B }), // 을의 기록은 주기를 채우지 않음 → 보유자의 0만
    ];
    const probe = (period: number, correction = 0) => ({ item: 1, version: 0, period, correction, signer: HOLDER_A });
    expect(closedProbes(baseInput({ records }))).toEqual([
      probe(0), probe(1), probe(2), probe(3), probe(4, 0), probe(4, 1), probe(6), probe(7), probe(8), probe(9),
    ]);
  });

  it("끝나지 않은 주기의 정정 기록은 고르지 않음 (그 주기는 periods에 줄이 없음)", () => {
    const records = [...[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((k) => rec({ period: k })), rec({ period: 10, correction: 1, createdAt: T + 10 * P + 1 })];
    expect(closedProbes(baseInput({ records }))).toEqual([]);
  });

  it("계산한 정정 순번 0 주소에 닫기가 있으면, 남은 정정 기록의 줄에 closed. 기록 수에는 그대로 들어감", () => {
    const fix = rec({ period: 3, correction: 1, docHash: DOC2, reason: 2, createdAt: T + 6 * P });
    const out = judgeAsset(baseInput({
      records: [fix],
      history: [
        { address: fix.address, signer: HOLDER_A, item: 1, version: 0, period: 3, correction: 1, events: [{ kind: "create", at: fix.createdAt, signature: "f" }] },
        { address: "Probe3c0", signer: HOLDER_A, item: 1, version: 0, period: 3, correction: 0, events: [
          { kind: "create", at: T + 4 * P + 1, signature: "o" }, { kind: "close", at: T + 6 * P + 30, signature: "x" },
        ] },
      ],
    }));
    expect(out.items[0].records).toBe(1);
    expect(out.periods[3]).toMatchObject({ record: fix.address, corrected: true, flags: ["closed"] });
  });
});

describe("경계 (6번 탭 2.4절, 7-1번 탭 11절)", () => {
  it("계산 시각이 주기의 끝과 정확히 같으면 그 주기는 끝난 주기 (주기의 끝 T+(k+1)P, 7-1번 탭 3.3절 endedPeriods(1000,60,1060)=1)", () => {
    const now = T + 10 * P; // 9번 주기의 끝
    const atEnd = rec({ period: 9, createdAt: now }); // 계산 시각과 같은 시각에 올라온 기록은 "뒤"가 아니므로 셈 (5번 탭 3.4절)
    const next = rec({ period: 10, createdAt: now }); // 10번 주기는 T+11P에 끝남
    const out = judgeAsset(baseInput({ records: [rec({ period: 0 }), atEnd, next], now }));
    expect(out.items[0]).toEqual({ item: 1, periodSec: P, due: 10, records: 2, lastRecordAt: now });
    expect(out.periods.length).toBe(10);
    expect(out.periods[9]).toMatchObject({ index: 9, endsAt: now, record: atEnd.address });
    // 1초 전이면 9번 주기는 아직 끝나지 않음
    const before = judgeAsset(baseInput({ records: [rec({ period: 0 }), { ...atEnd, createdAt: now - 1 }], now: now - 1 }));
    expect(before.items[0]).toMatchObject({ due: 9, records: 1 });
    expect(before.periods.map((p) => p.index)).not.toContain(9);
  });

  describe("계산 시각이 약속 변경 시각과 같은 경우", () => {
    const versions = (change: number) => [
      { startsAt: T, endsAt: change, items: [{ code: ITEM.OPERATION, periodSec: 60 }] },
      { startsAt: change, endsAt: 0, items: [{ code: ITEM.OPERATION, periodSec: 120 }] },
    ];
    const asset = (change: number) => ({ address: ASSET, holder: HOLDER_A, assetType: 1, idHash: new Uint8Array(32), registeredAt: T, versions: versions(change) });

    it("변경 시각에 새 판이 시작한 것으로 봄(D-25: 계산 시각보다 뒤의 것만 없는 것으로 봄). 새 판의 끝난 주기는 0, 앞 판은 걸친 주기를 빼고 셈", () => {
      const CHANGE = T + 190;
      const straddle = rec({ period: 3, createdAt: CHANGE - 1 });
      const nv = rec({ version: 1, period: 0, createdAt: CHANGE });
      const out = judgeAsset(baseInput({ asset: asset(CHANGE), records: [rec({ period: 0 }), rec({ period: 1 }), rec({ period: 2 }), straddle, nv], now: CHANGE }));
      expect(out.items).toEqual([{ item: 1, periodSec: 120, due: 3, records: 3, lastRecordAt: T + 3 * P + 5 }]);
      expect(out.periods.map((p) => [p.version, p.index])).toEqual([[0, 0], [0, 1], [0, 2]]);
      expect(out.outOfRuleRecords.map((r) => [r.record, r.rule])).toEqual([[straddle.address, "RULE-03"]]);
    });

    it("변경 시각이 앞 판의 주기 끝과 같으면, 그 시각에 끝난 주기는 걸친 주기가 아니라 셈", () => {
      const CHANGE = T + 180; // 0판 2번 주기의 끝
      const out = judgeAsset(baseInput({ asset: asset(CHANGE), records: [rec({ period: 2, createdAt: CHANGE })], now: CHANGE }));
      expect(out.items[0]).toMatchObject({ periodSec: 120, due: 3, records: 1 });
      expect(out.periods.map((p) => [p.version, p.index, p.endsAt])).toEqual([[0, 0, T + 60], [0, 1, T + 120], [0, 2, T + 180]]);
    });
  });

  it("정정이 세 건 이상: 정정 순번이 가장 큰 기록이 값, 한 주기는 1, 순서와 상관없이 같은 결과", () => {
    const chain = [0, 1, 2, 3].map((c) => rec({ period: 4, correction: c, docHash: c % 2 ? DOC2 : DOC1, reason: c ? 2 : 0, createdAt: T + 5 * P + 10 * (c + 1) }));
    const a = judgeAsset(baseInput({ records: chain }));
    const b = judgeAsset(baseInput({ records: [chain[2], chain[0], chain[3], chain[1]] }));
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(a.items[0]).toMatchObject({ due: 10, records: 1, lastRecordAt: chain[3].createdAt });
    expect(a.outOfRule).toBe(0);
    expect(a.periods[4]).toEqual({
      item: 1, version: 0, index: 4, endsAt: T + 5 * P,
      record: chain[3].address, createdAt: chain[3].createdAt, signer: HOLDER_A, hasDoc: true, corrected: true, flags: [],
    });
  });

  it("정정이 세 건 이상이고 가운데 하나를 다른 서명자가 올리면, 그 한 건만 규칙 밖이고 값은 보유자의 가장 큰 순번", () => {
    const recs = [
      rec({ period: 4, correction: 0 }), rec({ period: 4, correction: 1, docHash: DOC2 }),
      rec({ period: 4, correction: 2, signer: HOLDER_B }), rec({ period: 4, correction: 3, docHash: EMPTY_HASH, reason: 1 }),
    ];
    const out = judgeAsset(baseInput({ records: recs }));
    expect(out.outOfRuleRecords.map((r) => [r.record, r.rule])).toEqual([[recs[2].address, "RULE-04"]]);
    expect(out.periods[4]).toMatchObject({ record: recs[3].address, hasDoc: false, corrected: true });
    expect(out.items[0].records).toBe(1);
  });
});
