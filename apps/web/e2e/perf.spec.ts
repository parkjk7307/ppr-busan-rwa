/**
 * TC-N-03 상세 화면의 속도(REQ-N-07). `pnpm e2e:perf`(PPR_E2E_PERF=1)에서만 돈다(P3-19): 기본 `pnpm e2e`에는 들어가지 않음.
 * 2판(2판 M3, D-M3-4): 문서 500건인 모의 자산은 `pnpm perf:detail`이 따로 만들고(시연 자산에 더하지 않음), 중계 서버는 global-setup이 새로 켠 상태(임시 저장 비어 있음).
 * 자산 상세의 "문서별 올린 기록"이 보일 때까지 3,000ms 이하. 정말 500건인지는 문서별 건수의 합으로 봄(빈 자산이 빨리 열린 것을 통과로 세지 않음).
 * 서버를 끈 채 체인에서 직접 여는 길(2판 M3)의 시간은 기준 없이 기록만.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { REPO_ROOT, startRelay, stopRelay } from './helpers/stack';

test.describe.configure({ mode: 'serial' });

async function docSum(page: Page): Promise<number> {
  const counts = await page.locator('.mk-docrow-name .mk-sub').allInnerTexts();
  return counts.map((x) => Number(x.replace(/[^0-9]/g, ''))).reduce((a, b) => a + b, 0);
}

test('TC-N-03 상세 화면의 속도(문서 500건)', async ({ page }) => {
  test.skip(process.env.PPR_E2E_PERF !== '1', 'pnpm e2e:perf에서만 돈다');
  test.setTimeout(20 * 60_000);
  execFileSync('pnpm', ['perf:detail'], { cwd: REPO_ROOT, stdio: 'inherit', env: { ...process.env, RPC_URL: 'http://127.0.0.1:8899' } });
  const asset = readFileSync(join(REPO_ROOT, '.surfpool', 'perf-asset.txt'), 'utf8').trim();

  const t0 = Date.now();
  await page.goto(`/asset/${asset}`);
  await page.locator('.mk-docrow').first().waitFor({ state: 'visible', timeout: 30_000 });
  const openMs = Date.now() - t0;
  console.log(`[TC-N-03] 서버 경로: 자산 상세 열기 → 문서별 올린 기록 보임 ${openMs}ms (기준 3000ms 이하)`);
  expect(openMs).toBeLessThanOrEqual(3_000);
  expect(await docSum(page)).toBe(500);
  await page.locator('li.mk-record').first().waitFor({ state: 'visible' });
  console.log(`[TC-N-03] 열기 → 공개 장부 기록 줄까지 ${Date.now() - t0}ms (기록만)`);

  // 서버를 끈 채: 체인에서 직접 판정(기준 없음, 기록만)
  await stopRelay();
  try {
    const t1 = Date.now();
    await page.goto(`/asset/${asset}`);
    await page.locator('.mk-docrow').first().waitFor({ state: 'visible', timeout: 120_000 });
    console.log(`[TC-N-03] 서버 없이 체인 직접: 자산 상세 → 문서별 올린 기록 ${Date.now() - t1}ms (기준 없음, 기록만)`);
    expect(await docSum(page)).toBe(500);
  } finally {
    await startRelay();
  }
});
