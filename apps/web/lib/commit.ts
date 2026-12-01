// 약속(항목과 주기 길이) 입력의 서명 전 검사. SCR-04의 자산 등록(CH-04)과 약속 변경(CH-05)이 같이 쓴다.
// 문구는 체인의 거부 조건(7-1번 탭 4.2절 6003~6006)과 같다.
import { MAX_ITEMS, type Item } from "@ppr/core";
import { REGISTRY_ERRORS, say } from "./messages";

export interface CommitRow { code: string; periodSec: string }
const U32_MAX = 0xffffffff;

/** 주기 길이가 체인의 칸(u32)에 들어가지 않을 때. 체인의 오류 표(6005 "1초 이상")와 이유가 달라 따로 둔다 (4번 탭 3.5절: 무엇이, 왜, 이제 무엇을) */
export const PERIOD_TOO_LONG = say(
  "주기 길이를 받지 않았습니다.",
  `${U32_MAX.toLocaleString("en-US")}초를 넘는 주기 길이는 체인에 적을 수 없습니다.`,
  "그보다 짧은 주기 길이를 넣으세요.",
);

export function checkItems(rows: CommitRow[]): { items: Item[] } | { error: string } {
  if (rows.length === 0) return { error: "기록할 항목을 하나 이상 고르세요." };
  if (rows.length > MAX_ITEMS) return { error: "항목은 4개까지입니다." };
  const items: Item[] = [];
  for (const r of rows) {
    if (!r.code) return { error: "기록할 항목을 하나 이상 고르세요." };
    const p = Number(r.periodSec);
    if (Number.isInteger(p) && p > U32_MAX) return { error: PERIOD_TOO_LONG };
    if (!Number.isInteger(p) || p < 1) return { error: REGISTRY_ERRORS[6005] };
    items.push({ code: Number(r.code), periodSec: p });
  }
  if (new Set(items.map((i) => i.code)).size !== items.length) return { error: "같은 항목을 두 번 넣을 수 없습니다." };
  return { items };
}
