/**
 * 화면 시험 전: 중계 서버를 켜고(startRelay) 2판 시연 자료를 올린다(`pnpm seed`, 2판 M2). 체인·setup:chain·웹은 scripts/e2e.sh가 이미 띄워 둠.
 * seed는 화면과 같은 자료 길(이메일 로그인 → 가입 검토 → 열쇠 → 운영자 승인 → 2판 등록 → 자산·문서는 중계 서버 API-01)로
 * 모의 고객사 10곳·자산 10건을 만든다. 운영자 세션은 관리 열쇠 지갑으로 받음(시험 중계 서버의 운영자 이메일 E2E_OPERATOR_EMAIL, 최종 검토 Minor 1). 실패하면 시험을 시작하지 않음.
 * 2판 시험(holder.spec.ts·receive.spec.ts)은 그 위에 화면으로 계정·자산·기록을 더 만듦.
 */
import { spawnSync } from 'node:child_process';
import { RELAY_URL, REPO_ROOT, startRelay } from './helpers/stack';

export default async function globalSetup(): Promise<void> {
  await startRelay();
  const r = spawnSync('pnpm', ['seed'], {
    cwd: REPO_ROOT, stdio: 'inherit',
    env: { ...process.env, RELAY_URL, RPC_URL: 'http://127.0.0.1:8899' },
  });
  if (r.status !== 0) throw new Error(`pnpm seed가 실패함(종료 코드 ${r.status})`);
}
