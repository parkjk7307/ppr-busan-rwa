/**
 * 서류의 출처 구분(live-demo 브랜치에만, DECISIONS D-LIVE-6, 사용자 결정 2026-12-08, 데모데이용, 정의서 밖).
 * - 발급처가 있는 서류(관청·거래 상대방·검사기관이 내 줌) / 고객사가 만든 서류. 증권사가 어느 서류를 발급처에 다시 물어보면 되는지 알게 하려는 표시
 * - **지금은 문서 종류 기준의 임시값.** 점검·보관 보고서·계약서·재무제표는 외부 기관이 낸 경우도 있음. 서류마다 고객사가 고르게 하는 것은 다음 단계
 * - 체인·서버 형식은 바꾸지 않음(화면에서 종류 번호로만 셈)
 */
import { COPY } from './copy';

/** 발급처가 있는 서류: 감정평가서, 소유권 증빙, 보험증권, 정산 내역, 사업자 정보, 세금 신고, 담보·권리 관계, 인허가, 기타 공문 */
export const ISSUED_DOC_TYPES: number[] = [1, 2, 3, 6, 8, 12, 13, 14, 15];
/** 고객사가 만든 서류: 점검·보관 보고서, 계약서, 재무제표, 시세·거래 내역, 출처·이력 증빙, 현황 사진 기록. 직접 입력(0x8000~)과 모르는 번호도 여기 */
export const SELF_DOC_TYPES: number[] = [4, 5, 7, 9, 10, 11];

export type DocSource = 'issued' | 'self';

export const docSource = (docType: number): DocSource => (ISSUED_DOC_TYPES.includes(docType) ? 'issued' : 'self');

export const docSourceText = (docType: number): string => COPY.market.docSource[docSource(docType)];

/** 기록마다 셈 */
export function docSourceCounts(records: readonly { docType: number }[]): { issued: number; self: number } {
  let issued = 0;
  for (const r of records) if (docSource(r.docType) === 'issued') issued++;
  return { issued, self: records.length - issued };
}
