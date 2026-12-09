/**
 * 2판 화면 시험(2판 M3: 1판 screens.spec.ts를 2판 화면으로 다시 씀, D-M3-1). 시연 자료는 global-setup의 pnpm seed(고객사 10곳·자산 10건·문서 35건).
 * 계정은 화면으로 만듦(helpers/account.ts·market.ts). seed 고객사는 이메일 로그인 + 그 열쇠 파일을 시험용 지갑으로("이미 지갑이 있어요").
 *
 * 1판에서 남긴 검사(뜻은 그대로, 화면만 2판):
 * - 연 화면마다: 모의 띠(가장 위)·쓰지 않는 말·한국 시각 초까지·줄인 값 앞4…뒤4 고정폭·"일치" 안내 문장·h1 하나·가로 넘침(helpers/market.ts assertScreen)
 * - 역할에 맞는 메뉴(W6-1) → 이메일 계정 역할 + 관리 열쇠 지갑, 폰 아래 탭(설계서 6.3)
 * - 역할 규칙: 보유자에게 연락·저장·비교 없음, 서버도 403 ROLE_FORBIDDEN(Review Focus 2)
 * - 찾기 세 방법(TC-QRY-01) → 이름·기록번호·자산 종류로 같은 자산, 정렬에 "기록 많은 순" 없음
 * - 자산 상세 요약(TC-QRY-02) → 문서별 건수 합 = 공개 장부 기록 줄 수, 필수 문서 N개 중 M개가 카드와 같음, Solana 링크에 기록 주소
 * - 미등록 지갑(SCR-05) → 승인됐지만 체인에 등록되지 않은 고객사의 안내
 * - 보내기 실패 뒤 다시(D SCR-05), 남기는 중에 떠남 → 문서 올리기의 보내기 실패·화면 안 잠김
 * - 정정(TC-REC-06) → 올린 문서의 "고쳐 올리기"
 * - 같은 식별값(TC-JDG-11) → 자산 상세의 같은 식별값 안내
 * - 연락 거절과 권한(TC-CON-02) → 받지 않기, 상관없는 증권사·고객사에게 보이지 않음
 * 새로 더한 검사: 열쇠 없는 기기(Review Focus 1), 제외·메모가 새지 않음(Review Focus 3), 검토 중인 고객사(Review Focus 5), 폰 거르기 시트의 아래 단추
 */
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import {
  createSolanaRpc, getBase64EncodedWireTransaction, partiallySignTransaction, createKeyPairFromBytes, type Address,
} from '@solana/kit';
import { readFileSync } from 'node:fs';
import { COPY } from '../lib/copy';
import { parseAddresses } from '../lib/addresses';
import { buildRegisterAssetTxV2 } from '../lib/tx';
import { approveByOperator, chooseRoleAndKyc, KEY_PASSWORD, loginByEmail, newHolder, operatorPage, registerNewKeyByOperator, type Holder } from './helpers/account';
import {
  assertScreen, collectResponses, holderWallet, loginSeedHolder, newFirm, readSeed, registerAsset, slowSign, stagesSeen, uploadDoc, watchStages, type Firm, type SeedV2,
} from './helpers/market';
import { E2E_OPERATOR_EMAIL, REPO_ROOT, RELAY_URL } from './helpers/stack';
import { newTestKey, useTestWallet } from './helpers/wallet';

const TMP = join(tmpdir(), `ppr-e2e-m3-${process.pid}`);
const KST = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;
const LIQUOR = 4;
const INSURANCE = 3;
const OWNERSHIP = 2;
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 900 };

/** 화면이 다 읽힐 때까지: 보이는 h1, "읽고 있어요"가 없음 */
async function settled(page: Page): Promise<void> {
  await expect(page.locator('main h1').first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(COPY.common.loading, { exact: true })).toHaveCount(0, { timeout: 30_000 });
}

/** 길마다 데스크톱·폰 두 폭으로 열고 화면 공통 검사 */
async function checkScreens(page: Page, who: string, paths: string[], before?: (path: string) => Promise<void>): Promise<void> {
  for (const size of [DESKTOP, PHONE]) {
    await page.setViewportSize(size);
    for (const path of paths) {
      await page.goto(path);
      if (before) await before(path);
      await settled(page);
      await assertScreen(page, `${who} ${path} ${size.width}`);
    }
  }
  await page.setViewportSize(DESKTOP);
}

/** 이 탭의 계정 표로 중계 서버를 부름(브라우저 안에서) */
async function callAs(page: Page, method: string, path: string, body?: unknown): Promise<{ status: number; code: string | null; text: string }> {
  return page.evaluate(async ({ url, method, body }) => {
    const token = sessionStorage.getItem('ppr:account-token');
    const r = await fetch(url, {
      method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await r.text();
    let code: string | null = null;
    try { code = (JSON.parse(text) as { code?: string }).code ?? null; } catch { /* JSON 아님 */ }
    return { status: r.status, code, text };
  }, { url: `${RELAY_URL}${path}`, method, body });
}

const menuIds = (page: Page) => page.locator('.topbar-menu a').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
const tabIds = (page: Page) => page.locator('nav.mk-tabs a').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));

test.beforeAll(() => { mkdirSync(TMP, { recursive: true }); });

