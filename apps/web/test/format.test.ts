// 4번 탭 3.4절: 시각은 한국 시각으로 초까지, 주소와 해시는 앞 4자와 뒤 4자
import { describe, expect, it } from "vitest";
import { formatKst, formatPeriodSec, periodDays, shorten } from "@/lib/format";

describe("화면 표기 (4번 탭 3.4절)", () => {
  it("시각은 브라우저의 시간대와 상관없이 한국 시각(UTC+9)으로 초까지", () => {
    expect(formatKst(0)).toBe("1970-01-01 09:00:00");
    expect(formatKst(1764547200)).toBe("2025-12-01 09:00:00"); // 2025-12-01 00:00:00 UTC
    expect(formatKst(1764547199 + 15 * 3600)).toBe("2025-12-01 23:59:59");
  });
  it("주소와 해시는 앞 4자 … 뒤 4자", () => {
    expect(shorten("6fHNcHdSQZsAw5Fd4vqLt1YpukxSSy7GCoCj4djEaNku")).toBe("6fHN…aNku");
    expect(shorten("abcdefgh")).toBe("abcdefgh");
  });
  it("실적 기간은 등록부터 계산 시각까지의 날 수(내림)", () => {
    expect(periodDays(1000, 1000 + 86400 * 3 - 1)).toBe(2);
    expect(periodDays(1000, 1000 + 86400 * 3)).toBe(3);
  });
  it("주기 길이는 체인의 값(초)을 함께 보임", () => {
    expect(formatPeriodSec(60)).toBe("1분 (60초)");
    expect(formatPeriodSec(45)).toBe("45초");
  });
});
