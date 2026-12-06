/** @ppr/core의 SAS 프로그램 주소가 sas-lib의 상수와 같은가(판정기는 sas-lib에 기대지 않음, P2 최종 검토 D-51) */
import { describe, it, expect } from 'vitest';
import { SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS } from 'sas-lib';
import { SAS_PROGRAM_ADDRESS } from '@ppr/core';

describe('SAS_PROGRAM_ADDRESS', () => {
  it('sas-lib의 SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS와 같음', () => {
    expect(SAS_PROGRAM_ADDRESS).toBe(SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS);
  });
});
