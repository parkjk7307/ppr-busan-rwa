/**
 * 2판 시연 자료 계획(2판 M2, 설계서 5.8절 "다양한 자산 종류, 허구 이름, 모의 표시"). 순수 함수: 체인·서버에 닿지 않음.
 * - 고객사 10곳, 자산 10건(자산 종류 10가지를 한 번씩). 회사·자산 이름과 식별값은 모두 지어낸 것이고 "모의"가 붙음.
 * - 문서는 자산마다 3~6건(문서 종류는 @ppr/core DOC_TYPE 번호). 직접 입력 문서(customName)는 서버가 0x8000부터 번호를 줌.
 * - 고쳐 올리기(정정)는 fixOf = 같은 자산 docs 안의 원본 차례. 원본 바로 뒤가 아니어도 됨(원본보다 뒤에만 있으면).
 * - 원본 파일 바이트(mockDocFile)는 "모의" 표시가 든 몇 줄의 글. 회사 이름·실제 식별값·정확한 금액이 없음.
 */
import { DOC_TYPE } from '@ppr/core';

export type PlanDoc = {
  /** 플랫폼 문서 종류(1~15). 직접 입력 문서면 없음 */
  docType?: number;
  /** 직접 입력 문서의 이름(서버 doc_labels가 번호를 줌) */
  customName?: string;
  /** 어느 기간 문서인가요(YYYY·YYYY-MM·빈 글). 체인에는 없고 중계 서버에만 */
  period: string;
  fileName: string;
  /** 고쳐 올리기: 같은 자산 docs의 원본 차례 */
  fixOf?: number;
  /** 고치는 까닭: 1 입력 실수, 2 원본 교체, 3 그 밖 */
  reason?: 1 | 2 | 3;
};
export type PlanAssetV2 = {
  category: number; name: string; region: string; howItEarns: string; rawId: string; docs: PlanDoc[];
  /** 고객사가 쓴 소개(모의, D-LIVE-33): 어떤 회사인지, 무슨 일을 하는지, 이 자산이 무엇인지. "[모의 소개]"로 시작, 500자 안. 서버의 소개 칸에만(체인에 없음) */
  intro?: string;
};
export type PlanHolderV2 = { key: string; company: string; email: string; assets: PlanAssetV2[] };

const D = Object.fromEntries(DOC_TYPE.map((d) => [d.key, d.code])) as Record<string, number>;
const doc = (key: string, period: string, fileName: string): PlanDoc => ({ docType: D[key], period, fileName });
const holder = (n: number, company: string, a: PlanAssetV2): PlanHolderV2 => ({
  key: `seed-holder-${String(n).padStart(2, '0')}`, company, email: `seed-holder-${String(n).padStart(2, '0')}@demo.ppr.test`, assets: [a],
});

