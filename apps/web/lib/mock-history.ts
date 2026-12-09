/**
 * 모의 이력(live-demo 브랜치에만, DECISIONS D-LIVE-5, 사용자 요청 2026-12-08). **이 파일 하나만 지우면 모의 이력이 없어짐**
 * (부르는 곳은 lib/browse-tabs.ts와 components/market/FactLines.tsx).
 * - 공개 장부 기록에는 아직 문서 날짜가 없고(12/7 스펙 변경, 아직 만들지 않음) 시연 자산은 모두 같은 날 심어져 있어
 *   "이번 주"·"꾸준히" 묶음이 비어 보임. 그래서 시연 자산 몇 곳(scripts/lib/seed-plan-v2.ts의 이름, 서로 다른 자산 종류)에
 *   지난 12달의 문서 날짜·올린 날짜를 모의로 만들어 둘러보기의 관심 분야 칸에만 보임. 화면에는 늘 "모의" 표시.
 * - 체인·서버에 쓰지 않음. 자산 상세의 실제 기록 목록에 섞지 않음. 카드의 실제 값(기록 수·최근 올림)도 바꾸지 않음.
 * - 날짜는 "지금"(판정 시각)에서 거꾸로 만들어 언제 열어도 지난 12달(해상풍력은 18달)로 보임.
 */
import type { DatedUpload } from './interest';

const DAY = 86_400;
const KST = 9 * 3600;

/**
 * 자산마다: months[k] = k달 전(0 = 가장 최근) 올린 기록의 "문서 날짜에서 며칠 뒤에 올렸나", null = 그달 없음.
 * latestDaysAgo = 가장 최근(k = 0) 기록을 지금에서 며칠 전에 올렸나. 나머지 달은 문서 날짜가 그달 3일, 올린 날은 그 lag일 뒤.
 * docTypes = 달마다 차례로 돌아가며 올린 문서 종류(@ppr/core DOC_TYPE 번호). 서류 출처 구분(D-LIVE-6)이 같은 종류 기준으로 붙음.
 * once = 한 번만 올린 서류(monthsAgo달 전 3일 11시에 올림, 문서 날짜는 lag일 앞, 없으면 그날). 판단 재료 세 줄(D-LIVE-7)의 소유권 증빙(2)·담보·권리 관계(13)
 */
type Plan = { latestDaysAgo: number; months: (number | null)[]; docTypes: number[]; once?: { docType: number; monthsAgo: number; lag?: number }[] };

/** 해상풍력 모의 자산 이름(scripts/lib/seed-plan-v2.ts WIND_ASSET과 같음, D-LIVE-15) */
export const WIND_NAME = '부산 앞바다 해상풍력 발전소(모의)';