// 한 시험이 실패해도 뒤 시험은 돌게 serial로 묶지 않음(작업자 1, 파일 차례대로. 실패 뒤에는 beforeAll이 새 계정으로 다시 돎)
test.describe('M3 화면(2판)', () => {
  test.setTimeout(300_000);
  let holder: Holder;
  let firm: Firm;
  let asset = '';
  // seed.localnet.json은 global-setup이 쓴 뒤에 읽음(파일을 모으는 때에는 아직 옛 파일일 수 있음)
  let seed: SeedV2;
  let seedAsset: SeedV2['assets'][number];

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(300_000);
    seed = readSeed();
    seedAsset = seed.assets[0]!;
    holder = await newHolder(browser, 'm3');
    asset = await registerAsset(holder.page, { category: LIQUOR, name: '모의 위스키 숙성 원액 20캐스크', region: '경기', rawId: `MOCK-CASK-M3-${Date.now()}` });
    await uploadDoc(holder.page, { asset, doc: INSURANCE, fileName: 'insurance.pdf', content: `모의 보험증권 ${Date.now()}` });
    firm = await newFirm(browser, 'm3');
  });
  test.afterAll(async () => {
    await holder?.context.close();
    await firm?.context.close();
  });

  test('M3 화면 규칙: 로그인 안 함·증권사·고객사·운영자의 모든 화면(모의 띠·쓰지 않는 말·한국 시각·4+4·h1·넘침)', async ({ browser }) => {
    const anon = await browser.newContext();
    try {
      const p = await anon.newPage();
      await checkScreens(p, '로그인 안 함', ['/', `/asset/${seedAsset.address}`, '/verify', '/login', '/compare', '/sourcing', '/holder/assets']);
    } finally {
      await anon.close();
    }
    await checkScreens(firm.page, '증권사', ['/', `/asset/${seedAsset.address}`, '/compare', '/sourcing', '/verify', '/kyc']);
    await checkScreens(holder.page, '고객사', ['/holder/assets', '/holder/upload', '/holder/uploads', '/holder/requests', '/', `/asset/${asset}`, '/kyc']);
    await checkScreens(await operatorPage(browser), '운영자', ['/admin/kyc', '/admin/holders']);
  });

  test('M3 역할 메뉴와 폰 아래 탭(고객사는 둘러보기·내 자산·올린 문서)', async ({ browser }) => {
    const anon = await browser.newContext();
    try {
      const p = await anon.newPage();
      await p.goto('/');
      await expect(p.getByTestId('login-link')).toBeVisible();
      expect(await menuIds(p)).toEqual(['menu-search', 'menu-verify']);
      await p.setViewportSize(PHONE);
      await expect(p.locator('nav.mk-tabs')).toBeVisible();
      expect(await tabIds(p)).toEqual(['tab-browse', 'tab-verify']);
    } finally {
      await anon.close();
    }

    await firm.page.goto('/');
    await expect(firm.page.getByTestId('menu-sourcing')).toBeVisible();
    expect(await menuIds(firm.page)).toEqual(['menu-search', 'menu-compare', 'menu-sourcing']);
    await firm.page.setViewportSize(PHONE);
    expect(await tabIds(firm.page)).toEqual(['tab-browse', 'tab-compare', 'tab-sourcing']);
    await firm.page.setViewportSize(DESKTOP);

    const h = holder.page;
    await h.goto('/');
    await expect(h.getByTestId('menu-holder-assets')).toBeVisible();
    expect(await menuIds(h)).toEqual(['menu-search', 'menu-holder-assets', 'menu-holder-upload', 'menu-holder-uploads', 'menu-holder-requests']);
    await h.setViewportSize(PHONE);
    await expect(h.locator('nav.mk-tabs')).toBeVisible();
    expect(await tabIds(h)).toEqual(['tab-browse', 'tab-assets', 'tab-uploads']);
    // 위쪽 메뉴 줄은 숨고, 아래 탭으로 옮겨 감. 모의 띠는 탭 위에서 그대로 보임
    await expect(h.locator('.topbar-nav')).toBeHidden();
    await h.getByTestId('tab-uploads').click();
    await expect(h).toHaveURL(/\/holder\/uploads$/);
    await expect(h.getByTestId('tab-uploads')).toHaveAttribute('aria-current', 'page');
    await expect(h.getByTestId('upload-row').first()).toBeVisible({ timeout: 30_000 });
    await assertScreen(h, '고객사 폰 올린 문서');
    // 문서 올리기·받은 연락 요청은 고객사 화면의 메뉴(폰은 위쪽 줄)
    await expect(h.getByTestId('menu-holder-upload')).toBeVisible();
    await expect(h.getByTestId('menu-holder-requests')).toBeVisible();
    await h.getByTestId('tab-assets').click();
    await expect(h).toHaveURL(/\/holder\/assets$/);
    await h.setViewportSize(DESKTOP);

    // 운영자(지갑 없이 이메일만): 가입 검토·보유자 관리, 아래 탭 없음
    const op = await browser.newContext();
    try {
      const p = await op.newPage();
      await loginByEmail(p, E2E_OPERATOR_EMAIL);
      await expect(p.getByTestId('menu-admin-holders')).toBeVisible();
      expect(await menuIds(p)).toEqual(['menu-admin-kyc', 'menu-admin-holders']);
      await p.setViewportSize(PHONE);
      await expect(p.locator('nav.mk-tabs')).toHaveCount(0);
    } finally {
      await op.close();
    }
    // 관리 열쇠 지갑만(이메일 로그인 없음): 둘러보기·보유자 관리. 옛 연락 요청 칸(받은·보낸)은 없음(D-M3-2)
    const w = await browser.newContext();
    try {
      const p = await w.newPage();
      await useTestWallet(p, 'admin');
      await p.goto('/');
      await expect(p.getByTestId('menu-admin-holders')).toBeVisible({ timeout: 30_000 });
      expect(await menuIds(p)).toEqual(['menu-search', 'menu-admin-holders']);
      await expect(p.getByTestId('menu-holder-requests')).toHaveCount(0);
      await expect(p.getByTestId('menu-viewer-requests')).toHaveCount(0);
    } finally {
      await w.close();
    }
  });

  test('M3 역할 규칙(Review Focus 2): 보유자·로그인 안 함에게 연락·저장·비교 없음, 서버도 403 ROLE_FORBIDDEN', async ({ browser }) => {
    // 증권사: 카드에 저장·비교, 자산 상세에 연락 요청
    await firm.page.goto('/');
    await expect(firm.page.getByTestId('asset-row').first()).toBeVisible({ timeout: 30_000 });
    await expect(firm.page.getByTestId('save-button').first()).toBeVisible();
    await expect(firm.page.getByTestId('compare-button').first()).toBeVisible();
    await firm.page.goto(`/asset/${seedAsset.address}`);
    await expect(firm.page.getByTestId('contact-request-button')).toBeVisible({ timeout: 30_000 });
    // 증권사는 고객사 화면을 쓰지 못함
    await firm.page.goto('/holder/upload');
    await expect(firm.page.locator('[data-testid="holder-gate"][data-reason="role"]')).toBeVisible();

    // 고객사: 둘러보기 카드에 저장·비교 없음, 자기 자산은 "내 자산", 남의 자산에도 연락 없음, 내 소싱은 막힘
    const h = holder.page;
    await h.goto('/');
    await expect(h.getByTestId('asset-row').first()).toBeVisible({ timeout: 30_000 });
    await expect(h.getByTestId('save-button')).toHaveCount(0);
    await expect(h.getByTestId('compare-button')).toHaveCount(0);
    await expect(h.locator(`[data-testid="asset-row"][data-asset="${asset}"] [data-testid="mine-mark"]`)).toBeVisible();
    await h.goto(`/asset/${seedAsset.address}`);
    await expect(h.getByTestId('required-docs')).toBeVisible({ timeout: 30_000 });
    await expect(h.getByTestId('contact-request-button')).toHaveCount(0);
    await expect(h.getByTestId('save-button')).toHaveCount(0);
    await h.goto('/sourcing');
    await expect(h.getByTestId('sourcing-gate')).toBeVisible();

    // 서버: 고객사 표로 연락·저장·제외 → 403 ROLE_FORBIDDEN, 증권사 표로 대납 → 403 ROLE_FORBIDDEN
    for (const path of ['/api/saved', '/api/exclusions', '/api/contact', '/api/contact-requests']) {
      const r = await callAs(h, 'POST', path, { asset: seedAsset.address });
      expect([r.status, r.code], `고객사 ${path}`).toEqual([403, 'ROLE_FORBIDDEN']);
    }
    const relay = await callAs(firm.page, 'POST', '/api/relay', { tx: 'AA==' });
    expect([relay.status, relay.code], '증권사 /api/relay').toEqual([403, 'ROLE_FORBIDDEN']);

    // 로그인 안 함: 보기만
    const anon = await browser.newContext();
    try {
      const p = await anon.newPage();
      await p.goto('/');
      await expect(p.getByTestId('asset-row').first()).toBeVisible({ timeout: 30_000 });
      await expect(p.getByTestId('save-button')).toHaveCount(0);
      await expect(p.getByTestId('compare-button')).toHaveCount(0);
      await p.goto(`/asset/${seedAsset.address}`);
      await expect(p.getByTestId('required-docs')).toBeVisible({ timeout: 30_000 });
      await expect(p.getByTestId('contact-request-button')).toHaveCount(0);
      await p.goto('/sourcing');
      await expect(p.getByTestId('sourcing-gate')).toBeVisible();
    } finally {
      await anon.close();
    }
  });

  test('M3 찾기 세 방법(TC-QRY-01): 이름·기록번호·자산 종류로 같은 자산, 정렬에 기록 많은 순 없음', async ({ page }) => {
    await page.goto('/');
    const row = page.locator(`[data-testid="asset-row"][data-asset="${seedAsset.address}"]`);
    await expect(row).toBeVisible({ timeout: 30_000 });
    const total = await page.getByTestId('asset-row').count();
    expect(total, 'seed 자산 10건 이상').toBeGreaterThanOrEqual(10);
    // 정렬: 최근 올림 순·등록 순만
    const sorts = await page.getByTestId('sort-select').locator('option').allInnerTexts();
    expect(sorts).toEqual([COPY.market.sortRecent, COPY.market.sortRegistered]);
    expect(sorts.join(' ')).not.toContain('많은');
    // ① 이름
    await page.getByTestId('search-input').fill(seedAsset.name.slice(3, 12));
    await expect(row).toBeVisible();
    expect(await page.getByTestId('asset-row').count()).toBeLessThan(total);
    // ② 기록번호(자산 주소 앞 4자)
    await page.getByTestId('search-input').fill(seedAsset.address.slice(0, 4));
    await expect(row).toBeVisible();
    // ③ 자산 종류만(찾기 칸은 비움)
    await page.getByTestId('search-input').fill('');
    // 거르기 단추 줄(세 칸 작업대, D-LIVE-23): "자산 종류" 단추를 누르면 고르는 상자가 뜸
    await page.locator('[data-testid="filter-chip"][data-group="category"]').click();
    const menu = page.getByTestId('filter-menu');
    const label = menu.locator('label.mk-ck').filter({ has: page.locator('input[type="checkbox"]') }).nth(seedAsset.category - 1);
    await label.locator('input').check();
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(row).toBeVisible();
    for (const a of await page.getByTestId('asset-row').evaluateAll((els) => els.map((e) => e.getAttribute('data-asset')))) {
      expect(seed.assets.find((x) => x.address === a)?.category ?? seedAsset.category, `종류로 거른 결과 ${a}`).toBe(seedAsset.category);
    }
    await assertScreen(page, '찾기');
    // 줄을 누르면 가운데 칸에서 그 자산을 살펴보고(세 칸 작업대, D-LIVE-23), "자세히 보기"로 자산 상세
    await row.locator('.mk-card-link').click();
    const pane = page.locator(`[data-testid="asset-preview"][data-asset="${seedAsset.address}"]`);
    await expect(pane).toBeVisible();
    await expect(row).toHaveAttribute('aria-current', 'true');
    await pane.getByTestId('preview-detail').click();
    await expect(page).toHaveURL(new RegExp(`/asset/${seedAsset.address}$`));
    await expect(page.getByTestId('required-docs')).toBeVisible({ timeout: 30_000 });
  });

  test('M3 자산 상세(TC-QRY-02): 문서별 건수 합 = 공개 장부 기록 줄, 필수 문서가 카드와 같음, 한국 시각·Solana 링크', async ({ page }) => {
    const records = seed.records.filter((r) => r.asset === seedAsset.address);
    await page.goto('/');
    const card = page.locator(`[data-testid="asset-row"][data-asset="${seedAsset.address}"]`);
    await expect(card).toBeVisible({ timeout: 30_000 });
    const cardReq = (await card.locator('.mk-req').innerText()).trim();
    await page.goto(`/asset/${seedAsset.address}`);
    await expect(page.getByTestId('required-docs')).toBeVisible({ timeout: 30_000 });
    // 필수 문서 줄: 카드의 "N개 중 M개"와 같은 수
    const req = page.getByTestId('required-docs').locator('li');
    const reqTotal = await req.count();
    const reqDone = await page.locator('[data-testid="required-docs"] li[data-has="true"]').count();
    expect(cardReq).toContain(String(reqTotal));
    expect(cardReq).toContain(String(reqDone));
    // 공개 장부의 기록 줄 = 문서별 건수 합(정정 포함) = seed가 올린 기록 수(demo:upload가 더 올렸으면 그보다 많음)
    const more = page.getByRole('button', { name: COPY.market.moreRecords });
    if (await more.count()) await more.click();
    const ledger = page.locator('li.mk-record');
    const n = await ledger.count();
    expect(n).toBeGreaterThanOrEqual(records.length);
    const counts = await page.locator('.mk-docrow-name .mk-sub').allInnerTexts();
    expect(counts.map((x) => Number(x.replace(/[^0-9]/g, ''))).reduce((a, b) => a + b, 0)).toBe(n);
    // 고쳐 올린 기록에는 그 사실이 적힘(seed 첫 자산에 정정 1건)
    await expect(page.getByTestId('record-note').first()).toBeVisible();
    // 시각은 한국 시각 초까지, 기록번호는 앞4…뒤4, Solana 링크는 그 기록 주소
    for (const r of await ledger.all()) {
      const addr = (await r.getAttribute('data-record'))!;
      await expect(r.locator('.mk-record-dl dd.num')).toHaveText(KST);
      await expect(r.locator(`dd[title="${addr}"]`)).toHaveText(`${addr.slice(0, 4)}…${addr.slice(-4)}`);
      expect(await r.getByTestId('explorer-link').getAttribute('href')).toContain(`/address/${addr}`);
    }
    await assertScreen(page, '자산 상세');
  });

  test('M3 제외·메모는 남에게 보이지 않음(Review Focus 3): 다른 증권사·고객사·로그인 안 함의 어떤 응답에도 없음', async ({ browser }) => {
    const memo = `모의 메모 지난 업체 ${Date.now()}`;
    const target = seed.assets[1]!;
    const f = firm.page;
    // 증권사 A: 저장 → 내 소싱 저장함에서 제외 → 지난 업체에 나만 보는 메모
    await f.goto(`/asset/${target.address}`);
    await expect(f.getByTestId('contact-request-button')).toBeVisible({ timeout: 30_000 });
    const save = f.locator('[data-testid="asset-actions"] [data-testid="save-button"]').first();
    if ((await save.getAttribute('aria-pressed')) !== 'true') await save.click();
    await expect(save).toHaveAttribute('aria-pressed', 'true');
    await f.goto('/sourcing');
    await f.getByTestId('sourcing-tab-saved').click();
    await f.locator(`[data-testid="sourcing-row"][data-asset="${target.address}"]`).getByTestId('sourcing-exclude').click();
    await f.getByTestId('sourcing-tab-past').click();
    const pastRow = f.locator(`[data-testid="sourcing-row"][data-asset="${target.address}"]`);
    await expect(pastRow).toBeVisible();
    await pastRow.getByTestId('sourcing-memo').fill(memo);
    await pastRow.getByTestId('sourcing-memo').blur();
    await expect(f.getByText(COPY.sourcing.memoSaved)).toBeVisible();
    await expect(f.getByTestId('sourcing-private-note')).toBeVisible();
    // 대조: 본인에게는 보임(검사가 늘 비어서 통과하지 않게)
    await f.reload();
    await f.getByTestId('sourcing-tab-past').click();
    await expect(f.locator(`[data-testid="sourcing-row"][data-asset="${target.address}"]`).getByTestId('sourcing-memo')).toHaveValue(memo);

    const leaks: string[] = [];
    // 다른 증권사
    const other = await newFirm(browser, 'm3b');
    try {
      collectResponses(other.page, leaks);
      for (const path of ['/', `/asset/${target.address}`, '/compare', '/sourcing']) {
        await other.page.goto(path);
        await settled(other.page);
      }
      await other.page.getByTestId('sourcing-tab-past').click();
      await expect(other.page.locator(`[data-testid="sourcing-row"][data-asset="${target.address}"]`)).toHaveCount(0);
      for (const path of ['/api/sourcing', '/api/exclusions', '/api/notifications', `/api/assets/${target.address}`, '/api/assets']) leaks.push((await callAs(other.page, 'GET', path)).text);
    } finally {
      await other.context.close();
    }
    // 그 자산의 고객사(seed 고객사 2)
    const hc = await browser.newContext();
    try {
      const p = await hc.newPage();
      collectResponses(p, leaks);
      await loginSeedHolder(p, 2);
      for (const path of ['/holder/requests', '/holder/assets', `/asset/${target.address}`]) {
        await p.goto(path);
        if (path.startsWith('/holder')) await holderWallet(p);
        await settled(p);
      }
      leaks.push((await callAs(p, 'GET', '/api/contact-requests?role=holder')).text);
    } finally {
      await hc.close();
    }
    // 로그인 안 함
    const anon = await browser.newContext();
    try {
      const p = await anon.newPage();
      collectResponses(p, leaks);
      for (const path of ['/', `/asset/${target.address}`]) {
        await p.goto(path);
        await settled(p);
      }
    } finally {
      await anon.close();
    }
    expect(leaks.length, '모은 응답').toBeGreaterThan(5);
    expect(leaks.filter((t) => t.includes(memo)), '메모가 남의 응답에 없음').toEqual([]);
    expect(leaks.filter((t) => /"(exclusions|excluded|memo)"\s*:/.test(t)), '제외 칸이 남의 응답에 없음').toEqual([]);
  });

  test('M3 연락 받지 않기와 권한(TC-CON-02): 거절은 연락 방법 없이, 상관없는 증권사·고객사에게 그 요청이 없음', async ({ browser }) => {
    const f = firm.page;
    await f.goto(`/asset/${asset}`);
    await expect(f.getByTestId('contact-request-button')).toBeVisible({ timeout: 30_000 });
    // 원본 받기를 끄고 연락만
    await f.locator('.mk-contact-opt input[type="checkbox"]').uncheck();
    await f.getByTestId('contact-request-button').click();
    await expect(f.getByTestId('contact-request-sent')).toBeVisible({ timeout: 30_000 });
    const mine = JSON.parse((await callAs(f, 'GET', '/api/contact-requests?role=viewer')).text) as { id: number; asset: string; status: string }[];
    const req = mine.filter((r) => r.asset === asset).sort((a, b) => b.id - a.id)[0]!;
    expect(req.status).toBe('pending');

    const h = holder.page;
    await h.goto('/holder/requests');
    const row = h.locator(`[data-testid="request-row"][data-request-id="${req.id}"]`);
    await expect(row).toHaveAttribute('data-status', 'pending', { timeout: 30_000 });
    await expect(row).toContainText(firm.company);
    await row.getByTestId('request-reject').click();
    await expect(row).toHaveAttribute('data-status', 'rejected', { timeout: 30_000 });
    await assertScreen(h, '받은 연락 요청 거절');
    // 증권사: 거절됨, 연락 방법 없음
    const after = JSON.parse((await callAs(f, 'GET', '/api/contact-requests?role=viewer')).text) as { id: number; status: string; contact?: string | null }[];
    const got = after.find((r) => r.id === req.id)!;
    expect(got.status).toBe('rejected');
    expect(got.contact ?? null).toBeNull();
    // 다시 결정하기는 막힘(이미 정함)
    const again = await callAs(h, 'POST', `/api/contact-requests/${req.id}/decision`, { approve: true, contact: '모의 연락처' });
    expect(again.status).toBeGreaterThanOrEqual(400);

    // 상관없는 증권사·고객사(seed 고객사 3): 그 요청이 없음
    const other = await newFirm(browser, 'm3c');
    try {
      const rows = JSON.parse((await callAs(other.page, 'GET', '/api/contact-requests?role=viewer')).text) as { id: number }[];
      expect(rows.map((r) => r.id)).not.toContain(req.id);
    } finally {
      await other.context.close();
    }
    const hc = await browser.newContext();
    try {
      const p = await hc.newPage();
      await loginSeedHolder(p, 3);
      const rows = JSON.parse((await callAs(p, 'GET', '/api/contact-requests?role=holder')).text) as { id: number }[];
      expect(rows.map((r) => r.id)).not.toContain(req.id);
    } finally {
      await hc.close();
    }
  });

  test('M3 고쳐 올리기(TC-REC-06): 올린 문서에서 고쳐 올리면 원본은 그대로, 자산 상세에 고친 사실', async () => {
    const h = holder.page;
    await h.goto('/holder/uploads');
    const orig = h.locator(`[data-testid="upload-row"][data-doc="${INSURANCE}"][data-correction="0"]`).first();
    await expect(orig).toBeVisible({ timeout: 30_000 });
    const origRecord = (await orig.getAttribute('data-record'))!;
    await orig.getByTestId('upload-row-fix').click();
    await expect(h.getByTestId('upload-fix-target')).toBeVisible({ timeout: 30_000 });
    await h.getByTestId('upload-reason').locator('input[type="radio"]').first().check();
    await h.getByTestId('upload-next-file').click();
    await h.getByTestId('upload-file').setInputFiles({ name: 'insurance-fixed.pdf', mimeType: 'application/pdf', buffer: Buffer.from(`모의 보험증권 고친 판 ${Date.now()}`) });
    await expect(h.getByTestId('upload-fp')).toBeVisible();
    await h.getByTestId('upload-next-confirm').click();
    await expect(h.getByTestId('confirm-values')).toContainText(COPY.holder.fixBadge.replace('{n}', '1'));
    const dl = h.waitForEvent('download');
    await h.getByTestId('upload-bundle-save').click();
    await dl;
    await h.getByTestId('sign-button').click();
    const result = h.getByTestId('upload-result');
    await expect(result).toBeVisible({ timeout: 60_000 });
    expect(await result.getAttribute('data-record')).not.toBe(origRecord);
    // 원본 줄은 그대로 남고 고친 줄이 더해짐
    await h.goto('/holder/uploads');
    await expect(h.locator(`[data-testid="upload-row"][data-record="${origRecord}"]`)).toBeVisible({ timeout: 30_000 });
    await expect(h.locator(`[data-testid="upload-row"][data-doc="${INSURANCE}"][data-correction="1"]`)).toHaveCount(1);
    // 자산 상세: 고친 기록에 안내
    await h.goto(`/asset/${asset}`);
    await expect(h.locator('li.mk-record').getByTestId('record-note').first()).toBeVisible({ timeout: 30_000 });
    await assertScreen(h, '고친 뒤 자산 상세');
  });

  test('M3 보내기 실패 뒤 다시·화면 안 잠김: 보내지 못하면 새 요청으로 다시, 기록은 하나. 보내는 중에 다른 화면으로 가도 올라감', async () => {
    const h = holder.page;
    await h.goto(`/holder/upload?asset=${asset}&doc=${OWNERSHIP}`);
    await h.locator(`[data-testid="upload-doc-option"][data-doc="${OWNERSHIP}"]`).check();
    await h.getByTestId('upload-next-file').click();
    await h.getByTestId('upload-file').setInputFiles({ name: 'ownership.pdf', mimeType: 'application/pdf', buffer: Buffer.from(`모의 소유권 증빙 ${Date.now()}`) });
    await h.getByTestId('upload-next-confirm').click();
    const dl = h.waitForEvent('download');
    await h.getByTestId('upload-bundle-save').click();
    await dl;
    // 첫 보내기는 서버에 닿지 않음
    let relayCalls = 0;
    await h.route('**/api/relay', async (route) => {
      relayCalls++;
      if (relayCalls === 1) await route.abort('connectionrefused');
      else await route.continue();
    });
    try {
      await watchStages(h);
      await slowSign(h);
      await h.getByTestId('sign-button').click();
      await expect(h.getByTestId('upload-fail')).toHaveAttribute('data-kind', 'sendFailed', { timeout: 30_000 });
      await expect(h.getByTestId('tx-progress')).toHaveAttribute('data-stage', 'failed');
      // 화면은 잠기지 않음: 메뉴가 그대로 눌림
      await expect(h.getByTestId('menu-holder-uploads')).toBeEnabled();
      await h.getByTestId('upload-resend').click();
      await expect(h.getByTestId('upload-result')).toBeVisible({ timeout: 60_000 });
      const stages = await stagesSeen(h);
      expect(stages.slice(-3), '세 단계(서명을 기다려요 → 보냈어요 → 확정됐어요)').toEqual(['awaitingSignature', 'sent', 'confirmed']);
    } finally {
      await h.unroute('**/api/relay');
    }
    expect(relayCalls).toBe(2);
    await h.goto('/holder/uploads');
    await expect(h.locator(`[data-testid="upload-row"][data-doc="${OWNERSHIP}"]`)).toHaveCount(1, { timeout: 30_000 });

    // 보내는 중에 떠남: 서명 뒤 바로 올린 문서로 가도 그 기록이 올라옴
    const content = `모의 재무제표 떠남 ${Date.now()}`;
    await h.goto(`/holder/upload?asset=${asset}&doc=7`);
    await h.locator('[data-testid="upload-doc-option"][data-doc="7"]').check();
    await h.getByTestId('upload-next-file').click();
    await h.getByTestId('upload-file').setInputFiles({ name: 'fin.pdf', mimeType: 'application/pdf', buffer: Buffer.from(content) });
    await h.getByTestId('upload-next-confirm').click();
    const dl2 = h.waitForEvent('download');
    await h.getByTestId('upload-bundle-save').click();
    await dl2;
    await h.getByTestId('sign-button').click();
    await h.getByTestId('menu-holder-uploads').click();
    await expect(h).toHaveURL(/\/holder\/uploads$/);
    await expect(async () => {
      await h.reload();
      await expect(h.locator('[data-testid="upload-row"][data-doc="7"]')).toHaveCount(1, { timeout: 5_000 });
    }).toPass({ timeout: 60_000 });
  });

  test('M3 같은 식별값(TC-JDG-11): 두 고객사가 같은 식별값을 등록하면 자산 상세에 서로를 잇는 안내', async ({ browser }) => {
    const rawId = `MOCK-DUP-${Date.now()}`;
    const second = await newHolder(browser, 'm3d');
    try {
      const a1 = await registerAsset(holder.page, { category: LIQUOR, name: '모의 숙성고 같은 식별값 1', region: '경기', rawId });
      const a2 = await registerAsset(second.page, { category: LIQUOR, name: '모의 숙성고 같은 식별값 2', region: '경기', rawId });
      expect(a1).not.toBe(a2);
      await expect(async () => {
        await firm.page.goto(`/asset/${a1}`);
        await expect(firm.page.locator('[data-testid="asset-notices"] [data-kind="duplicates"]')).toBeVisible({ timeout: 5_000 });
      }).toPass({ timeout: 40_000 });
      await assertScreen(firm.page, '같은 식별값');
    } finally {
      await second.context.close();
    }
  });

  test('M3 미등록 고객사(SCR-05): 승인은 됐지만 체인에 등록되지 않으면 그 안내, 올리기 화면은 열리지 않음', async ({ browser }) => {
    const stamp = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
    const company = `모의 고객사 미등록 ${stamp}`;
    const ctx = await browser.newContext({ acceptDownloads: true });
    try {
      const p = await ctx.newPage();
      await loginByEmail(p, `holder-unreg-${stamp}@e2e.test`);
      await chooseRoleAndKyc(p, 'holder', company);
      await p.getByTestId('key-password').fill(KEY_PASSWORD);
      await p.getByTestId('key-password-again').fill(KEY_PASSWORD);
      await p.getByTestId('key-create').click();
      await p.getByTestId('key-backup-kept').check();
      await p.getByTestId('key-continue').click();
      // 운영자가 관리 열쇠 지갑 없이 승인만(체인 등록 없음)
      const op = await browser.newContext();
      try {
        const o = await op.newPage();
        await loginByEmail(o, E2E_OPERATOR_EMAIL);
        await expect(o.getByTestId('admin-kyc-need-wallet')).toBeVisible({ timeout: 30_000 });
        const row = o.getByTestId('admin-kyc-row').filter({ hasText: company });
        await row.getByTestId('admin-kyc-approve').click();
        await expect(o.getByTestId('admin-kyc-row').filter({ hasText: company })).toHaveAttribute('data-kyc', 'approved', { timeout: 30_000 });
      } finally {
        await op.close();
      }
      await p.getByTestId('kyc-refresh').click();
      await expect(p.getByTestId('kyc-approved-page')).toBeVisible();
      for (const path of ['/holder/upload', '/holder/assets']) {
        await p.goto(path);
        await expect(p.locator('[data-testid="holder-gate"][data-reason="registered"]')).toContainText(COPY.holder.notRegistered, { timeout: 30_000 });
        await expect(p.getByTestId('upload-steps')).toHaveCount(0);
        await assertScreen(p, `미등록 ${path}`);
      }
    } finally {
      await ctx.close();
    }
  });
});

