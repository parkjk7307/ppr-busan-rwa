import { defineConfig } from 'vitest/config';

// Node의 globalThis.crypto(WebCrypto)로 돈다. IndexedDB는 Node에 없어 단위 시험은 memoryKeyStore를 씀(P4-15)
export default defineConfig({
  test: { environment: 'node', include: ['test/**/*.test.ts'] },
});
