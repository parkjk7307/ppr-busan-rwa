/** 화면 시험 뒤: global-setup(또는 시험)이 켠 중계 서버만 끈다. 체인과 웹은 scripts/e2e.sh가 끈다 */
import { rmSync } from 'node:fs';
import { relayDbPath, relayHandoffDir, stopRelay } from './helpers/stack';

export default async function globalTeardown(): Promise<void> {
  await stopRelay();
  for (const suffix of ['', '-wal', '-shm']) rmSync(`${relayDbPath()}${suffix}`, { force: true });
  rmSync(relayHandoffDir(), { recursive: true, force: true });
}
