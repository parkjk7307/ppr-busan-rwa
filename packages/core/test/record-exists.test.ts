import { describe, it, expect } from 'vitest';
import { SAS_ACCOUNT_KIND, SAS_PROGRAM_ADDRESS, recordExists } from '../src';

// 설계서 6.4절 B2: "기록 있음"은 owner == SAS && data.length > 0일 때만(중계 서버·판정기·화면이 같은 규칙)
describe('recordExists(B2)', () => {
  it('SAS 소유이고 자료가 있으면 참', () => {
    expect(recordExists({ owner: SAS_PROGRAM_ADDRESS, dataLength: 253 })).toBe(true);
  });
  it('계정 없음, 남이 돈만 보낸 시스템 계정, SAS 소유지만 자료가 빈 계정은 거짓', () => {
    expect(recordExists(null)).toBe(false);
    expect(recordExists(undefined)).toBe(false);
    expect(recordExists({ owner: '11111111111111111111111111111111', dataLength: 0 })).toBe(false);
    expect(recordExists({ owner: '11111111111111111111111111111111', dataLength: 253 })).toBe(false);
    expect(recordExists({ owner: SAS_PROGRAM_ADDRESS, dataLength: 0 })).toBe(false);
  });
  it('SAS 계정 종류: 발급 권한 0, 양식 1, 기록 2(W0 5번, D-C2-2)', () => {
    expect(SAS_ACCOUNT_KIND).toEqual({ credential: 0, schema: 1, attestation: 2 });
  });
});
