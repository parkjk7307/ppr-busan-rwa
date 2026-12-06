/**
 * 판정기 2판(ADR-0006, 설계서 5.6절). load(체인 읽기) → judge(순수 계산) → toCanonicalJson.
 * 1판은 `@ppr/judge/v1`(옮기지 않은 화면만, D-C3-1).
 */
export type * from './types-v2';
export * from './load-v2';
export * from './judge-v2';
