/**
 * 라이브 데모에 더하는 시연 고객사 20곳(live-demo 브랜치에만, DECISIONS D-LIVE-27, 사용자 요청 2026-12-08:
 * "필수 문서가 다 채워진 기업들이나 다양하게 상황을 볼 수 있게 자산을 30개쯤"). 순수 함수: 체인·서버에 닿지 않음.
 * - 고객사 20곳(seed-holder-11~30), 자산 20건. 자산 종류 열 가지를 두 번씩. 기존 10건 + 해상풍력과 합쳐 31건.
 * - 회사·자산 이름과 식별값은 모두 지어낸 것이고 "모의"가 붙음.
 * - 상황을 섞음: 필수 문서(@ppr/core requiredDocs)를 모두 갖춘 곳, 한두 개 남은 곳, 절반쯤인 곳, 두 개뿐인 곳.
 *   없는 문서는 lacks에 문서 종류 key로 적음. 달마다 올리는 문서는 more로 몇 달 치를 더함.
 * - 심는 것은 mock-holders 서비스(scripts/live-mock-holders.ts → lib/demo-bootstrap.ts demoExtraHolders).
 */
import { DOC_TYPE, requiredDocs } from '@ppr/core';
import type { PlanAssetV2, PlanDoc, PlanHolderV2 } from './seed-plan-v2';

const KEY = Object.fromEntries(DOC_TYPE.map((d) => [d.code, d.key])) as Record<number, string>;
const CODE = Object.fromEntries(DOC_TYPE.map((d) => [d.key, d.code])) as Record<string, number>;

/** 문서 종류마다 모의 파일 이름과 기간(YYYY·YYYY-MM·빈 글) */
const FILE: Record<string, { period: string; fileName: string }> = {
  appraisal: { period: '2026', fileName: '감정평가서.pdf' },
  ownership: { period: '2025', fileName: '소유권_증빙.pdf' },
  insurance: { period: '2026', fileName: '보험증권_2026.pdf' },
  inspection: { period: '2026-11', fileName: '점검_보관_보고서_11월.pdf' },
  contract: { period: '2026', fileName: '계약서.pdf' },
  settlement: { period: '2026-11', fileName: '정산_내역_11월.pdf' },
  financials: { period: '2025', fileName: '재무제표_2025.pdf' },
  business: { period: '', fileName: '사업자_정보.pdf' },
  market: { period: '2026-11', fileName: '시세_거래_내역_11월.pdf' },
  provenance: { period: '', fileName: '출처_이력.pdf' },
  photos: { period: '2026-10', fileName: '현황_사진.pdf' },
  tax: { period: '2025', fileName: '세금_신고_2025.pdf' },
  encumbrance: { period: '2026', fileName: '권리_관계.pdf' },
  permit: { period: '2024', fileName: '인허가.pdf' },
  official: { period: '2026', fileName: '공문.pdf' },
};

type Extra = {
  n: number; company: string; category: number; name: string; region: string; rawId: string; howItEarns: string;
  /** 고객사가 쓴 소개(모의): 어떤 회사인지, 무슨 일을 하는지, 이 자산이 무엇인지 */
  intro: string;
  /** 필수 문서 가운데 아직 없는 것(문서 종류 key) */
  lacks?: string[];
  /** 달마다 올리는 문서의 지난달 치: [문서 종류 key, 기간, 파일 이름] */
  more?: [string, string, string][];
};

