import type { Verdict } from './types';

export type MethodSummary = { ms: number; found: string; retries: number; failures: number; calls: number;
  /** 가장 오래된 성공 거래의 시각(blockTime)이 읽힌 기록 수(세 번) 예: "30/30/30" */ timed: string };
export type Row9Input = {
  host: string; count: number; slowMs: number; derivedOk: boolean;
  a: MethodSummary; av: MethodSummary; b: MethodSummary;
  /** 방법 A의 getProgramAccounts 원래 건수(세 번) */
  rawA: string; verified: string; verifyMs: number; verifyCalls: number;
  /** 체인 시계 문장(실패하면 "체인 시계: 확인 못 함 — …") */
  clock: string;
};

/** 공개 개발망으로 아는 RPC 주소의 끝부분(호스트 이름이 이것으로 끝나야 함). 제공사를 더하려면 여기만 고침 */
export const PUBLIC_DEVNET_HOST_SUFFIXES = ['solana.com', 'helius-rpc.com', 'rpcpool.com', 'quiknode.pro', 'alchemy.com', 'ankr.com'];

/** 호스트(포트 포함 가능)가 알려진 공개 개발망인가. 그 밖(로컬, 사설 주소, 도커, 모르는 주소)은 모두 false */
export function isPublicDevnetHost(host: string): boolean {
  const name = host.replace(/:\d+$/, '').toLowerCase();
  return PUBLIC_DEVNET_HOST_SUFFIXES.some((x) => name === x || name.endsWith(`.${x}`));
}

export function formatClock(drifts: number[], ks: number[]): string {
  return `체인 시계: 체인 − 내 컴퓨터 어긋남 최소 ${Math.min(...drifts).toFixed(1)}초, 최대 ${Math.max(...drifts).toFixed(1)}초(5회: ${drifts.map((d) => d.toFixed(1)).join(', ')}; 쓴 슬롯 뒤로 물린 칸 수: ${ks.join(', ')})`;
}

/** 판정은 방법 A만으로 정함. 체인 시계가 실패해도 방법 숫자와 판정은 남음 */
export function assembleRow9(i: Row9Input): { actual: string; verdict: Verdict } {
  const all = (x: string) => x.split('/').every((n) => Number(n) === i.count);
  const aOk = all(i.a.found) && all(i.a.timed) && i.a.failures === 0;
  const ok = i.derivedOk && aOk;
  const publicNet = isPublicDevnetHost(i.host);
  const bStatus = i.derivedOk ? '' : '주소 계산 불일치(방법 B 결과를 믿을 수 없음): ';
  const m = (r: MethodSummary) => `찾은 건수 ${r.found}, 시각 읽힘 ${r.timed}(각 ${i.count}건 중), 호출 ${r.calls}회, 다시 시도 ${r.retries}회, 끝내 실패 ${r.failures}회`;
  const actual = [
    `RPC ${i.host}(공개 개발망이 아니면 기준값일 뿐, 개발망 실측은 따로)`,
    `기록 ${i.count}건 만듦, 계산한 주소와 실제 일치 ${i.derivedOk}`,
    `방법 A: 중앙 ${i.a.ms}ms, getProgramAccounts 원래 ${i.rawA}건 중 걸러 ${i.a.found}건, ${m(i.a)}`,
    `방법 A+검증: 중앙 ${i.av.ms}ms(그중 검증 ${i.verifyMs}ms, 검증 호출 ${i.verifyCalls}회), 검증 통과 ${i.verified}, ${m(i.av)}`,
    `방법 B: ${bStatus}중앙 ${i.b.ms}ms, ${m(i.b)}`,
    i.clock,
    ...(i.derivedOk ? [] : ['계산한 주소와 실제로 만든 주소가 다름: core의 recordNonce가 만든 값과 어긋남(다름)']),
    aOk ? `방법 A가 ${i.count}건을 모두 찾고 시각도 모두 읽음${publicNet ? '(R3 일어나지 않음)' : '. R3 판단 불가(공개 개발망이 아님, 개발망 미확인)'}` : `방법 A가 ${i.count}건을 모두 찾지 못했거나, 시각을 못 읽은 기록이 있거나, 실패한 호출이 있음(다름(R3))`,
    ...(i.a.ms > i.slowMs ? [`느림: 방법 A 중앙값 ${i.a.ms}ms > ${i.slowMs}ms`] : []),
  ].join('; ');
  return { actual, verdict: ok ? '같음' : '다름' };
}
