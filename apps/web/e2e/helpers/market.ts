/**
 * 2판 화면 시험의 공용 도우미(2판 M3): 시연 자료(seed.localnet.json, global-setup이 올림) 읽기, 증권사 계정 만들기, 자산 등록·문서 올리기,
 * seed 고객사로 들어가기(이메일 로그인 + 그 고객사의 열쇠 파일을 시험용 지갑으로 "이미 지갑이 있어요"), 거래 세 단계 적어 두기, 화면 공통 검사.
 * - seed 고객사의 열쇠는 keys/seed-localnet/<key>.json(시험용 체인 전용). Node만 읽고 페이지에는 시험용 지갑 값으로만 넣음(helpers/wallet.ts와 같은 길)
 * - 화면 공통 검사(assertScreen): 모의 띠가 보이고 가장 위, 쓰지 않는 말 없음(helpers/assert.ts), 한국 시각 꼴의 글은 초까지,
 *   줄인 주소·지문은 앞 4자…뒤 4자이고 고정폭 글꼴, "일치"(＝ 같아요) 결과에는 안내 문장
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { assertCommonScreen } from './assert';
import { JARGON_WORDS, REPLACED_WORDS } from '../../lib/copy-rules';
import { approveFirmByOperator, chooseRoleAndKyc, createBrowserKey, loginByEmail } from './account';
import { REPO_ROOT } from './stack';
import { useTestWallet } from './wallet';

export type SeedV2 = {
  version: 2;
  holders: { company: string; email: string; signer: string }[];
  assets: { address: string; holder: string; category: number; name: string; rawId: string; bundle: string }[];
  records: { asset: string; docType: number; seq: number; correction: number; attestation: string; fileName: string; period: string }[];
};

/** global-setup의 pnpm seed가 쓴 공개 값(고객사 10곳·자산 10건·문서 35건) */
export function readSeed(): SeedV2 {
  const s = JSON.parse(readFileSync(join(REPO_ROOT, 'seed.localnet.json'), 'utf8')) as SeedV2;
  if (s.version !== 2 || s.assets.length === 0) throw new Error('seed.localnet.json이 2판 시연 자료가 아님(global-setup의 pnpm seed)');
  return s;
}

/** seed 고객사 n번(1부터)의 열쇠 파일 바이트(64바이트). keys/seed-localnet/seed-holder-NN.json */
export function seedHolderKey(n: number): Uint8Array {
  const file = join(REPO_ROOT, 'keys', 'seed-localnet', `seed-holder-${String(n).padStart(2, '0')}.json`);
  return Uint8Array.from(JSON.parse(readFileSync(file, 'utf8')) as number[]);
}

export type Firm = { context: BrowserContext; page: Page; company: string; email: string };

/** 이 페이지로 증권사 가입: 로그인 → 증권사 → 가입 검토 → 열쇠 → 운영자 승인(체인 등록 없음, 다른 맥락) → 승인됨. 돌려주는 값: 회사 이름·이메일 */
export async function enrollFirm(page: Page, browser: Browser, tag: string): Promise<{ company: string; email: string }> {
  const stamp = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const company = `모의 증권사 ${tag} ${stamp}`;
  const email = `firm-${tag}-${stamp}@e2e.test`;
  await loginByEmail(page, email);
  await chooseRoleAndKyc(page, 'firm', company);
  await createBrowserKey(page);
  await approveFirmByOperator(browser, company);
  await page.getByTestId('kyc-refresh').click();
  await expect(page.getByTestId('kyc-approved-page')).toBeVisible();
  return { company, email };
}

/** 새 증권사(새 브라우저 맥락) */
export async function newFirm(browser: Browser, tag: string): Promise<Firm> {
  const context = await browser.newContext({ acceptDownloads: true });
  const page = await context.newPage();
  return { context, page, ...(await enrollFirm(page, browser, tag)) };
}

