// 자산 종류와 문서 종류의 목록(결정 (가), ADR-0008). label은 스크립트용 한국어 이름이고,
// 화면의 글자는 apps/web/lib/copy.ts에 따로 모읍니다.
export const ASSET_CATEGORY: { code: number; key: string; label: string }[] = [
  { code: 1, key: 'art', label: '미술품' },
  { code: 2, key: 'ip', label: '저작권·IP' },
  { code: 3, key: 'hanwoo', label: '한우·농축산' },
  { code: 4, key: 'liquor', label: '와인·위스키 재고' },
  { code: 5, key: 'ship_engine', label: '선박·항공기 엔진' },
  { code: 6, key: 'energy', label: '에너지 설비' },
  { code: 7, key: 'real_estate', label: '부동산 지분' },
  { code: 8, key: 'receivable', label: '매출채권' },
  { code: 9, key: 'patent', label: '특허' },
  { code: 10, key: 'other', label: '기타' },
];

export const DOC_TYPE: { code: number; key: string; label: string }[] = [
  { code: 1, key: 'appraisal', label: '감정평가서' },
  { code: 2, key: 'ownership', label: '소유권 증빙' },
  { code: 3, key: 'insurance', label: '보험증권' },
  { code: 4, key: 'inspection', label: '점검·보관 보고서' },
  { code: 5, key: 'contract', label: '계약서' },
  { code: 6, key: 'settlement', label: '정산 내역' },
  { code: 7, key: 'financials', label: '재무제표' },
  { code: 8, key: 'business', label: '사업자 정보' },
  { code: 9, key: 'market', label: '시세·거래 내역' },
  { code: 10, key: 'provenance', label: '출처·이력 증빙' },
  { code: 11, key: 'photos', label: '현황 사진 기록' },
  { code: 12, key: 'tax', label: '세금 신고' },
  { code: 13, key: 'encumbrance', label: '담보·권리 관계' },
  { code: 14, key: 'permit', label: '인허가' },
  { code: 15, key: 'official', label: '기타 공문' },
];

/** 직접 입력 문서는 0x8000~0xFFFF */
export const CUSTOM_DOC_TYPE_MIN = 0x8000;

// 공통 다섯(감정평가서, 소유권 증빙, 보험증권, 재무제표, 사업자 정보) + 종류별 둘. 플랫폼 기본값(DECISIONS 결정 (가))
const CORE = [1, 2, 3, 7, 8];
const EXTRA: Record<number, number[]> = {
  1: [10, 11], 2: [5, 6], 3: [4, 10], 4: [4, 10], 5: [4, 14],
  6: [6, 14], 7: [13, 12], 8: [5, 6], 9: [5, 13], 10: [15],
};

export function requiredDocs(category: number): number[] {
  const extra = EXTRA[category];
  if (!extra) throw new RangeError(`category: 1..10 범위의 자산 종류여야 합니다 (받은 값 ${category})`);
  return [...CORE, ...extra];
}

export function isCustomDocType(code: number): boolean {
  return Number.isInteger(code) && code >= CUSTOM_DOC_TYPE_MIN && code <= 0xffff;
}
