/**
 * 등록부 프로그램의 IDL(target/idl/registry.json, anchor build가 만듦)에서 kit 형식 클라이언트를 만든다.
 * 결과: packages/registry-client/src/generated (커밋함. 화면·서버가 빌드 없이 씀)
 * renderers-js는 @solana/kit 5.x용 코드를 내는 1.6.2에 고정(sas-lib 1.0.10이 kit 5.5.1을 씀)
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFromRoot } from 'codama';
import { rootNodeFromAnchor, type AnchorIdl } from '@codama/nodes-from-anchor';
import { renderVisitor } from '@codama/renderers-js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const IDL_FILE = resolve(ROOT, 'target/idl/registry.json');
const OUT_DIR = resolve(ROOT, 'packages/registry-client/src/generated');

async function main() {
  const idl = JSON.parse(readFileSync(IDL_FILE, 'utf8')) as AnchorIdl;
  const codama = createFromRoot(rootNodeFromAnchor(idl));
  await codama.accept(renderVisitor(OUT_DIR, { deleteFolderBeforeRendering: true, formatCode: true }));
  console.log(`클라이언트를 만듦: ${OUT_DIR}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
