import { defineConfig } from 'vitest/config';
import { BaseSequencer, type TestSpecification } from 'vitest/node';

/** 체인 시험 파일의 차례. include도 이 목록 */
// judge·relay·query·contact·duplicate는 Task C3이 2판으로 옮겨 되돌림(C1의 PENDING_V2를 지움)
const ORDER = [
  'registry.sizes.ts', 'credential.ts', 'issuer.ts', 'asset.ts', 'record.ts',
  'judge.ts', 'relay.ts', 'query.ts', 'contact.ts', 'duplicate.ts', 'link.ts', 'admin.ts',
];
const rank = (id: string) => ORDER.findIndex((f) => id.endsWith(`/${f}`));

/**
 * 파일을 ORDER 차례로 돌림(DECISIONS.md D-22를 바꾼 줄). vitest의 기본 차례(지난 실행 시간, 처음에는 파일 크기)는 실행마다 달라질 수 있음.
 * - registry.sizes.ts가 맨 앞: init_config 호출자 제한 시험은 설정 계정이 아직 없을 때만 의미가 있음(빈 체인)
 * - issuer.ts의 TC-ISS-01(holder-1 처음 등록)이 record.ts(holder-1이 없으면 등록)보다 먼저
 * - judge·relay·query·contact·duplicate는 record.ts 뒤(holder-2 해지 뒤라 새 열쇠만 씀), link·admin 앞(설정을 바꾸기 전)
 * - admin.ts가 맨 끝: 하나뿐인 설정의 관리 열쇠·양식을 바꾸었다가 되돌림(Task C2)
 */
class InOrder extends BaseSequencer {
  override async sort(files: TestSpecification[]): Promise<TestSpecification[]> {
    return [...files].sort((a, b) => rank(a.moduleId) - rank(b.moduleId));
  }
}

/**
 * 체인 통합 시험(7-1번 11절). `anchor test`가 띄운 시험용 체인에서 돈다(Anchor.toml [scripts] test).
 * 파일 이름은 7-1번 11절대로 `registry.sizes.ts`처럼 .test가 붙지 않으므로 직접 고른다.
 * 체인의 설정 계정이 하나뿐이라 파일을 차례로 돌린다.
 */
export default defineConfig({
  test: {
    include: ORDER, // 7-1번 11절의 체인 시험 파일만(judge.ts는 P2 W4-1, relay.ts는 P2 W5-2). helpers.ts 같은 부품은 시험으로 돌리지 않음
    exclude: ['node_modules/**'],
    fileParallelism: false,
    sequence: { sequencer: InOrder },
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
