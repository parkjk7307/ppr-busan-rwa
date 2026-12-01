// 시연 자료(모의). seed, demo-upload가 쓰고, audit:chain(W10)이 "체인에 이 값들이 없어야 한다"를 찾을 때 쓸 수 있게 한곳에 둔다.
// 회사 이름, 식별값, 금액은 체인에 올라가지 않는다(REQ-N-02). 체인에는 이름 해시, 식별값 해시, 원본 해시만 간다.
import { ASSET_TYPE, ITEM, ITEM_LABEL, type Item } from "@ppr/core";

/** 시연의 기본 주기(초). 7-1번 탭 10절: 가동 60초, 입금 60초, 검증 300초 */
export const DEFAULT_PERIOD_SEC = 60;
/** 검증 항목의 주기는 기본 주기의 5배 (60초 → 300초). SEED_PERIOD_SEC를 바꿔도 이 비율을 지킴 */
export const VERIFICATION_PERIOD_FACTOR = 5;
/**
 * seed가 기록을 올리는 주기의 수: 항목마다 주기 번호 0, 1, 2 (끝난 것만).
 * 등록 직후에는 끝난 주기가 없으므로 seed는 기본 주기 3개가 끝날 때까지 기다린다 (Claude가 정함)
 */
export const SEED_ENDED_PERIODS = 3;

export interface DemoHolder { key: string; name: string }
export interface DemoAsset { holder: string; assetType: number; rawId: string }

/** 모의 보유자 3곳. 이름에 "모의"를 붙임 (7-1번 탭 10절, 4번 탭 3.6절) */
export const DEMO_HOLDERS: DemoHolder[] = [
  { key: "holder-1", name: "모의 선사 A" },
  { key: "holder-2", name: "모의 선사 B" },
  { key: "holder-3", name: "모의 선사 C" },
];

/** 자산 3건: 보유자마다 하나. 식별값에 MOCK을 넣어 실제 일련번호와 헷갈리지 않게 함 */
export const DEMO_ASSETS: DemoAsset[] = [
  { holder: "holder-1", assetType: ASSET_TYPE.SCRUBBER, rawId: "SCR-MOCK-0001" },
  { holder: "holder-2", assetType: ASSET_TYPE.SCRUBBER, rawId: "SCR-MOCK-0002" },
  { holder: "holder-3", assetType: ASSET_TYPE.SCRUBBER, rawId: "SCR-MOCK-0003" },
];

/** 7-3번 탭 T-04: SEED_PERIOD_SEC로 기본 주기를 바꿈(시험은 5초) */
export function basePeriodSec(): number {
  const v = process.env.SEED_PERIOD_SEC;
  if (v === undefined || v === "") return DEFAULT_PERIOD_SEC;
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw new Error(`SEED_PERIOD_SEC는 1 이상의 정수여야 합니다: ${v}`);
  return n;
}

/** 약속의 항목: 가동 P, 입금 P, 검증 5P */
export function demoItems(p: number): Item[] {
  return [
    { code: ITEM.OPERATION, periodSec: p },
    { code: ITEM.PAYMENT, periodSec: p },
    { code: ITEM.VERIFICATION, periodSec: p * VERIFICATION_PERIOD_FACTOR },
  ];
}

/** 모의 금액(원). 원본 파일 안에만 있고 체인에는 가지 않음 */
export function mockAmount(assetIndex: number, period: number): number {
  return 10_000_000 + assetIndex * 1_000_000 + period * 10_000;
}

/**
 * 기록마다의 모의 원본 파일(CSV). 체인에는 SHA-256(소금 ‖ 파일)만 올라간다.
 * variant를 바꾸면 내용이 달라져 원본 해시가 달라진다(장면 2의 "다른 값").
 */
export function mockFile(assetIndex: number, item: number, period: number, variant = 0): Uint8Array {
  const a = DEMO_ASSETS[assetIndex];
  const lines = [
    "# 모의 자료 - 실제 실적이 아님",
    `자산,${a.rawId}`,
    `항목,${ITEM_LABEL[item]}`,
    `주기 번호,${period}`,
  ];
  if (item === ITEM.OPERATION) lines.push(`가동 시간(분),${55 + ((period + variant) % 5)}`);
  if (item === ITEM.PAYMENT) lines.push(`입금액(원),${mockAmount(assetIndex, period) + variant}`);
  if (item === ITEM.VERIFICATION) lines.push(`점검 결과,${variant ? "재점검" : "정상"}`);
  return new TextEncoder().encode(lines.join("\n") + "\n");
}

/**
 * 시연 대본 통합 시험(7-3번 탭 2절 준비 5번)의 시험용 원본 apps/web/e2e/fixtures/deposit.csv와 deposit-edited.csv에 든 금액(원).
 * 장면 1-4에서 화면으로 올리는 원본이라, 체인에 이 금액이 없는지도 audit:chain이 찾는다(TC-N-01).
 * 두 파일의 금액은 반드시 이 목록에 있어야 한다. e2e(demo.spec.ts)가 파일의 숫자를 읽어 이 목록과 맞춰 본다.
 * deposit-edited.csv는 deposit.csv의 둘째 입금액의 숫자 한 자리(8,760,000 → 8,790,000)만 고친 사본이다(합계 줄은 그대로)(7번 탭 B.3 장면 3).
 */
export const E2E_FIXTURE_AMOUNTS: readonly number[] = [12_340_000, 8_760_000, 15_020_000, 36_120_000, 8_790_000];

/**
 * audit:chain(TC-N-01, REQ-N-02)이 "체인에 없어야 한다"고 찾는 금액. 시연 스크립트가 모의 원본에 넣는 금액 전부다.
 * - seed: 입금 항목, 자산 0~2, 주기 0 ~ SEED_ENDED_PERIODS−1, variant 0 (seed.ts)
 * - demo:upload: 가동 항목만 올려 금액이 들어가지 않음 (demo-upload.ts, ITEM_CODE = 가동)
 * - e2e: 장면 1-4에서 화면으로 올리는 시험용 원본의 금액 (E2E_FIXTURE_AMOUNTS)
 * 값은 mockAmount 하나에서 나오므로 금액 계산을 바꾸면 여기도 함께 바뀐다 (Claude가 정함, W10-1)
 */
export function demoAmounts(): number[] {
  const out: number[] = [];
  for (let i = 0; i < DEMO_ASSETS.length; i++)
    for (let p = 0; p < SEED_ENDED_PERIODS; p++) out.push(mockAmount(i, p));
  out.push(...E2E_FIXTURE_AMOUNTS);
  return out;
}
