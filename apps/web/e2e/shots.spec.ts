/**
 * 2판 화면 사진(2판 M3, D-M3-1: 1판 SCR-01~09 사진을 캔버스 판 이름으로 바꿈). `pnpm design:shots`(PPR_E2E_SHOTS=1)에서만 돌고 `pnpm e2e`에는 들지 않음.
 * - 캔버스 "RWA 소싱 마켓 시안"의 판(Main·Asset·Shortlist·Sourcing·Receive·Verify·Phone·Upload·Upload-Step1~4·Upload-Done·Upload-Fail·Upload-List)마다
 *   앱 화면을 1280×800·390×844로 전체 페이지를 찍음. 줄이기 설정을 켜고 찍음(움직임 중간이 찍히지 않게)
 * - 찍을 때마다 가로 넘침 없음과 화면 공통 검사(helpers/market.ts assertScreen)를 함께 봄
 * - 같은 판의 캔버스 HTML(.superpowers/.../canvas/<판>.dc.html)도 그 폭으로 찍어 나란히 둠(canvas-<판>.png). 캔버스의 support.js는 없어 겉모습만
 * - 파일: .superpowers/sdd/2026-12-06-rwa-market-chain-v2/screens/M3/<판>-<폭>.png
 * - 자료: 시연 자료(seed) + 이 시험이 만든 증권사 계정(저장·비교·제외·연락) + seed 고객사 1(문서 올리기·받은 연락 요청에서 seed 꾸러미를 잠가 보냄)
 */
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { assertScreen, enrollFirm, holderWallet, loginSeedHolder, readSeed } from './helpers/market';
import { REPO_ROOT } from './helpers/stack';

const SDD = join(REPO_ROOT, '.superpowers', 'sdd', '2026-12-06-rwa-market-chain-v2');
const SHOTS_DIR = join(SDD, 'screens', 'M3');
const CANVAS_DIR = join(SDD, 'canvas');
const SIZES = { 1280: { width: 1280, height: 800 }, 390: { width: 390, height: 844 } } as const;
type Width = keyof typeof SIZES;

async function shot(page: Page, board: string, widths: Width[] = [1280, 390], opts: { viewportOnly?: boolean } = {}): Promise<void> {
  mkdirSync(SHOTS_DIR, { recursive: true });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const w of widths) {
    await page.setViewportSize(SIZES[w]);
    await page.evaluate(() => document.fonts.ready);
    await page.waitForFunction(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true)))));
    await page.evaluate(() => Promise.all(document.getAnimations()
      .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
      .map((a) => a.finished.catch(() => undefined))));
    await assertScreen(page, `${board} ${w}`);
    // 전체 페이지 사진은 지금 밀린 자리에서 고정 요소(위쪽 틀·비교함 띠·모의 띠)를 찍으므로 맨 위로 올린 뒤 찍음
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: join(SHOTS_DIR, `${board}-${w}.png`), fullPage: !opts.viewportOnly });
  }
  await page.setViewportSize(SIZES[1280]);
}

async function settled(page: Page): Promise<void> {
  await expect(page.locator('main h1').first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('읽고 있어요', { exact: true })).toHaveCount(0, { timeout: 30_000 });
}

