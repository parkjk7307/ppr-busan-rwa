const ascii = (s: string) => new TextEncoder().encode(s);

export const REC_PREFIX: Uint8Array = ascii('ppr:rec:v1');
export const ASSET_PREFIX: Uint8Array = ascii('ppr:asset:v1');
export const RECORD_DATA_SIZE = 71;
/** 2판 기록 고유 번호의 접두어(ADR-0006) */
export const REC_PREFIX_V2: Uint8Array = ascii('ppr:rec:v2');
/** 2판 기록 자료 길이: asset 32 ‖ docType 2 ‖ seq 4 ‖ correction 1 ‖ docHash 32 ‖ reason 1 ‖ createdAt 8 */
export const RECORD_DATA_LEN_V2 = 80;
export const MAX_ITEMS = 4;
export const MAX_VERSIONS = 4;
/** 정정 순번의 최대(1바이트, u8). 정정은 1~255 */
export const MAX_CORRECTION = 255;
export const EMPTY_HASH: Uint8Array = new Uint8Array(32);

/** 기록 계정(SAS attestation)의 크기와 칸의 시작 자리. W0 5번이 잰 값(7-1번 5.5절). 바뀌면 여기만 고침 */
export const ATTESTATION_ACCOUNT_SIZE = 244;
export const ATTESTATION_OFFSETS = { discriminator: 0, nonce: 1, credential: 33, schema: 65, dataLen: 97, data: 101, signer: 172, expiry: 204, tokenAccount: 212 } as const;
/** 2판 기록 계정(자료 80바이트, ADR-0006): 자료 뒤 칸이 9바이트 뒤로 감. tests/record.ts가 실제 계정으로 확인 */
export const ATTESTATION_ACCOUNT_SIZE_V2 = 253;
export const ATTESTATION_OFFSETS_V2 = { discriminator: 0, nonce: 1, credential: 33, schema: 65, dataLen: 97, data: 101, signer: 181, expiry: 213, tokenAccount: 221 } as const;
/** 만료 없음 */
export const EXPIRY_NONE = 0;
/** 만료 0이 거부될 때 쓸 먼 미래 값(2100-01-01, 초). 예비 값(D-08) */
export const FAR_EXPIRY = 4102444800;
/** 증명 규격(SAS) 프로그램 주소(base58). sas-lib의 SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS와 같음(scripts/test/sas-address.test.ts). 판정기가 sas-lib 없이 쓰려고 둠 */
export const SAS_PROGRAM_ADDRESS = '22zoJMtdu4tQc2PzL74ZUT7FrwgB1Udec8DdW4yw4BdG';
/** SAS 계정의 맨 앞 1바이트(계정 종류): 0 발급 권한, 1 양식, 2 기록(W0 5번 "구분값 2", D-C2-2). 걸러 읽기의 memcmp(offset 0) */
export const SAS_ACCOUNT_KIND = { credential: 0, schema: 1, attestation: 2 } as const;

/** "기록 있음"(설계서 6.4절 B2): SAS 소유이고 자료가 비어 있지 않을 때만. 남이 돈만 보낸 시스템 계정은 기록이 아님 */
export function recordExists(a: { owner: string; dataLength: number } | null | undefined): boolean {
  return !!a && a.owner === SAS_PROGRAM_ADDRESS && a.dataLength > 0;
}

/** 글자 수 한도(코드 포인트, 7-1번 14절). 중계 서버와 화면이 같은 값을 씀(P4-11) */
export const MEMO_MAX = 500;
export const CONTACT_MAX = 1000;
/** 공개 소개 0~500자(P4-10). 목록(SCR-01)은 첫 줄을 INTRO_LINE_MAX자에서 자름 */
export const INTRO_MAX = 500;
export const INTRO_LINE_MAX = 60;
/** 전달함 파일 한 건의 최대 크기(20MB, 7-1번 14절) */
export const HANDOFF_MAX_BYTES = 20_971_520;

/** 글자 수를 코드 포인트로 셈(이모지 하나는 1, 서버와 화면이 같은 셈) */
export function codePointLength(s: string): number {
  let n = 0;
  for (const _ of s) n++;
  return n;
}