const PLANS: Record<string, Plan> = {
  // 해상풍력(D-LIVE-15): 지난 18개월. 달마다 정산(7·12달 전은 나중에 올림), 분기마다 REC 공문(최근 것과 7달 전은 나중), 해마다 정기검사(최근 것은 나중), 처음에 소유권·인허가
  [WIND_NAME]: {
    latestDaysAgo: 2,
    months: [3, 4, 2, 5, 3, 4, 6, 12, 3, 2, 5, 4, 15, 3, 4, 2, 5, 3],
    docTypes: [6],
    once: [
      { docType: 15, monthsAgo: 1, lag: 11 }, { docType: 15, monthsAgo: 4, lag: 6 }, { docType: 15, monthsAgo: 7, lag: 20 },
      { docType: 15, monthsAgo: 10, lag: 5 }, { docType: 15, monthsAgo: 13, lag: 4 }, { docType: 15, monthsAgo: 16, lag: 6 },
      { docType: 4, monthsAgo: 3, lag: 10 }, { docType: 4, monthsAgo: 15, lag: 4 },
      { docType: 7, monthsAgo: 8, lag: 30 }, { docType: 2, monthsAgo: 17 }, { docType: 14, monthsAgo: 17 },
    ],
  },
  // 꾸준히(12달 모두 7일 안) + 이번 주
  '모의 위스키 숙성 원액 300캐스크': { latestDaysAgo: 1, months: [2, 3, 1, 4, 2, 5, 3, 2, 6, 1, 3, 2], docTypes: [6], once: [{ docType: 2, monthsAgo: 11 }, { docType: 13, monthsAgo: 5 }] },
  // 꾸준히(최근 6달은 7일 안, 7일째 올린 달 포함) + 이번 주. 그 앞은 늦거나 빔
  '모의 한우 번식우 40두': { latestDaysAgo: 3, months: [5, 7, 2, 6, 3, 4, 7, 12, null, 20, null, 9], docTypes: [4, 6], once: [{ docType: 2, monthsAgo: 10 }] },
  // 꾸준히, 이번 주에는 없음(마지막이 12일 전)
  '모의 지붕 태양광 1.2MW': { latestDaysAgo: 12, months: [1, 2, 2, 1, 3, 2, 1, 2, 4, 2, 1, 1], docTypes: [6], once: [{ docType: 2, monthsAgo: 9 }, { docType: 13, monthsAgo: 2 }] },
  // 꾸준히 아님(나중에만 올린 달·빈 달), 이번 주에는 있음
  '모의 근대 회화 연작 12점': { latestDaysAgo: 2, months: [15, 3, null, 21, 4, 2, null, 30, 3, null, 14, 2], docTypes: [11, 3], once: [{ docType: 2, monthsAgo: 11 }] },
  // 꾸준히 아님(8일 뒤에 올린 달), 이번 주에는 없음
  '모의 납품 대금 채권 묶음': { latestDaysAgo: 20, months: [3, 8, 4, 8, 2, 9, 3, null, 5, 8, null, 4], docTypes: [5, 12] },
  // 아래 다섯은 노선(달마다 올린 기록)이 자산마다 다른 모양으로 보이게 더함(D-LIVE-25). 꾸준히·이번 주 묶음에는 들지 않음
  // 열 달, 석 달 전과 여덟 달 전이 빔
  '모의 웹툰 연재작 판권 묶음': { latestDaysAgo: 9, months: [3, 5, 2, null, 10, 6, 13, 3, null, 5, 4, 2], docTypes: [6], once: [{ docType: 2, monthsAgo: 11 }] },
  // 열 달, 나중에 올린 달이 섞임
  '모의 선박 주기관 2기': { latestDaysAgo: 15, months: [10, 4, 12, 3, null, 5, 9, 2, 4, null, 6, 3], docTypes: [4], once: [{ docType: 2, monthsAgo: 10 }, { docType: 13, monthsAgo: 6 }] },
  // 석 달만(분기에 한 번꼴)
  '모의 물류창고 지분 30%': { latestDaysAgo: 40, months: [null, null, 5, null, null, null, 14, null, null, null, null, 6], docTypes: [6] },
  // 넉 달만
  '모의 배터리 소재 특허 3건': { latestDaysAgo: 30, months: [null, 6, null, null, 3, null, null, 9, null, null, 4, null], docTypes: [5] },
  // 여덟 달, 사이사이 빔
  '모의 냉동 수산물 보관 재고': { latestDaysAgo: 10, months: [4, 8, null, 11, 6, null, 3, null, 7, 4, null, 5], docTypes: [4] },
  // 꾸준히 묶음(위스키·태양광·드라마 음악·와인·육상 풍력·연료전지)이 아닌 곳에는 문서 날짜에서 7일 넘게 지나 올린 달을 한두 번 넣어
  // 자산 상세의 "달마다 올리는 서류"에 빗금 칸(나중에 올림)의 예가 보이게 함(사용자 요청 2026-12-09, D-LIVE-32)
  // 아래 스물은 더한 시연 고객사(scripts/lib/seed-plan-extra.ts, D-LIVE-27). 필수 문서를 모두 갖춘 곳은 대체로 달이 많이 차 있고,
  // 문서가 적은 곳은 듬성듬성함(같은 모양으로 보이지 않게 자산마다 다름)
  // 열 달, 전시 철에 맞춰 올림
  '모의 현대 조각 소장품 8점': { latestDaysAgo: 6, months: [4, 6, 3, null, 5, 2, 9, 4, null, 3, 5, 4], docTypes: [11, 3], once: [{ docType: 2, monthsAgo: 11 }, { docType: 13, monthsAgo: 4 }] },
  // 꾸준히(12달 모두 7일 안) + 이번 주
  '모의 드라마 음악 저작권 묶음': { latestDaysAgo: 2, months: [3, 2, 4, 1, 3, 2, 5, 2, 3, 1, 4, 2], docTypes: [6], once: [{ docType: 2, monthsAgo: 11 }, { docType: 13, monthsAgo: 7 }] },
  // 아홉 달, 늦게 올린 달이 섞임
  '모의 비육우 120두': { latestDaysAgo: 14, months: [6, 3, 11, null, 4, 5, null, 3, 9, 4, null, 6], docTypes: [4, 6], once: [{ docType: 2, monthsAgo: 9 }] },
  // 꾸준히, 이번 주
  '모의 와인 숙성 재고 2,000병': { latestDaysAgo: 5, months: [2, 4, 3, 2, 5, 1, 3, 4, 2, 6, 3, 2], docTypes: [4], once: [{ docType: 2, monthsAgo: 11 }] },
  // 열한 달, 정비 뒤에 몰아 올린 달이 있음
  '모의 항공기 엔진 1기': { latestDaysAgo: 11, months: [4, 3, 13, 2, 5, 3, null, 4, 10, 3, 2, 5], docTypes: [4, 6], once: [{ docType: 2, monthsAgo: 11 }, { docType: 13, monthsAgo: 8 }] },
  // 꾸준히, 이번 주에는 없음
  '모의 육상 풍력 3기': { latestDaysAgo: 9, months: [2, 1, 3, 2, 4, 2, 1, 3, 2, 5, 1, 2], docTypes: [6], once: [{ docType: 2, monthsAgo: 10 }] },
  // 분기마다 정산 + 해마다 세금 신고
  '모의 오피스 빌딩 지분 15%': { latestDaysAgo: 25, months: [5, null, null, 13, null, null, 6, null, null, 3, null, null], docTypes: [6], once: [{ docType: 12, monthsAgo: 7, lag: 20 }, { docType: 2, monthsAgo: 11 }, { docType: 13, monthsAgo: 11 }] },
  // 일곱 달
  '모의 식자재 납품 채권 묶음': { latestDaysAgo: 18, months: [4, 9, null, 3, 5, null, 8, 4, null, null, 6, null], docTypes: [6] },
  // 여섯 달, 계약을 고칠 때 올림
  '모의 진단 기술 특허 5건': { latestDaysAgo: 4, months: [3, null, 5, null, 2, null, 4, null, 6, null, 3, null], docTypes: [5, 9], once: [{ docType: 13, monthsAgo: 3 }, { docType: 2, monthsAgo: 10 }] },
  // 다섯 달
  '모의 타워크레인 6대': { latestDaysAgo: 33, months: [null, 7, null, 4, null, null, 9, 5, null, null, 6, null], docTypes: [4] },
  // 두 달뿐
  '모의 사진 작품 컬렉션 30점': { latestDaysAgo: 50, months: [null, 5, null, null, null, null, null, 8, null, null, null, null], docTypes: [11] },
  // 열한 달 + 이번 주
  '모의 게임 캐릭터 IP 묶음': { latestDaysAgo: 3, months: [5, 3, 8, 2, 4, 3, null, 5, 2, 9, 4, 3], docTypes: [6], once: [{ docType: 2, monthsAgo: 8 }] },
  // 열두 달 모두 올렸으나 늦은 달이 있어 꾸준히에는 들지 않음
  '모의 양돈 농장 출하 물량': { latestDaysAgo: 8, months: [3, 10, 4, 2, 12, 3, 5, 9, 2, 4, 15, 3], docTypes: [4, 6], once: [{ docType: 2, monthsAgo: 11 }] },
  // 여섯 달
  '모의 전통주 숙성 재고 500독': { latestDaysAgo: 22, months: [5, null, 12, null, null, 4, 7, null, 3, null, null, 5], docTypes: [4] },
  // 석 달
  '모의 벌크선 추진 엔진 1기': { latestDaysAgo: 45, months: [null, 8, null, null, null, 5, null, null, null, 11, null, null], docTypes: [4] },
  // 꾸준히 + 이번 주
  '모의 연료전지 발전 설비 2MW': { latestDaysAgo: 1, months: [1, 2, 3, 1, 2, 4, 2, 1, 3, 2, 2, 1], docTypes: [6], once: [{ docType: 2, monthsAgo: 11 }, { docType: 14, monthsAgo: 11 }, { docType: 13, monthsAgo: 6 }] },
  // 분기에 한 번꼴
  '모의 물류센터 지분 10%': { latestDaysAgo: 16, months: [6, null, null, 10, null, null, null, 4, null, null, 7, null], docTypes: [6], once: [{ docType: 13, monthsAgo: 9 }] },
  // 열 달
  '모의 장비 렌털료 채권 묶음': { latestDaysAgo: 7, months: [4, 2, 5, 3, null, 4, 11, 2, 3, null, 5, 4], docTypes: [6], once: [{ docType: 5, monthsAgo: 11 }] },
  // 한 달뿐
  '모의 반도체 소재 특허 2건': { latestDaysAgo: 60, months: [null, null, 6, null, null, null, null, null, null, null, null, null], docTypes: [5] },
  // 여덟 달
  '모의 양식장 설비': { latestDaysAgo: 13, months: [5, 4, null, 7, 12, null, 9, null, 4, 5, null, 8], docTypes: [4, 15] },
};

