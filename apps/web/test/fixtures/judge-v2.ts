/**
 * 2판 판정 결과(JudgeResultV2)의 모의 자료(2판 S2). 둘러보기·자산 상세·비교 화면을 체인 2판 없이 만들고 시험하려고 둠.
 * - 모든 이름·회사·지역·문서는 지어낸 것(모의). 주소는 바이트를 채워 만든 가짜 주소이고, 지문은 글자를 돌려 만든 가짜 값.
 * - 시각은 모두 한국 시각 글자로 적고 유닉스 초로 바꿈. "지금"(computedAt)은 2026-12-06 09:30:00(한국 시각).
 * - 2판 M0부터 화면(lib/assets.ts)은 중계 서버 API-02·03을 읽음. 이 모의 자료는 단위 시험에서만 씀(화면 묶음에 들어가지 않음).
 */
import { getAddressDecoder } from '@solana/kit';
import { requiredDocs } from '@ppr/core';
import type { JudgeResultV2, DocRecordRow } from '@ppr/judge';
import type { AssetMeta } from '../../lib/market-view';

/** 한국 시각 'YYYY-MM-DD HH:MM:SS' → 유닉스 초 */
export function kst(s: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(s);
  if (!m) throw new Error(`kst: ${s}`);
  return Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]! - 9, +m[5]!, +m[6]!) / 1000;
}

export const FIXTURE_NOW = kst('2026-12-06 09:30:00');

/** 바이트 n으로 채운 32바이트의 주소(가짜) */
export const fakeAddr = (n: number, salt = 0): string => {
  const b = new Uint8Array(32).fill(n);
  b[0] = salt;
  b[31] = (n * 7 + salt) & 0xff;
  return getAddressDecoder().decode(b);
};

/** 글자를 돌려 만든 64자 16진수(가짜 지문) */
export function fakeHash(seed: number): string {
  let x = (seed * 2654435761) >>> 0;
  let out = '';
  while (out.length < 64) {
    x = (x ^ (x << 13)) >>> 0;
    x = (x ^ (x >>> 17)) >>> 0;
    x = (x ^ (x << 5)) >>> 0;
    out += x.toString(16).padStart(8, '0');
  }
  return out.slice(0, 64);
}

const PROGRAM_SCHEMA = fakeAddr(200);
export const FIXTURE_ATTESTER = fakeAddr(201);
const TRUST_OK = {
  credential: fakeAddr(202), credentialAuthority: fakeAddr(203), expectedAuthority: fakeAddr(203),
  authorizedSigners: [FIXTURE_ATTESTER], attester: FIXTURE_ATTESTER,
  upgradeAuthority: fakeAddr(204), lastDeployAt: kst('2025-06-01 10:00:00'), ok: true,
};

type Upload = [docType: number, at: string];

/** 매달 같은 날 올린 문서. from·to는 'YYYY-MM', skip은 건너뛴 달 */
function monthly(docType: number, from: string, to: string, day: number, time: string, skip: string[] = []): Upload[] {
  const out: Upload[] = [];
  let [y, m] = from.split('-').map(Number) as [number, number];
  const [ty, tm] = to.split('-').map(Number) as [number, number];
  while (y < ty || (y === ty && m <= tm)) {
    const key = `${y}-${String(m).padStart(2, '0')}`;
    if (!skip.includes(key)) out.push([docType, `${key}-${String(day).padStart(2, '0')} ${time}`]);
    m += 1;
    if (m > 12) { m = 1; y += 1; }
  }
  return out;
}