test.describe('M3 Review Focus 1·5', () => {
  test.setTimeout(300_000);

  test('M3 열쇠 없는 기기(Review Focus 1): 조용히 실패하지 않고 백업 들여오기·새 열쇠 두 길, 들여오면 올리기 화면', async ({ browser }) => {
    const stamp = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
    const email = `holder-keyless-${stamp}@e2e.test`;
    const company = `모의 고객사 열쇠 ${stamp}`;
    const first = await browser.newContext({ acceptDownloads: true });
    const backup = join(TMP, `backup-${stamp}.json`);
    try {
      const p = await first.newPage();
      await loginByEmail(p, email);
      await chooseRoleAndKyc(p, 'holder', company);
      await p.getByTestId('key-password').fill(KEY_PASSWORD);
      await p.getByTestId('key-password-again').fill(KEY_PASSWORD);
      const dl = p.waitForEvent('download');
      await p.getByTestId('key-create').click();
      await (await dl).saveAs(backup);
      await p.getByTestId('key-backup-kept').check();
      await p.getByTestId('key-continue').click();
      await expect(p.getByTestId('kyc-pending-page')).toBeVisible();
      await approveByOperator(browser, company);
    } finally {
      await first.close();
    }
    // 다른 기기(새 브라우저 맥락, 열쇠 없음)
    const other = await browser.newContext();
    try {
      const p = await other.newPage();
      await loginByEmail(p, email);
      const keyless = p.getByTestId('keyless');
      await expect(keyless).toBeVisible();
      await expect(p.getByTestId('keyless-import')).toBeVisible();
      await expect(p.getByTestId('keyless-new')).toBeVisible();
      await expect(keyless).toContainText(COPY.account.keylessNewHolder);
      await assertScreen(p, '열쇠 없는 기기');
      // 올리기 화면도 조용히 실패하지 않고 열쇠 안내
      await p.goto('/holder/upload');
      await expect(p.locator('[data-testid="holder-gate"][data-reason="key"]')).toContainText(COPY.holder.noKey);
      await expect(p.getByTestId('upload-steps')).toHaveCount(0);
      // 틀린 암호 → 글로 알림
      await p.goto('/kyc');
      await p.getByTestId('keyless-file').setInputFiles(backup);
      await p.getByTestId('keyless-password').fill('wrong-password-1');
      await p.getByTestId('keyless-import').click();
      await expect(p.getByTestId('keyless-error')).toHaveText(COPY.account.keylessWrongPassword);
      // 맞는 암호 → 승인됨 화면 → 고객사 화면이 열림(열쇠 안내 없이 자산 등록 안내)
      await p.getByTestId('keyless-password').fill(KEY_PASSWORD);
      await p.getByTestId('keyless-import').click();
      await expect(p.getByTestId('kyc-approved-page')).toBeVisible({ timeout: 30_000 });
      await p.getByTestId('menu-holder-upload').click();
      await expect(p.getByTestId('holder-assets-empty')).toBeVisible({ timeout: 30_000 });
      await expect(p.getByTestId('holder-gate')).toHaveCount(0);
      await assertScreen(p, '백업을 들여온 기기');
    } finally {
      await other.close();
    }
    // 셋째 기기: 백업이 없으면 새 열쇠를 요청으로 남김(옛 열쇠는 그대로)
    // → 운영자가 "새 열쇠 등록하기"(최종 검토 I-4: 같은 이름 지문으로 2판 register_issuer, 확정 뒤 계정의 서명 열쇠를 바꿈)
    // → 이 기기에서 다시 열면 열쇠 안내 없이 고객사 화면(새 열쇠에는 아직 자산이 없음: 이전 자산 잇기는 만들지 않음)
    const third = await browser.newContext({ acceptDownloads: true });
    try {
      const p = await third.newPage();
      await loginByEmail(p, email);
      await p.getByTestId('keyless-new').click();
      await p.getByTestId('key-password').fill(KEY_PASSWORD);
      await p.getByTestId('key-password-again').fill(KEY_PASSWORD);
      await p.getByTestId('key-create').click();
      await p.getByTestId('key-backup-kept').check();
      await p.getByTestId('key-continue').click();
      await expect(p.getByTestId('keyless-requested')).toBeVisible({ timeout: 30_000 });
      await registerNewKeyByOperator(browser, company);
      await p.goto('/kyc');
      await expect(p.getByTestId('kyc-approved-page')).toBeVisible({ timeout: 30_000 });
      await expect(p.getByTestId('keyless')).toHaveCount(0);
      await p.getByTestId('menu-holder-upload').click();
      await expect(p.getByTestId('holder-assets-empty')).toBeVisible({ timeout: 30_000 });
      await expect(p.getByTestId('holder-gate')).toHaveCount(0);
      await assertScreen(p, '새 열쇠를 등록받은 기기');
    } finally {
      await third.close();
    }
  });

  test('M3 검토 중인 고객사(Review Focus 5): 올리기 대신 "검토가 끝나면 올릴 수 있어요", 중계 서버는 NOT_REGISTERED', async ({ browser }) => {
    const stamp = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
    const key = newTestKey();
    const ctx = await browser.newContext();
    try {
      const p = await ctx.newPage();
      // 지갑으로 열쇠를 정한 고객사(시험용 지갑 = "이미 지갑이 있어요"): 시험이 같은 열쇠로 거래를 직접 만들어 볼 수 있음
      await useTestWallet(p, key);
      await loginByEmail(p, `holder-pending-${stamp}@e2e.test`);
      await chooseRoleAndKyc(p, 'holder', `모의 고객사 검토 중 ${stamp}`);
      await p.getByTestId('key-phantom').click();
      await expect(p.getByTestId('kyc-pending-page')).toBeVisible({ timeout: 30_000 });
      for (const path of ['/holder/upload', '/holder/assets', '/holder/uploads']) {
        await p.goto(path);
        const gate = p.locator('[data-testid="holder-gate"][data-reason="pending"]');
        await expect(gate).toContainText(COPY.holder.pendingReview, { timeout: 30_000 });
        await expect(p.getByTestId('upload-steps')).toHaveCount(0);
        await assertScreen(p, `검토 중 ${path}`);
      }
      // 같은 열쇠로 만든 자산 등록 거래를 화면처럼(계정 표 없이) 중계 서버에 보내면 NOT_REGISTERED, 계정 표를 붙이면 역할 막기 ROLE_FORBIDDEN
      const addresses = parseAddresses(JSON.parse(readFileSync(join(REPO_ROOT, 'addresses.localnet.json'), 'utf8')) as unknown);
      const pair = await createKeyPairFromBytes(key);
      const built = await buildRegisterAssetTxV2({ rpc: createSolanaRpc('http://127.0.0.1:8899') as never, addresses }, {
        holder: (await import('@solana/kit')).getAddressDecoder().decode(key.slice(32)) as Address, assetType: LIQUOR, idHash: new Uint8Array(32).fill(7),
      });
      const wire = getBase64EncodedWireTransaction(await partiallySignTransaction([pair], built.transaction));
      const res = await fetch(`${RELAY_URL}/api/relay`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tx: wire }) });
      expect(res.status).toBe(403);
      expect(((await res.json()) as { code: string }).code).toBe('NOT_REGISTERED');
      const withToken = await callAs(p, 'POST', '/api/relay', { tx: wire });
      expect([withToken.status, withToken.code]).toEqual([403, 'ROLE_FORBIDDEN']);
    } finally {
      await ctx.close();
    }
  });
});