test.describe.serial('shots 2판(캔버스 판마다)', () => {
  test.setTimeout(600_000);

  test('shots 캔버스: 판마다 캔버스 HTML을 그 폭으로', async ({ page }) => {
    mkdirSync(SHOTS_DIR, { recursive: true });
    const boards = ['Main', 'Asset', 'Shortlist', 'Sourcing', 'Receive', 'Verify', 'Phone', 'Upload', 'Upload-Step1', 'Upload-Step2', 'Upload-Step3', 'Upload-Step4', 'Upload-Done', 'Upload-Fail', 'Upload-List'];
    for (const b of boards) {
      const file = join(CANVAS_DIR, `${b}.dc.html`);
      if (!existsSync(file)) continue;
      await page.setViewportSize(b === 'Phone' ? SIZES[390] : SIZES[1280]);
      await page.goto(pathToFileURL(file).href, { waitUntil: 'load', timeout: 30_000 }).catch(() => undefined);
      await page.waitForTimeout(500);
      await page.screenshot({ path: join(SHOTS_DIR, `canvas-${b}.png`), fullPage: true });
    }
  });

  test('shots 증권사: Main·Phone·Asset·Shortlist·Sourcing·Verify', async ({ page, browser }) => {
    const seed = readSeed();
    await enrollFirm(page, browser, 'shots');
    await page.goto('/');
    await expect(page.getByTestId('asset-row').first()).toBeVisible({ timeout: 30_000 });
    // 저장 둘, 비교함 셋
    for (const a of seed.assets.slice(0, 3)) {
      // 비교 단추는 가운데 칸에 있음(세 칸 작업대, D-LIVE-23): 줄을 골라 그 자산을 띄운 뒤 누름
      await page.locator(`[data-testid="asset-row"][data-asset="${a.address}"] .mk-card-link`).click();
      const pane = page.locator(`[data-testid="asset-preview"][data-asset="${a.address}"]`);
      await expect(pane).toBeVisible();
      await pane.getByTestId('compare-button').click();
    }
    for (const a of seed.assets.slice(0, 2)) {
      const save = page.locator(`[data-testid="asset-row"][data-asset="${a.address}"]`).getByTestId('save-button');
      await save.click();
      await expect(save).toHaveAttribute('aria-pressed', 'true');
    }
    await shot(page, 'Main', [1280]);
    await shot(page, 'Phone', [390]);
    // 캔버스 Phone은 거르기 시트가 열린 모습: 같은 화면을 화면 크기만큼(시트 아래 단추가 모의 띠·아래 탭 위에 보임)
    await page.setViewportSize(SIZES[390]);
    await page.getByTestId('filter-sheet-open').click();
    await expect(page.locator('[data-sheet="market-filter"][data-open="true"]')).toBeVisible();
    await shot(page, 'Phone-sheet', [390], { viewportOnly: true });
    await page.keyboard.press('Escape');
    await page.goto(`/asset/${seed.assets[0]!.address}`);
    await settled(page);
    await shot(page, 'Asset');
    await page.goto('/compare');
    await expect(page.getByTestId('compare-col')).toHaveCount(3, { timeout: 30_000 });
    await shot(page, 'Shortlist');
    await page.goto('/sourcing');
    await expect(page.getByTestId('sourcing-row').first()).toBeVisible({ timeout: 30_000 });
    await shot(page, 'Sourcing');
    await page.goto('/verify');
    await settled(page);
    await page.getByTestId('bundle-verify-file').setInputFiles(join(REPO_ROOT, seed.assets[1]!.bundle));
    await expect(page.getByTestId('verify-summary')).toHaveAttribute('data-result', 'all-same', { timeout: 60_000 });
    await shot(page, 'Verify');
  });

  test('shots 받은 꾸러미: 연락 → 고객사 수락·seed 꾸러미 잠가 보냄 → Receive', async ({ browser }) => {
    const seed = readSeed();
    const a = seed.assets[0]!;
    const fctx = await browser.newContext({ acceptDownloads: true });
    const hctx = await browser.newContext({ acceptDownloads: true });
    try {
      const f = await fctx.newPage();
      const { company } = await enrollFirm(f, browser, 'shotsr');
      await f.goto(`/asset/${a.address}`);
      const keyDl = f.waitForEvent('download');
      await f.getByTestId('enc-key-download').click();
      await keyDl;
      await f.getByTestId('contact-request-button').click();
      await expect(f.getByTestId('contact-request-sent')).toBeVisible({ timeout: 30_000 });
      const h = await hctx.newPage();
      await loginSeedHolder(h, 1);
      await h.goto('/holder/requests');
      await holderWallet(h);
      const row = h.getByTestId('request-row').filter({ hasText: company });
      await row.getByTestId('request-contact-input').fill('모의 담당 부서 02-000-0000');
      await row.getByTestId('request-approve').click();
      await row.getByTestId('request-approve-confirm').click();
      await expect(row).toHaveAttribute('data-status', 'approved', { timeout: 30_000 });
      await row.getByTestId('handoff-upload-file').setInputFiles(join(REPO_ROOT, a.bundle));
      await row.getByTestId('handoff-upload-button').click();
      await expect(row.getByTestId('handoff-upload-done').first()).toBeVisible({ timeout: 30_000 });
      await f.goto('/sourcing');
      await f.getByTestId('sourcing-tab-contacting').click();
      await f.locator(`[data-testid="sourcing-pick"][data-asset="${a.address}"]`).click(); // 연락 중: 왼쪽 줄을 눌러 고름(D-LIVE-29)
      const open = f.locator(`[data-testid="sourcing-row"][data-asset="${a.address}"]`).getByTestId('open-bundle');
      await expect(open).toBeVisible({ timeout: 30_000 });
      const saved = f.waitForEvent('download');
      await open.click();
      await saved;
      await expect(f.getByTestId('receive-summary')).toHaveAttribute('data-result', 'all-same', { timeout: 60_000 });
      await shot(f, 'Receive');
    } finally {
      await fctx.close();
      await hctx.close();
    }
  });

  test('shots 고객사: Upload·Upload-Step1~4·Upload-Done·Upload-Fail·Upload-List', async ({ page }) => {
    const seed = readSeed();
    const a = seed.assets[0]!;
    await loginSeedHolder(page, 1);
    await page.goto('/holder/assets');
    await holderWallet(page);
    await expect(page.getByTestId('holder-asset').first()).toBeVisible({ timeout: 30_000 });
    await shot(page, 'Upload');
    await page.goto(`/holder/upload?asset=${a.address}&doc=1`);
    await holderWallet(page);
    await expect(page.getByTestId('upload-steps')).toHaveAttribute('data-step', 'pick');
    await page.locator('[data-testid="upload-doc-option"][data-doc="1"]').check();
    await shot(page, 'Upload-Step1');
    await page.getByTestId('upload-next-file').click();
    await page.getByTestId('upload-file').setInputFiles({ name: '감정평가서_사진용.pdf', mimeType: 'application/pdf', buffer: Buffer.from(`[모의 자료] 감정평가서 사진용 ${Date.now()}`) });
    await expect(page.getByTestId('upload-fp')).toBeVisible();
    await shot(page, 'Upload-Step2');
    await page.getByTestId('upload-next-confirm').click();
    const dl = page.waitForEvent('download');
    await page.getByTestId('upload-bundle-save').click();
    await dl;
    await shot(page, 'Upload-Step3');
    // 안 됐을 때: 서명 취소(시험용 지갑 조건에서만 켜지는 거절 훅)
    await page.evaluate(() => { (window as unknown as { __PPR_TEST_SIGN_REJECT__: number }).__PPR_TEST_SIGN_REJECT__ = 1; });
    await page.getByTestId('sign-button').click();
    await expect(page.getByTestId('upload-fail')).toBeVisible();
    await shot(page, 'Upload-Fail');
    // 4 서명·보내기: 보낸 뒤 확정을 기다리는 동안(중계 서버 답을 잠깐 늦춤)
    let release: () => void = () => {};
    const held = new Promise<void>((r) => { release = r; });
    await page.route('**/api/relay', async (route) => { await held; await route.continue(); });
    try {
      await page.getByTestId('upload-resign').click();
      await expect(page.getByTestId('tx-progress')).toHaveAttribute('data-stage', 'sent', { timeout: 30_000 });
      await shot(page, 'Upload-Step4');
    } finally {
      release();
    }
    await expect(page.getByTestId('upload-result')).toBeVisible({ timeout: 60_000 });
    await page.unroute('**/api/relay');
    await shot(page, 'Upload-Done');
    await page.goto('/holder/uploads');
    await holderWallet(page);
    await expect(page.getByTestId('upload-row').first()).toBeVisible({ timeout: 30_000 });
    await shot(page, 'Upload-List');
  });
});
