import type { Address, KeyPairSigner } from '@solana/kit';
import type { getRpc, getRpcSubscriptions } from '../lib/env';

export type Verdict = '같음' | '다름' | '사람 확인';

/** 7-1번 탭 12절 표의 한 줄 */
export type W0Row = { no: string; what: string; expected: string; actual: string; verdict: Verdict; chk: string };

export type W0Ctx = {
  rpc: ReturnType<typeof getRpc>;
  rpcSubscriptions: ReturnType<typeof getRpcSubscriptions>;
  admin: KeyPairSigner;
  feePayer: KeyPairSigner;
  holders: [KeyPairSigner, KeyPairSigner, KeyPairSigner];
  /** 실행 시각(초) */
  runId: number;
  /** 결과에 덧붙일 메모 */
  notes: string[];
  credential?: { address: Address; name: string };
  schema?: { address: Address; name: string; version: number };
  /** 3번이 채움 */
  firstRecord?: { address: Address; nonce: Address; signature: string };
  /** 5번이 잰 칸 자리 */
  offsets?: Record<string, number>;
};

/** 한 확인이 줄 여러 개를 낼 수 있음(7번의 7-남·7-nonce, 8번의 8-사람) */
export type Check = (ctx: W0Ctx) => Promise<W0Row | W0Row[]>;
