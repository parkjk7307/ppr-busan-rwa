/**
 * 거래의 연산 설정(ComputeBudget)과 다시 보내기 간격(Task C3, 설계서 5.6절).
 * - 연산 한도 = 시험용 체인에서 잰 연산량(MEASURED_CU) × 1.5 올림 + 주소 계산 여유(BUMP_HEADROOM_CU, 2판 M2). 중계 서버의 상한(200,000) 안이어야 함.
 * - 우선 수수료는 상수(중계 서버의 상한 1,000 micro-lamports 안). 수수료를 내는 쪽은 납부자(보유자 거래는 중계 서버).
 * - 다시 보내기: 확정 전에는 같은 서명 거래(같은 바이트)만 RESEND_MS마다 다시 보냄. 다시 서명하지 않음(G7).
 * 잰 값은 tests/relay.ts "연산량" 시험이 실제 체인에서 다시 재어 이 한도 안인지 확인한다(바뀌면 여기만 고침).
 * 이 파일은 다른 화면 부품에 기대지 않는다(체인 시험이 가져다 씀).
 */
import type { Instruction } from '@solana/kit';

export const COMPUTE_BUDGET_PROGRAM_ADDRESS = 'ComputeBudget111111111111111111111111111111';

/**
 * 시험용 체인에서 잰 2판 명령의 거래 전체 연산량(compute units). 주소 계산(bump 찾기) 때문에 판마다 약 1,500씩 흔들리므로
 * 잰 판 가운데 가장 큰 값(2026-12-06, create_record는 C1의 세 판 + C3의 여덟 판, 나머지는 C3의 다섯 판. 시험-결과.md)
 */
export const MEASURED_CU = {
  createRecord: 46_506,
  registerAsset: 12_160,
  registerIssuer: 10_501,
  revokeIssuer: 7_471,
} as const;
export type CuKind = keyof typeof MEASURED_CU;

/**
 * 주소 계산(PDA bump 찾기) 여유. bump를 하나 더 찾을 때마다 약 1,500 CU가 들고 열쇠·식별값마다 달라, 측정 × 1.5로는 모자란 열쇠가 있음
 * (2판 M2: register_asset이 시험용 체인 21,157 CU, 개발망 seed에서 옛 한도 18,240 초과로 ComputationalBudgetExceeded). 약 26번 더 찾을 만큼.
 * 우선 수수료는 한도 × 1,000 micro-lamports라 40,000 CU를 더해도 40 lamports
 */
export const BUMP_HEADROOM_CU = 40_000;

/** 연산 한도 = 측정 × 1.5 올림 + 주소 계산 여유 */
export const CU_LIMIT: Record<CuKind, number> = Object.fromEntries(
  Object.entries(MEASURED_CU).map(([k, v]) => [k, Math.ceil(v * 1.5) + BUMP_HEADROOM_CU]),
) as Record<CuKind, number>;

/** 우선 수수료(micro-lamports / CU). 중계 서버 inspectTx의 상한 1,000 안 */
export const PRIORITY_FEE_MICRO_LAMPORTS = 1_000n;

/** 확정 전 같은 거래를 다시 보내는 간격(ms) */
export const RESEND_MS = 2_000;

/** SetComputeUnitLimit(2, u32 LE), SetComputeUnitPrice(3, u64 LE). 거래의 맨 앞에 둠 */
export function computeBudgetIxs(limit: number, price: bigint = PRIORITY_FEE_MICRO_LAMPORTS): Instruction[] {
  if (!Number.isInteger(limit) || limit <= 0 || limit > 1_400_000) throw new RangeError(`연산 한도가 맞지 않음: ${limit}`);
  const l = new Uint8Array(5);
  l[0] = 2;
  new DataView(l.buffer).setUint32(1, limit, true);
  const p = new Uint8Array(9);
  p[0] = 3;
  new DataView(p.buffer).setBigUint64(1, price, true);
  const program = COMPUTE_BUDGET_PROGRAM_ADDRESS as Instruction['programAddress'];
  return [{ programAddress: program, data: l }, { programAddress: program, data: p }];
}
