import { SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS } from 'sas-lib';
import type { Check } from './types';

// 설계서 1절의 기대값(저장소 해설). 비교용으로만 이 파일에 적음.
const EXPECTED = '22zoJMtdu4tQc2PzL74ZUT7FrwgB1Udec8DdW4yw4BdG';

export const check: Check = async () => {
  const actual = SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS as string;
  return {
    no: '1',
    what: '`sas-lib`이 내보내는 프로그램 주소를 출력',
    expected: `1절의 주소와 같음 (${EXPECTED})`,
    actual: `SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS = ${actual}`,
    verdict: actual === EXPECTED ? '같음' : '다름',
    chk: '',
  };
};
