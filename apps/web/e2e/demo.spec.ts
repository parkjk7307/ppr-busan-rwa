/**
 * 시연 대본 통합 시험(7-3번 3절, T-01) 2판(2판 M3, D-M3-3). 묶음은 발표 순서 E2E-01 → 02 → 05 → 03 → 04로 돌고, 한 단계가 실패하면 뒤는 돌지 않는다(describe.serial).
 * 앞 묶음이 만든 것(1-4에서 고객사가 올린 문서와 그 증빙 꾸러미)을 뒤 묶음이 쓴다. 파일 순서로 다른 화면 시험보다 먼저 돈다(PF-7).
 *
 * 1판 대본과 다르게 한 곳(문서 모델 ADR-0006, 소싱 마켓 ADR-0008):
 * - 1-1: 증권사 계정으로 둘러보기 → 자산 종류(주류 재고)로 거름 → seed 첫 자산(모의 위스키 숙성 원액 300캐스크, seed 고객사 1)
 * - 1-2: 요약 카드·기간 띠 대신 문서별 건수의 합 = 공개 장부의 기록 줄 수
 * - 1-3: `pnpm demo:upload`(점검·보관 보고서 새 판 하나, 중계 서버 API-01). 1-4는 seed 고객사 1이 화면으로 같은 문서를 올림
 *   (그 고객사의 열쇠는 keys/seed-localnet 파일이라 "이미 지갑이 있어요" = 시험용 지갑)
 * - 2-1: 기간 목록 대신 3단계의 "올림 차례"가 다음 차례(이미 올린 차례를 고를 길이 없음)
 * - 2-2~2-4: `pnpm demo:upload --scene2`(같은 차례 다시 · 등록되지 않은 열쇠 · 다른 고객사의 열쇠) 모두 거부, 기록·건수 그대로
 * - 5: 연락 요청(원본 받기) → 받은 연락 요청에서 수락 + 꾸러미 잠가 보냄 → 내 소싱 연락 중 → 받은 꾸러미 자동 대조
 * - 3: 기록 상세(SCR-03) 대신 공개 대조(/verify, 로그인 없이): 꾸러미 → 같음, 한 바이트 바꾼 꾸러미 → 다름, 파일 + 다른 대조 코드 → 찾지 못함
 * - 4: 다시 계산 대신 서버를 끈 채 자산 상세·둘러보기·공개 대조가 공개 장부를 직접 읽음(2판 M3에서 자산 상세에도 체인 직접 길을 더함)
 *
 * 시연 영상 녹화 모드(PPR_E2E_VIDEO=1, `pnpm demo:video`, D-109)에서만 caption()이 위쪽에 자막을 띄우고 잠깐 멈춤. 그 밖에는 아무것도 하지 않음.
 * 서버가 자산 글을 10초 담아 두므로(ASSET_CACHE_SEC) 스크립트가 올린 뒤에는 화면을 다시 열어 늘어날 때까지 기다림.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Browser, type BrowserContext, type Page, type TestInfo } from '@playwright/test';
import { buildBundleV2, docHash, fromHex, parseBundleV2, toHex } from '@ppr/core';
import { COPY } from '../lib/copy';
import { parseAddresses } from '../lib/addresses';
import type { Address } from '@solana/kit';
import { recordAddressV2, recordNonceOfV2 } from '../lib/record-address';
import { loginByEmail } from './helpers/account';
import { assertScreen, enrollFirm, holderWallet, loginSeedHolder, readSeed, slowSign, stagesSeen, watchStages, type SeedV2 } from './helpers/market';
import { REPO_ROOT, RELAY_URL, relayDbPath, relayHandoffDir, startRelay, stopRelay } from './helpers/stack';
import { caption, endScene, saveWindowVideo, videoContextOptions, videoMode } from './helpers/caption';
import { humanize } from './helpers/human';
import { recordIdle } from './helpers/timeline';

const RPC_URL = 'http://127.0.0.1:8899';
const TMP = join(tmpdir(), `ppr-e2e-demo-${process.pid}`);
const LIQUOR = 4;
const INSPECTION = 4;
const INSPECTION_LABEL = '점검·보관 보고서';
const KST = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;

/** 저장소 뿌리에서 pnpm 명령을 돌려 끝난 값과 출력을 모음(던지지 않음). 시간이 넘으면 프로세스 묶음 전체(pnpm → tsx → node)를 끔 */
function runPnpm(args: string[], env: Record<string, string> = {}, timeoutMs = 240_000): Promise<{ code: number | null; out: string }> {
  const started = Date.now();
  return runPnpmRaw(args, env, timeoutMs).finally(() => { if (videoMode()) recordIdle(started, Date.now()); }); // 영상에서 스크립트를 기다리는 구간은 자름
}
function runPnpmRaw(args: string[], env: Record<string, string>, timeoutMs: number): Promise<{ code: number | null; out: string }> {
  return new Promise((resolve) => {
    const child = spawn('pnpm', args, { cwd: REPO_ROOT, env: { ...process.env, RPC_URL, RELAY_URL, ...env }, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    let out = '';
    child.stdout.on('data', (d) => { out += String(d); });
    child.stderr.on('data', (d) => { out += String(d); });
    const timer = setTimeout(() => {
      out += `\n[runPnpm] ${timeoutMs}ms가 지나 프로세스 묶음을 끔\n`;
      try { process.kill(-child.pid!, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
    }, timeoutMs);
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, out }); });
  });
}

