/**
 * 첫 화면을 로그인 화면으로(live-demo 브랜치, 데모 모드에만, DECISIONS D-LIVE-25, 사용자 결정 2026-12-08: "처음에 로그인 화면부터").
 * - 데모 모드(NEXT_PUBLIC_DEMO_LOGIN=1)에서 로그인하지 않은 사람이 둘러보기(/)에 오면 로그인 화면으로 보냄
 * - 로그인 화면의 "로그인 없이 둘러보기"를 누른 탭은 보내지 않음(둘러보기는 여전히 로그인 없이 볼 수 있음)
 * - 데모 모드가 아니면 지금처럼 둘러보기가 첫 화면
 */
import { describe, it, expect } from 'vitest';
import { BROWSE_ANON_KEY, markChoseAnon, readChoseAnon, startsAtLogin } from '../lib/first-screen';

const mem = (): Storage => {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => { m.set(k, v); }, removeItem: (k) => { m.delete(k); }, clear: () => m.clear(), key: () => null, length: 0 } as Storage;
};

describe('startsAtLogin', () => {
  const on = { demoLogin: true, ready: true, signedIn: false, choseAnon: false };
  it('데모 모드 + 로그인 안 함 + 고르지 않음 → 로그인 화면으로', () => {
    expect(startsAtLogin(on)).toBe(true);
  });
  it('데모 모드가 아니면 보내지 않음', () => {
    expect(startsAtLogin({ ...on, demoLogin: false })).toBe(false);
  });
  it('계정을 아직 읽는 중이면 기다림(보내지 않음)', () => {
    expect(startsAtLogin({ ...on, ready: false })).toBe(false);
  });
  it('로그인했으면 보내지 않음', () => {
    expect(startsAtLogin({ ...on, signedIn: true })).toBe(false);
  });
  it('"로그인 없이 둘러보기"를 고른 탭은 보내지 않음', () => {
    expect(startsAtLogin({ ...on, choseAnon: true })).toBe(false);
  });
});

describe('고른 것을 이 탭에만 기억', () => {
  it('처음에는 false, 누르면 true', () => {
    const s = mem();
    expect(readChoseAnon(s)).toBe(false);
    markChoseAnon(s);
    expect(readChoseAnon(s)).toBe(true);
    expect(s.getItem(BROWSE_ANON_KEY)).toBe('1');
  });
  it('저장소를 쓸 수 없어도 던지지 않음', () => {
    expect(readChoseAnon(null)).toBe(false);
    expect(() => markChoseAnon(null)).not.toThrow();
  });
});
