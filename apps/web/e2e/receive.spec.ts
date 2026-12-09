/**
 * 2판 M2 화면 시험: 받은 꾸러미 자동 대조, 공개 대조(로그인 없이), 받은 연락 요청(계정), 소개 고치기, 보유자 해지 → 목록에서 빠짐.
 * 계정은 화면으로 만듦(helpers/account.ts). 고객사가 문서 둘을 올리며 꾸러미를 저장 → 증권사가 원본 받기로 연락 →
 * 고객사가 받은 연락 요청에서 수락하고 꾸러미 둘을 한 번에 잠가 보냄 → 증권사의 받은 꾸러미가 열자마자 맞춰 봄.
 * - 원본 파일은 서버로 가지 않음: 이 시험의 모든 요청 본문(JSON·바이트)에 파일 글자가 없음을 봄.
 * - 사진(M2 사진): 데스크톱 1280, 폰 390을 .superpowers/sdd/2026-12-06-rwa-market-chain-v2/screens/M2/에 남김.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { buildBundleV2, parseBundleV2 } from '@ppr/core';
import { approveFirmByOperator, chooseRoleAndKyc, createBrowserKey, loginByEmail, newHolder, type Holder } from './helpers/account';
import { REPO_ROOT } from './helpers/stack';
import { useTestWallet } from './helpers/wallet';

const SHOTS = join(REPO_ROOT, '.superpowers', 'sdd', '2026-12-06-rwa-market-chain-v2', 'screens', 'M2');
const TMP = join(tmpdir(), `ppr-e2e-m2-${process.pid}`);
const LIQUOR = 4;
const INSURANCE = 3;
const OWNERSHIP = 2;

let h: Holder;
let firm: { context: BrowserContext; page: Page; company: string };
let asset = '';
const bundles: string[] = [];
const contents: string[] = [];
/** 이 시험이 브라우저 밖으로 보낸 모든 요청 본문(파일이 새지 않았는지 봄) */
const bodies: string[] = [];

function watchBodies(page: Page) {
  page.on('request', (r) => {
    const b = r.postDataBuffer();
    if (b) bodies.push(b.toString('utf8'));
  });
}

async function newFirm(browser: Browser): Promise<typeof firm> {
  const stamp = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const company = `모의 증권사 리서치팀 ${stamp}`;
  const context = await browser.newContext({ acceptDownloads: true });
  const page = await context.newPage();
  await loginByEmail(page, `firm-${stamp}@e2e.test`);
  await chooseRoleAndKyc(page, 'firm', company);
  await createBrowserKey(page);
  // 운영자 승인(증권사는 체인 등록이 없음). 운영자 탭은 다시 씀(이메일마다 1분 코드 한도, 2판 M3)
  await approveFirmByOperator(browser, company);
  await page.getByTestId('kyc-refresh').click();
  await expect(page.getByTestId('kyc-approved-page')).toBeVisible();
  return { context, page, company };
}

async function registerAsset(page: Page, p: { name: string; region: string; rawId: string }): Promise<string> {
  await page.goto('/holder/assets');
  await page.getByTestId('asset-register-start').click();
  await page.locator(`[data-testid="asset-register-type"] input[value="${LIQUOR}"]`).check();
  await page.getByTestId('asset-register-next').click();
  await page.getByTestId('asset-register-name').fill(p.name);
  await page.getByTestId('asset-register-region').fill(p.region);
  await page.getByTestId('asset-register-next').click();
  await page.getByTestId('asset-register-id').fill(p.rawId);
  await expect(page.getByTestId('asset-register-idhash')).not.toHaveAttribute('data-value', '');
  await page.getByTestId('asset-register-next').click();
  await page.getByTestId('asset-register-button').click();
  const result = page.getByTestId('asset-register-result');
  await expect(result).toBeVisible({ timeout: 60_000 });
  return (await result.getAttribute('data-asset'))!;
}

