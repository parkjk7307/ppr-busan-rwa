/**
 * 2판 M1 화면 시험: 고객사(보유자)의 내 자산·문서 올리기 다섯 단계·안 됐을 때·올린 문서(캔버스 Upload 8장, 설계서 6.3절).
 * 계정은 화면으로 만듦(이메일 로그인 → 보유자 → 가입 검토 → 브라우저 열쇠 → 운영자 승인·2판 등록, helpers/account.ts). 자산도 화면으로 등록.
 * - 파일과 꾸러미는 서버로 가지 않음: 모든 요청 본문에 파일의 글자가 없음을 봄.
 * - 서명 취소는 시험용 지갑 조건에서만 켜지는 window.__PPR_TEST_SIGN_REJECT__로 흉내 냄(브라우저 열쇠는 따로 뜨는 창이 없음, lib/test-wallet.ts).
 * - 사진(M1 사진): 데스크톱 1280, 폰 390을 .superpowers/sdd/2026-12-06-rwa-market-chain-v2/screens/M1/에 남김.
 * 한 보유자를 차례대로 씀(describe.serial). 시험용 체인 시계라 시각은 한국 시각 꼴만 봄.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { newHolder, secondTab, type Holder } from './helpers/account';
import { REPO_ROOT } from './helpers/stack';

const SHOTS = join(REPO_ROOT, '.superpowers', 'sdd', '2026-12-06-rwa-market-chain-v2', 'screens', 'M1');
const KST = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;
/** 와인·위스키 재고(4): 필수 문서 감정평가서1·소유권 증빙2·보험증권3·재무제표7·사업자 정보8·점검·보관 보고서4·출처·이력 증빙10 */
const LIQUOR = 4;
const INSURANCE = 3;
const OWNERSHIP = 2;
const FINANCIALS = 7;

let h: Holder;
let asset = '';
/** 이 시험이 브라우저 밖으로 보낸 모든 요청 본문(파일이 새지 않았는지 봄) */
const bodies: string[] = [];

