// 위쪽 역할 메뉴 (4번 탭 1절 "메뉴는 연결한 지갑의 역할에 맞는 것만 보입니다", 3.1절).
// role: all(누구나, 지갑 없어도), holder(보유자), admin(운영자), viewer(열람자).
// 열람자는 운영자도 보유자도 아닌, 연결한 지갑이다(DECISIONS.md D-50, 점검 보고서 A-20). 3번 탭 2.2절이 접촉 요청을 열람자에게만 둔다.
// SCR-09 묶음 대조는 지갑 없이도 쓰는 화면이라 누구나(4번 탭 SCR-09, 3.1절 "조회와 원본 대조(묶음 대조 포함)는 지갑 없이도").
import type { Roles } from "./wallet";
import { viewerCanRequest } from "./contact";

export type MenuRole = "all" | "holder" | "admin" | "viewer";

export interface MenuEntry {
  href: string;
  label: string;
  role: MenuRole;
  testId: string;
}

export const MENU: MenuEntry[] = [
  { href: "/", label: "자산 찾기", role: "all", testId: "nav-search" },
  { href: "/verify", label: "묶음 대조", role: "all", testId: "nav-verify" },
  { href: "/viewer/requests", label: "내 접촉 요청", role: "viewer", testId: "nav-viewer-requests" },
  { href: "/holder/assets", label: "자산 등록", role: "holder", testId: "nav-holder-assets" },
  { href: "/holder/upload", label: "기록 올리기", role: "holder", testId: "nav-holder-upload" },
  { href: "/holder/requests", label: "접촉 요청함", role: "holder", testId: "nav-holder-requests" },
  { href: "/admin/holders", label: "보유자 등록 관리", role: "admin", testId: "nav-admin-holders" },
];

/** 연결한 지갑의 역할에 맞는 메뉴만 */
export function visibleMenu(roles: Roles | null): MenuEntry[] {
  return MENU.filter((m) => m.role === "all" || (m.role === "holder" && !!roles?.holder) || (m.role === "admin" && !!roles?.admin)
    || (m.role === "viewer" && viewerCanRequest(roles)));
}
