// lib/menu.ts: 메뉴는 연결한 지갑의 역할에 맞는 것만 (4번 탭 1절, 3.1절, DECISIONS.md D-50, 점검 보고서 A-20)
import { describe, expect, it } from "vitest";
import { visibleMenu } from "@/lib/menu";

const hrefs = (r: Parameters<typeof visibleMenu>[0]) => visibleMenu(r).map((m) => m.href);

describe("역할 메뉴", () => {
  it("지갑 없음: 자산 찾기와 묶음 대조(SCR-09, 지갑 없이 씀)만", () => {
    expect(hrefs(null)).toEqual(["/", "/verify"]);
  });
  it("열람자(운영자도 보유자도 아님): 내 접촉 요청(SCR-08)", () => {
    expect(hrefs({ admin: false, holder: false })).toEqual(["/", "/verify", "/viewer/requests"]);
  });
  it("보유자: 자산 등록, 기록 올리기, 접촉 요청함(SCR-06). 내 접촉 요청은 없음", () => {
    expect(hrefs({ admin: false, holder: true })).toEqual(["/", "/verify", "/holder/assets", "/holder/upload", "/holder/requests"]);
  });
  it("운영자: 보유자 등록 관리", () => {
    expect(hrefs({ admin: true, holder: false })).toEqual(["/", "/verify", "/admin/holders"]);
  });
});
