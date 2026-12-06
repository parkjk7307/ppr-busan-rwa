/**
 * pnpm audit:repo [--root 폴더] — 저장소 열쇠 검사(TC-N-02, REQ-N-03).
 * 검사: git 전체 기록의 더해진 줄(`git log --all -p`), 지금 추적 중인 파일, 기록에 한 번이라도 있던 경로, `.gitignore`의 `keys/` 줄.
 * 열쇠 모양: 64개 숫자 배열, 87~88자 base58 비밀 키, api-key·?key= 주소, `.env`·`keys/` 경로.
 * 찾은 것은 위치(커밋, 경로, 줄)와 종류만 출력하고 내용은 출력하지 않는다. `.env`와 `keys/`의 내용은 읽지 않는다.
 * 끝 값: 0 = 찾은 것 없음, 1 = 찾음(또는 .gitignore에 keys/ 없음), 2 = 검사를 하지 못함(git 오류, 잘못된 인자).
 */
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { auditRepo } from './lib/audit-repo';

async function main() {
  const args = process.argv.slice(2);
  let root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--root' && args[i + 1]) root = resolve(args[++i]);
    else { console.error(`알 수 없는 인자: ${args[i]}. 사용법: pnpm audit:repo [--root 폴더]`); process.exit(2); }
  }
  const r = await auditRepo(root);
  console.log(`커밋 ${r.commits}개의 더해진 줄, 지금 추적 중인 파일 ${r.trackedFilesRead}개(글 파일), 기록 속 경로를 검사함`);
  console.log(`.gitignore의 keys/ 줄: ${r.gitignoreOk ? '있음' : '없음'}`);
  for (const t of r.tracked) console.log(`  찾음(지금 추적 중): ${t.where} [${t.kind}]`);
  for (const t of r.historyPaths) console.log(`  찾음(기록 속 경로): ${t.where} [${t.kind}]`);
  for (const h of r.history) console.log(`  찾음(기록): 커밋 ${h.commit.slice(0, 10)} ${h.path}:${h.line} [${h.kind}]`);
  const n = r.tracked.length + r.historyPaths.length + r.history.length + (r.gitignoreOk ? 0 : 1);
  console.log(`찾은 것 ${n}건`);
  if (n > 0) process.exit(1);
}

main().catch((e) => {
  console.error(`검사를 하지 못함: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(2);
});
