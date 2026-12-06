/**
 * B3 보유자별 보증금 한도와 정정 상한(2판 M1, 설계서 6.4절).
 * - 보유자(거래의 서명자)마다 하루 0.05 SOL, 한 달 0.5 SOL. 날짜는 한국 날짜(UTC+9). 표 holder_limits(holder, day, month, lamports)에 남겨
 *   서버를 다시 시작해도 그대로(메모리 비율 제한과 따로).
 * - 셈은 서버가 서명해 보낼 때 이 거래의 비용(relay.ts txCost: 보증금 + 수수료를 넉넉하게 잡은 값)으로 함. 실제로 나간 값보다 같거나 큼.
 * - 정정은 한 기록에 3건까지(정정 순번 1~3). 4번째부터는 서버가 거부함(체인은 255까지 받음).
 * - 수수료 지갑 잔액이 0.5 SOL 아래면 서버 기록에 경고(FEE_PAYER_LOW). 보내기는 막지 않음(막는 하한은 relay.ts fundsThreshold).
 * 값은 시험 모드(PPR_TEST=1, 내 컴퓨터 체인)에서만 환경 변수로 바꿈(D-232와 같은 꼴).
 */
import { isTestMode } from './clock';
import type { Db } from './db';

/** 하루 0.05 SOL(lamports) */
export const HOLDER_DAY_LAMPORTS = 50_000_000;
/** 한 달 0.5 SOL(lamports) */
export const HOLDER_MONTH_LAMPORTS = 500_000_000;
/** 한 기록의 정정은 3건까지 */
export const MAX_CORRECTIONS_PER_RECORD = 3;
/** 수수료 지갑 잔액이 이보다 적으면 서버 기록에 경고(0.5 SOL) */
export const FEE_PAYER_WARN_LAMPORTS = 500_000_000n;

export type HolderLimits = { dayLamports: number; monthLamports: number };
export const DEFAULT_HOLDER_LIMITS: HolderLimits = { dayLamports: HOLDER_DAY_LAMPORTS, monthLamports: HOLDER_MONTH_LAMPORTS };

const POSITIVE = /^[1-9]\d{0,15}$/;

/** 시험 모드에서만 PPR_TEST_HOLDER_DAY_LAMPORTS·PPR_TEST_HOLDER_MONTH_LAMPORTS(양의 정수)로 바꿈. 아니면 undefined(운영 값) */
export function holderLimitsFromEnv(env: NodeJS.ProcessEnv): HolderLimits | undefined {
  if (!isTestMode(env)) return undefined;
  const day = env.PPR_TEST_HOLDER_DAY_LAMPORTS;
  const month = env.PPR_TEST_HOLDER_MONTH_LAMPORTS;
  if (day === undefined && month === undefined) return undefined;
  for (const [k, v] of [['PPR_TEST_HOLDER_DAY_LAMPORTS', day], ['PPR_TEST_HOLDER_MONTH_LAMPORTS', month]] as const) {
    if (v !== undefined && !POSITIVE.test(v)) throw new Error(`${k}은 1 이상의 정수여야 합니다.`);
  }
  return { dayLamports: day ? Number(day) : HOLDER_DAY_LAMPORTS, monthLamports: month ? Number(month) : HOLDER_MONTH_LAMPORTS };
}

const KST_SEC = 9 * 3600;

/** 한국 날짜의 하루·한 달 열쇠(YYYY-MM-DD, YYYY-MM) */
export function kstKeys(unixSec: number): { day: string; month: string } {
  const iso = new Date((unixSec + KST_SEC) * 1000).toISOString();
  return { day: iso.slice(0, 10), month: iso.slice(0, 7) };
}

/** 이 보유자가 오늘·이번 달에 쓴 값 */
export function holderSpent(db: Db, holder: string, now: number): { day: number; month: number } {
  const k = kstKeys(now);
  const day = db.prepare('SELECT lamports FROM holder_limits WHERE holder=? AND day=?').get(holder, k.day) as { lamports: number } | undefined;
  const month = db.prepare('SELECT COALESCE(SUM(lamports), 0) AS s FROM holder_limits WHERE holder=? AND month=?').get(holder, k.month) as { s: number };
  return { day: day?.lamports ?? 0, month: month.s };
}

/** 이 비용을 더하면 넘는 한도. 안 넘으면 null */
export function overLimit(spent: { day: number; month: number }, cost: number, limits: HolderLimits): 'day' | 'month' | null {
  if (spent.month + cost > limits.monthLamports) return 'month';
  if (spent.day + cost > limits.dayLamports) return 'day';
  return null;
}

/** 쓴 값을 더함(서버가 서명해 보낼 때 한 번) */
export function addHolderSpend(db: Db, holder: string, now: number, lamports: number): void {
  const k = kstKeys(now);
  db.prepare(
    'INSERT INTO holder_limits(holder, day, month, lamports) VALUES(?,?,?,?) ON CONFLICT(holder, day) DO UPDATE SET lamports = lamports + excluded.lamports',
  ).run(holder, k.day, k.month, lamports);
}
