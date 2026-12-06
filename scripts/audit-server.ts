/**
 * pnpm audit:server [--needle 글]… — 서버 저장물 검사(7-1번 10절, TC-ENC-05, 7-3번 5-7).
 * 중계 서버 DB(RELAY_DB, 없으면 apps/relay/data/relay.sqlite)와 그 -wal·-shm, apps/relay/data/ 아래 모든 파일,
 * 전달함 폴더(HANDOFF_DIR, 없으면 DB 폴더 아래 handoffs, P4-17) 아래 모든 파일의 바이트에서
 * 표시 문구 `PPR-PLAINTEXT-CHECK`와 --needle로 더한 글(원본의 줄, 파일 이름 등)을 UTF-8로 찾음.
 * 끝 값: 0 = 찾은 것 없음, 1 = 찾음, 2 = 검사를 하지 못함(DB 파일 없음, 잘못된 인자, 읽기 오류).
 */
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { handoffDirFrom, needlesFromArgs, searchFiles, serverFiles } from './lib/audit';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = join(ROOT, 'apps', 'relay', 'data');
const MARK = 'PPR-PLAINTEXT-CHECK';

function main() {
  const extra = needlesFromArgs(process.argv.slice(2));
  const db = resolve(process.env.RELAY_DB ?? join(DATA_DIR, 'relay.sqlite'));
  if (!existsSync(db)) {
    console.error(`중계 서버 DB 파일이 없음: ${db}. RELAY_DB를 확인할 것`);
    process.exit(2);
  }
  const needles = [...new Set([MARK, ...extra])];
  const handoffDir = resolve(handoffDirFrom(process.env, db));
  const files = serverFiles(db, DATA_DIR, [handoffDir]);
  console.log(`전달함 폴더: ${handoffDir}${existsSync(handoffDir) ? '' : ' (없음)'}`);
  console.log(`읽은 파일 ${files.length}개:`);
  for (const f of files) console.log(`  ${f}`);
  console.log(`찾을 글 ${needles.length}개(표시 문구 + 더한 글 ${extra.length}개)`);
  const hits = searchFiles(files, needles);
  for (const h of hits) console.log(`  찾음: ${h.account} 자리 ${h.offset} 글 ${JSON.stringify(h.needle)}`);
  console.log(`찾은 것 ${hits.length}건`);
  if (hits.length > 0) process.exit(1);
}

try {
  main();
} catch (e) {
  console.error(`검사를 하지 못함: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(2);
}
