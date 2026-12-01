// 위쪽 역할 메뉴 (4번 탭 1절 "메뉴는 연결한 지갑의 역할에 맞는 것만 보입니다", 3.1절).
// role: all(누구나, 지갑 없어도), holder(보유자), admin(운영자).
// 이 화면 묶음(W6)에서 만든 화면만 넣었다. SCR-06(접촉 요청함, 보유자), SCR-08(내 접촉 요청), SCR-09(묶음 대조, 누구나)는
// 그 화면을 만드는 작업에서 여기에 한 줄씩 더한다. 열람자 메뉴를 누구에게 보일지는 정해지지 않았다(점검 보고서 A-20).
export type MenuRole = "all" | "holder" | "admin";

export interface MenuEntry {
  href: string;
  label: string;
  role: MenuRole;
  testId: string;
}

export const MENU: MenuEntry[] = [
  { href: "/", label: "자산 찾기", role: "all", testId: "nav-search" },
  { href: "/holder/assets", label: "자산 등록", role: "holder", testId: "nav-holder-assets" },
  { href: "/holder/upload", label: "기록 올리기", role: "holder", testId: "nav-holder-upload" },
  { href: "/admin/holders", label: "보유자 등록 관리", role: "admin", testId: "nav-admin-holders" },
];
