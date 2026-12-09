'use client';
// 역할에 맞는 메뉴(4번 탭 1절, P3-06, P3-15). 로그인 전에는 자산 찾기만, 로그인하면 보낸 연락 요청, 보유자·운영자는 그 화면을 더함.
// DOM에 한 벌만 그림(폰·데스크톱 자리는 styles/shell.css가 바꿈, N-1).
// 폰에서 메뉴가 옆으로 밀리면(D 최종 검토 Visual gap 1): 지금 화면의 칸이 보이게 밀어 두고, 오른쪽에 더 있으면 data-more="true"(끝이 흐려짐)
// 이름표는 menu-search, menu-admin-kyc, menu-holder-assets, menu-holder-upload, menu-holder-requests, menu-admin-holders, menu-viewer-requests
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { COPY } from '../lib/copy';
import { menuFor, menuForAccount, menuTestId, mergeMenus } from '../lib/wallet';
import { useAccount } from './AccountProvider';
import { useWallet } from './WalletProvider';

export function RoleMenu() {
  const { wallet, roles } = useWallet();
  const pathname = usePathname();
  const { account } = useAccount();
  // 이메일 계정의 역할 메뉴(ADR-0005)가 먼저, 지갑으로 로그인했다면 그 역할 메뉴를 더함(같은 길은 한 번만)
  // 로그인도 지갑도 없으면 로그인 안 한 사람의 메뉴(둘러보기 + 공개 대조, D-LIVE-30)
  const items = account ? mergeMenus(menuForAccount(account), wallet ? menuFor(roles) : []) : wallet ? menuFor(roles) : menuForAccount(null);
  const nav = useRef<HTMLElement | null>(null);
  const [more, setMore] = useState(false);
  const keys = items.map((m) => m.href).join(' ');
  useEffect(() => {
    const el = nav.current;
    if (!el) return;
    const cur = el.querySelector<HTMLElement>('[aria-current="page"]');
    // 지금 화면의 칸이 오른쪽 밖이면 그 칸이 보이게(움직임 없이)
    if (cur && cur.offsetLeft + cur.offsetWidth > el.scrollLeft + el.clientWidth) el.scrollLeft = cur.offsetLeft + cur.offsetWidth - el.clientWidth + 32;
    const check = () => setMore(el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
    check();
    el.addEventListener('scroll', check, { passive: true });
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(check);
    ro?.observe(el);
    return () => {
      el.removeEventListener('scroll', check);
      ro?.disconnect();
    };
  }, [pathname, keys]);
  return (
    <nav ref={nav} className="topbar-nav" aria-label={COPY.common.serviceName} data-more={more ? 'true' : undefined}>
      <ul className="topbar-menu">
        {items.map((m) => (
          <li key={m.href}>
            <Link href={m.href} data-testid={menuTestId(m)} aria-current={m.href === pathname ? 'page' : undefined}>
              {COPY.menu[m.key]}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