test.describe('M3 폰 거르기 시트', () => {
  test('M3 폰 거르기 시트: 아래 단추(처음부터·N곳 보기)가 모의 띠·아래 탭에 가리지 않고 밀지 않아도 눌림', async ({ browser }) => {
    test.setTimeout(180_000);
    const check = async (p: Page, who: string) => {
      await p.setViewportSize(PHONE);
      await p.goto('/');
      await expect(p.getByTestId('asset-row').first()).toBeVisible({ timeout: 30_000 });
      await expect(p.locator('nav.mk-tabs')).toBeVisible();
      await p.getByTestId('filter-sheet-open').click();
      const sheet = p.locator('[data-sheet="market-filter"][data-open="true"]');
      await expect(sheet).toBeVisible();
      await p.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
      for (const [label, btn] of [
        ['처음부터', sheet.getByRole('button', { name: COPY.market.emptyReset, exact: true })],
        ['N곳 보기', sheet.locator('.mk-sheet-acts .mk-main-btn')],
      ] as const) {
        const hit = await btn.evaluate((el) => {
          const r = el.getBoundingClientRect();
          const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          const banner = document.querySelector('[data-testid="mock-banner"]')!.getBoundingClientRect();
          return { onTop: !!top && el.contains(top), bottom: r.bottom, bannerTop: banner.top, inView: r.top >= 0 && r.bottom <= window.innerHeight };
        });
        expect(hit.inView, `${who} ${label} 단추가 화면 안`).toBe(true);
        expect(hit.onTop, `${who} ${label} 단추를 덮는 것이 없음`).toBe(true);
        expect(hit.bottom, `${who} ${label} 단추가 모의 띠 위`).toBeLessThanOrEqual(hit.bannerTop + 0.5);
      }
      await assertScreen(p, `${who} 폰 거르기 시트`);
      await sheet.locator('.mk-sheet-acts .mk-main-btn').click();
      await expect(sheet).toHaveCount(0);
      // 1판 D SCR-02 연락 시트 검사에서 남김: 시트는 열면 첫 입력으로, Esc로 닫으면 연 단추로 초점
      await p.getByTestId('filter-sheet-open').click();
      await expect(sheet).toBeVisible();
      await expect(sheet.locator('input').first()).toBeFocused();
      await p.keyboard.press('Escape');
      await expect(sheet).toHaveCount(0);
      await expect(p.getByTestId('filter-sheet-open')).toBeFocused();
    };
    const anon = await browser.newContext();
    try {
      await check(await anon.newPage(), '로그인 안 함');
    } finally {
      await anon.close();
    }
    const f = await newFirm(browser, 'm3s');
    try {
      await check(f.page, '증권사');
    } finally {
      await f.context.close();
    }
  });
});
