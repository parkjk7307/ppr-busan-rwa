export const ITEM = { OPERATION: 1, PAYMENT: 2, VERIFICATION: 3 } as const;

export const SCHEMA_NAME: Record<1 | 2 | 3, string> = {
  1: 'ppr-operation-v1',
  2: 'ppr-payment-v1',
  3: 'ppr-verification-v1',
};

export const ASSET_TYPE = { SCRUBBER: 1 } as const;
export const ISSUER_KIND = { HOLDER: 6 } as const;
export const REVOKE_REASON = { NONE: 0, CONTRACT_ENDED: 1, KEY_LEAKED: 2, OTHER: 3 } as const;
export const CORRECTION_REASON = { NONE: 0, INPUT_MISTAKE: 1, ORIGINAL_REPLACED: 2, OTHER: 3 } as const;

// 양식의 칸 (7-1번 5.2절). layout 값: 0 = 1바이트, 2 = 4바이트, 4 = 16바이트
export const SCHEMA_FIELD_NAMES: string[] = ['assetA', 'assetB', 'version', 'period', 'correction', 'docHashA', 'docHashB', 'reason'];
export const SCHEMA_LAYOUT: number[] = [4, 4, 0, 2, 0, 4, 4, 0];

/** 2판 양식 이름(ADR-0006). 자산 종류·문서 종류와 상관없이 하나 */
export const SCHEMA_NAME_V2 = 'ppr-doc-v2';

// 2판 양식의 칸(ADR-0006, 자료 80바이트). layout 값은 SAS 형식 번호: 0 u8, 1 u16, 2 u32, 4 u128(16바이트), 8 i64
export const SCHEMA_FIELD_NAMES_V2: string[] = ['assetA', 'assetB', 'docType', 'seq', 'correction', 'docHashA', 'docHashB', 'reason', 'createdAt'];
export const SCHEMA_LAYOUT_V2: number[] = [4, 4, 1, 2, 0, 4, 4, 0, 8];
