"use client";
// 움직임 전용 도구 (apps/web/DESIGN.md 8절 "움직임"): "이 탭에서 지난번에 본 값"과 비교해 새로 생긴 값만 알려 준다.
// 주기 띠의 새로 채워진 칸, 요약 카드의 바뀐 기록 수에 짧은 움직임을 한 번만 붙이는 데만 쓴다.
// - 화면의 글자, 자료, 순서, 이름표는 이 값으로 바뀌지 않는다. 클래스 이름 하나만 더해진다.
// - 이 브라우저 탭의 sessionStorage에만 적는다(자산 주소·항목·주기 번호·기록 수처럼 체인에 공개된 값뿐, 서버로 가지 않음).
//   읽기·쓰기가 막혀도(사생활 보호 창 등) 움직임만 빠지고 화면은 그대로다.
// - 처음 보는 자산이면 비교할 값이 없으니 아무것도 "새로 생김"으로 보지 않는다(처음 열 때 칸이 한꺼번에 움직이지 않게).
import { useLayoutEffect, useState } from "react";

const PREFIX = "ppr-motion:";
const EMPTY: ReadonlySet<string> = new Set();
/** React 개발 모드(StrictMode)는 효과를 두 번 돌린다. 두 번째에도 같은 답을 주려고 방금 계산한 답을 1초 동안 둔다 */
const recent = new Map<string, { fresh: string[]; at: number }>();

export function useSeenChange(key: string | undefined, values: string[]): ReadonlySet<string> {
  const joined = values.join("\u0001");
  const [fresh, setFresh] = useState<ReadonlySet<string>>(EMPTY);
  // 그리기 전에 클래스를 붙여야 "채운 칸이 한 번 보였다가 다시 움직이는" 깜빡임이 없다
  useLayoutEffect(() => {
    if (!key) return;
    const id = `${key}\n${joined}`;
    const hit = recent.get(id);
    let out: string[];
    if (hit && Date.now() - hit.at < 1000) {
      out = hit.fresh;
    } else {
      const now = joined ? joined.split("\u0001") : [];
      let prev: unknown = null;
      try { const s = window.sessionStorage.getItem(PREFIX + key); prev = s ? JSON.parse(s) : null; } catch { prev = null; }
      try { window.sessionStorage.setItem(PREFIX + key, JSON.stringify(now)); } catch { /* 적지 못하면 다음번에 움직임만 빠짐 */ }
      const was = Array.isArray(prev) ? new Set(prev.map(String)) : null;
      out = was ? now.filter((v) => !was.has(v)) : [];
      recent.set(id, { fresh: out, at: Date.now() });
    }
    setFresh(out.length ? new Set(out) : EMPTY);
  }, [key, joined]);
  return fresh;
}