function watchBodies(page: Page) {
  page.on('request', (r) => { const b = r.postData(); if (b) bodies.push(b); });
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

type UploadOpts = { doc: number | 'custom'; customName?: string; period?: string; fileName: string; content: string };

/** 1~3단계까지(꾸러미 저장 포함). 돌려주는 값: 3단계의 순번 */
async function toConfirm(page: Page, o: UploadOpts): Promise<number> {
  await page.goto(`/holder/upload?asset=${asset}${typeof o.doc === 'number' ? `&doc=${o.doc}` : ''}`);
  await expect(page.getByTestId('upload-steps')).toHaveAttribute('data-step', 'pick');
  await page.locator(`[data-testid="upload-doc-option"][data-doc="${o.doc}"]`).check();
  if (o.doc === 'custom') await page.getByTestId('upload-custom-name').fill(o.customName!);
  if (o.period !== undefined) await page.getByTestId('upload-period').selectOption(o.period);
  await page.getByTestId('upload-next-file').click();
  await expect(page.getByTestId('upload-steps')).toHaveAttribute('data-step', 'file');
  await page.getByTestId('upload-file').setInputFiles({ name: o.fileName, mimeType: 'application/pdf', buffer: Buffer.from(o.content) });
  await expect(page.getByTestId('upload-fp')).toBeVisible();
  await page.getByTestId('upload-next-confirm').click();
  await expect(page.getByTestId('upload-steps')).toHaveAttribute('data-step', 'confirm');
  await saveBundle(page);
  return Number(await page.getByTestId('upload-seq').getAttribute('data-seq'));
}

async function saveBundle(page: Page) {
  await expect(page.getByTestId('sign-button')).toBeDisabled();
  const dl = page.waitForEvent('download');
  await page.getByTestId('upload-bundle-save').click();
  expect((await dl).suggestedFilename()).toMatch(/^ppr-bundle-.+\.zip$/);
  await expect(page.getByTestId('upload-bundle-saved')).toBeVisible();
}

async function signAndFinish(page: Page): Promise<{ record: string; fp: string }> {
  await page.getByTestId('sign-button').click();
  const result = page.getByTestId('upload-result');
  await expect(result).toBeVisible({ timeout: 60_000 });
  return { record: (await result.getAttribute('data-record'))!, fp: (await result.getAttribute('data-fp'))! };
}

test.describe.serial('M1 보유자', () => {
  test.setTimeout(240_000);

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(240_000);
    h = await newHolder(browser, 'm1');
    watchBodies(h.page);
    asset = await registerAsset(h.page, { name: '모의 위스키 숙성 원액 30캐스크', region: '경기', rawId: `MOCK-CASK-${Date.now()}` });
  });
  test.afterAll(async () => { await h?.context.close(); });

  test('M1 올리기 한 바퀴', async () => {
    const page = h.page;
    const content = `모의 보험증권 원본 ${Date.now()}`;
    await page.goto('/holder/assets');
    const card = page.locator(`[data-testid="holder-asset"][data-asset="${asset}"]`);
    await expect(card).toBeVisible();
    await expect(card.getByTestId('holder-req-line')).toContainText('7개 중 0개');
    await expect(card.locator(`[data-testid="holder-req"][data-doc="${INSURANCE}"]`)).toHaveAttribute('data-has', 'false');

    // 1~3: 파일 → 지문 → 확인 → 꾸러미 저장 전에는 서명 단추가 꺼짐
    const seq = await toConfirm(page, { doc: INSURANCE, period: '', fileName: 'insurance.pdf', content });
    expect(seq).toBe(0);
    const values = page.getByTestId('confirm-values');
    await expect(values).toContainText('1번째');
    // 4·5: 서명 → 확정 → 끝(지문·기록번호·한국 시각·Solana 링크)
    const fpBefore = await values.locator('dd[data-value]').getAttribute('data-value');
    const { record, fp } = await signAndFinish(page);
    expect(fp).toBe(fpBefore);
    await expect(page.getByTestId('upload-record-no')).toHaveText(`${record.slice(0, 4)}…${record.slice(-4)}`);
    await expect(page.getByTestId('upload-time')).toHaveText(KST);
    const href = await page.getByTestId('upload-solana').getAttribute('href');
    expect(href).toContain(`/address/${record}`);
    expect(href).toContain('cluster=custom');
    await expect(page.getByTestId('upload-solana')).toHaveAttribute('target', '_blank');
    // 내 자산: 보험증권 칸이 올라옴, 7개 중 1개
    await page.goto('/holder/assets');
    await expect(card.getByTestId('holder-req-line')).toContainText('7개 중 1개');
    // 와이어플로우(D-LIVE-28): 카드에는 아직 없는 필수 문서만 보임. 올린 문서의 칸은 없어짐
    await expect(card.locator(`[data-testid="holder-req"][data-doc="${INSURANCE}"]`)).toHaveCount(0);
    // 파일은 서버로 가지 않음
    expect(bodies.some((b) => b.includes(content))).toBe(false);
  });

  test('M1 서명 취소', async () => {
    const page = h.page;
    await toConfirm(page, { doc: OWNERSHIP, fileName: 'ownership.pdf', content: `모의 소유권 증빙 ${Date.now()}` });
    await page.evaluate(() => { (window as unknown as { __PPR_TEST_SIGN_REJECT__: number }).__PPR_TEST_SIGN_REJECT__ = 1; });
    await page.getByTestId('sign-button').click();
    const fail = page.getByTestId('upload-fail');
    await expect(fail).toHaveAttribute('data-kind', 'cancelled');
    await expect(page.getByTestId('tx-progress')).toHaveAttribute('data-stage', 'failed');
    // 화면은 잠기지 않음: 메뉴가 그대로 눌림
    await expect(page.getByTestId('menu-holder-uploads')).toBeEnabled();
    await page.getByTestId('upload-resign').click();
    await expect(page.getByTestId('upload-result')).toBeVisible({ timeout: 60_000 });
  });

  test('M1 같은 파일', async () => {
    const page = h.page;
    const content = `모의 재무제표 ${Date.now()}`;
    await toConfirm(page, { doc: FINANCIALS, fileName: 'fin-2026.pdf', content });
    await signAndFinish(page);
    // 같은 파일을 다른 문서로 다시 고르면 2단계에서 막힘
    await page.goto(`/holder/upload?asset=${asset}&doc=${OWNERSHIP}`);
    await page.getByTestId('upload-next-file').click();
    await page.getByTestId('upload-file').setInputFiles({ name: 'same-again.pdf', mimeType: 'application/pdf', buffer: Buffer.from(content) });
    const fail = page.getByTestId('upload-fail');
    await expect(fail).toHaveAttribute('data-kind', 'sameFile');
    await expect(page.getByTestId('upload-next-confirm')).toBeDisabled();
    await page.getByTestId('upload-pick-other').click();
    await expect(page.getByTestId('upload-fail')).toHaveCount(0);
  });

  test('M1 순번 경쟁', async () => {
    const a = h.page;
    const b = await secondTab(h);
    try {
      const seqA = await toConfirm(a, { doc: 'custom', customName: '창고 이전 확인서', fileName: 'move-a.pdf', content: `이전 확인서 A ${Date.now()}` });
      const seqB = await toConfirm(b, { doc: 'custom', customName: '창고 이전 확인서', fileName: 'move-b.pdf', content: `이전 확인서 B ${Date.now()}` });
      expect(seqB).toBe(seqA);
      await signAndFinish(a);
      // 두 번째 탭: 같은 순번은 보내기 전에 거부 → 순번을 다시 읽고 확인 단계로, 꾸러미를 새로 저장해야 보냄
      await b.getByTestId('sign-button').click();
      const race = b.getByTestId('upload-race');
      await expect(race).toBeVisible({ timeout: 60_000 });
      await expect(race).toHaveAttribute('data-seq', String(seqA + 1));
      await expect(b.getByTestId('upload-seq')).toHaveAttribute('data-seq', String(seqA + 1));
      await saveBundle(b);
      await signAndFinish(b);
      // 같은 문서의 기록은 둘(한 번도 두 번 남지 않음)
      await a.goto('/holder/uploads');
      await expect(a.getByTestId('upload-row').filter({ hasText: '창고 이전 확인서' })).toHaveCount(2);
    } finally {
      await b.close();
    }
  });

  test('M1 올린 문서 목록', async () => {
    const page = h.page;
    await page.goto('/holder/uploads');
    const rows = page.getByTestId('upload-row');
    await expect(rows).toHaveCount(5);
    const first = rows.first();
    await expect(first).toContainText('지문');
    await expect(first).toContainText('모의 위스키 숙성 원액 30캐스크');
    const times = await rows.locator('.hv-num').allInnerTexts();
    for (const x of times) expect(x).toMatch(KST);
    // 새것부터
    expect([...times].sort().reverse()).toEqual(times);
    const links = await page.getByTestId('upload-row-solana').evaluateAll((els) => els.map((e) => e.getAttribute('href') ?? ''));
    expect(links.every((l) => l.startsWith('https://explorer.solana.com/address/'))).toBe(true);
    await expect(rows.filter({ hasText: '보험증권' })).toHaveCount(1);
  });

  test('M1 보유자에게 연락 버튼 없음', async () => {
    const page = h.page;
    await page.goto(`/asset/${asset}`);
    await expect(page.getByTestId('mine-mark')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('contact-request-button')).toHaveCount(0);
    await expect(page.getByTestId('required-docs')).toBeVisible();
  });

  test('M1 사진', async () => {
    mkdirSync(SHOTS, { recursive: true });
    const page = h.page;
    for (const [w, hgt, tag] of [[1280, 900, 'desktop'], [390, 844, 'phone']] as const) {
      await page.setViewportSize({ width: w, height: hgt });
      const shot = async (name: string) => {
        await page.waitForTimeout(300);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
        expect(overflow, `${name} ${tag} 가로 넘침`).toBe(false);
        await page.screenshot({ path: join(SHOTS, `${name}-${tag}.png`), fullPage: true });
      };
      await page.goto('/holder/assets');
      await expect(page.getByTestId('holder-asset').first()).toBeVisible();
      await shot('01-assets');
      await page.goto(`/holder/upload?asset=${asset}&doc=1`);
      await expect(page.getByTestId('upload-steps')).toHaveAttribute('data-step', 'pick');
      await shot('02-step1');
      await page.getByTestId('upload-next-file').click();
      await page.getByTestId('upload-file').setInputFiles({ name: `appraisal-${tag}.pdf`, mimeType: 'application/pdf', buffer: Buffer.from(`모의 감정평가서 ${tag} ${Date.now()}`) });
      await expect(page.getByTestId('upload-fp')).toBeVisible();
      await shot('03-step2');
      await page.getByTestId('upload-next-confirm').click();
      await expect(page.getByTestId('confirm-values')).toBeVisible();
      await shot('04-step3');
      await saveBundle(page);
      await page.evaluate(() => { (window as unknown as { __PPR_TEST_SIGN_REJECT__: number }).__PPR_TEST_SIGN_REJECT__ = 1; });
      await page.getByTestId('sign-button').click();
      await expect(page.getByTestId('upload-fail')).toBeVisible();
      await shot('05-step4-cancelled');
      await page.getByTestId('upload-resign').click();
      await expect(page.getByTestId('upload-result')).toBeVisible({ timeout: 60_000 });
      await shot('06-done');
      await page.goto('/holder/uploads');
      await expect(page.getByTestId('upload-row').first()).toBeVisible();
      await shot('07-list');
    }
    await page.setViewportSize({ width: 1280, height: 900 });
  });

  // 맨 끝에 둠: 앞 시험(M1 올린 문서 목록)의 줄 수를 바꾸지 않게
  test('최종 검토 I-2: 중계 서버가 올린 뒤 응답이 끊겨도 순번 경쟁으로 보지 않고 끝 화면, 기록은 1건(다시 올리지 않음)', async () => {
    const page = h.page;
    const PROVENANCE = 10; // 출처·이력 증빙(이 시험에서만 씀)
    const content = `모의 출처 증빙 ${Date.now()}`;
    await toConfirm(page, { doc: PROVENANCE, fileName: 'provenance.pdf', content });
    // 첫 보내기: 요청은 중계 서버까지 가서 체인에 올라가지만(확정까지 기다림), 브라우저는 그 답을 받지 못함
    let relayCalls = 0;
    await page.route('**/api/relay', async (route) => {
      relayCalls++;
      if (relayCalls === 1) {
        await route.fetch();
        await route.abort('connectionreset');
      } else {
        await route.continue();
      }
    });
    try {
      await page.getByTestId('sign-button').click();
      const result = page.getByTestId('upload-result');
      await expect(result).toBeVisible({ timeout: 60_000 });
      await expect(page.getByTestId('upload-fail')).toHaveCount(0);
      await expect(page.getByTestId('upload-race')).toHaveCount(0);
    } finally {
      await page.unroute('**/api/relay');
    }
    expect(relayCalls).toBe(1);
    await page.goto('/holder/uploads');
    await expect(page.locator(`[data-testid="upload-row"][data-doc="${PROVENANCE}"]`)).toHaveCount(1, { timeout: 30_000 });
  });
});