/** 문서 하나 올리기(1~5단계). 3단계에서 저장한 꾸러미를 파일로 남김 */
async function uploadDoc(page: Page, doc: number, fileName: string, content: string): Promise<string> {
  await page.goto(`/holder/upload?asset=${asset}&doc=${doc}`);
  await page.locator(`[data-testid="upload-doc-option"][data-doc="${doc}"]`).check();
  await page.getByTestId('upload-next-file').click();
  await page.getByTestId('upload-file').setInputFiles({ name: fileName, mimeType: 'application/pdf', buffer: Buffer.from(content) });
  await expect(page.getByTestId('upload-fp')).toBeVisible();
  await page.getByTestId('upload-next-confirm').click();
  const dl = page.waitForEvent('download');
  await page.getByTestId('upload-bundle-save').click();
  const path = join(TMP, `${doc}-${(await dl).suggestedFilename()}`);
  await (await dl).saveAs(path);
  await page.getByTestId('sign-button').click();
  await expect(page.getByTestId('upload-result')).toBeVisible({ timeout: 60_000 });
  return path;
}

async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  for (const [w, hgt, tag] of [[1280, 900, 'desktop'], [390, 844, 'phone']] as const) {
    await page.setViewportSize({ width: w, height: hgt });
    await page.waitForTimeout(300);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    expect(overflow, `${name} ${tag} 가로 넘침`).toBe(false);
    await page.screenshot({ path: join(SHOTS, `${name}-${tag}.png`), fullPage: true });
  }
  await page.setViewportSize({ width: 1280, height: 900 });
}

