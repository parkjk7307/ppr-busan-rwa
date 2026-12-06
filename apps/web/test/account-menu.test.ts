import { describe, it, expect } from 'vitest';
import { menuForAccount, menuFor, mergeMenus, menuTestId } from '../lib/wallet';

const hrefs = (m: { href: string }[]) => m.map((x) => x.href);

describe('계정 역할 메뉴(설계서 6.2)', () => {
  it('로그인 안 함·승인 전: 자산 찾기만', () => {
    expect(hrefs(menuForAccount(null))).toEqual(['/']);
    expect(hrefs(menuForAccount({ role: 'firm', kyc: 'pending' }))).toEqual(['/']);
  });
  it('증권사: 둘러보기 + 내 소싱(2판 S3: 보낸 연락 요청은 내 소싱의 연락 중으로), 보유자 메뉴 없음', () => {
    expect(hrefs(menuForAccount({ role: 'firm', kyc: 'approved' }))).toEqual(['/', '/sourcing']);
  });
  it('보유자: 자산 찾기 + 내 자산·기록 남기기·받은 연락 요청, 운영자 메뉴 없음', () => {
    expect(hrefs(menuForAccount({ role: 'holder', kyc: 'approved' }))).toEqual(['/', '/holder/assets', '/holder/upload', '/holder/requests']);
  });
  it('운영자: 가입 검토 + 보유자 관리만', () => {
    expect(hrefs(menuForAccount({ role: 'operator', kyc: 'approved' }))).toEqual(['/admin/kyc', '/admin/holders']);
    expect(menuTestId(menuForAccount({ role: 'operator', kyc: 'approved' })[0]!)).toBe('menu-admin-kyc');
  });
  it('지갑 메뉴와 합칠 때 같은 길은 한 번만, 차례는 계정 메뉴 먼저', () => {
    const merged = mergeMenus(menuForAccount({ role: 'holder', kyc: 'approved' }), menuFor({ admin: true, holder: true, revokedHolder: false }));
    expect(hrefs(merged)).toEqual(['/', '/holder/assets', '/holder/upload', '/holder/requests', '/admin/holders']);
  });
});
