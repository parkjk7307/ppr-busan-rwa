import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig } from 'vitest/config';

// 단위 시험만(test/**/*.test.ts). 화면 시험(e2e/)은 Playwright가 돌림.
// lib/config.ts의 WEB_CONFIG는 빌드가 넣는 NEXT_PUBLIC_ADDRESSES_JSON을 읽으므로, 단위 시험에서는 시험용 체인 주소표를 넣어 둔다
const addressesJson = readFileSync(join(import.meta.dirname, '..', '..', 'addresses.localnet.json'), 'utf8');

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    exclude: ['e2e/**', 'node_modules/**'],
    env: { NEXT_PUBLIC_ADDRESSES_JSON: addressesJson },
  },
});