export function seedPlanV2(): { holders: PlanHolderV2[] } {
  return {
    holders: [
      holder(1, '모의 증류소 A사', {
        category: 4, name: '모의 위스키 숙성 원액 300캐스크', region: '경기', rawId: 'MOCK-CASK-0300',
        intro: '[모의 소개] 모의 증류소 A사는 경기도에서 위스키 원액을 만들어 오크통에 숙성하는 증류소예요. 숙성을 마친 원액은 병입 업체에 나눠 팔아요. 이 자산은 숙성 창고에 있는 원액 300캐스크예요.',
        howItEarns: '숙성을 마친 원액을 병입 업체에 나눠 팔아요. 판매·정산 내역이 달마다 올라와요.',
        docs: [
          doc('ownership', '2025', '소유권_증빙.pdf'),
          doc('insurance', '2026', '보험증권_2026.pdf'),
          doc('inspection', '2026-10', '보관_보고서_10월.pdf'),
          doc('inspection', '2026-11', '보관_보고서_11월.pdf'),
          { customName: '모의 보관 계약', period: '2026-09', fileName: '보관_계약_갱신본.pdf' },
          { docType: D.inspection, period: '2026-11', fileName: '보관_보고서_11월_고친판.pdf', fixOf: 3, reason: 1 },
        ],
      }),
      holder(2, '모의 갤러리 B사', {
        category: 1, name: '모의 근대 회화 연작 12점', region: '서울', rawId: 'MOCK-ART-0012',
        intro: '[모의 소개] 모의 갤러리 B사는 서울에서 근대 미술 작품을 소장하고 전시를 여는 갤러리예요. 소장품을 미술관과 기업에 빌려주고 도록을 만들어 팔아요. 이 자산은 근대 회화 연작 12점이에요.',
        howItEarns: '전시 대여료와 도록 판매로 수익이 나요.',
        docs: [doc('appraisal', '2026', '감정평가서.pdf'), doc('provenance', '', '출처_이력.pdf'), doc('photos', '2026-10', '현황_사진.pdf'), doc('insurance', '2026', '보험증권.pdf')],
      }),
      holder(3, '모의 콘텐츠 C사', {
        category: 2, name: '모의 웹툰 연재작 판권 묶음', region: '서울', rawId: 'MOCK-IP-0007',
        intro: '[모의 소개] 모의 콘텐츠 C사는 서울에서 웹툰을 기획하고 연재하는 콘텐츠 회사예요. 연재 플랫폼에서 나오는 수익과 영상·상품 같은 2차 사용료를 받아요. 이 자산은 연재 중인 작품들의 판권 묶음이에요.',
        howItEarns: '플랫폼 연재 수익과 2차 사용료를 나눠 받아요.',
        docs: [doc('contract', '2026', '연재_계약서.pdf'), doc('settlement', '2026-10', '정산_10월.pdf'), doc('settlement', '2026-11', '정산_11월.pdf')],
      }),
      holder(4, '모의 농장 D사', {
        category: 3, name: '모의 한우 번식우 40두', region: '전남', rawId: 'MOCK-COW-0040',
        intro: '[모의 소개] 모의 농장 D사는 전남에서 한우 번식우를 기르는 농장이에요. 송아지를 낳아 길러 출하하는 일이 주된 사업이에요. 이 자산은 농장에서 기르는 번식우 40두예요.',
        howItEarns: '송아지 출하 대금이 주된 수입이에요.',
        docs: [doc('inspection', '2026-09', '사육_점검표.pdf'), doc('provenance', '', '이력_번호_목록.pdf'), doc('insurance', '2026', '가축_보험.pdf')],
      }),
      holder(5, '모의 해운 E사', {
        category: 5, name: '모의 선박 주기관 2기', region: '부산', rawId: 'MOCK-ENG-0002',
        intro: '[모의 소개] 모의 해운 E사는 부산에서 선박 기관을 사서 선사에 오래 빌려주는 회사예요. 정비 기록과 선급 증서를 갖추고 임대료를 받아요. 이 자산은 선박 주기관 2기예요.',
        howItEarns: '선사에 장기 임대하고 임대료를 받아요.',
        docs: [doc('inspection', '2026-08', '정비_기록.pdf'), doc('permit', '2025', '선급_증서.pdf'), doc('insurance', '2026', '보험증권.pdf'), doc('financials', '2025', '재무제표_2025.pdf')],
      }),
      holder(6, '모의 에너지 F사', {
        category: 6, name: '모의 지붕 태양광 1.2MW', region: '충남', rawId: 'MOCK-PV-1200',
        intro: '[모의 소개] 모의 에너지 F사는 충남의 공장 지붕에 태양광 설비를 올려 전기를 만드는 발전 회사예요. 만든 전기를 팔고 달마다 정산을 받아요. 이 자산은 1.2MW 지붕 태양광 설비예요.',
        howItEarns: '생산한 전력을 팔아 달마다 정산 받아요.',
        docs: [doc('settlement', '2026-10', '발전_정산_10월.pdf'), doc('settlement', '2026-11', '발전_정산_11월.pdf'), doc('permit', '2024', '사업_허가.pdf')],
      }),
      holder(7, '모의 부동산 G사', {
        category: 7, name: '모의 물류창고 지분 30%', region: '경기', rawId: 'MOCK-WH-0030',
        intro: '[모의 소개] 모의 부동산 G사는 경기도의 물류창고를 여러 투자자와 함께 갖고 운영하는 회사예요. 창고를 빌려 쓰는 회사에서 임대료를 받아 지분만큼 나눠요. 이 자산은 물류창고 지분 30%예요.',
        howItEarns: '임차인의 임대료를 지분만큼 나눠 받아요.',
        docs: [doc('encumbrance', '2026', '등기_권리관계.pdf'), doc('tax', '2025', '재산세_신고.pdf'), doc('appraisal', '2026', '감정평가서.pdf')],
      }),
      holder(8, '모의 유통 H사', {
        category: 8, name: '모의 납품 대금 채권 묶음', region: '대구', rawId: 'MOCK-AR-0101',
        intro: '[모의 소개] 모의 유통 H사는 대구에서 생활용품을 거래처에 납품하는 유통 회사예요. 물건을 먼저 보내고 대금은 나중에 받아요. 이 자산은 거래처에서 받을 납품 대금 채권 묶음이에요.',
        howItEarns: '거래처가 갚는 납품 대금이 들어와요.',
        docs: [doc('contract', '2026', '납품_계약서.pdf'), doc('settlement', '2026-11', '회수_내역_11월.pdf'), doc('business', '2026', '사업자_정보.pdf')],
      }),
      holder(9, '모의 연구소 I사', {
        category: 9, name: '모의 배터리 소재 특허 3건', region: '대전', rawId: 'MOCK-PAT-0003',
        intro: '[모의 소개] 모의 연구소 I사는 대전에서 배터리 소재를 연구하는 회사예요. 개발한 기술을 특허로 등록하고, 그 기술을 쓰는 회사에서 사용료를 받아요. 이 자산은 배터리 소재 특허 3건이에요.',
        howItEarns: '실시권을 준 회사에서 사용료를 받아요.',
        docs: [doc('contract', '2026', '실시권_계약서.pdf'), doc('encumbrance', '', '권리_관계.pdf'), doc('market', '2026-10', '사용료_내역.pdf')],
      }),
      holder(10, '모의 상사 J사', {
        category: 10, name: '모의 냉동 수산물 보관 재고', region: '제주', rawId: 'MOCK-ETC-0010',
        intro: '[모의 소개] 모의 상사 J사는 제주에서 수산물을 사들여 냉동 창고에 보관했다가 파는 회사예요. 계절마다 재고를 나눠 팔아요. 이 자산은 냉동 창고에 보관 중인 수산물 재고예요.',
        howItEarns: '보관한 재고를 계절마다 나눠 팔아요.',
        docs: [doc('official', '2026', '보관_신고.pdf'), doc('inspection', '2026-11', '온도_점검.pdf'), doc('insurance', '2026', '보험증권.pdf')],
      }),
    ],
  };
}