const EXTRA: Extra[] = [
  { n: 11, company: '모의 조각 공방 K사', category: 1, name: '모의 현대 조각 소장품 8점', region: '부산', rawId: 'MOCK-ART-0108', intro: '[모의 소개] 모의 조각 공방 K사는 부산에서 현대 조각 작품을 소장하고 관리하는 회사예요. 작품을 미술관과 기업 로비에 빌려주고 대여료를 받아요. 이 자산은 현대 조각 소장품 8점이에요.',
    howItEarns: '미술관과 기업 로비에 빌려주고 대여료를 받아요.' },
  { n: 12, company: '모의 음악 L사', category: 2, name: '모의 드라마 음악 저작권 묶음', region: '서울', rawId: 'MOCK-IP-0112', intro: '[모의 소개] 모의 음악 L사는 서울에서 드라마에 쓰이는 음악을 만들고 관리하는 음악 회사예요. 방송과 음원 서비스에서 나오는 사용료를 달마다 정산 받아요. 이 자산은 드라마 음악 저작권 묶음이에요.',
    howItEarns: '방송과 음원 서비스에서 나오는 사용료를 달마다 정산 받아요.', more: [['settlement', '2026-10', '정산_내역_10월.pdf'], ['settlement', '2026-09', '정산_내역_9월.pdf']] },
  { n: 13, company: '모의 축산 M사', category: 3, name: '모의 비육우 120두', region: '경북', rawId: 'MOCK-COW-0120', intro: '[모의 소개] 모의 축산 M사는 경북에서 비육우를 길러 출하하는 축산 회사예요. 송아지를 들여와 다 키운 뒤 출하하고 대금을 받아요. 이 자산은 농장에서 기르는 비육우 120두예요.',
    howItEarns: '다 키운 소를 출하하고 받는 대금이 주된 수입이에요.', lacks: ['insurance'] },
  { n: 14, company: '모의 와이너리 N사', category: 4, name: '모의 와인 숙성 재고 2,000병', region: '충북', rawId: 'MOCK-WINE-2000', intro: '[모의 소개] 모의 와이너리 N사는 충북에서 포도를 길러 와인을 빚는 양조장이에요. 빚은 와인을 저장고에서 숙성한 뒤 식당과 가게에 나눠 팔아요. 이 자산은 숙성 중인 와인 2,000병이에요.',
    howItEarns: '숙성을 마친 와인을 식당과 가게에 나눠 팔아요.', more: [['inspection', '2026-10', '점검_보관_보고서_10월.pdf']] },
  { n: 15, company: '모의 항공 정비 O사', category: 5, name: '모의 항공기 엔진 1기', region: '인천', rawId: 'MOCK-ENG-0115', intro: '[모의 소개] 모의 항공 정비 O사는 인천에서 항공기 엔진을 정비하고 빌려주는 회사예요. 항공사에 엔진을 빌려주고 달마다 임대료를 받아요. 이 자산은 빌려주고 있는 항공기 엔진 1기예요.',
    howItEarns: '항공사에 엔진을 빌려주고 달마다 임대료를 받아요.' },
  { n: 16, company: '모의 풍력 P사', category: 6, name: '모의 육상 풍력 3기', region: '강원', rawId: 'MOCK-WIND-0116', intro: '[모의 소개] 모의 풍력 P사는 강원도 산지에서 풍력 발전기를 운영하는 발전 회사예요. 만든 전기를 팔고 달마다 정산을 받아요. 이 자산은 운영 중인 육상 풍력 발전기 3기예요.',
    howItEarns: '만든 전기를 팔아 달마다 정산 받아요.', lacks: ['appraisal'], more: [['settlement', '2026-10', '정산_내역_10월.pdf']] },
  { n: 17, company: '모의 자산 관리 Q사', category: 7, name: '모의 오피스 빌딩 지분 15%', region: '서울', rawId: 'MOCK-BLD-0015', intro: '[모의 소개] 모의 자산 관리 Q사는 서울의 오피스 빌딩을 여러 투자자와 함께 갖고 관리하는 회사예요. 입주 회사에서 임대료를 받아 지분만큼 나눠요. 이 자산은 오피스 빌딩 지분 15%예요.',
    howItEarns: '입주 회사의 임대료를 지분만큼 나눠 받아요.' },
  { n: 18, company: '모의 식자재 R사', category: 8, name: '모의 식자재 납품 채권 묶음', region: '부산', rawId: 'MOCK-AR-0118', intro: '[모의 소개] 모의 식자재 R사는 부산에서 식당과 급식 업체에 식자재를 납품하는 회사예요. 물건을 먼저 보내고 대금은 나중에 받아요. 이 자산은 거래처에서 받을 식자재 납품 채권 묶음이에요.',
    howItEarns: '식당과 급식 업체가 갚는 납품 대금이 들어와요.', lacks: ['appraisal', 'insurance'] },
  { n: 19, company: '모의 바이오 S사', category: 9, name: '모의 진단 기술 특허 5건', region: '경기', rawId: 'MOCK-PAT-0005', intro: '[모의 소개] 모의 바이오 S사는 경기도에서 진단 기술을 연구하는 회사예요. 개발한 기술을 특허로 등록하고, 그 기술을 쓰는 회사에서 사용료를 받아요. 이 자산은 진단 기술 특허 5건이에요.',
    howItEarns: '기술을 쓰는 회사에서 사용료를 받아요.' },
  { n: 20, company: '모의 중장비 T사', category: 10, name: '모의 타워크레인 6대', region: '경기', rawId: 'MOCK-ETC-0020', intro: '[모의 소개] 모의 중장비 T사는 경기도에서 타워크레인을 갖고 건설 현장에 빌려주는 회사예요. 현장마다 설치와 해체를 맡고 임대료를 받아요. 이 자산은 타워크레인 6대예요.',
    howItEarns: '건설 현장에 빌려주고 임대료를 받아요.', lacks: ['appraisal', 'financials', 'official'] },
  { n: 21, company: '모의 사진 재단 U사', category: 1, name: '모의 사진 작품 컬렉션 30점', region: '광주', rawId: 'MOCK-ART-0130', intro: '[모의 소개] 모의 사진 재단 U사는 광주에서 사진 작품을 모으고 전시하는 재단이에요. 작품을 전시에 빌려주고 책과 광고에 쓰도록 허락해 주고 사용료를 받아요. 이 자산은 사진 작품 컬렉션 30점이에요.',
    howItEarns: '전시 대여료와 사용 허락료를 받아요.', lacks: ['appraisal', 'insurance', 'financials', 'provenance', 'photos'] },
  { n: 22, company: '모의 게임 V사', category: 2, name: '모의 게임 캐릭터 IP 묶음', region: '경기', rawId: 'MOCK-IP-0122', intro: '[모의 소개] 모의 게임 V사는 경기도에서 게임을 만들고 캐릭터를 관리하는 게임 회사예요. 캐릭터 상품과 2차 사용에서 나오는 사용료를 받아요. 이 자산은 게임 캐릭터 IP 묶음이에요.',
    howItEarns: '캐릭터 상품과 2차 사용에서 나오는 사용료를 받아요.', lacks: ['insurance'], more: [['settlement', '2026-10', '정산_내역_10월.pdf']] },
  { n: 23, company: '모의 양돈 W사', category: 3, name: '모의 양돈 농장 출하 물량', region: '충남', rawId: 'MOCK-PIG-0123', intro: '[모의 소개] 모의 양돈 W사는 충남에서 돼지를 길러 달마다 출하하는 양돈 회사예요. 출하할 때마다 대금을 받아요. 이 자산은 농장에서 달마다 출하하는 물량이에요.',
    howItEarns: '달마다 돼지를 출하하고 대금을 받아요.', more: [['inspection', '2026-10', '점검_보관_보고서_10월.pdf']] },
  { n: 24, company: '모의 양조장 X사', category: 4, name: '모의 전통주 숙성 재고 500독', region: '전북', rawId: 'MOCK-LIQ-0500', intro: '[모의 소개] 모의 양조장 X사는 전북에서 전통주를 빚어 독에 익히는 양조장이에요. 익은 술을 병에 담아 계절마다 나눠 팔아요. 이 자산은 숙성 중인 전통주 500독이에요.',
    howItEarns: '익은 술을 병에 담아 계절마다 나눠 팔아요.', lacks: ['appraisal', 'provenance'] },
  { n: 25, company: '모의 선박 관리 Y사', category: 5, name: '모의 벌크선 추진 엔진 1기', region: '울산', rawId: 'MOCK-ENG-0125', intro: '[모의 소개] 모의 선박 관리 Y사는 울산에서 선박 기관을 관리하고 선사에 빌려주는 회사예요. 정비를 맡고 임대료를 받아요. 이 자산은 벌크선 추진 엔진 1기예요.',
    howItEarns: '선사에 빌려주고 임대료를 받아요.', lacks: ['appraisal', 'insurance', 'permit'] },
  { n: 26, company: '모의 수소 에너지 Z사', category: 6, name: '모의 연료전지 발전 설비 2MW', region: '인천', rawId: 'MOCK-FC-2000', intro: '[모의 소개] 모의 수소 에너지 Z사는 인천에서 연료전지 발전 설비를 운영하는 발전 회사예요. 만든 전기와 열을 팔고 달마다 정산을 받아요. 이 자산은 2MW 연료전지 발전 설비예요.',
    howItEarns: '만든 전기와 열을 팔아 달마다 정산 받아요.', more: [['settlement', '2026-10', '정산_내역_10월.pdf'], ['settlement', '2026-09', '정산_내역_9월.pdf']] },
  { n: 27, company: '모의 물류 개발 가사', category: 7, name: '모의 물류센터 지분 10%', region: '경기', rawId: 'MOCK-WH-0110', intro: '[모의 소개] 모의 물류 개발 가사는 경기도에 물류센터를 짓고 운영하는 회사예요. 입주한 물류 회사에서 임대료를 받아 지분만큼 나눠요. 이 자산은 물류센터 지분 10%예요.',
    howItEarns: '입주한 물류 회사의 임대료를 지분만큼 나눠 받아요.', lacks: ['tax'] },
  { n: 28, company: '모의 렌털 나사', category: 8, name: '모의 장비 렌털료 채권 묶음', region: '대구', rawId: 'MOCK-AR-0128', intro: '[모의 소개] 모의 렌털 나사는 대구에서 사무 장비와 기계를 회사에 빌려주는 렌털 회사예요. 빌려 쓴 회사가 달마다 렌털료를 내요. 이 자산은 받을 렌털료 채권 묶음이에요.',
    howItEarns: '장비를 빌려 쓴 회사가 달마다 내는 렌털료가 들어와요.', more: [['settlement', '2026-10', '정산_내역_10월.pdf']] },
  { n: 29, company: '모의 소재 연구 다사', category: 9, name: '모의 반도체 소재 특허 2건', region: '충북', rawId: 'MOCK-PAT-0102', intro: '[모의 소개] 모의 소재 연구 다사는 충북에서 반도체 소재를 연구하는 회사예요. 개발한 기술을 특허로 등록하고 실시권을 준 회사에서 사용료를 받아요. 이 자산은 반도체 소재 특허 2건이에요.',
    howItEarns: '실시권을 준 회사에서 사용료를 받아요.', lacks: ['appraisal', 'insurance', 'financials', 'contract', 'encumbrance'] },
  { n: 30, company: '모의 수산 라사', category: 10, name: '모의 양식장 설비', region: '전남', rawId: 'MOCK-ETC-0030', intro: '[모의 소개] 모의 수산 라사는 전남 바닷가에서 수산물을 기르는 양식 회사예요. 기른 수산물을 도매 시장과 가공 업체에 내보내요. 이 자산은 양식장의 설비예요.',
    howItEarns: '기른 수산물을 출하하고 대금을 받아요.', lacks: ['insurance', 'official'] },
];