let seedNo = 1;
function build(n: number, assetType: number, registered: string, uploads: Upload[], o: Partial<JudgeResultV2> = {}): JudgeResultV2 {
  const asset = fakeAddr(n);
  const holder = fakeAddr(n, 99);
  const sorted = [...uploads].sort((a, b) => kst(a[1]) - kst(b[1]));
  const seq = new Map<number, number>();
  const records = sorted.map(([docType, at], i) => {
    const s = (seq.get(docType) ?? 0) + 1;
    seq.set(docType, s);
    const row: DocRecordRow = {
      address: fakeAddr(n, 10 + i), docType, seq: s, correction: 0, docHash: fakeHash(seedNo++), reason: 0, createdAt: kst(at), schema: PROGRAM_SCHEMA,
    };
    return { ...row, flags: [] as ('revokedSigner' | 'leakDispute' | 'afterUpgrade')[], corrected: false };
  });
  const types = [...new Set(records.map((r) => r.docType))].sort((a, b) => a - b);
  const docs = types.map((docType) => {
    const mine = records.filter((r) => r.docType === docType);
    return { docType, uploads: mine.length, lastAt: Math.max(...mine.map((r) => r.createdAt)), corrected: 0 };
  });
  return {
    asset, holder, assetType, registeredAt: kst(registered), computedAt: FIXTURE_NOW, slot: 4_000_000 + n,
    linkedFrom: null, duplicates: [], docs,
    required: requiredDocs(assetType).map((docType) => ({ docType, has: types.includes(docType) })),
    records, gaps: [], trust: TRUST_OK, holderRevoked: null, intro: null,
    ...o,
  };
}

/** 첫날 한꺼번에 올린 공통 문서(감정평가서 1, 소유권 2, 보험 3, 재무제표 7, 사업자 8) 가운데 고른 것 */
const firstDay = (day: string, docs: number[]): Upload[] => docs.map((d, i) => [d, `${day} ${String(10 + i).padStart(2, '0')}:0${i}:1${i}`]);

export type MarketFixture = { result: JudgeResultV2; meta: AssetMeta };

