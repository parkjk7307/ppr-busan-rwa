/**
 * 2판 S2 공통 틀의 작은 계산: 폰 아래 탭(lib/shell.ts), 비교함(lib/compare-tray.ts). (소싱 자리 시험은 S3에서 sourcing.test.ts로 옮김)
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { phoneTabs } from '../lib/shell';
import { TRAY_MAX, clearTray, removeFromTray, resetTrayCache, toggleTray, trayItems } from '../lib/compare-tray';

describe('폰 아래 탭(phoneTabs)', () => {
  it('로그인 안 함: 둘러보기·공개 대조. 승인된 증권사: 둘러보기·비교함·내 소싱', () => {
    expect(phoneTabs(null, ['/'])?.map((x) => x.href)).toEqual(['/', '/verify']);
    expect(phoneTabs({ role: 'firm', kyc: 'pending' }, ['/'])?.map((x) => x.href)).toEqual(['/', '/verify']);
    expect(phoneTabs({ role: 'firm', kyc: 'approved' }, ['/', '/compare', '/sourcing'])?.map((x) => x.href)).toEqual(['/', '/compare', '/sourcing']);
  });
  it('승인된 보유자: 둘러보기·내 자산·올린 문서(설계서 6.3 "보유자는 둘러보기 / 내 자산 / 올린 문서", 2판 M3)', () => {
    expect(phoneTabs({ role: 'holder', kyc: 'approved' }, ['/', '/holder/assets', '/holder/upload', '/holder/requests'])?.map((x) => [x.href, x.key]))
      .toEqual([['/', 'browse'], ['/holder/assets', 'assets'], ['/holder/uploads', 'uploads']]);
    // 검토 중인 보유자는 메뉴가 둘러보기뿐이라 로그인 안 함과 같음
    expect(phoneTabs({ role: 'holder', kyc: 'pending' }, ['/'])?.map((x) => x.href)).toEqual(['/', '/verify']);
  });
  it('운영자, 지갑 역할 메뉴가 더해진 보유자는 아래 탭 없이 위쪽 메뉴 그대로', () => {
    expect(phoneTabs({ role: 'operator', kyc: 'approved' }, ['/admin/kyc', '/admin/holders'])).toBeNull();
    expect(phoneTabs({ role: 'holder', kyc: 'approved' }, ['/', '/holder/assets', '/holder/upload', '/holder/requests', '/admin/holders'])).toBeNull();
  });
});

describe('비교함(compare-tray)', () => {
  beforeEach(() => { clearTray(); resetTrayCache(); });
  it('3곳까지 담은 차례 그대로, 넷째는 full, 다시 누르면 빠짐', () => {
    expect(TRAY_MAX).toBe(3);
    expect(toggleTray('a')).toBe('added');
    expect(toggleTray('b')).toBe('added');
    expect(toggleTray('c')).toBe('added');
    expect(toggleTray('d')).toBe('full');
    expect([...trayItems()]).toEqual(['a', 'b', 'c']);
    expect(toggleTray('b')).toBe('removed');
    removeFromTray('a');
    expect([...trayItems()]).toEqual(['c']);
  });
});