function assetOf(x: Extra): PlanAssetV2 {
  const lacks = new Set(x.lacks ?? []);
  const need = requiredDocs(x.category).map((c) => KEY[c]!);
  for (const k of lacks) if (!need.includes(k)) throw new Error(`${x.name}: ${k}는 이 자산 종류의 필수 문서가 아님`);
  const docs: PlanDoc[] = need.filter((k) => !lacks.has(k)).map((k) => ({ docType: CODE[k]!, ...FILE[k]! }));
  for (const [k, period, fileName] of x.more ?? []) docs.push({ docType: CODE[k]!, period, fileName });
  return { category: x.category, name: x.name, region: x.region, howItEarns: x.howItEarns, rawId: x.rawId, docs, intro: x.intro };
}

export function extraHoldersPlan(): PlanHolderV2[] {
  return EXTRA.map((x) => {
    const key = `seed-holder-${String(x.n).padStart(2, '0')}`;
    return { key, company: x.company, email: `${key}@demo.ppr.test`, assets: [assetOf(x)] };
  });
}

/** 그 자산에 아직 없는 필수 문서 수 */
export function missingRequired(a: Pick<PlanAssetV2, 'category' | 'docs'>): number {
  const have = new Set(a.docs.map((d) => d.docType));
  return requiredDocs(a.category).filter((c) => !have.has(c)).length;
}
