/**
 * 1판 판정기 고정 사본(`@ppr/judge/v1`, DECISIONS D-C3-1). 2판 체인에서는 동작하지 않는다.
 * 아직 2판으로 옮기지 않은 화면(apps/web)만 쓴다. 계획 M0·M1이 화면을 옮긴 뒤 이 폴더를 지운다.
 * @deprecated 2판은 `@ppr/judge`(load, judge, readTrust)
 */
export * from './types';
export * from './validity';
export * from './summary';
export * from './output';
export * from './load';
export * from './row';