/** 고객사 화면에서 자산 등록(종류 → 이름·지역 → 식별값 → 확인 → 세 단계). 돌려주는 값: 자산 주소 */
export async function registerAsset(page: Page, p: { category: number; name: string; region: string; rawId: string }): Promise<string> {
  await page.goto('/holder/assets');
  await page.getByTestId('asset-register-start').click();
  await page.locator(`[data-testid="asset-register-type"] input[value="${p.category}"]`).check();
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

/** 화면의 tx-progress data-stage가 바뀔 때마다 window.__PPR_STAGES__에 적음(같은 값이 이어지면 한 번). 부를 때마다 목록을 비움 */
export async function watchStages(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __PPR_STAGES__?: string[]; __PPR_STAGE_WATCH__?: boolean };
    w.__PPR_STAGES__ = [];
    if (w.__PPR_STAGE_WATCH__) return;
    w.__PPR_STAGE_WATCH__ = true;
    const push = () => {
      const s = document.querySelector('[data-testid="tx-progress"]')?.getAttribute('data-stage');
      const list = w.__PPR_STAGES__!;
      if (s && list[list.length - 1] !== s) list.push(s);
    };
    new MutationObserver(push).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-stage'] });
  });
}

/**
 * 서명을 잠깐 늦춤(시험용 지갑 조건에서만 켜지는 window.__PPR_TEST_SIGN_DELAY_MS__, lib/test-wallet.ts). 브라우저 열쇠·시험용 지갑은 바로 서명해
 * "서명을 기다려요"가 그려지기 전에 지나가므로, 사람이 지갑 창에서 허락하는 시간을 흉내 내 세 단계를 모두 봄. 같은 페이지에서만(다시 열면 풀림)
 */
export async function slowSign(page: Page, ms = 700): Promise<void> {
  await page.evaluate((d) => { (window as unknown as { __PPR_TEST_SIGN_DELAY_MS__: number }).__PPR_TEST_SIGN_DELAY_MS__ = d; }, ms);
}

export const stagesSeen = (page: Page): Promise<string[]> =>
  page.evaluate(() => (window as unknown as { __PPR_STAGES__?: string[] }).__PPR_STAGES__ ?? []);

export type Uploaded = { record: string; fp: string; bundlePath: string | null; stages: string[] };

/**
 * 문서 하나 올리기(1~5단계). 꾸러미는 saveTo가 있으면 그 폴더에 저장. 세 단계 표시를 적어 돌려줌.
 * beforeSign은 서명 단추를 누르기 바로 전에 부름(시연 자막)
 */
export async function uploadDoc(page: Page, o: {
  asset: string; doc: number; fileName: string; content: string | Buffer; period?: string; saveTo?: string; beforeSign?: () => Promise<void>;
}): Promise<Uploaded> {
  await page.goto(`/holder/upload?asset=${o.asset}&doc=${o.doc}`);
  await page.locator(`[data-testid="upload-doc-option"][data-doc="${o.doc}"]`).check();
  if (o.period !== undefined) await page.getByTestId('upload-period').selectOption(o.period);
  await page.getByTestId('upload-next-file').click();
  await page.getByTestId('upload-file').setInputFiles({ name: o.fileName, mimeType: 'application/pdf', buffer: Buffer.from(o.content) });
  await expect(page.getByTestId('upload-fp')).toBeVisible();
  await page.getByTestId('upload-next-confirm').click();
  await expect(page.getByTestId('sign-button')).toBeDisabled();
  const dl = page.waitForEvent('download');
  await page.getByTestId('upload-bundle-save').click();
  const download = await dl;
  let bundlePath: string | null = null;
  if (o.saveTo) {
    bundlePath = join(o.saveTo, `${o.doc}-${Date.now()}-${download.suggestedFilename()}`);
    await download.saveAs(bundlePath);
  }
  await expect(page.getByTestId('upload-bundle-saved')).toBeVisible();
  await watchStages(page);
  await slowSign(page);
  if (o.beforeSign) await o.beforeSign();
  await page.getByTestId('sign-button').click();
  const result = page.getByTestId('upload-result');
  await expect(result).toBeVisible({ timeout: 60_000 });
  return { record: (await result.getAttribute('data-record'))!, fp: (await result.getAttribute('data-fp'))!, bundlePath, stages: await stagesSeen(page) };
}