/** 검사 출력에서 읽은 범위와 결과 줄만(시험 기록용) */
const summaryLines = (out: string) => out.split('\n').filter((l) => /^(읽은|찾을 글|찾은 것|투명성)/.test(l)).join(' / ');

type Detail = { records: number; byDoc: Record<string, number>; addresses: string[] };

/** 자산 상세에서 문서별 건수와 공개 장부 기록 줄(모두 펼침)을 읽음. 문서별 건수의 합 = 기록 줄 수(1-2) */
async function readDetail(page: Page): Promise<Detail> {
  await expect(page.locator('.mk-docrow').first()).toBeVisible({ timeout: 60_000 });
  const more = page.getByRole('button', { name: COPY.market.moreRecords });
  if (await more.count()) await more.click();
  const d = await page.evaluate(() => {
    const byDoc: Record<string, number> = {};
    for (const row of document.querySelectorAll('.mk-docrow')) {
      const name = row.querySelector('.mk-docrow-name .mk-strong')?.textContent?.trim() ?? '';
      byDoc[name] = Number((row.querySelector('.mk-docrow-name .mk-sub')?.textContent ?? '').replace(/[^0-9]/g, ''));
    }
    const addresses = [...document.querySelectorAll('li.mk-record')].map((li) => li.getAttribute('data-record') ?? '');
    return { byDoc, addresses, records: addresses.length };
  });
  expect(Object.values(d.byDoc).reduce((a, b) => a + b, 0), '문서별 건수의 합 = 공개 장부 기록 줄 수').toBe(d.records);
  await page.evaluate(() => window.scrollTo(0, 0));
  return d;
}

/** 자산 상세를 다시 열어 want(지금 값)를 만족할 때까지(서버 10초 임시 저장을 건너뜀) */
async function openUntil(page: Page, asset: string, want: (d: Detail) => boolean, timeout = 60_000): Promise<Detail> {
  let last: Detail | null = null;
  await expect(async () => {
    await page.goto(`/asset/${asset}`);
    last = await readDetail(page);
    expect(want(last), JSON.stringify(last.byDoc)).toBe(true);
  }).toPass({ timeout, intervals: [2_000, 3_000, 5_000] });
  return last!;
}

// 묶음 사이에 넘기는 값
let seed: SeedV2;
let asset: SeedV2['assets'][number];
let firmEmail = '';
let firmCompany = '';
let uploaded: { record: string; fp: string; bundlePath: string; content: string; fileName: string; seq: number };
let afterScene1: Detail;

/** 영상 모드면 창마다 녹화. 아니면 newContext({ acceptDownloads }) */
async function openWindow(browser: Browser, testInfo: TestInfo, list: { ctx: BrowserContext; page: Page; name: string }[], name: string): Promise<Page> {
  const ctx = await browser.newContext({ acceptDownloads: true, ...videoContextOptions(testInfo) });
  const page = await ctx.newPage();
  await humanize(page, name); // 영상 모드에서만: 보이는 커서와 사람 속도
  list.push({ ctx, page, name });
  return page;
}
async function closeWindows(list: { ctx: BrowserContext; page: Page; name: string }[], testInfo: TestInfo): Promise<void> {
  for (const w of list) await w.ctx.close();
  for (const w of list) await saveWindowVideo(w.page, testInfo, w.name);
}

