"use client";
// 위쪽 틀: 서비스 이름, 역할 메뉴, 지갑 연결 (7-2번 탭 V-01, W6-1)
import Link from "next/link";
import { usePathname } from "next/navigation";
import { MENU } from "@/lib/menu";
import { useWallet, WalletConnect } from "./WalletProvider";

export function Header() {
  const { roles } = useWallet();
  const path = usePathname();
  const visible = MENU.filter((m) => m.role === "all" || (m.role === "holder" && roles?.holder) || (m.role === "admin" && roles?.admin));
  return (
    <header className="top">
      <div className="top-inner">
        <Link href="/" className="brand">실적증명 플랫폼</Link>
        <nav className="menu" data-testid="role-menu" aria-label="메뉴">
          {visible.map((m) => {
            const active = m.href === "/" ? path === "/" : path?.startsWith(m.href);
            return (
              <Link key={m.href} href={m.href} className={`menu-item${active ? " active" : ""}`} data-testid={m.testId} aria-current={active ? "page" : undefined}>
                {m.label}
              </Link>
            );
          })}
        </nav>
        <WalletConnect />
      </div>
    </header>
  );
}