export const MOCK_ASSET_NAMES: string[] = Object.keys(PLANS);

/** 그 이름의 시연 자산이면 모의 이력, 아니면 null */
export function mockHistoryFor(name: string, now: number): DatedUpload[] | null {
  const plan = PLANS[name.trim()];
  if (!plan) return null;
  const d = new Date((now + KST) * 1000);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth();
  const out: DatedUpload[] = [];
  plan.months.forEach((lag, k) => {
    if (lag === null) return;
    // k = 0: 지금에서 latestDaysAgo일 전에 올림(문서 날짜는 lag일 앞). 그 밖: 문서 날짜 = k달 전 3일 10시(한국 시각), 올린 날 = 그 lag일 뒤
    // (달마다 서류의 문서 날짜가 그달 안에 있어 늦게 올린 달이 따로 보임, D-LIVE-17)
    const docType = plan.docTypes[k % plan.docTypes.length]!;
    if (k === 0) {
      const uploadedAt = now - plan.latestDaysAgo * DAY;
      out.push({ docDate: uploadedAt - lag * DAY, uploadedAt, docType });
      return;
    }
    const docDate = Date.UTC(y, m - k, 3, 10 - 9, 0, 0) / 1000;
    const uploadedAt = docDate + lag * DAY;
    if (uploadedAt > now) return;
    out.push({ docDate, uploadedAt, docType });
  });
  for (const o of plan.once ?? []) {
    const uploadedAt = Date.UTC(y, m - o.monthsAgo, 3, 11 - 9, 0, 0) / 1000;
    if (uploadedAt <= now) out.push({ docDate: uploadedAt - (o.lag ?? 0) * DAY, uploadedAt, docType: o.docType });
  }
  return out;
}
