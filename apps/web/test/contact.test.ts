// lib/contact.ts: 접촉 요청함·내 접촉 요청·소개의 화면 글자 (4번 탭 SCR-01·02·06·08, 7-1번 탭 14.4절·14.5절)
import { describe, expect, it } from "vitest";
import { ApiError, ServerUnreachable } from "@/lib/api";
import {
  CONTACT_DELETED, EMPTY_HANDOFF, INTRO_DISCLAIMER, contactErrorText, handoffStateText, introFirstLine, requestStatusText, viewerCanRequest,
} from "@/lib/contact";
import { ERR } from "@/lib/messages";

describe("요청 상태와 전달 상태 (4번 탭 SCR-06·08, 7-1번 탭 14.4절)", () => {
  it("상태는 대기, 승인됨, 거절됨 가운데 하나", () => {
    expect(requestStatusText("pending")).toBe("대기");
    expect(requestStatusText("approved")).toBe("승인됨");
    expect(requestStatusText("rejected")).toBe("거절됨");
  });
  it("전달 상태: handoff가 null이면 올리지 않음, uploaded 올림, received 받음, expired 기한 지남", () => {
    expect(handoffStateText(null)).toBe("올리지 않음");
    expect(handoffStateText({ state: "uploaded", uploadedAt: 1, expiresAt: 2 })).toBe("올림");
    expect(handoffStateText({ state: "received", uploadedAt: 1, expiresAt: 2 })).toBe("받음");
    expect(handoffStateText({ state: "expired", uploadedAt: 1, expiresAt: 2 })).toBe("기한 지남");
  });
  it("7-1번 탭 14.4절의 문구 그대로", () => {
    expect(CONTACT_DELETED).toBe("연락 방법은 승인 뒤 7일이 지나 지워졌습니다");
    expect(EMPTY_HANDOFF).toBe("전달함이 비어 있음");
    expect(INTRO_DISCLAIMER).toBe("보유자가 직접 적은 글이며 플랫폼이 확인한 내용이 아닙니다");
  });
});

describe("소개의 첫 줄 (7-1번 탭 14.5절: 목록은 첫 줄만, 60자에서 자름)", () => {
  it("null이면 null, 첫 줄만, 60자에서 자름(코드 포인트로 셈)", () => {
    expect(introFirstLine(null)).toBeNull();
    expect(introFirstLine("  \n  ")).toBeNull();
    expect(introFirstLine("첫 줄\n둘째 줄")).toBe("첫 줄");
    const long = "가".repeat(70);
    expect(introFirstLine(long)).toBe(`${"가".repeat(60)}…`);
    expect(introFirstLine("가".repeat(60))).toBe("가".repeat(60));
  });
});

describe("열람자 판별 (DECISIONS.md D-50: 운영자도 보유자도 아닌 지갑이 열람자)", () => {
  it("역할을 읽기 전에는 판별하지 않음", () => {
    expect(viewerCanRequest(null)).toBe(false);
    expect(viewerCanRequest({ admin: false, holder: false })).toBe(true);
    expect(viewerCanRequest({ admin: false, holder: true })).toBe(false);
    expect(viewerCanRequest({ admin: true, holder: false })).toBe(false);
  });
});

describe("서버 오류 code의 화면 문구 (무엇이, 왜, 이제 무엇을)", () => {
  it("서버에 닿지 않으면 4번 탭 3.5절 문구", () => {
    expect(contactErrorText(new ServerUnreachable(), "request")).toBe(ERR.serverDown);
  });
  it("대기 중인 요청이 있음", () => {
    expect(contactErrorText(new ApiError(409, "DUPLICATE_PENDING", ""), "request"))
      .toBe("요청을 보내지 않았습니다. 이 자산에 보낸 요청이 아직 대기 중입니다. 내 접촉 요청에서 그 요청의 상태를 확인하세요.");
  });
  it("전달함이 비어 있음 (API-05 EMPTY)", () => {
    expect(contactErrorText(new ApiError(404, "EMPTY", ""), "receive")).toContain(EMPTY_HANDOFF);
  });
  it("20MB를 넘음: 원본을 직접 건네라는 안내 (5번 탭 2.3절)", () => {
    expect(contactErrorText(new ApiError(413, "TOO_LARGE", ""), "handoff")).toContain("원본을 직접 건네");
  });
  it("모르는 code는 서버의 답을 그대로 담음", () => {
    expect(contactErrorText(new ApiError(400, "WHAT", "모름"), "decide")).toContain("WHAT");
  });
});