/**
 * seed 고객사 n번으로 들어감: 이 맥락에 그 고객사의 열쇠를 시험용 지갑으로 넣고(useTestWallet) 이메일로 로그인.
 * 그 뒤 고객사 화면(HolderShell)에서 "이미 지갑이 있어요"를 누르면 계정에 묶인 열쇠와 같은 지갑으로 서명함(holderWallet)
 */
export async function loginSeedHolder(page: Page, n: number): Promise<void> {
  await useTestWallet(page, seedHolderKey(n));
  await loginByEmail(page, `seed-holder-${String(n).padStart(2, '0')}@demo.ppr.test`);
}

/** 고객사 화면에서 이 기기에 열쇠가 없다는 안내가 보이면 "이미 지갑이 있어요"로 계정의 열쇠(시험용 지갑)를 씀. 화면이 열릴 때까지 기다림 */
export async function holderWallet(page: Page): Promise<void> {
  const gate = page.locator('[data-testid="holder-gate"][data-reason="key"]');
  const ready = page.locator('[data-testid="holder-asset"], [data-testid="upload-steps"], [data-testid="upload-list"], [data-testid="holder-requests"], [data-testid="holder-assets-empty"]');
  await expect(gate.or(ready).first()).toBeVisible({ timeout: 30_000 });
  if (await gate.count()) {
    await page.getByTestId('holder-phantom').click();
    await expect(ready.first()).toBeVisible({ timeout: 30_000 });
  }
}

const KST_LIKE = /\b\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?\b/g;
const KST_FULL = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;

/**
 * 연 화면마다 함께 보는 것(7-3번 3절 + CLAUDE.md 화면 규칙):
 * ① 모의 띠가 보이고 가운데 점이 띠(가장 위) ② 쓰지 않는 말 없음 ③ 시각 꼴의 글은 한국 시각 초까지(분에서 끊긴 시각 없음)
 * ④ 줄인 주소·지문(앞 4자…뒤 4자)은 고정폭 글꼴(사용자 글 뺌) ⑤ 보이는 "일치" 결과마다 안내 문장(verify-caveat)이 같은 화면에
 * ⑥ 보이는 h1은 하나 ⑦ 가로 넘침 없음 ⑧ 제목 단계를 건너뛰지 않음 ⑨ 아래 고정 주 동작은 모의 띠 위 ⑩ 본문에 원래 용어(JARGON_WORDS)·옛 낱말(REPLACED_WORDS) 없음
 * (⑧~⑩은 1판 helpers/ui.ts assertDesignRules에서 옮김. 2판 화면에는 "이게 뭐예요?" 시트가 없어 원래 용어는 어디에도 없어야 함)
 */
