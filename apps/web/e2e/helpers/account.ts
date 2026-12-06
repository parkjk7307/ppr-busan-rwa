/**
 * 2판 화면 시험의 계정 도우미(2판 M1, ADR-0005): 이메일 로그인(시험 모드 고정 코드, 시험용 체인만), 역할 고르기와 가입 검토,
 * 브라우저 서명 열쇠 만들기, 운영자의 가입 승인(관리 열쇠 시험용 지갑이 2판 register_issuer에 서명).
 * - 로그인 코드는 중계 서버가 PPR_TEST=1 + PPR_TEST_LOGIN_CODE로 고정(stack.ts). 운영자는 PPR_OPERATOR_EMAILS의 이메일.
 * - 계정 표는 탭마다(sessionStorage)라 탭을 새로 열면 다시 로그인함. 서명 열쇠는 같은 브라우저 맥락의 IndexedDB를 나눠 씀.
 */
import { expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { E2E_LOGIN_CODE, E2E_OPERATOR_EMAIL } from './stack';
import { useTestWallet } from './wallet';
import { COPY } from '../../lib/copy';

export const KEY_PASSWORD = 'e2e-backup-pass-1';

/** 회사 이메일 → 6자리 코드 → 들어감. 들어간 뒤 화면(역할에 따라 /kyc 또는 /admin/kyc)으로 감 */
export async function loginByEmail(page: Page, email: string): Promise<void> {
  await page.goto('/login');
  await page.getByTestId('login-email').fill(email);
  await page.getByTestId('login-send').click();
  await expect(page.getByTestId('login-code')).toBeVisible();
  await page.getByTestId('login-code').fill(E2E_LOGIN_CODE);
  await page.getByTestId('login-verify').click();
  await page.waitForURL(/\/(kyc|admin\/kyc)(\?|$)/);
}

/** 역할 고르기 → 회사 정보(모의 가입 검토) 보내기 */
export async function chooseRoleAndKyc(page: Page, role: 'holder' | 'firm', company: string): Promise<void> {
  await expect(page.getByTestId('role-step')).toBeVisible();
  await page.getByTestId(`role-${role}`).click();
  await page.getByTestId('role-next').click();
  await page.getByTestId('kyc-company').fill(company);
  await page.getByTestId('kyc-bizno').fill('1234567890');
  await page.getByTestId('kyc-contact').fill('모의 담당자');
  await page.getByTestId('kyc-title').fill('팀장');
  await page.getByTestId('kyc-submit').click();
}

/** 브라우저 서명 열쇠 만들기 + 백업 파일 받기 + 계속 → 검토 중 화면 */
export async function createBrowserKey(page: Page): Promise<void> {
  await expect(page.getByTestId('key-step')).toBeVisible();
  await page.getByTestId('key-password').fill(KEY_PASSWORD);
  await page.getByTestId('key-password-again').fill(KEY_PASSWORD);
  await page.getByTestId('key-create').click();
  await expect(page.getByTestId('key-backup')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('key-backup-kept').check();
  await page.getByTestId('key-continue').click();
  await expect(page.getByTestId('kyc-pending-page')).toBeVisible();
}

/**
 * 운영자 탭 하나를 브라우저마다 한 번만 열어 다시 씀(관리 열쇠 시험용 지갑 + 운영자 이메일 로그인).
 * 중계 서버는 이메일마다 1분에 코드 5번까지라(apps/relay accounts.ts CODE_PER_EMAIL_PER_MIN) 승인할 때마다 새로 로그인하면 한도에 걸림(2판 M3)
 */
const operators = new WeakMap<Browser, Promise<Page>>();
export function operatorPage(browser: Browser): Promise<Page> {
  let p = operators.get(browser);
  if (!p) {
    p = (async () => {
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      await useTestWallet(page, 'admin');
      await loginByEmail(page, E2E_OPERATOR_EMAIL);
      await page.waitForURL(/\/admin\/kyc/);
      return page;
    })();
    p.catch(() => operators.delete(browser));
    operators.set(browser, p);
  }
  return p;
}

/** 가입 검토에서 그 회사 줄을 다시 읽어 옴(운영자 탭을 다시 열어 새 요청이 보이게) */
async function kycRow(page: Page, company: string) {
  await page.goto('/admin/kyc');
  const row = page.getByTestId('admin-kyc-row').filter({ hasText: company });
  await expect(row.getByTestId('admin-kyc-approve')).toBeEnabled({ timeout: 30_000 });
  return row;
}

/**
 * 운영자가 가입을 승인: 운영자 탭(관리 열쇠 시험용 지갑 + 운영자 이메일)의 가입 검토에서 그 회사 줄의 승인
 * → 보유자면 같은 단추가 2판 register_issuer까지 보냄(관리 열쇠 지갑이 서명해 체인에 직접) → "등록됨"을 기다림
 */
export async function approveByOperator(browser: Browser, company: string): Promise<void> {
  const page = await operatorPage(browser);
  const row = await kycRow(page, company);
  // 관리 열쇠 지갑의 역할을 읽을 때까지(승인 단추가 "승인하고 등록하기"가 됨)
  await expect(page.getByTestId('admin-kyc-need-wallet')).toHaveCount(0, { timeout: 30_000 });
  await row.getByTestId('admin-kyc-approve').click();
  await expect(page.getByTestId('admin-kyc-row').filter({ hasText: company }).getByTestId('admin-kyc-registered')).toBeVisible({ timeout: 60_000 });
}

/** 운영자의 새 열쇠 등록(최종 검토 I-4): 그 회사 줄의 "새 열쇠 등록하기" → 2판 register_issuer(관리 열쇠 지갑) → 계정의 서명 열쇠가 바뀜 */
export async function registerNewKeyByOperator(browser: Browser, company: string): Promise<void> {
  const page = await operatorPage(browser);
  await page.goto('/admin/kyc');
  const row = page.getByTestId('admin-kyc-row').filter({ hasText: company });
  await expect(row).toContainText(COPY.account.adminNewKey, { timeout: 30_000 });
  await expect(page.getByTestId('admin-kyc-need-wallet')).toHaveCount(0, { timeout: 30_000 });
  await row.getByTestId('admin-kyc-new-key').click();
  await expect(page.getByTestId('admin-kyc-row').filter({ hasText: company }).getByTestId('admin-kyc-new-key-done')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('admin-kyc-row').filter({ hasText: company })).not.toContainText(COPY.account.adminNewKey);
}

/** 증권사 가입 승인(체인 등록 없음) */
export async function approveFirmByOperator(browser: Browser, company: string): Promise<void> {
  const page = await operatorPage(browser);
  const row = await kycRow(page, company);
  await row.getByTestId('admin-kyc-approve').click();
  await expect(page.getByTestId('admin-kyc-row').filter({ hasText: company })).toHaveAttribute('data-kyc', 'approved', { timeout: 30_000 });
}

export type Holder = { context: BrowserContext; page: Page; email: string; company: string };

/** 새 보유자 하나: 로그인 → 역할 보유자 → 가입 검토 → 열쇠 → 운영자 승인·등록 → 다시 읽어 승인됨 화면 */
export async function newHolder(browser: Browser, tag: string): Promise<Holder> {
  const stamp = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const email = `holder-${tag}-${stamp}@e2e.test`;
  const company = `모의 고객사 ${tag.toUpperCase()}-${stamp}`;
  const context = await browser.newContext({ acceptDownloads: true });
  const page = await context.newPage();
  await loginByEmail(page, email);
  await chooseRoleAndKyc(page, 'holder', company);
  await createBrowserKey(page);
  await approveByOperator(browser, company);
  await page.getByTestId('kyc-refresh').click();
  await expect(page.getByTestId('kyc-approved-page')).toBeVisible();
  return { context, page, email, company };
}

/** 같은 브라우저 맥락에 탭을 하나 더 열고 같은 이메일로 다시 로그인(계정 표는 탭마다) */
export async function secondTab(h: Holder): Promise<Page> {
  const page = await h.context.newPage();
  await loginByEmail(page, h.email);
  await expect(page.getByTestId('kyc-approved-page')).toBeVisible();
  return page;
}
