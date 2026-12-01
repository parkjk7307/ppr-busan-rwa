// 약속(항목과 주기 길이) 입력의 서명 전 검사. SCR-04의 자산 등록(CH-04)과 약속 변경(CH-05)이 같이 쓴다.
// 문구는 체인의 거부 조건(7-1번 탭 4.2절 6003~6006)과 같다.
import { MAX_ITEMS, type Item } from "@ppr/core";

export interface CommitRow { code: string; periodSec: string }
const U32_MAX = 0xffffffff;

export function checkItems(rows: CommitRow[]): { items: Item[] } | { error: string } {
  if (rows.length === 0) return { error: "기록할 항목을 하나 이상 고르세요." };
  if (rows.length > MAX_ITEMS) return { error: "항목은 4개까지입니다." };
  const items: Item[] = [];
  for (const r of rows) {
    if (!r.code) return { error: "기록할 항목을 하나 이상 고르세요." };
    const p = Number(r.periodSec);
    if (!Number.isInteger(p) || p < 1 || p > U32_MAX) return { error: "주기 길이는 1초 이상이어야 합니다." };
    items.push({ code: Number(r.code), periodSec: p });
  }
  if (new Set(items.map((i) => i.code)).size !== items.length) return { error: "같은 항목을 두 번 넣을 수 없습니다." };
  return { items };
}
