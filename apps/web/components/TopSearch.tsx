'use client';
// 위쪽 틀의 찾기 칸(와이어플로우의 위쪽 틀, live-demo 브랜치, DECISIONS D-LIVE-26). 둘러보기의 찾기 칸을 이리로 옮김(화면에 하나만).
// - 둘러보기에서는 치는 대로 표를 거름(lib/search-store.ts를 둘러보기가 함께 읽음). 다른 화면에서는 Enter를 누르면 둘러보기로 감
// - 운영자에게는 보이지 않음. 고객사에게는 둘러보기에서만 보임(와이어플로우의 고객사 화면에는 찾기 칸이 없음)
// - 이름표: search-input
import { usePathname, useRouter } from 'next/navigation';
import Search from '@neaticons/react/sharp-stroke/search';
import { COPY } from '../lib/copy';
import { setSearchQuery, useSearchQuery } from '../lib/search-store';
import { useAccount } from './AccountProvider';

export function TopSearch() {
  const { account } = useAccount();
  const pathname = usePathname();
  const router = useRouter();
  const q = useSearchQuery();
  const onBrowse = pathname === '/';
  // 로그인·가입 화면에는 찾기 칸을 두지 않음(와이어플로우)
  if (pathname === '/login' || pathname === '/kyc') return null;
  if (account?.role === 'operator') return null;
  if (account?.role === 'holder' && !onBrowse) return null;
  return (
    <form className="top-search" role="search" onSubmit={(e) => { e.preventDefault(); if (!onBrowse) router.push('/'); }}>
      <label htmlFor="top-q" className="visually-hidden">{COPY.market.searchLabel}</label>
      <Search size={18} aria-hidden="true" />
      <input
        id="top-q"
        type="search"
        data-testid="search-input"
        value={q}
        onChange={(e) => setSearchQuery(e.target.value)}
        placeholder={COPY.market.browse.searchPlaceholder}
        autoComplete="off"
        spellCheck={false}
      />
    </form>
  );
}
