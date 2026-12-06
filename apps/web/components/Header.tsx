"use client";
// 위쪽 틀: 서비스 이름, 역할 메뉴, 지갑 연결 (7-2번 탭 V-01, W6-1)
// 메뉴의 아이콘은 글자 옆의 꾸밈이다(aria-hidden). 메뉴 항목과 순서는 lib/menu.ts 그대로다.
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { NeatIcon } from "@neaticons/react";
import { visibleMenu } from "@/lib/menu";
import { Files, Ico, Inbox, LinkIcon, Package, Search, Send, Upload, UserGroup } from "./Icon";
import { useWallet, WalletConnect } from "./WalletProvider";

/** 메뉴 항목(data-testid) → 아이콘 */
const MENU_ICON: Record<string, NeatIcon> = {
  "nav-search": Search,
  "nav-verify": Files,
  "nav-viewer-requests": Send,
  "nav-holder-assets": Package,
  "nav-holder-upload": Upload,
  "nav-holder-requests": Inbox,
  "nav-admin-holders": UserGroup,
};

export function Header() {
  const { roles } = useWallet();
  const path = usePathname();
  const visible = visibleMenu(roles);
  return (
    <header className="top">
      <div className="top-inner">
        <Link href="/" className="brand"><span className="brand-mark" aria-hidden><Ico icon={LinkIcon} /></span>자산이력 플랫폼</Link>
        <nav className="menu" data-testid="role-menu" aria-label="메뉴">
          {visible.map((m) => {
            const active = m.href === "/" ? path === "/" : path?.startsWith(m.href);
            const icon = MENU_ICON[m.testId];
            return (
              <Link key={m.href} href={m.href} className={`menu-item${active ? " active" : ""}`} data-testid={m.testId} aria-current={active ? "page" : undefined}>
                {icon && <Ico icon={icon} />}{m.label}
              </Link>
            );
          })}
        </nav>
        <WalletConnect />
      </div>
    </header>
  );
}