test.describe.serial('M2 받은 꾸러미·공개 대조', () => {
  test.setTimeout(300_000);

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(300_000);
    mkdirSync(TMP, { recursive: true });
    h = await newHolder(browser, 'm2');
    watchBodies(h.page);
    asset = await registerAsset(h.page, { name: '모의 위스키 숙성 원액 12캐스크', region: '경기', rawId: `MOCK-CASK-M2-${Date.now()}` });
    for (const [doc, name] of [[INSURANCE, 'insurance.pdf'], [OWNERSHIP, 'ownership.pdf']] as const) {
      const content = `모의 원본 ${name} ${Date.now()}`;
      contents.push(content);
      bundles.push(await uploadDoc(h.page, doc, name, content));
    }
    firm = await newFirm(browser);
    watchBodies(firm.page);
  });
  test.afterAll(async () => {
    await h?.context.close();
    await firm?.context.close();
  });

  test('M2 받은 꾸러미 자동 대조', async () => {
    // 증권사: 자산 화면에서 원본 받기로 연락(열쇠 사본을 먼저 내려받음)
    const f = firm.page;
    await f.goto(`/asset/${asset}`);
    const keyDl = f.waitForEvent('download');
    await f.getByTestId('enc-key-download').click();
    await keyDl;
    await f.getByTestId('contact-request-button').click();
    await expect(f.getByTestId('contact-request-sent')).toBeVisible({ timeout: 30_000 });

    // 고객사: 받은 연락 요청 → 수락 → 꾸러미 둘을 한 번에 잠가 보냄
    const p = h.page;
    await p.goto('/holder/requests');
    const row = p.getByTestId('request-row').filter({ hasText: firm.company });
    await expect(row).toHaveAttribute('data-status', 'pending');
    await row.getByTestId('request-contact-input').fill('모의 담당 부서 02-000-0000');
    await row.getByTestId('request-approve').click();
    await row.getByTestId('request-approve-confirm').click();
    await expect(row).toHaveAttribute('data-status', 'approved');
    await row.getByTestId('handoff-upload-file').setInputFiles(bundles);
    await expect(row.getByTestId('handoff-other-asset')).toHaveAttribute('data-count', '0');
    await row.getByTestId('handoff-upload-button').click();
    await expect(row.getByTestId('handoff-upload-done').first()).toBeVisible({ timeout: 30_000 });
    await shot(p, 'holder-requests');

    // 증권사: 내 소싱 · 연락 중 → 받은 꾸러미 열기 → 열자마자 맞춰 봄
    await f.goto('/sourcing');
    await f.getByTestId('sourcing-tab-contacting').click();
    await f.locator(`[data-testid="sourcing-pick"][data-asset="${asset}"]`).click(); // 연락 중: 왼쪽 줄을 눌러 고름(D-LIVE-29)
    const open = f.locator(`[data-testid="sourcing-row"][data-asset="${asset}"]`).getByTestId('open-bundle');
    await expect(open).toBeVisible({ timeout: 30_000 });
    const saved = f.waitForEvent('download');
    await open.click();
    expect((await saved).suggestedFilename()).toMatch(/^ppr-bundle-.+\.zip$/);
    const summary = f.getByTestId('receive-summary');
    await expect(summary).toHaveAttribute('data-result', 'all-same', { timeout: 60_000 });
    await expect(summary).toHaveAttribute('data-total', '2');
    await expect(f.getByTestId('check-row')).toHaveCount(2);
    await expect(f.locator('[data-testid="check-row"][data-result="match"]')).toHaveCount(2);
    await expect(f.getByTestId('verify-caveat')).toContainText('사실이라는 뜻은 아니에요');
    await expect(f.getByTestId('receive-saved')).toBeVisible();
    const links = await f.getByTestId('explorer-link').evaluateAll((els) => els.map((e) => e.getAttribute('href') ?? ''));
    expect(links.every((l) => l.startsWith('https://explorer.solana.com/address/'))).toBe(true);
    // 대조 확인서: 인쇄 창 대신 확인서가 그려지는지(모의 표시 포함)
    await f.evaluate(() => { window.print = () => {}; });
    await f.getByTestId('certificate-button').click();
    await expect(f.getByTestId('certificate-mock')).toHaveCount(1);
    await expect(f.getByTestId('certificate-row')).toHaveCount(2);
    await shot(f, 'receive');
    // 원본 파일 글자는 어떤 요청 본문에도 없음(꾸러미는 잠가서만 감)
    for (const c of contents) expect(bodies.some((b) => b.includes(c))).toBe(false);
  });

  test('M2 공개 대조 로그인 없이', async ({ browser }) => {
    const ctx = await browser.newContext();
    try {
      const page = await ctx.newPage();
      watchBodies(page);
      await page.goto('/verify');
      await expect(page.getByTestId('bundle-verify-file')).toBeEnabled();
      // 꾸러미 둘 → 모두 같음
      await page.getByTestId('bundle-verify-file').setInputFiles(bundles);
      const summary = page.getByTestId('verify-summary');
      await expect(summary).toHaveAttribute('data-result', 'all-same', { timeout: 60_000 });
      await expect(page.locator('[data-testid="check-row"][data-result="match"]')).toHaveCount(2);
      await expect(page.getByTestId('verify-caveat')).toBeVisible();
      await shot(page, 'verify');

      // 한 바이트를 바꾼 꾸러미 → 그 건은 다름(중립 표시), 꾸러미가 아닌 파일 → 대조 코드 안내
      const { manifest, files } = parseBundleV2(new Uint8Array(readFileSync(bundles[0]!)));
      const e = manifest.entries[0]!;
      const changed = Uint8Array.from(files.get(e.nonce)!);
      changed[0] ^= 0x01;
      const tampered = join(TMP, 'tampered.zip');
      writeFileSync(tampered, buildBundleV2([{ meta: e, bytes: changed }]));
      const plain = join(TMP, 'plain.pdf');
      writeFileSync(plain, files.get(e.nonce)!);
      await page.getByTestId('bundle-verify-file').setInputFiles([tampered, plain]);
      await expect(summary).toHaveAttribute('data-result', 'differ', { timeout: 60_000 });
      await expect(page.locator('[data-testid="check-row"][data-result="mismatch"]')).toHaveCount(1);
      await expect(page.locator('[data-testid="check-file-note"][data-kind="needCode"]')).toHaveCount(1);

      // 파일 하나 + 대조 코드 → 같음(자산을 몰라도 지문으로 찾음)
      await page.locator('[data-disclosure="verify-split"] summary').click();
      await page.getByTestId('verify-file').setInputFiles(plain);
      await page.getByTestId('verify-salt').fill(e.salt);
      await page.getByTestId('verify-button').click();
      await expect(page.getByTestId('verify-result')).toHaveAttribute('data-result', 'match', { timeout: 30_000 });

      // 확인서(인쇄물에 모의 표시)
      await page.evaluate(() => { window.print = () => {}; });
      await page.getByTestId('certificate-button').click();
      await expect(page.getByTestId('certificate-mock')).toHaveCount(1);
      // 파일 글자는 어떤 요청에도 없음
      for (const c of contents) expect(bodies.some((b) => b.includes(c))).toBe(false);
    } finally {
      await ctx.close();
    }
  });

  test('M2 소개 고치기', async () => {
    const p = h.page;
    await p.goto('/holder/assets');
    await p.locator(`[data-testid="intro-edit"][data-asset="${asset}"]`).click();
    await expect(p.getByTestId('intro-name')).toHaveValue('모의 위스키 숙성 원액 12캐스크');
    await p.getByTestId('intro-name').fill('모의 위스키 숙성 원액 12캐스크(2025 증류)');
    await p.getByTestId('intro-how').fill('모의 설명: 병입 업체에 나눠 팔아요.');
    await p.getByTestId('intro-save').click();
    await expect(p.getByTestId('intro-saved')).toBeVisible();
    await shot(p, 'intro-sheet');
    await p.goto(`/asset/${asset}`);
    await expect(p.getByRole('heading', { level: 1 })).toContainText('2025 증류');
  });

  test('M2 해지된 보유자 자산은 목록에서 빠짐', async ({ browser }) => {
    const signer = await h.page.evaluate(async () => {
      const r = await fetch('http://127.0.0.1:8787/api/me', { headers: { authorization: `Bearer ${sessionStorage.getItem('ppr:account-token')}` } });
      return ((await r.json()) as { signer: string }).signer;
    });
    // 목록에 있음 → 운영자 지갑이 보유자 관리에서 해지 → 목록에서 빠지고, 주소로 연 자산 화면에는 해지 사실
    const anon = await browser.newContext();
    try {
      const a = await anon.newPage();
      await a.goto('/');
      await expect(a.locator(`[data-testid="asset-row"][data-asset="${asset}"]`)).toHaveCount(1, { timeout: 30_000 });
      const op = await browser.newContext();
      try {
        const p = await op.newPage();
        await useTestWallet(p, 'admin');
        await p.goto('/admin/holders');
        const row = p.locator(`[data-testid="issuer-row"][data-signer="${signer}"]`);
        await expect(row).toHaveAttribute('data-status', 'registered', { timeout: 30_000 });
        await expect(p.getByTestId('issuer-register-moved')).toBeVisible();
        await row.locator('[data-disclosure="revoke"] summary').click();
        await row.getByTestId('issuer-revoke-reason').selectOption('3');
        await row.getByTestId('issuer-revoke-button').click();
        await expect(p.locator(`[data-testid="issuer-row"][data-signer="${signer}"]`)).toHaveAttribute('data-status', 'revoked', { timeout: 60_000 });
        await shot(p, 'admin-holders');
      } finally {
        await op.close();
      }
      // 서버 목록은 10초 임시 저장이라 기다림
      await expect(async () => {
        await a.goto('/');
        await expect(a.getByTestId('asset-row').first()).toBeVisible();
        await expect(a.locator(`[data-testid="asset-row"][data-asset="${asset}"]`)).toHaveCount(0);
      }).toPass({ timeout: 40_000 });
      await a.goto(`/asset/${asset}`);
      await expect(a.locator('[data-testid="asset-notices"] [data-kind="holderRevoked"]')).toBeVisible({ timeout: 30_000 });
    } finally {
      await anon.close();
    }
  });
});
