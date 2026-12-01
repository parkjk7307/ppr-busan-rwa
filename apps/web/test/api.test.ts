// lib/api.ts: 오류 code를 4번 탭 3.5절의 문구로 바꾸기
import { describe, expect, it } from "vitest";
import { ApiError, ServerUnreachable, customCode, txErrorText } from "@/lib/api";
import { ERR } from "@/lib/messages";

describe("거래 오류의 화면 문구 (4번 탭 3.5절)", () => {
  it("같은 주기에 기록이 이미 있음 (같은 고유 번호: 시스템 프로그램의 '이미 쓰는 계정')", () => {
    const e = new ApiError(422, "CHAIN_REJECTED", "Transaction simulation failed", { logs: ["Allocate: account Address { .. } already in use", "custom program error: 0x0"] });
    expect(txErrorText(e, "record")).toBe(ERR.alreadyRecorded);
  });
  it("지갑에서 서명을 거절함", () => {
    expect(txErrorText(new Error("User rejected the request."), "record")).toBe(ERR.signCancelled);
  });
  it("서버에 닿지 않음", () => {
    expect(txErrorText(new ServerUnreachable(), "record")).toBe(ERR.serverDown);
  });
  it("확정되지 않음: 서버가 준 거래 번호를 문구에 넣음", () => {
    expect(txErrorText(new ApiError(504, "NOT_CONFIRMED", "", { signature: "SiG" }), "record")).toBe(ERR.notConfirmed("SiG"));
  });
  it("등록부 프로그램의 오류 번호는 7-1번 탭 4.2절의 문구", () => {
    const e = new ApiError(422, "CHAIN_REJECTED", "x", { logs: ["Program log: AnchorError ... Error Number: 6006."] });
    expect(customCode("custom program error: 0x1776")).toBe(6006);
    expect(txErrorText(e, "asset")).toBe("같은 항목을 두 번 넣을 수 없습니다.");
  });
});
