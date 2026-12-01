// TC-JDG-10의 화면 부분: 서버 응답(판정 결과 + 소개)과 브라우저의 다시 계산을 글자 단위로 비교
import { describe, expect, it } from "vitest";
import { judgeAsset, type JudgeInput } from "@ppr/judge";
import { diffJudge, pickJudge, sameJudge } from "@/lib/recalc";

const input: JudgeInput = {
  asset: { address: "A1", holder: "H1", assetType: 1, idHash: new Uint8Array(32), registeredAt: 1000, versions: [{ startsAt: 1000, endsAt: 0, items: [{ code: 1, periodSec: 60 }] }] },
  records: [
    { address: "R1", signer: "H1", schema: "S1", createdAt: 1070, item: 1, version: 0, period: 0, correction: 0, docHash: new Uint8Array(32).fill(1), reason: 0 },
    { address: "R2", signer: "X9", schema: "S1", createdAt: 1080, item: 1, version: 0, period: 0, correction: 0, docHash: new Uint8Array(32), reason: 0 },
  ],
  issuers: new Map(),
  duplicates: [],
  history: [],
  now: 1200,
  slot: 77,
};

describe("다시 계산의 비교 (7-1번 탭 9.3절 ④)", () => {
  it("서버 응답에 붙은 소개 칸은 비교하지 않고, 같은 입력이면 같음", () => {
    const server = { ...judgeAsset(input), intro: "보유자 소개", introPublic: true };
    const browser = judgeAsset({ ...input });
    expect(sameJudge(server as never, browser as never)).toBe(true);
    expect(Object.keys(pickJudge(server as never))).not.toContain("intro");
  });
  it("숫자가 다르면 다른 칸을 알려 줌", () => {
    const server = judgeAsset(input);
    const tampered = JSON.parse(JSON.stringify(server));
    tampered.items[0].records = 5;
    expect(sameJudge(tampered, server as never)).toBe(false);
    expect(diffJudge(tampered, server as never)).toEqual(["items[0].records (5 / 1)"]);
  });
  it("계산 시각보다 뒤의 기록은 빼고 계산하므로, 서버의 computedAt으로 다시 계산하면 같음 (5번 탭 3.4절)", () => {
    const server = judgeAsset(input);
    const later = { ...input, records: [...input.records, { ...input.records[0], address: "R3", period: 2, createdAt: 1300 }], now: server.computedAt };
    expect(sameJudge(server as never, judgeAsset(later) as never)).toBe(true);
  });
});
