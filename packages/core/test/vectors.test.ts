// 7-1번 탭 11절: 3.3절의 값, TC-REC-05, TC-AST-02의 표기 정리 부분
import { describe, expect, it } from "vitest";
import {
  normalizeId, idHash, nameHash, docHash, newSalt, recordNonce,
  encodeRecordData, decodeRecordData, periodEnd, periodStart, endedPeriods,
  RECORD_DATA_SIZE, REC_PREFIX, ASSET_PREFIX, EMPTY_HASH, toHex,
} from "../src/index";

const fill = (b: number, n = 32) => new Uint8Array(n).fill(b);
const utf8 = (s: string) => new TextEncoder().encode(s);

describe("7-1번 탭 3.3절 맞춰 볼 값", () => {
  it("상수 길이", () => {
    expect(utf8(REC_PREFIX).length).toBe(10);
    expect(utf8(ASSET_PREFIX).length).toBe(12);
    expect(RECORD_DATA_SIZE).toBe(71);
    expect(EMPTY_HASH).toEqual(fill(0));
  });

  it("normalizeId", () => {
    expect(normalizeId("scr 2024-0417")).toBe("SCR20240417");
    expect(normalizeId("SCR-2024-0417")).toBe("SCR20240417");
  });

  it("normalizeId는 영문(a~z)만 대문자로 바꾸고 다른 글자는 그대로 둠 (5번 탭 3.2절 \"영문은 대문자로\")", () => {
    expect(normalizeId("abcxyz")).toBe("ABCXYZ");
    expect(normalizeId("straße")).toBe("STRAßE"); // toUpperCase()면 STRASSE
    expect(normalizeId("ﬁ-1")).toBe("ﬁ1"); // 합자 ﬁ는 toUpperCase()면 FI
    expect(normalizeId("é ü ı")).toBe("éüı"); // 영문 밖의 라틴 글자, 점 없는 i
    expect(normalizeId("ａｂ")).toBe("ａｂ"); // 전각 영문은 영문(a~z)이 아님
    expect(normalizeId(" 선박-scr 1 ")).toBe("선박SCR1");
    // 3.3절의 시험 벡터는 그대로
    expect(toHex(idHash(1, "scr 2024-0417"))).toBe("0a01a58d9f9522f5c72d395c695bab817fcebb2580a0c3673b3419f29e6da0de");
  });

  it("idHash", () => {
    expect(toHex(idHash(1, "SCR-2024-0417"))).toBe(
      "0a01a58d9f9522f5c72d395c695bab817fcebb2580a0c3673b3419f29e6da0de");
  });

  it("nameHash", () => {
    expect(toHex(nameHash("모의 선사 A"))).toBe(
      "8d36391eb506def2d97af5929be47f2608f93c662e8f0d16338f27d50404648f");
  });

  it("docHash", () => {
    expect(toHex(docHash(fill(0x33), utf8("hello")))).toBe(
      "e6153a1b5f1c45ea57e34aab4569b8a87fb01b0e3fb10bcc4529112a1bab126c");
  });

  it("recordNonce (정정 0, 정정 1)", () => {
    expect(toHex(recordNonce(fill(0x11), 1, 0, 5, 0, fill(0x22)))).toBe(
      "4dc3ff9a895bb724960d7543526b3755d085b1342e3cd8500118135d07daec14");
    expect(toHex(recordNonce(fill(0x11), 1, 0, 5, 1, fill(0x22)))).toBe(
      "972a1a8bfbb9d74272903357770ca3991bc2d7ad04d05c0cc7b5eb7c20ff0207");
  });

  it("encodeRecordData는 5번 탭 1.2절의 6칸 71바이트", () => {
    const doc = docHash(fill(0x33), utf8("hello"));
    const bytes = encodeRecordData({
      asset: fill(0x11), version: 0, period: 5, correction: 0, docHash: doc, reason: 0,
    });
    expect(bytes.length).toBe(71);
    const expected = new Uint8Array([
      ...fill(0x11), 0x00, 0x05, 0x00, 0x00, 0x00, 0x00, ...doc, 0x00,
    ]);
    expect(bytes).toEqual(expected);
    expect(decodeRecordData(bytes)).toEqual({
      asset: fill(0x11), version: 0, period: 5, correction: 0, docHash: doc, reason: 0,
    });
  });

  it("decodeRecordData는 길이가 71이 아니면 오류", () => {
    expect(() => decodeRecordData(new Uint8Array(72))).toThrow();
    expect(() => decodeRecordData(new Uint8Array(70))).toThrow();
  });

  it("주기 계산", () => {
    expect(periodEnd(1000, 60, 0)).toBe(1060);
    expect(periodEnd(1000, 60, 4)).toBe(1300);
    expect(periodStart(1000, 60, 0)).toBe(1000);
    expect(periodStart(1000, 60, 4)).toBe(1240);
    expect(periodStart(1000, 60, 5)).toBe(periodEnd(1000, 60, 4));
    expect(endedPeriods(1000, 60, 999)).toBe(0);
    expect(endedPeriods(1000, 60, 1059)).toBe(0);
    expect(endedPeriods(1000, 60, 1060)).toBe(1);
    expect(endedPeriods(1000, 60, 4600)).toBe(60);
  });
});

describe("TC-REC-05 같은 파일도 지문이 매번 다르게 나옴", () => {
  it("무작위 값 두 번, 무작위 값 없음 → 세 값이 모두 다름. 같은 무작위 값이면 같은 값", async () => {
    const file = utf8("같은 파일");
    const s1 = newSalt();
    const s2 = newSalt();
    expect(s1.length).toBe(32);
    const h1 = toHex(docHash(s1, file));
    const h2 = toHex(docHash(s2, file));
    const { createHash } = await import("node:crypto");
    const h3 = createHash("sha256").update(file).digest("hex");
    expect(new Set([h1, h2, h3]).size).toBe(3);
    expect(toHex(docHash(s1, file))).toBe(h1);
  });
});

describe("TC-AST-02 표기 정리 부분", () => {
  it("\"scr 2024 0417\"도 같은 식별값 해시", () => {
    expect(toHex(idHash(1, "scr 2024 0417"))).toBe(toHex(idHash(1, "SCR-2024-0417")));
  });
});
