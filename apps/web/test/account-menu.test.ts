import { describe, it, expect } from 'vitest';
import { menuForAccount, menuFor, mergeMenus, menuTestId, roleTag } from '../lib/wallet';
import { COPY } from '../lib/copy';

const hrefs = (m: { href: string }[]) => m.map((x) => x.href);

describe('계정 역할 메뉴(설계서 6.2)', () => {
  it('로그인 안 함: 자산 찾기 + 공개 대조(와이어플로우 "들어오기 공개 대조"의 위쪽 메뉴, D-LIVE-30). 승인 전: 자산 찾기만', () => {
    expect(hrefs(menuForAccount(null))).toEqual(['/', '/verify']);
    expect(menuTestId(menuForAccount(null)[1]!)).toBe('menu-verify');
    expect(hrefs(menuForAccount({ role: 'firm', kyc: 'pending' }))).toEqual(['/']);
  });
  it('증권사: 둘러보기 + 비교함 + 내 소싱(와이어플로우의 위쪽 메뉴, D-LIVE-26. 보낸 연락 요청은 내 소싱의 연락 중으로), 보유자 메뉴 없음', () => {
    expect(hrefs(menuForAccount({ role: 'firm', kyc: 'approved' }))).toEqual(['/', '/compare', '/sourcing']);
    expect(menuTestId(menuForAccount({ role: 'firm', kyc: 'approved' })[1]!)).toBe('menu-compare');
  });
  it('보유자: 자산 찾기 + 내 자산·문서 올리기·올린 문서·받은 연락 요청(와이어플로우의 위쪽 메뉴, D-LIVE-26), 운영자 메뉴 없음', () => {
    expect(hrefs(menuForAccount({ role: 'holder', kyc: 'approved' }))).toEqual(['/', '/holder/assets', '/holder/upload', '/holder/uploads', '/holder/requests']);
    expect(menuTestId(menuForAccount({ role: 'holder', kyc: 'approved' })[3]!)).toBe('menu-holder-uploads');
  });
  it('운영자: 가입 검토 + 보유자 관리만', () => {
    expect(hrefs(menuForAccount({ role: 'operator', kyc: 'approved' }))).toEqual(['/admin/kyc', '/admin/holders']);
    expect(menuTestId(menuForAccount({ role: 'operator', kyc: 'approved' })[0]!)).toBe('menu-admin-kyc');
  });
  it('지갑 메뉴와 합칠 때 같은 길은 한 번만, 차례는 계정 메뉴 먼저', () => {
    const merged = mergeMenus(menuForAccount({ role: 'holder', kyc: 'approved' }), menuFor({ admin: true, holder: true, revokedHolder: false }));
    expect(hrefs(merged)).toEqual(['/', '/holder/assets', '/holder/upload', '/holder/uploads', '/holder/requests', '/admin/holders']);
  });
});

describe('위쪽 틀의 역할 표시(D-LIVE-28: 고객사 화면과 증권사 화면을 한눈에 가름)', () => {
  it('승인된 계정만: 증권사·고객사·운영자', () => {
    expect(roleTag({ role: 'firm', kyc: 'approved' })).toEqual({ role: 'firm', label: COPY.account.roleTag.firm });
    expect(roleTag({ role: 'holder', kyc: 'approved' })).toEqual({ role: 'holder', label: COPY.account.roleTag.holder });
    expect(roleTag({ role: 'operator', kyc: 'approved' })).toEqual({ role: 'operator', label: COPY.account.roleTag.operator });
  });
  it('로그인 안 함·승인 전·역할 없음: 표시 없음', () => {
    expect(roleTag(null)).toBeNull();
    expect(roleTag({ role: 'holder', kyc: 'pending' })).toBeNull();
    expect(roleTag({ role: null, kyc: 'none' })).toBeNull();
  });
  it('글자가 서로 다름(색만으로 가르지 않음)', () => {
    expect(new Set(Object.values(COPY.account.roleTag)).size).toBe(3);
  });
});
