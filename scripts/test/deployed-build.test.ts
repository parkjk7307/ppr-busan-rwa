import { it, expect } from 'vitest';
import { PROGRAM_DATA_HEADER, deployedMatches } from '../lib/deployed-build';

const so = Uint8Array.from({ length: 1000 }, (_, i) => (i * 7 + 3) % 256);
const pd = (code: Uint8Array, pad = 0) => {
  const d = new Uint8Array(PROGRAM_DATA_HEADER + code.length + pad);
  d.set(code, PROGRAM_DATA_HEADER);
  return d;
};

it('같음: 코드 앞부분이 같으면 뒤에 0이 남아도 통과', () => {
  expect(deployedMatches(pd(so), so).ok).toBe(true);
  expect(deployedMatches(pd(so, 500), so).ok).toBe(true);
});
it('다름: 한 바이트만 달라도 거부, 이유에 두 sha256이 나옴', () => {
  const other = so.slice(); other[999] ^= 1;
  const r = deployedMatches(pd(other, 10), so);
  expect(r.ok).toBe(false);
  expect(r.reason).toMatch(/sha256/);
});
it('프로그램 데이터가 로컬 빌드보다 짧으면 거부', () => {
  const r = deployedMatches(pd(so.slice(0, 900)), so);
  expect(r.ok).toBe(false);
  expect(r.reason).toMatch(/짧음/);
});
it('뒤에 0이 아닌 바이트가 남아 있으면 거부', () => {
  const d = pd(so, 10); d[d.length - 1] = 1;
  const r = deployedMatches(d, so);
  expect(r.ok).toBe(false);
  expect(r.reason).toMatch(/0이 아닌/);
});
