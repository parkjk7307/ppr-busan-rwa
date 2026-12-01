// SCR-04 약속 입력의 서명 전 검사 (lib/commit.ts). 표에 없는 오류는 "무엇이, 왜, 이제 무엇을"의 순서(4번 탭 3.5절).
// 주기 길이가 체인에 적을 수 있는 최대값(u32)을 넘을 때 "1초 이상이어야 합니다"가 나오면 이유가 틀리므로 문구를 따로 둔다.
import { describe, expect, it } from "vitest";
import { PERIOD_TOO_LONG, checkItems } from "@/lib/commit";
import { REGISTRY_ERRORS } from "@/lib/messages";

const U32_MAX = 4294967295;

describe("checkItems: 주기 길이", () => {
  it("1초부터 u32 최대값까지는 받음", () => {
    expect(checkItems([{ code: "1", periodSec: "1" }])).toEqual({ items: [{ code: 1, periodSec: 1 }] });
    expect(checkItems([{ code: "1", periodSec: String(U32_MAX) }])).toEqual({ items: [{ code: 1, periodSec: U32_MAX }] });
  });

  it("0초는 체인의 6005 문구 (1초 이상)", () => {
    expect(checkItems([{ code: "1", periodSec: "0" }])).toEqual({ error: REGISTRY_ERRORS[6005] });
  });

  it("u32 최대값을 넘으면 '1초 이상'이 아니라 넘는다는 문구", () => {
    const r = checkItems([{ code: "1", periodSec: String(U32_MAX + 1) }]);
    expect(r).toEqual({ error: PERIOD_TOO_LONG });
    expect(PERIOD_TOO_LONG).not.toContain("1초 이상");
  });

  it("넘는 경우의 문구는 무엇이, 왜, 이제 무엇을의 순서 (세 문장)", () => {
    expect(PERIOD_TOO_LONG).toContain("4,294,967,295초");
    expect(PERIOD_TOO_LONG.split(/(?<=\.)\s/).length).toBe(3);
  });
});