export const MARKET_FIXTURE: MarketFixture[] = [
  {
    result: build(1, 4, '2025-10-20 09:00:00', [
      ...firstDay('2025-10-20', [2, 1, 3, 8]),
      [10, '2025-10-21 14:20:00'],
      ...monthly(4, '2025-12', '2026-11', 7, '10:12:31'),
      [4, '2026-12-04 10:12:31'],
      ...monthly(6, '2026-01', '2026-10', 13, '11:40:09', ['2026-08']),
      [6, '2026-12-03 11:40:09'],
      [1, '2026-03-28 15:00:00'], [3, '2026-01-12 09:30:00'], [8, '2026-03-02 13:10:00'], [7, '2026-04-21 16:45:00'],
    ], { intro: '2021년부터 담근 원액 300통을 보세 창고에서 숙성하고 있어요. 보관 보고서와 정산 내역이 나올 때마다 올리고, 보험증권과 감정평가서도 새로 받으면 올려요.' }),
    meta: { name: '위스키 숙성 원액 300캐스크', region: '경남', howItEarns: '숙성이 끝난 원액을 병에 담아 팔아서 생기는 매출이에요.', holderName: '모의 증류소 A사' },
  },
  {
    result: build(2, 1, '2024-12-06 11:00:00', [
      ...firstDay('2024-12-06', [2, 1, 3, 8, 7]),
      [10, '2025-01-15 10:00:00'], [11, '2025-03-03 10:00:00'],
      [11, '2026-01-09 16:20:05'], [11, '2026-04-10 16:20:05'], [11, '2026-05-08 16:20:05'], [11, '2026-08-07 16:20:05'], [11, '2026-11-06 16:20:05'],
      [1, '2026-02-20 10:00:00'], [3, '2026-01-10 10:00:00'], [7, '2026-04-02 10:00:00'],
      [11, '2026-12-03 16:20:05'],
    ]),
    meta: { name: '현대미술 소장품 12점', region: '서울', howItEarns: '작품을 전시회와 기업에 빌려주고 받는 대여료예요.', holderName: '모의 갤러리 B사' },
  },
  {
    result: build(3, 2, '2026-03-13 10:00:00', [
      ...firstDay('2026-03-13', [2, 1, 3, 8]),
      [5, '2026-03-14 11:00:00'],
      ...monthly(6, '2026-03', '2026-11', 10, '08:03:41'),
      [6, '2026-12-06 08:03:41'],
    ], { intro: '드라마 배경 음악 40곡의 저작권을 갖고 있어요. 정산 내역은 매달 올려요.' }),
    meta: { name: '드라마 음악 저작권 묶음', region: '서울', howItEarns: '방송·스트리밍에서 곡이 쓰일 때 받는 사용료예요.', holderName: '모의 음악출판 C사' },
  },
  {
    result: build(4, 3, '2026-05-31 09:00:00', [
      ...firstDay('2026-05-31', [2, 3, 8, 1]),
      [10, '2026-06-01 09:00:00'],
      ...monthly(4, '2026-07', '2026-11', 5, '14:02:11', ['2026-09']),
      [4, '2026-12-01 14:02:11'], [4, '2026-12-05 14:02:11'],
    ]),
    meta: { name: '한우 번식우 120두', region: '전북', howItEarns: '키운 소를 출하해서 받는 판매 대금이에요.', holderName: '모의 한우농장 D조합' },
  },
  {
    result: build(5, 5, '2025-06-14 10:00:00', [
      ...firstDay('2025-06-14', [2, 1, 3, 8, 7]),
      [14, '2025-06-20 10:00:00'],
      ...monthly(4, '2025-12', '2026-11', 28, '10:02:19', ['2026-02']),
    ], {
      // 투명성 안내를 화면에서 보려고 둔 모의 상태: 점검·보관 보고서 카운터 12, 읽힌 기록 11(2월분 자리), 마지막 기록 뒤에 프로그램이 바뀜
      gaps: [{ docType: 4, counter: 12, found: 11 }],
    }),
    meta: { name: '벌크선 추진 엔진 1기', region: '부산', howItEarns: '선사에 엔진을 빌려주고 받는 임대료예요.', holderName: '모의 해운 E사' },
  },
  {
    result: build(6, 6, '2023-11-28 10:00:00', [
      ...firstDay('2023-11-28', [2, 1, 3, 8, 7]),
      [14, '2023-12-01 10:00:00'],
      ...monthly(6, '2025-12', '2026-11', 4, '18:40:12'),
    ]),
    meta: { name: '공장 지붕 태양광 2기', region: '충남', howItEarns: '만든 전기를 팔아서 받는 전력 판매 대금이에요.', holderName: '모의 햇빛에너지 G사' },
  },
  {
    result: build(7, 7, '2025-03-06 10:00:00', [
      ...firstDay('2025-03-06', [2, 1, 3, 8, 7]),
      [13, '2025-03-07 10:00:00'], [12, '2025-05-30 10:00:00'], [12, '2026-05-29 10:00:00'],
      [1, '2026-12-02 09:08:31'],
    ]),
    meta: { name: '물류센터 지분 10%', region: '경기', howItEarns: '물류센터 임대료에서 지분만큼 받는 몫이에요.', holderName: '모의 자산관리 I사' },
  },
  {
    result: build(8, 8, '2026-10-01 10:00:00', [
      [8, '2026-10-01 13:58:44'], [5, '2026-10-20 13:58:44'],
    ]),
    meta: { name: '식자재 납품 매출채권 묶음', region: '부산', howItEarns: null, holderName: '모의 식자재 J사' },
  },
  {
    result: build(9, 9, '2026-02-03 10:00:00', [
      ...firstDay('2026-02-03', [2, 8, 7, 1, 3]),
      [5, '2026-03-30 15:47:36'], [5, '2026-06-30 15:47:36'], [5, '2026-09-30 15:47:36'], [13, '2026-11-30 15:47:36'],
    ]),
    meta: { name: '배터리 소재 특허 3건', region: '대전', howItEarns: '특허를 쓰는 회사에서 받는 로열티예요.', holderName: '모의 소재연구 K사' },
  },
  {
    result: build(10, 10, '2026-11-02 10:00:00', [
      [8, '2026-11-02 09:12:05'], [15, '2026-12-06 09:12:05'],
    ]),
    meta: { name: '타워크레인 6대', region: '경기', howItEarns: '건설 현장에 장비를 빌려주고 받는 임대료예요.', holderName: '모의 건설장비 H사' },
  },
];

// 다섯째 자산(벌크선 엔진)의 마지막 기록에 "이 기록 뒤에 프로그램이 바뀌었어요" 표시(모의)
{
  const recs = MARKET_FIXTURE[4]!.result.records;
  recs[recs.length - 1] = { ...recs[recs.length - 1]!, flags: ['afterUpgrade'] };
}

/** 모의 자료의 i번째 자산의 보유자 주소(보유자 계정 시험용) */
export const fixtureHolder = (i: number): string => MARKET_FIXTURE[i]!.result.holder;