/** 공용 고객사(심사위원용, scripts/live-holder.ts shared). "고객사로 둘러보기"(D-LIVE-8)가 이 계정으로 들어감 */
export const SHARED_HOLDER = { email: 'judge-holder@demo.ppr.test', company: '모의 심사 고객사' } as const;

/**
 * 부산 앞바다 해상풍력 모의 자산(live-demo, DECISIONS D-LIVE-15, 사용자 결정 2026-12-08). 운영 중인 발전소를 가정한 모의 자산.
 * 실제 사업 이름은 쓰지 않음. 에너지 설비(6)의 필수 문서(공통 다섯 + 정산 내역·인허가)를 모두 갖춤
 */
export const WIND_ASSET: PlanAssetV2 = {
  category: 6, name: '부산 앞바다 해상풍력 발전소(모의)', region: '부산', rawId: 'MOCK-WIND-0001',
  intro: '[모의 소개] 모의 심사 고객사는 부산 앞바다에서 해상풍력 발전소를 운영하는 발전 회사예요. 만든 전기와 REC(신재생 에너지 공급 증서)를 팔아 달마다 정산을 받아요. 이 자산은 운영 중인 해상풍력 발전 설비예요. 심사와 시연을 위해 만든 모의 자산이에요.',
  howItEarns: '만든 전기를 팔아 받는 전력 판매 수익과 REC(신재생 에너지 공급 증서) 판매 수익이에요. 정산 내역이 달마다 올라와요.',
  docs: [
    doc('appraisal', '2026', '감정평가서_발전설비.pdf'),
    doc('ownership', '2025', '소유권_증빙_발전설비.pdf'),
    doc('insurance', '2026', '보험증권_2026.pdf'),
    doc('financials', '2025', '재무제표_2025.pdf'),
    doc('business', '', '사업자_정보.pdf'),
    doc('permit', '', '발전사업_허가.pdf'),
    doc('permit', '', '공유수면_점용_사용_허가.pdf'),
    doc('settlement', '2026-09', '전력_판매_정산_9월.pdf'),
    doc('settlement', '2026-10', '전력_판매_정산_10월.pdf'),
    doc('settlement', '2026-11', '전력_판매_정산_11월.pdf'),
    doc('inspection', '2026', '정기검사_결과_2026.pdf'),
    doc('official', '2026-09', 'REC_발급_내역_3분기.pdf'),
  ],
};

