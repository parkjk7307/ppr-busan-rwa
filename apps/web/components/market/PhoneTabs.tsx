'use client';
// 폰 아래 탭(캔버스 Phone의 nav.tabbar, 759px 이하에서만 보임). 아래 탭이 역할 메뉴를 덮을 수 있을 때만(lib/shell.ts phoneTabs).
// 보유자는 둘러보기·내 자산·올린 문서(설계서 6.3, 2판 M3)
// 위쪽 틀의 메뉴 줄을 숨기고(styles: body:has(.mk-tabs)) 모의 띠를 탭 위로 올림. 이름표 tab-<key>
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import LayoutGrid from '@neaticons/react/sharp-stroke/layout-grid';
import LayoutSidebar from '@neaticons/react/sharp-stroke/layout-sidebar';
import List from '@neaticons/react/sharp-stroke/list';
import FileIcon from '@neaticons/react/sharp-stroke/file';
import Folder from '@neaticons/react/sharp-stroke/folder';
import Files from '@neaticons/react/sharp-stroke/files';
import { COPY } from '../../lib/copy';
import { phoneTabs, type PhoneTab } from '../../lib/shell';
import { menuFor, menuForAccount, mergeMenus } from '../../lib/wallet';
import { useAccount } from '../AccountProvider';
import { useWallet } from '../WalletProvider';

const ICON: Record<PhoneTab['key'], typeof LayoutGrid> = { browse: LayoutGrid, compare: LayoutSidebar, sourcing: List, verify: FileIcon, assets: Folder, uploads: Files };
const LABEL: Record<PhoneTab['key'], string> = {
  browse: COPY.market.tabs.browse, compare: COPY.market.tabs.compare, sourcing: COPY.menu.sourcing, verify: COPY.market.tabs.verify,
  assets: COPY.holder.navAssets, uploads: COPY.holder.navUploads,
};

export function PhoneTabs() {
  const { wallet, roles } = useWallet();
  const { account } = useAccount();
  const pathname = usePathname();
  const items = account ? mergeMenus(menuForAccount(account), wallet ? menuFor(roles) : []) : menuFor(wallet ? roles : null);
  const tabs = phoneTabs(account, items.map((m) => m.href));
  if (!tabs) return null;
  return (
    <nav className="mk-tabs" aria-label={COPY.market.tabsLabel}>
      {tabs.map((tab) => {
        const Icon = ICON[tab.key];
        const cur = tab.href === '/' ? pathname === '/' || pathname.startsWith('/asset/') : pathname.startsWith(tab.href);
        return (
          <Link key={tab.key} href={tab.href} data-testid={`tab-${tab.key}`} aria-current={cur ? 'page' : undefined}>
            <Icon size={22} aria-hidden="true" />
            {LABEL[tab.key]}
          </Link>
        );
      })}
    </nav>
  );
}