export async function assertScreen(page: Page, label = ''): Promise<void> {
  await assertCommonScreen(page);
  const r = await page.evaluate((kstSrc) => {
    const visible = (el: Element) => (el as HTMLElement).checkVisibility?.({ visibilityProperty: true, opacityProperty: false }) ?? true;
    const b = document.querySelector('[data-testid="mock-banner"]')!.getBoundingClientRect();
    const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
    const bannerOnTop = !!hit && !!hit.closest('[data-testid="mock-banner"]');
    const body = (document.querySelector('main') as HTMLElement | null)?.innerText ?? '';
    const times = body.match(new RegExp(kstSrc, 'g')) ?? [];
    const shortNotMono: string[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement;
      if (!el || el.closest('script, style, noscript, template, [data-user-text]') || !visible(el)) continue;
      const text = n.textContent ?? '';
      if (/[0-9A-Za-z]{4}…[0-9A-Za-z]{4}/.test(text) && !/monospace|mono/i.test(getComputedStyle(el).fontFamily)) shortNotMono.push(`${text.trim().slice(0, 40)} (${el.tagName.toLowerCase()}.${el.className})`);
    }
    // 본문 글자(사용자 글·줄인 주소·고정폭 값·대조 확인서 뺌): 원래 용어·옛 낱말 검사에 씀(1판 assertDesignRules ④)
    const parts: string[] = [];
    const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = tw.nextNode(); n; n = tw.nextNode()) {
      const el = n.parentElement;
      if (!el || el.closest('script, style, noscript, template') || !visible(el)) continue;
      if (el.closest('[data-user-text], .addr, .mono-link, .receipt-fp-value, .certificate, .hex-full, .mk-mono, .hv-mono')) continue;
      if (/monospace|mono/i.test(getComputedStyle(el).fontFamily)) continue;
      parts.push(n.textContent ?? '');
    }
    // 제목 단계(1판 ③): 보이는 제목이 단계를 건너뛰지 않음
    const heads = [...document.querySelectorAll('h1, h2, h3, h4, h5, h6')].filter((h) => !h.closest('.certificate') && visible(h))
      .map((h) => ({ level: Number(h.tagName[1]), text: (h.textContent ?? '').trim().slice(0, 40) }));
    // 아래 고정 주 동작(1판 ②): 고정·붙음이면 모의 띠 위
    const docks = [...document.querySelectorAll('[data-sticky-action]')].filter(visible).map((el) => ({ bottom: el.getBoundingClientRect().bottom, position: getComputedStyle(el).position }))
      .filter((d) => d.position === 'fixed' || d.position === 'sticky');
    const matches = [...document.querySelectorAll('[data-result="match"], [data-result="all-same"]')].filter(visible).length;
    const caveats = [...document.querySelectorAll('[data-testid="verify-caveat"]')].filter(visible).length;
    const h1 = [...document.querySelectorAll('h1')].filter((h) => !h.closest('.certificate') && visible(h)).length;
    const overflow = document.documentElement.scrollWidth > window.innerWidth + 1;
    return { bannerOnTop, bannerTop: b.top, times, shortNotMono, matches, caveats, h1, overflow, text: parts.join(' '), heads, docks };
  }, KST_LIKE.source);
  expect(r.bannerOnTop, `${label} 모의 띠가 가장 위`).toBe(true);
  for (const x of r.times) expect(x, `${label} 시각은 한국 시각 초까지`).toMatch(KST_FULL);
  expect(r.shortNotMono, `${label} 줄인 주소·지문은 고정폭 글꼴`).toEqual([]);
  if (r.matches > 0) expect(r.caveats, `${label} "일치"에는 안내 문장`).toBeGreaterThan(0);
  expect(r.h1, `${label} 보이는 h1은 하나`).toBe(1);
  expect(r.overflow, `${label} 가로 넘침 없음`).toBe(false);
  const skipped: string[] = [];
  r.heads.reduce((prev, h) => { if (h.level > prev + 1) skipped.push(`h${prev} → h${h.level} ${h.text}`); return h.level; }, 0);
  expect(skipped, `${label} 제목 단계를 건너뛰지 않음`).toEqual([]);
  for (const d of r.docks) expect(d.bottom, `${label} 아래 고정 주 동작(${d.position})이 모의 띠 위`).toBeLessThanOrEqual(r.bannerTop + 0.5);
  const lower = r.text.toLowerCase();
  const words = [...JARGON_WORDS.filter((w) => lower.includes(w.toLowerCase())), ...REPLACED_WORDS.filter((w) => r.text.includes(w))];
  expect(words, `${label} 본문에 원래 용어·옛 낱말이 없음(블록체인을 몰라도 알 수 있는 말)`).toEqual([]);
}

/** 그 화면의 응답 본문을 모두 모음(제외·메모가 새지 않는지 보는 데 씀) */
export function collectResponses(page: Page, into: string[]): void {
  page.on('response', async (res) => {
    if (!res.url().startsWith('http://127.0.0.1:8787')) return;
    try { into.push(await res.text()); } catch { /* 본문 없는 답 */ }
  });
}