export function sharedHolderPlan(): { email: string; company: string; assets: PlanAssetV2[] } {
  return { ...SHARED_HOLDER, assets: [WIND_ASSET] };
}

/** 모의 원본 파일: "모의" 표시와 문서 이름·기간, 몇 줄의 어림 글. 같은 입력이면 같은 바이트 */
export function mockDocFile(assetName: string, docName: string, period: string, n: number): Uint8Array {
  return new TextEncoder().encode([
    '[모의 자료] 시연용으로 지어낸 문서예요. 실제 회사·자산·금액이 아니에요.',
    `자산: ${assetName}`,
    `문서: ${docName}`,
    `기간: ${period || '없음'}`,
    `판: ${n}`,
    '',
  ].join('\n'));
}

export type PlannedUpload = { index: number; docType: number; seq: number; correction: number };

/**
 * 올릴 문서 계획(같은 계획을 다시 돌려도 체인에 있는 것은 건너뜀).
 * - 원본: 문서 종류마다 docs 차례대로 순번 0, 1, …. 체인 카운터(counters[docType] = 다음 순번)보다 작은 순번은 이미 있음.
 * - 고쳐 올리기: 원본의 순번에 정정 순번 1, 2, …(같은 원본을 여러 번 고치면 늘어남). corrections["종류:순번"] = 체인에 있는 가장 큰 정정 순번.
 * customTypes: 직접 입력 문서 이름 → 서버가 준 번호
 */
export function planDocUploads(
  docs: PlanDoc[], chain: { counters: Record<number, number>; corrections: Record<string, number> }, customTypes: Record<string, number> = {},
): PlannedUpload[] {
  const typeOf = (d: PlanDoc): number => {
    if (d.docType !== undefined) return d.docType;
    const t = customTypes[d.customName ?? ''];
    if (t === undefined) throw new Error(`직접 입력 문서의 번호가 없음: ${d.customName}`);
    return t;
  };
  const nextSeq = new Map<number, number>();
  const seqOf = new Map<number, number>();
  const fixCount = new Map<string, number>();
  const out: PlannedUpload[] = [];
  for (const [index, d] of docs.entries()) {
    const docType = typeOf(d);
    if (d.fixOf === undefined) {
      const seq = nextSeq.get(docType) ?? 0;
      nextSeq.set(docType, seq + 1);
      seqOf.set(index, seq);
      if (seq >= (chain.counters[docType] ?? 0)) out.push({ index, docType, seq, correction: 0 });
      continue;
    }
    const seq = seqOf.get(d.fixOf);
    if (seq === undefined) throw new Error(`고쳐 올리기의 원본(${d.fixOf})이 앞에 없음`);
    const key = `${docType}:${seq}`;
    const correction = (fixCount.get(key) ?? 0) + 1;
    fixCount.set(key, correction);
    if (correction > (chain.corrections[key] ?? 0)) out.push({ index, docType, seq, correction });
  }
  return out;
}
