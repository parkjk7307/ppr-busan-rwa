// TC-N-06의 글자 부분(4번 탭 3.3절): 화면 코드의 글자에 쓰지 않는 말이 없음. 모의 띠와 "일치" 안내 문장은 정해진 글자 그대로
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ERR, FORBIDDEN_WORDS, MATCH_DISCLAIMER, MOCK_BANNER } from "@/lib/messages";

const ROOT = join(import.meta.dirname, "..");
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : /\.(tsx?|css)$/.test(n) ? [p] : [];
  });
}

describe("화면에 쓰는 말 (4번 탭 3.3절, 점검 보고서 B-13)", () => {
  it("app, components, lib의 어느 글자에도 쓰지 않는 말이 없음 (금지어 목록 자체는 뺌)", () => {
    const hits: string[] = [];
    for (const f of [...files(join(ROOT, "app")), ...files(join(ROOT, "components")), ...files(join(ROOT, "lib"))]) {
      readFileSync(f, "utf8").split("\n").forEach((line, i) => {
        if (line.includes("FORBIDDEN_WORDS = [")) return;
        for (const w of FORBIDDEN_WORDS) if (line.includes(w)) hits.push(`${f}:${i + 1} ${w}`);
      });
    }
    expect(hits).toEqual([]);
  });
  it("정해진 문구는 글자 그대로 (4번 탭 3.5절·3.6절, CLAUDE.md 6절)", () => {
    expect(MOCK_BANNER).toBe("개발망에서 모의 자료로 동작 중");
    expect(MATCH_DISCLAIMER).toBe("이 파일이 기록 당시의 그 파일이라는 뜻이고, 파일의 내용이 사실이라는 뜻은 아닙니다");
    expect(ERR.alreadyRecorded).toBe("이 주기에는 이미 기록이 있습니다. 값을 바로잡으려면 정정 기록을 올리세요.");
    expect(ERR.notRegistered).toBe("이 지갑은 등록돼 있지 않아 기록을 올릴 수 없습니다. 운영자에게 등록을 요청하세요.");
    expect(ERR.signCancelled).toBe("서명이 취소됐습니다. 체인에는 아무것도 올라가지 않았습니다.");
    expect(ERR.notConfirmed("5abc")).toBe("거래가 아직 확정되지 않았습니다. 거래 번호 5abc로 확인한 뒤 다시 시도하세요.");
    expect(ERR.serverDown).toBe("서버에 연결할 수 없습니다. 조회와 원본 대조는 체인에서 직접 읽어 계속할 수 있습니다.");
  });
});
