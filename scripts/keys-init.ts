import { defaultKeysDir, initKeys, loadSigner } from './lib/keys';

const dir = defaultKeysDir();
const { created, kept } = await initKeys(dir);
console.log(`열쇠 폴더: ${dir}`);
for (const [label, names] of [['만듦', created], ['그대로 둠', kept]] as const) {
  for (const n of names) console.log(`${label}\t${n}\t${(await loadSigner(n, dir)).address}`);
}
