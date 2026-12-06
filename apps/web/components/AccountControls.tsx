'use client';
// 위쪽 틀의 이메일 계정 자리(ADR-0005): 로그인하지 않았으면 "이메일로 로그인" 링크, 했으면 이메일과 로그아웃.
// 이름표는 login-link, account-email, account-logout
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { COPY } from '../lib/copy';
import { buttonClass } from './ui/Button';
import { Button } from './ui/Button';
import { useAccount } from './AccountProvider';

export function AccountControls() {
  const { ready, account, logout } = useAccount();
  const router = useRouter();
  if (!ready) return null;
  if (!account) {
    return <Link href="/login" className={buttonClass('line', 'sm')} data-testid="login-link">{COPY.account.loginLink}</Link>;
  }
  return (
    <>
      {/* 2판 S2(캔버스): 회사 이름이 있으면 회사 이름, 없으면 이메일 */}
      <span className="wallet-address account-email" data-testid="account-email" data-user-text="" title={account.email}>{account.company ?? account.email}</span>
      <Button variant="quiet" size="sm" data-testid="account-logout" onClick={() => { logout(); router.push('/'); }}>
        {COPY.account.logout}
      </Button>
    </>
  );
}
