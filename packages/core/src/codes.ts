// 7-1번 탭 3.1절 코드표와 화면용 뜻 (5번 탭 1.2절)
export const ITEM = { OPERATION: 1, PAYMENT: 2, VERIFICATION: 3 } as const;
export const ITEM_LABEL: Record<number, string> = { 1: "가동", 2: "입금", 3: "검증" };

export const SCHEMA_NAME: Record<number, string> = {
  1: "ppr-operation-v1",
  2: "ppr-payment-v1",
  3: "ppr-verification-v1",
};

export const ASSET_TYPE = { SCRUBBER: 1 } as const;
export const ASSET_TYPE_LABEL: Record<number, string> = { 1: "선박 스크러버" };

export const ISSUER_KIND = { HOLDER: 6 } as const;

export const REVOKE_REASON = { NONE: 0, CONTRACT_END: 1, KEY_LEAK: 2, OTHER: 3 } as const;
export const REVOKE_REASON_LABEL: Record<number, string> = {
  0: "없음", 1: "계약 종료", 2: "열쇠 유출", 3: "기타",
};

export const CORRECTION_REASON = { NONE: 0, INPUT_ERROR: 1, DOC_REPLACED: 2, OTHER: 3 } as const;
export const CORRECTION_REASON_LABEL: Record<number, string> = {
  0: "정정 아님", 1: "입력 실수", 2: "원본 교체", 3: "기타",
};
