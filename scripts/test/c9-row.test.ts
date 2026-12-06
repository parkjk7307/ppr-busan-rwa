import { it, expect } from 'vitest';
import { assembleRow9, formatClock, isPublicDevnetHost, type Row9Input } from '../w0/c9-row';
const ms = { ms: 6, found: '30/30/30', retries: 0, failures: 0, calls: 31, timed: '30/30/30' };
const input: Row9Input = { host: 'api.devnet.solana.com', count: 30, slowMs: 3000, derivedOk: true, a: ms, av: ms, b: ms, rawA: '30/30/30', verified: '30/30/30', verifyMs: 8, verifyCalls: 30, clock: '' };
it('체인 시계가 실패해도 방법 숫자와 판정은 남음', () => {
  const r = assembleRow9({ ...input, clock: '체인 시계: 확인 못 함 — 429' });
  expect(r.verdict).toBe('같음');
  expect(r.actual).toContain('체인 시계: 확인 못 함 — 429');
  expect(r.actual).toContain('방법 A: 중앙 6ms');
  expect(r.actual).toContain('원래 30/30/30건');
});
it('방법 A가 모자라면 다름(R3), 느리면 느림 덧붙임', () => {
  const r = assembleRow9({ ...input, a: { ...ms, found: '29/30/30', ms: 4000 } });
  expect(r.verdict).toBe('다름');
  expect(r.actual).toContain('느림');
});
it('시계 문장에 슬롯 칸 수가 나옴', () => {
  expect(formatClock([-1, -2], [0, 1])).toContain('칸 수: 0, 1');
});
it('30건을 찾았어도 시각이 29건만 읽히면 다름', () => {
  const r = assembleRow9({ ...input, a: { ...ms, timed: '30/29/30' } });
  expect(r.verdict).toBe('다름');
  expect(r.actual).toContain('시각 읽힘 30/29/30');
});
it('시각이 모두 읽히면 같음이고 숫자가 행에 나옴', () => {
  const r = assembleRow9(input);
  expect(r.verdict).toBe('같음');
  expect(r.actual).toContain('시각 읽힘 30/30/30');
});
it('공개 개발망이 아닌 주소는 모두 R3 판단 불가, 알려진 공개 주소만 일어나지 않음', () => {
  const nonPublic = ['127.0.0.1:8899', 'localhost:8899', '0.0.0.0:8899', '[::1]:8899', '10.0.0.5:8899', '172.16.3.4:8899', '172.31.0.1:8899', '192.168.0.9:8899',
    'validator.local:8899', 'solana-test-validator:8899', 'evilsolana.com', 'solana.com.attacker.io', 'example.org'];
  for (const host of nonPublic) {
    expect(isPublicDevnetHost(host)).toBe(false);
    const r = assembleRow9({ ...input, host });
    expect(r.actual).toContain('R3 판단 불가(공개 개발망이 아님');
    expect(r.actual).not.toContain('R3 일어나지 않음');
  }
  for (const host of ['api.devnet.solana.com', 'api.devnet.solana.com:443', 'devnet.helius-rpc.com']) expect(isPublicDevnetHost(host)).toBe(true);
  expect(assembleRow9(input).actual).toContain('R3 일어나지 않음');
});
it('시간이 느려도 판정은 그대로이고 느림만 덧붙음(기대 문구와 일치)', () => {
  const r = assembleRow9({ ...input, a: { ...ms, ms: 9000 } });
  expect(r.verdict).toBe('같음');
  expect(r.actual).toContain('느림: 방법 A 중앙값 9000ms > 3000ms');
});
it('계산한 주소가 다르면 방법 B에 표시하고 전체 판정은 다름', () => {
  const r = assembleRow9({ ...input, derivedOk: false });
  expect(r.verdict).toBe('다름');
  expect(r.actual).toContain('방법 B: 주소 계산 불일치');
  expect(r.actual).toContain('주소 계산 불일치');
  expect(r.actual).not.toContain('(다름(R3))');
});
