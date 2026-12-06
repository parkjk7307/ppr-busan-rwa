/**
 * 읽기 속도 재기(ADR-0003): 한 자산의 기록을 SAS에서 걸러 한 번, 기록 시각 계정을 등록부에서 걸러 한 번 읽고
 * 기록 주소로 맞춘다. 판정기가 아니다(판정기는 P2에서 같은 읽기 방식을 씀).
 */
import { getBase58Decoder, getBase64Encoder, type Address } from '@solana/kit';
import { SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS } from 'sas-lib';
import { ATTESTATION_ACCOUNT_SIZE, ATTESTATION_OFFSETS } from '@ppr/core';
import { getRecordTimeDecoder, RECORD_TIME_ASSET_OFFSET, RECORD_TIME_DISCRIMINATOR, RECORD_TIME_SIZE, REGISTRY_PROGRAM_ADDRESS } from '@ppr/registry-client/v1';
import { COMMITMENT } from './env';


type Acct = { pubkey: Address; account: { lamports: bigint | number; data: unknown } };
export type GpaRpc = {
  getProgramAccounts: (program: Address, config: unknown) => { send: () => Promise<readonly Acct[]> };
};

export type TimeRow = { address: Address; attestation: Address; createdAt: number; lamports: bigint };
export type RecordRow = { address: Address; lamports: bigint };
export type AssetRead = {
  records: RecordRow[];
  times: TimeRow[];
  /** 기록 주소로 맞춘 결과: 기록 중 시각 계정이 있는 수 */
  matched: number;
  total: number;
  /** 시각 계정 중 기록과 짝이 없는 수(있으면 이상) */
  orphanTimes: number;
};

const b58 = (bytes: Uint8Array) => getBase58Decoder().decode(bytes) as never;

/** 순수 맞추기: 기록 주소 목록과 시각 계정 목록에서 "시각 읽힘 N/M"의 N, M을 셈. 기록에 없는 주소의 시각 계정은 세지 않음 */
export function matchTimes(records: { address: Address }[], times: { attestation: Address }[]): { matched: number; total: number; orphanTimes: number } {
  const have = new Set(times.map((t) => t.attestation));
  const recs = new Set(records.map((r) => r.address));
  return { matched: [...recs].filter((a) => have.has(a)).length, total: recs.size, orphanTimes: [...have].filter((a) => !recs.has(a)).length };
}

const bytesOf = (data: unknown): Uint8Array => new Uint8Array(getBase64Encoder().encode((data as [string, string])[0]));

/** 한 자산의 기록(SAS 걸러 읽기 한 번)과 시각 계정(등록부 걸러 읽기 한 번)을 읽고 기록 주소로 맞춤 */
export async function readAssetRecords(rpc: GpaRpc, credential: Address, asset: Address, program: Address = REGISTRY_PROGRAM_ADDRESS): Promise<AssetRead> {
  const [recAccts, timeAccts] = await Promise.all([
    rpc.getProgramAccounts(SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS, {
      commitment: COMMITMENT, encoding: 'base64',
      filters: [
        { dataSize: BigInt(ATTESTATION_ACCOUNT_SIZE) },
        { memcmp: { offset: BigInt(ATTESTATION_OFFSETS.credential), bytes: credential as never, encoding: 'base58' } },
        { memcmp: { offset: BigInt(ATTESTATION_OFFSETS.data), bytes: asset as never, encoding: 'base58' } },
      ],
    }).send(),
    rpc.getProgramAccounts(program, {
      commitment: COMMITMENT, encoding: 'base64',
      filters: [
        { dataSize: BigInt(RECORD_TIME_SIZE) },
        { memcmp: { offset: 0n, bytes: b58(RECORD_TIME_DISCRIMINATOR), encoding: 'base58' } }, // 다른 87바이트 계정과 섞이지 않게
        { memcmp: { offset: BigInt(RECORD_TIME_ASSET_OFFSET), bytes: asset as never, encoding: 'base58' } },
      ],
    }).send(),
  ]);
  const records = recAccts.map((a) => ({ address: a.pubkey, lamports: BigInt(a.account.lamports) }));
  const dec = getRecordTimeDecoder();
  const times = timeAccts.map((a) => {
    const rt = dec.decode(bytesOf(a.account.data));
    return {
      address: a.pubkey,
      attestation: rt.attestation,
      createdAt: Number(rt.createdAt),
      lamports: BigInt(a.account.lamports),
    };
  });
  return { records, times, ...matchTimes(records, times) };
}

export const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length === 0 ? NaN : s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

/** 읽기를 runs번 돌려 걸린 시간(ms)의 가운데 값, 실패 수를 모음. 다시 시도 수는 호출한 쪽의 onRetry가 셈 */
export async function timeRuns(runs: number, fn: () => Promise<AssetRead>): Promise<{ medianMs: number; failures: number; last?: AssetRead; times: number[]; lastError?: unknown }> {
  const times: number[] = [];
  let failures = 0;
  let last: AssetRead | undefined;
  let lastError: unknown;
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    try {
      last = await fn();
      times.push(performance.now() - t0);
    } catch (e) {
      failures++;
      lastError = e;
    }
  }
  return { medianMs: median(times), failures, last, times, lastError };
}


export const MAKE_MAX = 100;
export const MAKE_MAX_WAIT_SEC = 30 * 60;

/** --make의 계획(순수): 건수·기다림 상한(--yes로 넘김)과 N × (SAS 보증금 + 시각 계정 보증금 + 수수료)가 납부자 잔액 안인지 */
export function planMake(a: { n: number; periodSec: number; yes: boolean; rentSas: bigint; rentRt: bigint; rentAsset: bigint; feePerTx: bigint; balance: bigint }): { ok: boolean; needed: bigint; message?: string } {
  // 모의 자산 하나(register_asset: 자산 보증금 + 거래 수수료)는 건수와 무관하게 한 번
  const needed = BigInt(a.n) * (a.rentSas + a.rentRt + a.feePerTx) + a.rentAsset + a.feePerTx;
  const est = `예상 비용 ${a.n} × (SAS 보증금 ${a.rentSas} + 시각 계정 보증금 ${a.rentRt} + 수수료 ${a.feePerTx}) + 모의 자산 보증금 ${a.rentAsset} + 자산 등록 수수료 ${a.feePerTx} = ${needed} lamports, 납부자 잔액 ${a.balance}`;
  if (a.n > MAKE_MAX && !a.yes) return { ok: false, needed, message: `--make ${a.n}은 ${MAKE_MAX}건을 넘음. 정말 하려면 --yes를 붙일 것. ${est}` };
  if (a.n * a.periodSec > MAKE_MAX_WAIT_SEC && !a.yes) return { ok: false, needed, message: `기다림 ${a.n * a.periodSec}초가 ${MAKE_MAX_WAIT_SEC}초를 넘음. 정말 하려면 --yes를 붙일 것` };
  if (a.balance < needed) return { ok: false, needed, message: `납부자 잔액이 모자람. ${est}. 보증금은 개발망에서 돌려받을 수 없으니 잔액을 채우거나 건수를 줄일 것` };
  return { ok: true, needed, message: est };
}
