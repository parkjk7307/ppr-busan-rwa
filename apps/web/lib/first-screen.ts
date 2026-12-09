/**
 * 첫 화면을 로그인 화면으로(live-demo 브랜치, 데모 모드에만, DECISIONS D-LIVE-25, 사용자 결정 2026-12-08).
 * - 데모 모드(NEXT_PUBLIC_DEMO_LOGIN=1)에서 로그인하지 않은 사람이 둘러보기(/)에 오면 로그인 화면으로 보냄
 * - 로그인 화면의 "로그인 없이 둘러보기"를 누른 탭은 보내지 않음(이 탭에만 기억, sessionStorage). 둘러보기는 여전히 로그인 없이 볼 수 있음
 * - 자산 상세·공개 대조 같은 다른 주소는 그대로(보내지 않음)
 */
export const BROWSE_ANON_KEY = 'ppr:browse-anon';

function defaultStorage(): Storage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}

export function startsAtLogin(p: { demoLogin: boolean; ready: boolean; signedIn: boolean; choseAnon: boolean }): boolean {
  return p.demoLogin && p.ready && !p.signedIn && !p.choseAnon;
}

export function readChoseAnon(storage: Storage | null = defaultStorage()): boolean {
  try {
    return storage?.getItem(BROWSE_ANON_KEY) === '1';
  } catch {
    return false;
  }
}

export function markChoseAnon(storage: Storage | null = defaultStorage()): void {
  try {
    storage?.setItem(BROWSE_ANON_KEY, '1');
  } catch {
    // 저장이 막혀 있으면 이번 한 번만 둘러보기로 감
  }
}