test.describe.serial('시연 대본 2판(7-3번 E2E-01 → 02 → 05 → 03 → 04)', () => {
  // 영상 모드는 사람 속도라 오래 걸림
  test.setTimeout(videoMode() ? 1_500_000 : 420_000);

  test.beforeAll(() => {
    mkdirSync(TMP, { recursive: true });
    seed = readSeed();
    asset = seed.assets[0]!;
    expect(asset.category, 'seed 첫 자산은 주류 재고(모의 위스키 숙성 원액)').toBe(LIQUOR);
  });

  test('E2E-01 장면 1. 문서가 쌓인다', async ({ page, browser }, testInfo) => {
    const windows: { ctx: BrowserContext; page: Page; name: string }[] = [];
    await humanize(page, '', '증권사 화면');
    try {
      await test.step('준비: 증권사 계정(이메일 로그인·모의 가입 검토·운영자 승인)', async () => {
        ({ company: firmCompany, email: firmEmail } = await enrollFirm(page, browser, 'demo'));
      });

      await test.step('1-1 둘러보기 → 자산 종류로 거름 → 자산 카드를 눌러 자산 상세', async () => {
        await page.goto('/');
        await expect(page.getByTestId('asset-row').first()).toBeVisible({ timeout: 30_000 });
        await caption(page, 1, '1-1');
        await assertScreen(page, '1-1 둘러보기');
        // 거르기 단추 줄(세 칸 작업대, D-LIVE-23): "자산 종류" 단추 → 고르는 상자
        await page.locator('[data-testid="filter-chip"][data-group="category"]').click();
        await page.getByTestId('filter-menu').locator('label.mk-ck').nth(LIQUOR - 1).locator('input').check();
        await page.keyboard.press('Escape');
        const row = page.locator(`[data-testid="asset-row"][data-asset="${asset.address}"]`);
        await expect(row).toBeVisible();
        await assertScreen(page, '1-1 거른 목록');
        // 줄을 누르면 가운데 칸에서 살펴보고, "자세히 보기"로 자산 상세
        await row.locator('.mk-card-link').click();
        const pane = page.locator(`[data-testid="asset-preview"][data-asset="${asset.address}"]`);
        await expect(pane).toBeVisible();
        await pane.getByTestId('preview-detail').click();
        await expect(page).toHaveURL(new RegExp(`/asset/${asset.address}$`));
        await expect(page.getByTestId('required-docs')).toBeVisible({ timeout: 30_000 });
      });

      let before: Detail;
      await test.step('1-2 문서별 건수의 합 = 공개 장부 기록 줄 수, 고객사 이름은 확인된 것만', async () => {
        before = await readDetail(page);
        expect(before.records, 'seed가 올린 첫 자산의 기록').toBeGreaterThanOrEqual(seed.records.filter((r) => r.asset === asset.address).length);
        expect(before.byDoc[INSPECTION_LABEL]).toBeGreaterThanOrEqual(2);
        await expect(page.locator('.mk-head')).toContainText(seed.holders[0]!.company);
        await caption(page, 1, '1-2', { still: testInfo });
        await assertScreen(page, '1-2 자산 상세');
      });

      await test.step('1-3 demo:upload(점검·보관 보고서 새 판) 뒤 다시 엶: 그 문서 +1, 기록 줄 +1', async () => {
        await caption(page, 1, '1-3');
        const r = await runPnpm(['demo:upload']);
        expect(r.code, r.out).toBe(0);
        expect(r.out).toMatch(/올림: .+ 점검·보관 보고서 .+ → 기록 \w+/);
        const after = await openUntil(page, asset.address, (d) => d.records === before.records + 1);
        expect(after.byDoc[INSPECTION_LABEL]).toBe(before.byDoc[INSPECTION_LABEL]! + 1);
        before = after;
        await caption(page, 1, '1-3b', { still: testInfo });
        await assertScreen(page, '1-3 다시 연 자산 상세');
      });

      await test.step('1-4·1-5 고객사(seed 고객사 1)가 문서 올리기: 꾸러미 저장 → 서명, 세 단계, 지문·기록번호·한국 시각', async () => {
        const h = await openWindow(browser, testInfo, windows, '고객사-창');
        await loginSeedHolder(h, 1);
        await h.goto(`/holder/upload?asset=${asset.address}&doc=${INSPECTION}`);
        await holderWallet(h);
        await expect(h.getByTestId('upload-steps')).toHaveAttribute('data-step', 'pick');
        await assertScreen(h, '1-4 1단계');
        await caption(h, 1, '1-4');
        const content = `[모의 자료] 점검·보관 보고서 시연판 ${Date.now()}\n온도 기록: 모의\n`;
        const fileName = '보관_보고서_시연.pdf';
        await h.locator(`[data-testid="upload-doc-option"][data-doc="${INSPECTION}"]`).check();
        await h.getByTestId('upload-next-file').click();
        await h.getByTestId('upload-file').setInputFiles({ name: fileName, mimeType: 'application/pdf', buffer: Buffer.from(content) });
        await expect(h.getByTestId('upload-fp')).toBeVisible();
        await h.getByTestId('upload-next-confirm').click();
        await expect(h.getByTestId('sign-button')).toBeDisabled();
        const dl = h.waitForEvent('download');
        await h.getByTestId('upload-bundle-save').click();
        const bundlePath = join(TMP, (await dl).suggestedFilename());
        await (await dl).saveAs(bundlePath);
        await expect(h.getByTestId('upload-bundle-saved')).toBeVisible();
        // 1-4: 확인 단계의 지문 = 꾸러미의 대조 코드로 다시 계산한 지문, 차례 = 다음 차례
        const { manifest, files } = parseBundleV2(new Uint8Array(readFileSync(bundlePath)));
        expect(manifest.entries).toHaveLength(1);
        const e = manifest.entries[0]!;
        const fp = toHex(docHash(fromHex(e.salt), Buffer.from(content)));
        expect(e.docHash).toBe(fp);
        expect(Buffer.from(files.get(e.nonce)!).toString('utf8')).toBe(content);
        await expect(h.getByTestId('confirm-values').locator('dd[data-value]')).toHaveAttribute('data-value', fp);
        const seq = Number(await h.getByTestId('upload-seq').getAttribute('data-seq'));
        expect(seq).toBe(before.byDoc[INSPECTION_LABEL]! - 1); // seed의 정정 1건은 같은 순번이라 건수 - 1이 다음 차례
        await assertScreen(h, '1-4 3단계');
        await watchStages(h);
        await slowSign(h);
        await caption(h, 1, '1-5');
        await h.getByTestId('sign-button').click();
        const result = h.getByTestId('upload-result');
        await expect(result).toBeVisible({ timeout: 60_000 });
        // 1-5: 세 단계, 기록 주소 = 꾸러미의 고유 번호로 계산한 주소(lib/record-address.ts 한 곳)
        expect(await stagesSeen(h)).toEqual(['awaitingSignature', 'sent', 'confirmed']);
        const record = (await result.getAttribute('data-record'))!;
        const addresses = parseAddresses(JSON.parse(readFileSync(join(REPO_ROOT, 'addresses.localnet.json'), 'utf8')) as unknown);
        expect(toHex(recordNonceOfV2({ asset: asset.address as Address, holder: e.signer as Address, docType: INSPECTION, seq, correction: 0 }))).toBe(e.nonce);
        expect(record).toBe(await recordAddressV2(addresses, { asset: asset.address as Address, holder: e.signer as Address, docType: INSPECTION, seq, schema: addresses.schema }));
        expect(await result.getAttribute('data-fp')).toBe(fp);
        await expect(h.getByTestId('upload-record-no')).toHaveText(`${record.slice(0, 4)}…${record.slice(-4)}`);
        await expect(h.getByTestId('upload-time')).toHaveText(KST);
        expect(await h.getByTestId('upload-solana').getAttribute('href')).toContain(`/address/${record}`);
        await caption(h, 1, '1-5b', { still: testInfo });
        await assertScreen(h, '1-5 올렸어요');
        uploaded = { record, fp, bundlePath, content, fileName, seq };
      });

      await test.step('1-6 증권사 화면: 그 문서 +1, 공개 장부에 그 기록(같은 지문)', async () => {
        afterScene1 = await openUntil(page, asset.address, (d) => d.addresses.includes(uploaded.record));
        expect(afterScene1.records).toBe(before.records + 1);
        expect(afterScene1.byDoc[INSPECTION_LABEL]).toBe(before.byDoc[INSPECTION_LABEL]! + 1);
        await expect(page.locator(`li.mk-record[data-record="${uploaded.record}"] dd[title="${uploaded.fp}"]`)).toHaveCount(1);
        await caption(page, 1, '1-6');
        await assertScreen(page, '1-6 자산 상세');
      });
      await endScene(page);
    } finally {
      await closeWindows(windows, testInfo);
    }
  });

  test('E2E-02 장면 2. 올린 차례는 덮어쓸 수 없다', async ({ page, browser }, testInfo) => {
    const windows: { ctx: BrowserContext; page: Page; name: string }[] = [];
    await humanize(page, '', '증권사 화면');
    try {
      // 증권사 창을 먼저 열어 둠(2-1은 3단계까지만 가고 기록을 만들지 않으므로 기준 값은 같음). 영상에서 이 창이 빈 화면으로 기다리지 않게 함
      await loginByEmail(page, firmEmail);
      const base = await openUntil(page, asset.address, (d) => d.addresses.includes(uploaded.record));
      await test.step('2-1 같은 문서를 다시 올리려 하면 3단계의 올림 차례가 다음 차례', async () => {
        const h = await openWindow(browser, testInfo, windows, '고객사-창');
        await loginSeedHolder(h, 1);
        await h.goto(`/holder/upload?asset=${asset.address}&doc=${INSPECTION}`);
        await holderWallet(h);
        await h.locator(`[data-testid="upload-doc-option"][data-doc="${INSPECTION}"]`).check();
        await h.getByTestId('upload-next-file').click();
        await h.getByTestId('upload-file').setInputFiles({ name: 'again.pdf', mimeType: 'application/pdf', buffer: Buffer.from(`[모의 자료] 다시 ${Date.now()}`) });
        await h.getByTestId('upload-next-confirm').click();
        await expect(h.getByTestId('upload-seq')).toHaveAttribute('data-seq', String(uploaded.seq + 1));
        await caption(h, 2, '2-1', { still: testInfo });
        await assertScreen(h, '2-1 3단계');
      });

      await caption(page, 2, '2-script');
      const r = await runPnpm(['demo:upload', '--scene2']);
      expect(r.code, r.out).toBe(0);
      const lineOf = (what: RegExp) => r.out.split('\n').find((l) => what.test(l)) ?? '';

      await test.step('2-2 같은 차례를 다른 파일로 다시 → 거부됨, 그 기록의 지문은 처음 값 그대로', async () => {
        const line = lineOf(/같은 순번 \d+을 다른 파일로 다시 올림/);
        expect(line, r.out).toMatch(/결과: 거부됨/);
        expect(Number(/같은 순번 (\d+)/.exec(line)![1])).toBe(uploaded.seq);
        const after = await readDetail(page);
        expect(after.records).toBe(base.records);
        await expect(page.locator(`li.mk-record[data-record="${uploaded.record}"] dd[title="${uploaded.fp}"]`)).toHaveCount(1);
        await caption(page, 2, '2-2');
        await assertScreen(page, '2-2 자산 상세');
      });

      // 서버의 10초 임시 저장이 지난 뒤에도 그대로인지 다시 읽음
      { const t0 = Date.now(); await page.waitForTimeout(11_000); if (videoMode()) recordIdle(t0, Date.now()); } // 영상에서는 자름
      await page.goto(`/asset/${asset.address}`);
      const after = await readDetail(page);
      await test.step('2-3 등록되지 않은 열쇠 → 거부됨, 문서 건수 그대로', async () => {
        expect(lineOf(/등록되지 않은 열쇠/), r.out).toMatch(/결과: 거부됨/);
        expect(after.records).toBe(base.records);
        await caption(page, 2, '2-3');
      });
      await test.step('2-4 다른 고객사의 열쇠 → 거부됨, 기록·건수 그대로', async () => {
        expect(lineOf(/다른 고객사의 열쇠로/), r.out).toMatch(/결과: 거부됨/);
        expect(after.byDoc).toEqual(base.byDoc);
        expect(after.addresses.sort()).toEqual([...base.addresses].sort());
        await caption(page, 2, '2-4', { still: testInfo });
        await assertScreen(page, '2-4 자산 상세');
      });
      await endScene(page);
    } finally {
      await closeWindows(windows, testInfo);
    }
  });

  test('E2E-05 장면 5. 찾아서 연락한다', async ({ browser }, testInfo) => {
    const windows: { ctx: BrowserContext; page: Page; name: string }[] = [];
    try {
      const contact = `모의 담당 부서 02-000-${Date.now() % 10000}`;
      const f = await openWindow(browser, testInfo, windows, '증권사-창');
      const { company } = await enrollFirm(f, browser, 'demo5');
      const h = await openWindow(browser, testInfo, windows, '고객사-창');
      await loginSeedHolder(h, 1);
      await h.goto('/holder/requests');
      await holderWallet(h);
      await caption(h, 5, '5-0');

      let id = 0;
      await test.step('5-1 증권사 창: 자산 상세에 연락 요청 단추(원본 받기 켜짐, 열쇠 사본 받기)', async () => {
        await f.goto(`/asset/${asset.address}`);
        await expect(f.getByTestId('contact-request-button')).toBeVisible({ timeout: 30_000 });
        const keyDl = f.waitForEvent('download');
        await f.getByTestId('enc-key-download').click();
        await keyDl;
        await expect(f.getByTestId('contact-request-button')).toBeEnabled();
        await caption(f, 5, '5-1');
        await assertScreen(f, '5-1 자산 상세');
      });
      await test.step('5-2 보냄 → "보냈어요", 내 소싱 연락 중에 보냈어요', async () => {
        await f.getByTestId('contact-request-button').click();
        await expect(f.getByTestId('contact-request-sent')).toBeVisible({ timeout: 30_000 });
        await f.goto('/sourcing');
        await f.getByTestId('sourcing-tab-contacting').click();
        await f.locator(`[data-testid="sourcing-pick"][data-asset="${asset.address}"]`).click(); // 연락 중: 왼쪽 줄을 눌러 고름(D-LIVE-29)
        const row = f.locator(`[data-testid="sourcing-row"][data-asset="${asset.address}"]`);
        await expect(row).toHaveAttribute('data-contact', 'sent', { timeout: 30_000 });
        await caption(f, 5, '5-2');
        await assertScreen(f, '5-2 내 소싱');
      });
      await test.step('5-3 고객사 창: 받은 연락 요청에 기다림, 증권사 회사 이름', async () => {
        await h.reload();
        await holderWallet(h);
        const row = h.getByTestId('request-row').filter({ hasText: company });
        await expect(row).toHaveAttribute('data-status', 'pending', { timeout: 30_000 });
        id = Number(await row.getAttribute('data-request-id'));
        await caption(h, 5, '5-3', { still: testInfo });
        await assertScreen(h, '5-3 받은 연락 요청');
      });
      await test.step('5-4 연락 방법을 적고 수락 → 1-4의 꾸러미를 잠가 보냄', async () => {
        const row = h.locator(`[data-testid="request-row"][data-request-id="${id}"]`);
        await row.getByTestId('request-contact-input').fill(contact);
        await row.getByTestId('request-approve').click();
        await row.getByTestId('request-approve-confirm').click();
        await expect(row).toHaveAttribute('data-status', 'approved', { timeout: 30_000 });
        await row.getByTestId('handoff-upload-file').setInputFiles([uploaded.bundlePath]);
        await row.getByTestId('handoff-upload-button').click();
        await expect(row.getByTestId('handoff-upload-done').first()).toBeVisible({ timeout: 30_000 });
        await caption(h, 5, '5-4');
        await assertScreen(h, '5-4 보냄');
      });
      await test.step('5-5 증권사 창: 연락 방법 글자 그대로, 받은 꾸러미 열자마자 맞춰 봄 → 모두 같아요 + 안내 문장', async () => {
        await f.goto('/sourcing');
        await f.getByTestId('sourcing-tab-contacting').click();
        await f.locator(`[data-testid="sourcing-pick"][data-asset="${asset.address}"]`).click(); // 연락 중: 왼쪽 줄을 눌러 고름(D-LIVE-29)
        const row = f.locator(`[data-testid="sourcing-row"][data-asset="${asset.address}"]`);
        await expect(row.getByTestId('sourcing-contact')).toContainText(contact, { timeout: 30_000 });
        await assertScreen(f, '5-5 내 소싱');
        const saved = f.waitForEvent('download');
        await row.getByTestId('open-bundle').click();
        await saved;
        const summary = f.getByTestId('receive-summary');
        await expect(summary).toHaveAttribute('data-result', 'all-same', { timeout: 60_000 });
        await expect(f.locator('[data-testid="check-row"][data-result="match"]')).toHaveCount(1);
        await expect(f.getByTestId('verify-caveat').first()).toBeVisible();
        await caption(f, 5, '5-5', { still: testInfo });
        await assertScreen(f, '5-5 받은 꾸러미');
      });
      await test.step('5-6 상관없는 증권사의 표로 API-07: 그 요청과 연락 방법이 없음(고객사 본인 표로는 보임)', async () => {
        await Promise.all([caption(f, 5, '5-6'), caption(h, 5, '5-6')]);
        const ctx = await browser.newContext();
        try {
          const third = await ctx.newPage();
          await enrollFirm(third, browser, 'demo5x');
          const res = await third.evaluate(async (url) => {
            const r = await fetch(url, { headers: { authorization: `Bearer ${sessionStorage.getItem('ppr:account-token')}` } });
            return { status: r.status, text: await r.text() };
          }, `${RELAY_URL}/api/contact-requests?role=viewer`);
          expect(res.status).toBe(200);
          expect((JSON.parse(res.text) as { id: number }[]).map((x) => x.id)).not.toContain(id);
          expect(res.text).not.toContain(contact);
        } finally {
          await ctx.close();
        }
        const mine = await h.evaluate(async (url) => {
          const r = await fetch(url, { headers: { authorization: `Bearer ${sessionStorage.getItem('ppr:account-token')}` } });
          return (await r.json()) as { id: number }[];
        }, `${RELAY_URL}/api/contact-requests?role=holder`);
        expect(mine.map((x) => x.id)).toContain(id);
      });
      await test.step('5-7 audit:server: 서버 저장물에 원본 글·파일 이름·대조 코드·꾸러미 이름이 없음', async () => {
        await Promise.all([caption(f, 5, '5-7'), caption(h, 5, '5-7')]);
        const { manifest } = parseBundleV2(new Uint8Array(readFileSync(uploaded.bundlePath)));
        const salt = manifest.entries[0]!.salt;
        const line = uploaded.content.split('\n')[0]!;
        const bundleName = uploaded.bundlePath.split('/').at(-1)!;
        const env = { RELAY_DB: relayDbPath(), HANDOFF_DIR: relayHandoffDir() };
        const r = await runPnpm(['audit:server', '--needle', line, '--needle', uploaded.fileName, '--needle', salt, '--needle', bundleName], env);
        expect(r.code, r.out).toBe(0);
        expect(r.out).toMatch(/찾은 것 0건/);
        console.log(`[5-7 audit:server] ${summaryLines(r.out)}`);
        // 대조: 서버가 맡아 두는 글(5-4의 연락 방법)을 더하면 찾고 1로 끝남(검사가 DB 파일을 실제로 읽고 있음)
        const control = await runPnpm(['audit:server', '--needle', contact], env);
        expect(control.code, control.out).toBe(1);
        expect(control.out).toContain(`글 ${JSON.stringify(contact)}`);
      });
      await Promise.all(windows.map((w) => endScene(w.page)));
    } finally {
      await closeWindows(windows, testInfo);
    }
  });

  test('E2E-03 장면 3. 올린 원본은 고칠 수 없다', async ({ page }, testInfo) => {
    await humanize(page, '', '누구나 보는 화면(로그인 없이)');
    // 로그인 없이(공개 대조)
    await page.goto('/verify');
    await expect(page.getByTestId('bundle-verify-file')).toBeEnabled();
    await caption(page, 3, '3-0');
    await assertScreen(page, '3-0 공개 대조');
    const summary = page.getByTestId('verify-summary');
    await test.step('3-1 1-4의 꾸러미 → 모두 같아요, 안내 문장', async () => {
      await page.getByTestId('bundle-verify-file').setInputFiles(uploaded.bundlePath);
      await expect(summary).toHaveAttribute('data-result', 'all-same', { timeout: 60_000 });
      await expect(page.locator('[data-testid="check-row"][data-result="match"]')).toHaveCount(1);
      await expect(page.getByTestId('verify-caveat')).toHaveText(COPY.check.caveat);
      await caption(page, 3, '3-1', { still: testInfo });
      await assertScreen(page, '3-1 같음');
    });
    const { manifest, files } = parseBundleV2(new Uint8Array(readFileSync(uploaded.bundlePath)));
    const e = manifest.entries[0]!;
    await test.step('3-2 파일의 한 글자를 바꾼 꾸러미 → 달라요', async () => {
      const changed = Uint8Array.from(files.get(e.nonce)!);
      changed[changed.length - 2] ^= 0x01;
      const tampered = join(TMP, 'tampered.zip');
      writeFileSync(tampered, buildBundleV2([{ meta: e, bytes: changed }]));
      await page.getByTestId('bundle-verify-file').setInputFiles(tampered);
      await expect(summary).toHaveAttribute('data-result', 'differ', { timeout: 60_000 });
      await expect(page.locator('[data-testid="check-row"][data-result="mismatch"]')).toHaveCount(1);
      await caption(page, 3, '3-2', { still: testInfo });
      await assertScreen(page, '3-2 다름');
    });
    await test.step('3-3 원본 그대로 + 다른 대조 코드 → 같은 기록을 찾지 못함(일치 아님)', async () => {
      const other = `${e.salt.slice(0, 63)}${e.salt.endsWith('0') ? '1' : '0'}`;
      const plain = join(TMP, uploaded.fileName);
      writeFileSync(plain, files.get(e.nonce)!);
      await page.locator('[data-disclosure="verify-split"] summary').click();
      await page.getByTestId('verify-file').setInputFiles(plain);
      await page.getByTestId('verify-salt').fill(other);
      await page.getByTestId('verify-button').click();
      const result = page.getByTestId('verify-result');
      await expect(result).not.toHaveAttribute('data-result', /^(|checking)$/, { timeout: 30_000 });
      await expect(result).not.toHaveAttribute('data-result', 'match');
      // 대조: 맞는 대조 코드면 같음(검사가 실제로 찾고 있음)
      await page.getByTestId('verify-salt').fill(e.salt);
      await page.getByTestId('verify-button').click();
      await expect(result).toHaveAttribute('data-result', 'match', { timeout: 30_000 });
      await page.getByTestId('verify-salt').fill(other);
      await page.getByTestId('verify-button').click();
      await expect(result).not.toHaveAttribute('data-result', 'match', { timeout: 30_000 });
      await caption(page, 3, '3-3');
      await assertScreen(page, '3-3 찾지 못함');
    });
    await endScene(page);
  });

  test('E2E-04 장면 4. 저희를 믿지 않아도 된다', async ({ page }, testInfo) => {
    await humanize(page, '', '증권사 화면');
    let stopped = false;
    try {
      let before: Detail;
      await test.step('4-1 자산 상세를 연 채로 중계 서버를 끔', async () => {
        await loginByEmail(page, firmEmail);
        await page.goto(`/asset/${asset.address}`);
        before = await readDetail(page);
        await caption(page, 4, '4-1');
        await assertScreen(page, '4-1 자산 상세');
        stopped = true; // 끄는 도중에 실패해도 finally가 다시 켬
        await stopRelay();
      });
      await test.step('4-2 다시 열어도 공개 장부를 직접 읽어 같은 문서 기록, 둘러보기도 그대로', async () => {
        await page.goto(`/asset/${asset.address}`);
        const after = await readDetail(page);
        expect(after.byDoc).toEqual(before!.byDoc);
        expect([...after.addresses].sort()).toEqual([...before!.addresses].sort());
        await caption(page, 4, '4-2', { still: testInfo });
        await assertScreen(page, '4-2 서버 없이 자산 상세');
        await page.goto('/');
        await expect(page.locator(`[data-testid="asset-row"][data-asset="${asset.address}"]`)).toBeVisible({ timeout: 60_000 });
        expect(await page.getByTestId('asset-row').count()).toBeGreaterThanOrEqual(seed.assets.length);
        await assertScreen(page, '4-2 서버 없이 둘러보기');
      });
      await test.step('4-3 서버 없이 공개 대조에 1-4의 꾸러미 → 모두 같아요', async () => {
        await page.goto('/verify');
        await page.getByTestId('bundle-verify-file').setInputFiles(uploaded.bundlePath);
        await expect(page.getByTestId('verify-summary')).toHaveAttribute('data-result', 'all-same', { timeout: 60_000 });
        await expect(page.getByTestId('verify-caveat')).toBeVisible();
        await caption(page, 4, '4-3', { still: testInfo });
        await assertScreen(page, '4-3 서버 없이 공개 대조');
      });
      await test.step('4-4 Solana에서 확인 링크에 1-4의 기록 주소', async () => {
        await page.goto(`/asset/${asset.address}`);
        await readDetail(page);
        const href = await page.locator(`li.mk-record[data-record="${uploaded.record}"]`).getByTestId('explorer-link').getAttribute('href');
        expect(href).toContain(`/address/${uploaded.record}`);
      });
    } finally {
      // 다시 켜기가 실패해도 위의 원래 실패를 가리지 않게 기록만 하고, 원래 실패가 없으면 아래 4-5가 서버 없이 실패함
      if (stopped) await startRelay().catch((e: unknown) => console.error(`[E2E-04] 중계 서버를 다시 켜지 못함: ${e instanceof Error ? e.message : String(e)}`));
    }
    await test.step('4-5 서버를 다시 켜고 audit:chain(TC-N-01): 회사 이름·식별값·금액이 하나도 없음, 투명성 단언 통과', async () => {
      await caption(page, 4, '4-5');
      const r = await runPnpm(['audit:chain']);
      expect(r.code, r.out).toBe(0);
      expect(r.out).toMatch(/찾은 것 0건/);
      expect(r.out).toMatch(/투명성 단언 통과/);
      console.log(`[4-5 audit:chain] ${summaryLines(r.out)}`);
      // 기록을 실제로 읽음: 읽은 기록 수 ≥ seed 기록 + demo:upload 1 + 1-4의 1, 발급 권한 1
      const kinds = /양식 (\d+), 기록 (\d+), 발급 권한 (\d+)/.exec(r.out);
      expect(kinds, r.out).not.toBeNull();
      expect(Number(kinds![2])).toBeGreaterThanOrEqual(seed.records.length + 2);
      expect(Number(kinds![3])).toBe(1);
      // 대조: 체인에 실제로 있는 글(발급 권한 이름)을 더하면 찾고 1로 끝남(검사가 계정을 실제로 읽고 있음)
      const control = await runPnpm(['audit:chain', '--needle', 'ppr-registry-v2']);
      expect(control.code, control.out).toBe(1);
      expect(control.out).toMatch(/찾음: 계정 \w+ 자리 \d+ 글 "ppr-registry-v2"/);
    });
    await endScene(page);
  });
});

// 영상 모드에서만 쓰는 것이 없을 때 린트가 지우지 않게(영상 모드 판단은 caption.ts가 함)
void videoMode;
