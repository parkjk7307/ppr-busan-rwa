/**
 * 폰 아래 탭(캔버스 Phone, 설계서 6.3 "폰: 아래 탭"). 역할 메뉴(RoleMenu)를 아래 탭이 덮을 수 있을 때 아래 탭으로 옮기고 위쪽 틀의 메뉴 줄을 숨김.
 * 덮지 못하는 메뉴(운영자, 지갑 역할이 더해진 메뉴)는 아래 탭 없이 위쪽 메뉴 그대로(null).
 * - 로그인 안 함·승인 전: 둘러보기, 공개 대조. 승인된 증권사: 둘러보기, 비교함, 내 소싱(2판 S3)
 * - 승인된 보유자: 둘러보기, 내 자산, 올린 문서(2판 M3). 문서 올리기·받은 연락 요청은 고객사 화면의 왼쪽(폰은 위) 메뉴(HolderShell)
 */
import type { Account } from './session';

export type PhoneTab = { href: string; key: 'browse' | 'compare' | 'sourcing' | 'verify' | 'assets' | 'uploads' };

const COVERED = new Set(['/', '/compare', '/sourcing']);
/** 보유자 메뉴(lib/wallet.ts menuForAccount): 둘러보기 + 고객사 화면(HolderShell 왼쪽 메뉴가 모두 이음) */
const HOLDER_COVERED = new Set(['/', '/holder/assets', '/holder/upload', '/holder/uploads', '/holder/requests']);

export function phoneTabs(account: Pick<Account, 'role' | 'kyc'> | null, menuHrefs: string[]): PhoneTab[] | null {
  const holder = !!account && account.role === 'holder' && account.kyc === 'approved';
  if (holder) {
    if (!menuHrefs.every((h) => HOLDER_COVERED.has(h))) return null;
    return [{ href: '/', key: 'browse' }, { href: '/holder/assets', key: 'assets' }, { href: '/holder/uploads', key: 'uploads' }];
  }
  if (!menuHrefs.every((h) => COVERED.has(h))) return null;
  const firm = !!account && account.role === 'firm' && account.kyc === 'approved';
  if (firm) return [{ href: '/', key: 'browse' }, { href: '/compare', key: 'compare' }, { href: '/sourcing', key: 'sourcing' }];
  return [{ href: '/', key: 'browse' }, { href: '/verify', key: 'verify' }];
}
