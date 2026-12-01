// 권장 화면과 접촉 요청 화면의 브라우저 시험 (두 브라우저 창: 보유자, 열람자. 셋째 지갑은 서버에 직접 물음).
// 묶음: W13-2·3(SCR-02 접촉 요청, SCR-06, SCR-08), W7-3(전달함), W15(SCR-09, 대조 확인서), W16(소개), W9(약속 변경, 중복 표시, 정정),
//       W6-7(SCR-07에서 화면으로 등록한 보유자가 기록을 올림, 끝에 해지).
// 시험: TC-CON-01·02·03, TC-ENC-05·06(화면 부분)·07, TC-VFY-04·05, TC-JDG-11(화면), TC-REC-06(화면), TC-AST-03(화면), 7-3번 탭 E2E-05.
//
// 돌리는 법 (7-3번 탭 2절의 준비 뒤):
//   1) 시험용 중계 서버: PPR_TEST=1로, 따로 둔 저장소에서 (E2E_RELAY_URL, E2E_RELAY_DATA)
//   2) 화면: NEXT_PUBLIC_TEST_WALLET=1 RELAY_PROXY_URL=<1의 주소> next dev -p 3100 (E2E_BASE_URL)
//   3) E2E_RELAY_RESTART="<1을 PPR_TEST_NOW_OFFSET_SEC=605000으로 다시 띄우는 명령>" pnpm exec playwright test -c e2e/playwright.config.ts
//      (3의 명령이 없으면 7일 뒤 지움의 화면 확인은 건너뛰지 않고 실패로 끝남. CLAUDE.md 4절 "시험을 건너뛰게 하지 않습니다")
// 시험용 체인을 함께 쓰므로 자산은 매번 새로 등록한다(주기 5초).
import { execSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { buildBundle, parseBundle, toHex, docHash, fromHex } from "@ppr/core";
import { encKeyMessage } from "@ppr/crypto";
import { createKeyPairFromBytes, getAddressFromPublicKey } from "@solana/kit";
import { common, connect, downloadBytes, keyAddress, open, relayCall, relayToken, signWith, waitChainTime } from "./helpers";

test.describe.configure({ mode: "serial" });

const RUN = `${Date.now() % 1_000_000}`;
const MARK = "PPR-PLAINTEXT-CHECK";
const csv = (tag: string) => Buffer.from(`날짜,금액\n2026-12-01,${tag}\n${MARK}\n`, "utf8");
const FILE_A = { name: `e2e-deposit-A-${RUN}.csv`, mimeType: "text/csv", buffer: csv("A") };
const FILE_B = { name: `e2e-deposit-B-${RUN}.csv`, mimeType: "text/csv", buffer: csv("B") };
const FILE_A2 = { name: `e2e-deposit-A2-${RUN}.csv`, mimeType: "text/csv", buffer: csv("A2 바로잡음") };
const FILE_O = { name: `e2e-other-${RUN}.csv`, mimeType: "text/csv", buffer: csv("다른 자산") };
const SHOTS = process.env.E2E_SHOTS ?? "";

let holderCtx: BrowserContext, viewerCtx: BrowserContext;
let holder: Page, viewer: Page;
const st: {
  asset?: string; asset2?: string; dupAsset?: string; serial?: string;
  recA?: string; recB?: string; recZ?: string; recA2?: string;
  bundleA?: Buffer; bundleB?: Buffer; bundleA2?: Buffer; bundleO?: Buffer; merged?: Buffer; keyBackup?: Buffer; keyBackupName?: string;
  reqId?: number; rejectId?: number;
} = {};

async function shot(page: Page, name: string) {
  if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: true });
}

async function newPage(browser: Browser): Promise<[BrowserContext, Page]> {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  return [ctx, page];
}

/**
 * SCR-01에서 종류와 이 시험의 일련번호로 찾음.
 * 7-3번 탭 5-1은 "종류만 골라 목록"이지만, 이 환경의 시험용 체인은 오래된 거래 이력을 지워(solana-test-validator의 --limit-ledger-size 기본값)
 * 오래된 자산의 기록이 올라간 시각을 읽지 못해 종류 전체의 목록(API-02)이 서버 오류가 된다. 그래서 이 시험의 자산만 나오게 일련번호로 찾는다.
 */
async function bySerial(page: Page, reload = true) {
  if (reload) await open(page, "/");
  await page.getByTestId("search-input").fill(st.serial!);
  await page.getByTestId("search-type").selectOption("1");
  await page.getByTestId("search-submit").click();
}

/** SCR-04 자산 등록: 가동 5초 하나 */
async function registerAsset(page: Page, wallet: string, serial: string): Promise<string> {
  await open(page, "/holder/assets", wallet);
  await page.getByTestId("asset-id-input").fill(serial);
  await page.getByTestId("commit-period-input").first().fill("5");
  await page.getByTestId("asset-register").click();
  await expect(page.getByTestId("asset-registered")).toBeVisible({ timeout: 120_000 });
  return (await page.getByTestId("asset-registered-address").getAttribute("data-full"))!;
}

/** SCR-05 기록 올리기. 파일이 있으면 증빙 묶음을 내려받아 돌려줌 */
async function upload(page: Page, asset: string, file?: { name: string; mimeType: string; buffer: Buffer }): Promise<{ record: string; bundle?: Buffer }> {
  await page.getByTestId("upload-asset-select").selectOption(asset);
  await page.getByTestId("upload-item-select").selectOption("1");
  await expect(page.getByTestId("upload-period-select")).toBeVisible();
  await expect(page.getByTestId("upload-period-select")).not.toHaveValue("");
  let bundle: Buffer | undefined;
  if (file) {
    await page.getByTestId("upload-file").setInputFiles(file);
    bundle = (await downloadBytes(page, () => page.getByTestId("bundle-download").click())).bytes;
  } else {
    await page.getByTestId("upload-no-original").check();
  }
  await expect(page.getByTestId("confirm-values")).toBeVisible();
  const before = (await page.getByTestId("upload-result").count()) ? await page.getByTestId("upload-result").getAttribute("data-record") : null;
  await page.getByTestId("upload-sign").click();
  // 앞의 올리기 결과가 남아 있을 수 있어, 결과의 기록 주소가 바뀔 때까지 기다림
  await expect.poll(async () => ((await page.getByTestId("upload-result").count()) ? page.getByTestId("upload-result").getAttribute("data-record") : null), { timeout: 120_000 })
    .not.toBe(before);
  await expect(page.getByTestId("tx-progress")).toHaveAttribute("data-step", "confirmed");
  const record = (await page.getByTestId("upload-result").getAttribute("data-record"))!;
  expect(record).toBeTruthy();
  return { record, bundle };
}

test.beforeAll(async ({ browser }) => {
  [holderCtx, holder] = await newPage(browser);
  [viewerCtx, viewer] = await newPage(browser);
  // 시험용 서버의 저장소에 보유자 이름을 넣음 (seed와 같은 이름. 화면은 체인의 이름 해시와 맞을 때만 보임)
  const admin = await relayToken("admin");
  for (const [k, n] of [["holder-1", "모의 선사 A"], ["holder-2", "모의 선사 B"], ["holder-3", "모의 선사 C"]] as const) {
    await relayCall("POST", "/api/issuers", admin, { pubkey: await keyAddress(k), name: n });
  }
});
test.afterAll(async () => { await holderCtx?.close(); await viewerCtx?.close(); });

test("W9-2 TC-JDG-11 중복 표시: 두 보유자가 같은 일련번호를 등록하면 양쪽 상세에 상대가 등록 시각과 함께 보임", async () => {
  st.serial = `E2E-SCR-${RUN}`;
  st.asset = await registerAsset(holder, "holder-1", st.serial);
  await common(holder);
  st.dupAsset = await registerAsset(viewer, "holder-2", st.serial); // 열람자 창을 잠깐 holder-2로 씀
  for (const [self, other] of [[st.asset, st.dupAsset], [st.dupAsset, st.asset]]) {
    await open(viewer, `/asset/${self}`);
    const band = viewer.getByTestId("duplicate-band");
    await expect(band).toBeVisible();
    await expect(band).toHaveAttribute("data-count", "1");
    await expect(band).toContainText("같은 식별값으로 등록된 자산이 1건 더 있습니다");
    await expect(viewer.getByTestId("duplicate-row")).toHaveAttribute("data-asset", other);
    await expect(viewer.getByTestId("duplicate-row")).toContainText("등록 시각");
    await common(viewer);
  }
  await shot(viewer, "scr02-duplicate");
  // SCR-01 식별값으로 찾으면 둘 다 나오고 줄마다 표시
  await open(viewer, "/");
  await viewer.getByTestId("search-input").fill(st.serial);
  await viewer.getByTestId("search-type").selectOption("1");
  await viewer.getByTestId("search-submit").click();
  await expect(viewer.getByTestId("asset-row")).toHaveCount(2);
  await expect(viewer.getByTestId("asset-duplicate-mark")).toHaveCount(2);
  await common(viewer);
});

test("SCR-05 기록 세 건(원본 둘, 원본 없음 하나)과 다른 자산의 기록 하나", async () => {
  const t0 = await waitChainTime(0);
  st.asset2 = await registerAsset(holder, "holder-1", `E2E-SCR2-${RUN}`);
  await waitChainTime(t0 + 22); // 끝난 주기가 넉넉해질 때까지
  await open(holder, "/holder/upload", "holder-1");
  const a = await upload(holder, st.asset!, FILE_A);
  const b = await upload(holder, st.asset!, FILE_B);
  const z = await upload(holder, st.asset!);
  const o = await upload(holder, st.asset2!, FILE_O);
  Object.assign(st, { recA: a.record, recB: b.record, recZ: z.record, bundleA: a.bundle, bundleB: b.bundle, bundleO: o.bundle });
  expect(new Set([a.record, b.record, z.record]).size).toBe(3);
  await common(holder);
});

test("W15-1 TC-VFY-04 묶음 대조: 일치 1·원본 못 받음 1·원본 없음 1, 바꾼 원본은 불일치, 다른 자산의 것, 읽을 수 없는 파일, 서버로 간 요청 없음", async () => {
  const apiCalls: string[] = [];
  viewer.on("request", (r) => { if (r.url().includes("/api/")) apiCalls.push(r.url()); });
  // SCR-02의 링크로 들어가면 자산이 골라져 있음
  await open(viewer, `/asset/${st.asset}`);
  await viewer.getByTestId("bundle-verify-link").click();
  await expect(viewer.getByTestId("verify-asset-input")).toHaveValue(st.asset!);
  apiCalls.length = 0;
  await viewer.getByTestId("verify-bundle-file").setInputFiles({ name: "bundleA.zip", mimeType: "application/zip", buffer: st.bundleA! });
  await expect(viewer.getByTestId("bundle-result")).toBeVisible({ timeout: 60_000 });
  const total = (v: string) => viewer.locator(`[data-testid="bundle-total"][data-result="${v}"]`);
  await expect(total("일치")).toHaveAttribute("data-count", "1");
  await expect(total("원본 못 받음")).toHaveAttribute("data-count", "1");
  await expect(total("원본 없음")).toHaveAttribute("data-count", "1");
  await expect(total("불일치")).toHaveAttribute("data-count", "0");
  await expect(viewer.locator(`[data-testid="bundle-result-row"][data-record="${st.recA}"]`)).toHaveAttribute("data-result", "일치");
  await expect(viewer.locator(`[data-testid="bundle-result-row"][data-record="${st.recB}"]`)).toHaveAttribute("data-result", "원본 못 받음");
  await expect(viewer.locator(`[data-testid="bundle-result-row"][data-record="${st.recZ}"]`)).toHaveAttribute("data-result", "원본 없음");
  await expect(viewer.getByTestId("match-disclaimer")).toContainText("이 파일이 기록 당시의 그 파일이라는 뜻이고, 파일의 내용이 사실이라는 뜻은 아닙니다");
  await common(viewer);
  await shot(viewer, "scr09-result");

  // W15-2 TC-VFY-05 대조 확인서: 인쇄 영역에 자산 주소, 기록마다 주소·항목·주기·시각·파일 이름·해시·결과, 대조한 시각, 맨 아래 문장, 모의 표시
  await viewer.evaluate(() => { (window as unknown as { print: () => void }).print = () => { (window as unknown as { __printed: number }).__printed = 1; }; });
  await viewer.getByTestId("certificate-button").click();
  await expect.poll(() => viewer.evaluate(() => (window as unknown as { __printed?: number }).__printed)).toBe(1);
  await viewer.emulateMedia({ media: "print" });
  const cert = viewer.getByTestId("certificate");
  await expect(cert).toBeVisible();
  await expect(viewer.getByTestId("certificate-asset")).toHaveText(st.asset!);
  await expect(viewer.getByTestId("certificate-row")).toHaveCount(3);
  const rowA = viewer.locator(`[data-testid="certificate-row"][data-record="${st.recA}"]`);
  await expect(rowA).toHaveAttribute("data-result", "일치");
  const manifest = parseBundle(new Uint8Array(st.bundleA!)).manifest.entries[0];
  await expect(rowA).toContainText(manifest.docHash); // 계산한 해시(16진수 전체) = 묶음의 원본 해시
  await expect(rowA).toContainText(FILE_A.name);
  await expect(rowA).toContainText("가동");
  await expect(rowA).toContainText(`주기 ${manifest.period}`);
  await expect(viewer.getByTestId("certificate-time")).toContainText("브라우저 시각");
  await expect(viewer.getByTestId("certificate-time")).toContainText("블록 시각");
  await expect(viewer.getByTestId("certificate-footer")).toHaveText("이 문서는 대조한 사람의 컴퓨터에서 만든 출력물이며, 같은 파일로 누구나 다시 대조할 수 있습니다.");
  await expect(viewer.getByTestId("certificate-mock")).toContainText("모의 자료");
  await expect(viewer.getByTestId("certificate-mock")).toContainText("개발망에서 모의 자료로 동작 중");
  await expect(viewer.getByTestId("certificate-totals")).toContainText("일치 1건");
  await expect(viewer.getByTestId("mock-banner")).toBeHidden(); // 인쇄할 때는 확인서만 (확인서 안에 모의 표시가 있음)
  if (SHOTS) await viewer.pdf?.({ path: join(SHOTS, "certificate.pdf") }).catch(() => {});
  await shot(viewer, "certificate-print");
  const certText = await cert.innerText();
  for (const w of ["보증", "인증", "신뢰도", "등급"]) expect(certText.includes(w)).toBe(false);
  await viewer.emulateMedia({ media: "screen" });

  // 원본의 한 바이트를 바꾼 묶음: 불일치
  const parsed = parseBundle(new Uint8Array(st.bundleA!));
  const m = parsed.manifest.entries[0];
  const changed = Uint8Array.from(parsed.files.get(m.nonce)!);
  changed[0] ^= 1;
  const tampered = buildBundle([{ meta: { ...m, docHash: toHex(docHash(fromHex(m.salt), changed)) }, bytes: changed }]);
  await viewer.getByTestId("verify-bundle-file").setInputFiles({ name: "tampered.zip", mimeType: "application/zip", buffer: Buffer.from(tampered) });
  await expect(viewer.locator(`[data-testid="bundle-result-row"][data-record="${st.recA}"]`)).toHaveAttribute("data-result", "불일치", { timeout: 60_000 });
  await expect(total("불일치")).toHaveAttribute("data-count", "1");
  // 다른 자산의 묶음: 따로 보이고 대조하지 않음
  await viewer.getByTestId("verify-bundle-file").setInputFiles({ name: "other.zip", mimeType: "application/zip", buffer: st.bundleO! });
  await expect(viewer.getByTestId("bundle-other-asset")).toBeVisible({ timeout: 60_000 });
  await expect(viewer.getByTestId("bundle-other-asset")).toHaveAttribute("data-count", "1");
  await expect(total("일치")).toHaveAttribute("data-count", "0");
  // 묶음이 아닌 파일: 읽을 수 없는 파일
  await viewer.getByTestId("verify-bundle-file").setInputFiles({ name: "note.txt", mimeType: "text/plain", buffer: Buffer.from("묶음 아님") });
  await expect(viewer.getByTestId("bundle-error")).toContainText("읽을 수 없는 파일");
  await expect(viewer.getByTestId("bundle-result")).toHaveCount(0);
  // 묶음 대조 동안 서버로 간 요청이 없음 (체인 접속점만 씀)
  expect(apiCalls).toEqual([]);
});

test("W9-3 TC-REC-06 정정: 다른 원본으로 정정하면 새 기록이 생기고 원래 기록은 남음. 화면은 새 원본 해시와 정정됨", async () => {
  await open(holder, "/holder/upload", "holder-1");
  await holder.getByTestId("upload-asset-select").selectOption(st.asset!);
  const row = holder.locator(`[data-testid="my-record-row"][data-record="${st.recA}"]`);
  await expect(row).toBeVisible();
  await row.getByTestId("correction-button").click();
  await expect(holder.getByTestId("correction-panel")).toHaveAttribute("data-record", st.recA!);
  await holder.getByTestId("correction-reason-select").selectOption("2");
  await holder.getByTestId("upload-file").setInputFiles(FILE_A2);
  st.bundleA2 = (await downloadBytes(holder, () => holder.getByTestId("bundle-download").click())).bytes;
  await expect(holder.getByTestId("confirm-correction")).toHaveText("1");
  await holder.getByTestId("upload-sign").click();
  await expect(holder.getByTestId("tx-progress")).toHaveAttribute("data-step", "confirmed", { timeout: 120_000 });
  st.recA2 = (await holder.getByTestId("upload-result").getAttribute("data-record"))!;
  expect(st.recA2).not.toBe(st.recA);
  // 내가 올린 기록: 원래 기록은 남고 "정정됨", 정정 기록이 정정할 수 있는 줄
  await expect(holder.locator(`[data-testid="my-record-row"][data-record="${st.recA}"]`)).toContainText("정정됨");
  await expect(holder.locator(`[data-testid="my-record-row"][data-record="${st.recA2}"]`).getByTestId("correction-button")).toBeVisible();
  await common(holder);
  const a2hash = parseBundle(new Uint8Array(st.bundleA2!)).manifest.entries[0].docHash;
  // SCR-03 정정 기록: 새 원본 해시, 정정됨, 정정 전 기록과 사유
  await open(viewer, `/record/${st.recA2}`);
  await expect(viewer.getByTestId("record-dochash")).toHaveAttribute("data-value", a2hash);
  await expect(viewer.getByTestId("record-status")).toHaveAttribute("data-status", "corrected");
  await expect(viewer.getByTestId("correction-prev")).toContainText("정정 사유");
  await common(viewer);
  await shot(viewer, "scr03-corrected");
  // 원래 기록도 체인에 그대로 있음
  await open(viewer, `/record/${st.recA}`);
  await expect(viewer.getByTestId("record-status")).toHaveAttribute("data-status", "corrected");
  await expect(viewer.getByTestId("correction-history")).toContainText("이 기록을 정정한 기록");
  // SCR-02 기록 이력: 정정됨 (서버의 임시 저장 10초가 지나도록 기다림)
  await viewer.waitForTimeout(11_000);
  await open(viewer, `/asset/${st.asset}`);
  await expect(viewer.getByTestId("history-corrected")).toHaveCount(1);
  await expect(viewer.getByTestId("history-corrected")).toHaveAttribute("href", `/record/${st.recA2}`);
});

test("W16-1 TC-CON-03 소개: 공개일 때만 목록과 상세에 보이고, 보유자가 아닌 지갑과 501자는 거부", async () => {
  const intro = `모의 선사 A의 시험용 스크러버입니다 ${RUN}\n둘째 줄은 목록에 보이지 않습니다.`;
  await open(holder, "/holder/assets", "holder-1");
  await holder.locator(`[data-testid="my-asset-row"][data-asset="${st.asset}"]`).getByTestId("intro-edit-button").click();
  await expect(holder.getByTestId("intro-input")).toBeVisible();
  await expect(holder.getByTestId("intro-public")).not.toBeChecked(); // 처음에는 소개가 없고 비공개
  // 501자는 화면에서 막음
  await holder.getByTestId("intro-input").fill("가".repeat(501));
  await holder.getByTestId("intro-save").click();
  await expect(holder.getByTestId("intro-error")).toContainText("500자");
  await holder.getByTestId("intro-input").fill(intro);
  await holder.getByTestId("intro-public").check();
  await holder.getByTestId("intro-save").click();
  await expect(holder.getByTestId("intro-saved")).toHaveAttribute("data-public", "true");
  await common(holder);
  // 상세: 소개와 안내 문장
  await open(viewer, `/asset/${st.asset}`);
  await expect(viewer.getByTestId("intro-text")).toHaveText(intro);
  await expect(viewer.getByTestId("intro-disclaimer")).toHaveText("보유자가 직접 적은 글이며 플랫폼이 확인한 내용이 아닙니다");
  await shot(viewer, "scr02-intro-contact");
  // 목록: 첫 줄만 (찾는 법은 bySerial 머리말)
  await bySerial(viewer);
  const row = viewer.locator(`[data-testid="asset-row"][data-asset="${st.asset}"]`);
  await expect(row.getByTestId("asset-intro")).toHaveText(`소개: 모의 선사 A의 시험용 스크러버입니다 ${RUN}`);
  // 비공개로 돌리면 보이지 않음
  await holder.getByTestId("intro-public").uncheck();
  await holder.getByTestId("intro-save").click();
  await expect(holder.getByTestId("intro-saved")).toHaveAttribute("data-public", "false");
  await viewer.waitForTimeout(11_000); // 목록의 임시 저장(10초)
  await open(viewer, `/asset/${st.asset}`);
  await expect(viewer.getByTestId("summary-card").first()).toBeVisible();
  await expect(viewer.getByTestId("intro-section")).toHaveCount(0);
  await bySerial(viewer);
  await expect(viewer.locator(`[data-testid="asset-row"][data-asset="${st.asset}"]`)).toBeVisible();
  await expect(viewer.locator(`[data-testid="asset-row"][data-asset="${st.asset}"]`).getByTestId("asset-intro")).toHaveCount(0);
  // 보유자가 아닌 지갑과 501자는 서버가 거부
  const v = await relayToken("viewer-1");
  expect((await relayCall("PUT", `/api/assets/${st.asset}/intro`, v, { intro: "남의 소개", isPublic: true })).json.code).toBe("NOT_HOLDER");
  const h = await relayToken("holder-1");
  expect((await relayCall("PUT", `/api/assets/${st.asset}/intro`, h, { intro: "가".repeat(501), isPublic: true })).json.code).toBe("TOO_LONG");
  // 다시 공개로 둠 (다음 시험의 화면에서 보이게)
  expect((await relayCall("PUT", `/api/assets/${st.asset}/intro`, h, { intro, isPublic: true })).status).toBe(200);
});

test("E2E-05 TC-CON-01 접촉 요청과 승인, 연락 방법 (열쇠쌍을 만들고 사본을 내려받음)", async () => {
  // 5-1 열람자 창: SCR-01 목록 → 자산 줄 → SCR-02에 접촉 요청 버튼 (찾는 법은 bySerial 머리말)
  await open(viewer, "/", "viewer-1");
  await bySerial(viewer, false);
  await viewer.locator(`[data-testid="asset-row"][data-asset="${st.asset}"]`).click();
  await expect(viewer).toHaveURL(new RegExp(`/asset/${st.asset}`));
  await expect(viewer.getByTestId("contact-request-button")).toBeVisible();
  await expect(viewer.getByTestId("nav-viewer-requests")).toBeVisible(); // 열람자 메뉴
  await expect(viewer.getByTestId("nav-holder-requests")).toHaveCount(0);
  // 5-2 메모를 적고 "원본을 전달함으로 받기"를 골라 보냄: 열쇠 사본을 내려받아야 보낼 수 있음
  await viewer.getByTestId("contact-request-memo").fill(`모의 증권사 갑 실사팀입니다 ${RUN}`);
  await viewer.getByTestId("contact-request-handoff").check();
  await expect(viewer.getByTestId("contact-key-backup")).toBeVisible();
  await expect(viewer.getByTestId("contact-request-button")).toBeDisabled();
  const kb = await downloadBytes(viewer, () => viewer.getByTestId("contact-key-backup").click());
  st.keyBackup = kb.bytes; st.keyBackupName = kb.name;
  expect(kb.name).toBe(`ppr-enc-key-${(await keyAddress("viewer-1")).slice(0, 4)}.key`);
  await expect(viewer.getByTestId("contact-key-backed-up")).toBeVisible();
  await viewer.getByTestId("contact-request-button").click();
  await expect(viewer.getByTestId("contact-request-sent")).toContainText("요청을 보냈습니다");
  await common(viewer);
  // SCR-08: 대기
  await viewer.getByTestId("nav-viewer-requests").click();
  const vrow = viewer.locator(`[data-testid="request-row"][data-asset="${st.asset}"]`).first();
  await expect(vrow).toHaveAttribute("data-status", "pending");
  st.reqId = Number(await vrow.getAttribute("data-request-id"));
  await common(viewer);
  // 같은 자산에 또 요청: 서버가 거부 (TC-CON-02의 셋째), 화면은 "요청을 보냈습니다"
  const v1 = await relayToken("viewer-1");
  expect((await relayCall("POST", "/api/contact-requests", v1, { asset: st.asset, memo: "또" })).json.code).toBe("DUPLICATE_PENDING");
  await open(viewer, `/asset/${st.asset}`, "viewer-1");
  await viewer.getByTestId("contact-request-button").click();
  await expect(viewer.getByTestId("contact-request-sent")).toBeVisible();
  // 5-3 보유자 창: SCR-06에 대기로, 요청한 지갑과 메모가 같음
  await open(holder, "/holder/requests", "holder-1");
  const hrow = holder.locator(`[data-testid="request-row"][data-request-id="${st.reqId}"]`);
  await expect(hrow).toHaveAttribute("data-status", "pending");
  await expect(hrow).toHaveAttribute("data-requester", await keyAddress("viewer-1"));
  await expect(hrow.getByTestId("request-memo")).toHaveText(`모의 증권사 갑 실사팀입니다 ${RUN}`);
  await common(holder);
  // 그 자산의 보유자가 아닌 지갑으로 승인: 서버가 거부 (TC-CON-02)
  const h2 = await relayToken("holder-2");
  expect((await relayCall("POST", `/api/contact-requests/${st.reqId}/decision`, h2, { approve: true, contact: "가로채기" })).json.code).toBe("NOT_HOLDER");
  // 5-4 연락 방법을 적고 승인 (승인하면 연락 방법이 보인다는 안내 뒤 확인)
  await hrow.getByTestId("request-contact-input").fill(`모의 선사 A 자금팀, 02-000-0000 ${RUN}`);
  await hrow.getByTestId("request-approve").click();
  await expect(hrow).toContainText("승인하면 적은 연락 방법이 이 지갑의 주인에게 보입니다");
  await hrow.getByTestId("request-approve-confirm").click();
  await expect(holder.locator(`[data-testid="request-row"][data-request-id="${st.reqId}"]`)).toHaveAttribute("data-status", "approved");
  await expect(holder.locator(`[data-testid="request-row"][data-request-id="${st.reqId}"]`).getByTestId("request-handoff-state")).toHaveAttribute("data-state", "none");
  await shot(holder, "scr06-approved");
  // 이미 승인된 요청을 다시 바꾸려 함: 서버가 거부 (TC-CON-02)
  const h1 = await relayToken("holder-1");
  expect((await relayCall("POST", `/api/contact-requests/${st.reqId}/decision`, h1, { approve: false })).json.code).toBe("ALREADY_DECIDED");
  // 5-5 열람자 창: 승인됨과 연락 방법이 글자 그대로
  await open(viewer, "/viewer/requests", "viewer-1");
  const vrow2 = viewer.locator(`[data-testid="request-row"][data-request-id="${st.reqId}"]`);
  await expect(vrow2).toHaveAttribute("data-status", "approved");
  await expect(vrow2.getByTestId("request-contact")).toHaveText(`모의 선사 A 자금팀, 02-000-0000 ${RUN}`);
  await common(viewer);
  // 5-6 요청을 보내지 않은 셋째 지갑(viewer-2): 그 요청과 연락 방법이 응답에 없음
  const v2 = await relayToken("viewer-2");
  const third = await relayCall("GET", "/api/contact-requests?role=viewer", v2);
  expect(JSON.stringify(third.json).includes(String(`모의 선사 A 자금팀`))).toBe(false);
  expect((third.json.requests as { id: number }[]).some((r) => r.id === st.reqId)).toBe(false);
  expect((await relayCall("GET", "/api/contact-requests?role=holder", v2)).json.requests).toEqual([]);
});

test("W7-3 TC-ENC-05 전달함: 보유자가 잠가 올리고 열람자가 받아 풀어 대조하면 일치. 서버에는 잠긴 파일만", async () => {
  // 보유자: 묶음 합치기(SCR-05)로 세 묶음을 하나로
  await open(holder, "/holder/upload", "holder-1");
  await holder.getByTestId("upload-asset-select").selectOption(st.asset!);
  const merged = await downloadBytes(holder, () => holder.getByTestId("bundle-merge-input").setInputFiles([
    { name: "a.zip", mimeType: "application/zip", buffer: st.bundleA! },
    { name: "b.zip", mimeType: "application/zip", buffer: st.bundleB! },
    { name: "a2.zip", mimeType: "application/zip", buffer: st.bundleA2! },
  ]));
  st.merged = merged.bytes;
  expect(parseBundle(new Uint8Array(st.merged)).manifest.entries).toHaveLength(3);
  // SCR-06 전달함에 올리기: 서명 확인 → 파일 → 되돌릴 수 없다는 안내 → 올림
  await open(holder, "/holder/requests", "holder-1");
  const hrow = holder.locator(`[data-testid="request-row"][data-request-id="${st.reqId}"]`);
  await hrow.getByTestId("request-handoff-start").click();
  await hrow.getByTestId("request-handoff-file").setInputFiles({ name: merged.name, mimeType: "application/zip", buffer: st.merged });
  await expect(hrow).toContainText("올리면 이 지갑의 주인은 원본을 내려받아 보관할 수 있고, 되돌릴 수 없습니다");
  await hrow.getByTestId("request-handoff-confirm").click();
  await expect(holder.locator(`[data-testid="request-row"][data-request-id="${st.reqId}"]`).getByTestId("request-handoff-state")).toHaveAttribute("data-state", "uploaded", { timeout: 60_000 });
  await common(holder);
  // 서버의 저장소(데이터베이스, 전달함, 요청 기록) 어디에도 표시 문구와 파일 이름이 없음
  const dataDir = process.env.E2E_RELAY_DATA;
  if (dataDir) {
    const all = (d: string): string[] => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? all(join(d, n)) : [join(d, n)]));
    const needles = [MARK, FILE_A.name, FILE_B.name, FILE_A2.name].map((s) => Buffer.from(s, "utf8"));
    for (const f of all(dataDir)) for (const n of needles) expect(readFileSync(f).includes(n), `${f}에 ${n.toString()}`).toBe(false);
  }
  // 셋째 지갑과 거절·승인 전 요청자는 받을 수 없음 (TC-ENC-07의 첫째)
  const v2 = await relayToken("viewer-2");
  expect((await relayCall("GET", `/api/handoffs/${st.reqId}`, v2)).json.code).toBe("NOT_ALLOWED");
  // 열람자: SCR-08 전달함에서 받기 → 풀고 → 대조
  await open(viewer, "/viewer/requests", "viewer-1");
  const vrow = viewer.locator(`[data-testid="request-row"][data-request-id="${st.reqId}"]`);
  await expect(vrow.getByTestId("request-handoff-state")).toHaveAttribute("data-state", "uploaded");
  await vrow.getByTestId("request-handoff-receive").click();
  await expect(viewer.getByTestId("request-received")).toBeVisible({ timeout: 60_000 });
  await expect(viewer.getByTestId("request-received")).toContainText("서버의 전달함은 비웠습니다");
  await expect(viewer.getByTestId("bundle-result")).toBeVisible({ timeout: 60_000 });
  const total = (v: string) => viewer.locator(`[data-testid="bundle-total"][data-result="${v}"]`);
  await expect(total("일치")).toHaveAttribute("data-count", "3");
  await expect(total("원본 없음")).toHaveAttribute("data-count", "1");
  await expect(total("불일치")).toHaveAttribute("data-count", "0");
  await expect(viewer.getByTestId("match-disclaimer")).toBeVisible();
  // 받은 묶음의 원본이 보유자의 것과 바이트 단위로 같음
  const got = await downloadBytes(viewer, () => viewer.getByTestId("request-bundle-download").click());
  expect(Buffer.compare(got.bytes, st.merged)).toBe(0);
  const pb = parseBundle(new Uint8Array(got.bytes));
  const ea = pb.manifest.entries.find((e) => e.fileName === FILE_A.name)!;
  expect(Buffer.compare(Buffer.from(pb.files.get(ea.nonce)!), FILE_A.buffer)).toBe(0);
  await expect(vrow.getByTestId("request-handoff-state")).toHaveAttribute("data-state", "received");
  await common(viewer);
  await shot(viewer, "scr08-received");
  // 받은 뒤 다시 받으려 하면 전달함이 비어 있음 (TC-ENC-06의 앞부분)
  const v1 = await relayToken("viewer-1");
  expect((await relayCall("GET", `/api/handoffs/${st.reqId}`, v1)).json.code).toBe("EMPTY");
});

test("W7-3 열쇠가 없는 브라우저: 사본을 들여와야 받을 수 있음", async ({ browser }) => {
  // 보유자가 다시 올림 (앞의 것을 바꿈)
  await open(holder, "/holder/requests", "holder-1");
  const hrow = holder.locator(`[data-testid="request-row"][data-request-id="${st.reqId}"]`);
  await hrow.getByTestId("request-handoff-start").click();
  await hrow.getByTestId("request-handoff-file").setInputFiles({ name: "merged.zip", mimeType: "application/zip", buffer: st.merged! });
  await hrow.getByTestId("request-handoff-confirm").click();
  await expect(holder.locator(`[data-testid="request-row"][data-request-id="${st.reqId}"]`).getByTestId("request-handoff-state")).toHaveAttribute("data-state", "uploaded", { timeout: 60_000 });
  // 새 브라우저(저장 자료 없음)의 열람자
  const [ctx, page] = await newPage(browser);
  await open(page, "/viewer/requests", "viewer-1");
  const row = page.locator(`[data-testid="request-row"][data-request-id="${st.reqId}"]`);
  await row.getByTestId("request-handoff-receive").click();
  await expect(row).toContainText("이 브라우저에 열쇠가 없습니다. 열쇠 사본을 들여오세요");
  await row.getByTestId("request-key-import").setInputFiles({ name: st.keyBackupName!, mimeType: "application/octet-stream", buffer: st.keyBackup! });
  await row.getByTestId("request-handoff-receive").click();
  await expect(page.getByTestId("request-received")).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('[data-testid="bundle-total"][data-result="일치"]')).toHaveAttribute("data-count", "3", { timeout: 60_000 });
  await ctx.close();
});

test("TC-ENC-07 바꿔치기한 공개키: 보유자 쪽에서 서명이 맞지 않아 올리기가 막힘", async () => {
  // 셋째 지갑(viewer-2)이 요청하되, 서버가 공개키를 다른 것으로 바꿔치기한 것처럼 만듦: 서명은 원래 열쇠에, 공개키는 다른 열쇠
  const gen = () => crypto.subtle.generateKey({ name: "RSA-OAEP", hash: "SHA-256", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ["encrypt", "decrypt"]);
  const real = new Uint8Array(await crypto.subtle.exportKey("spki", (await gen()).publicKey));
  const swapped = new Uint8Array(await crypto.subtle.exportKey("spki", (await gen()).publicKey));
  const v2 = await relayToken("viewer-2");
  const sig = await signWith("viewer-2", encKeyMessage(real));
  const r = await relayCall("POST", "/api/contact-requests", v2, { asset: st.asset, memo: "바꿔치기 시험", encPubkey: Buffer.from(swapped).toString("base64"), encPubkeySig: sig });
  expect(r.status).toBe(200);
  const id = r.json.id as number;
  const h1 = await relayToken("holder-1");
  expect((await relayCall("POST", `/api/contact-requests/${id}/decision`, h1, { approve: true, contact: "시험" })).status).toBe(200);
  await open(holder, "/holder/requests", "holder-1");
  const row = holder.locator(`[data-testid="request-row"][data-request-id="${id}"]`);
  await row.getByTestId("request-handoff-start").click();
  await expect(row.getByTestId("request-handoff-error")).toHaveText(/요청에 든 열쇠의 서명이 맞지 않아 올릴 수 없습니다/);
  await expect(row.getByTestId("request-handoff-file")).toHaveCount(0);
});

test("TC-CON-02 거절: 열람자에게는 \"거절됨\"만 보임. 승인 전·거절된 요청자는 전달함을 받지 못함", async () => {
  await open(viewer, `/asset/${st.asset2}`, "viewer-2");
  await viewer.getByTestId("contact-request-memo").fill("모의 증권사 을");
  await viewer.getByTestId("contact-request-button").click();
  await expect(viewer.getByTestId("contact-request-sent")).toBeVisible();
  await open(viewer, "/viewer/requests", "viewer-2");
  const vrow = viewer.locator(`[data-testid="request-row"][data-asset="${st.asset2}"]`).first();
  await expect(vrow).toHaveAttribute("data-status", "pending");
  st.rejectId = Number(await vrow.getAttribute("data-request-id"));
  const v2 = await relayToken("viewer-2");
  expect((await relayCall("GET", `/api/handoffs/${st.rejectId}`, v2)).status).toBeGreaterThanOrEqual(400); // 승인 전
  await open(holder, "/holder/requests", "holder-1");
  const hrow = holder.locator(`[data-testid="request-row"][data-request-id="${st.rejectId}"]`);
  await hrow.getByTestId("request-reject").click();
  await expect(holder.locator(`[data-testid="request-row"][data-request-id="${st.rejectId}"]`)).toHaveAttribute("data-status", "rejected");
  await open(viewer, "/viewer/requests", "viewer-2");
  const vrow2 = viewer.locator(`[data-testid="request-row"][data-request-id="${st.rejectId}"]`);
  await expect(vrow2).toHaveAttribute("data-status", "rejected");
  await expect(vrow2.getByTestId("request-status")).toHaveText(/거절됨/);
  await expect(vrow2.getByTestId("request-contact")).toHaveCount(0);
  const api = await relayCall("GET", "/api/contact-requests?role=viewer", v2);
  const rej = (api.json.requests as Record<string, unknown>[]).find((x) => x.id === st.rejectId)!;
  expect(rej.status).toBe("rejected");
  expect(rej.contact).toBeNull();
  expect((await relayCall("GET", `/api/handoffs/${st.rejectId}`, v2)).status).toBeGreaterThanOrEqual(400); // 거절된 요청자
  await common(viewer);
});

test("W9-1 TC-AST-03 화면: 약속을 바꾸면 주기 띠에 바꾸기 전과 바꾼 뒤의 주기가 둘 다 보이고 새 판은 0번부터", async () => {
  await open(holder, "/holder/assets", "holder-1");
  await holder.locator(`[data-testid="my-asset-row"][data-asset="${st.asset}"]`).getByTestId("commit-change-button").click();
  await expect(holder.getByTestId("commit-change-panel")).toContainText("지금부터 적용되고 바꾸기 전에 올린 기록은 바꾸기 전의 약속으로 셉니다");
  await holder.getByTestId("commit-change-period").first().fill("10");
  await holder.getByTestId("commit-change-submit").click();
  await expect(holder.getByTestId("tx-progress")).toHaveAttribute("data-step", "confirmed", { timeout: 120_000 });
  await expect(holder.getByTestId("commit-change-done")).toBeVisible();
  await common(holder);
  const t = await waitChainTime(0);
  await waitChainTime(t + 12); // 새 판의 0번 주기(10초)가 끝날 때까지
  await open(viewer, `/asset/${st.asset}`);
  const strip = viewer.locator('[data-testid="period-strip"][data-item="1"]');
  await expect(strip.getByTestId("strip-version")).toHaveCount(2);
  await expect(strip.locator('[data-testid="strip-version"][data-version="0"]')).toContainText("5초");
  await expect(strip.locator('[data-testid="strip-version"][data-version="1"]')).toContainText("10초");
  await expect(strip.locator('[data-testid="period-cell"][data-version="1"][data-period="0"]')).toHaveCount(1);
  // 앞의 기록은 바꾸기 전의 판에 그대로
  await expect(strip.locator('[data-testid="period-cell"][data-version="0"][data-status="기록됨"]')).toHaveCount(3);
  await expect(viewer.getByTestId("commitment-history")).toBeVisible();
  await common(viewer);
  await shot(viewer, "scr02-commitment");
});

test("W6-7 화면에서 등록한 보유자가 기록을 올림: SCR-07 등록 → SCR-04 자산 → SCR-05 기록 → SCR-02 기록 수, 끝에 해지", async () => {
  // 새 보유자의 열쇠는 keys/가 아니라 시험 실행 폴더(apps/web/e2e/out/, 저장소에 올리지 않음)에 이 시험이 새로 만든다. keys/는 건드리지 않음
  const dir = join(import.meta.dirname, "out", "w6-7");
  mkdirSync(dir, { recursive: true });
  const gen = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]) as CryptoKeyPair;
  const seed = new Uint8Array(await crypto.subtle.exportKey("pkcs8", gen.privateKey)).slice(-32);
  const pub = new Uint8Array(await crypto.subtle.exportKey("raw", gen.publicKey));
  const keyFile = join(dir, `holder-w67-${RUN}.json`);
  writeFileSync(keyFile, JSON.stringify([...seed, ...pub]));
  const addr = await getAddressFromPublicKey((await createKeyPairFromBytes(Uint8Array.from([...seed, ...pub]))).publicKey);
  const name = `모의 선사 W ${RUN}`;
  /** 이 시험이 만든 열쇠 파일로 시험용 지갑 연결 (helpers.connect는 keys/의 이름만 받음) */
  const connectNew = async (page: Page, path: string) => {
    await page.goto(path);
    await page.getByTestId("wallet-connect").click();
    await page.getByTestId("test-wallet-key-file").setInputFiles(keyFile);
    await expect(page.getByTestId("wallet-status")).toHaveAttribute("data-address", addr);
    await expect(page.getByTestId("wallet-role")).not.toHaveText(/확인 중/);
  };
  // 1) SCR-07: 관리 열쇠(admin)로 새 보유자를 등록 (CH-01 + CH-07 한 거래)
  await open(holder, "/admin/holders", "admin");
  await holder.getByTestId("holder-pubkey-input").fill(addr);
  await holder.getByTestId("holder-name-input").fill(name);
  await holder.getByTestId("holder-register").click();
  await expect(holder.getByTestId("holder-registered")).toContainText(name, { timeout: 120_000 });
  await expect(holder.locator(`[data-testid="holder-row"][data-pubkey="${addr}"]`)).toHaveAttribute("data-status", "registered", { timeout: 60_000 });
  await common(holder);
  // 2) SCR-04: 그 보유자의 지갑으로 자산 등록 (주기 5초)
  await connectNew(holder, "/holder/assets");
  await holder.getByTestId("asset-id-input").fill(`E2E-W67-${RUN}`);
  await holder.getByTestId("commit-period-input").first().fill("5");
  await holder.getByTestId("asset-register").click();
  await expect(holder.getByTestId("asset-registered")).toBeVisible({ timeout: 120_000 });
  const asset = (await holder.getByTestId("asset-registered-address").getAttribute("data-full"))!;
  // 3) SCR-05: 끝난 주기가 생긴 뒤 기록 하나
  const t0 = await waitChainTime(0);
  await waitChainTime(t0 + 7);
  await connectNew(holder, "/holder/upload");
  const file = { name: `e2e-w67-${RUN}.csv`, mimeType: "text/csv", buffer: csv("W6-7") };
  const r = await upload(holder, asset, file);
  await common(holder);
  // 4) SCR-02: 가동 기록 수 1, 기록 이력에 그 기록 (서버의 임시 저장 10초)
  await expect.poll(async () => {
    await open(viewer, `/asset/${asset}`);
    const card = viewer.locator('[data-testid="summary-card"][data-item="1"]');
    await expect(card).toBeVisible();
    return Number((await card.getByTestId("summary-count").innerText()).trim());
  }, { timeout: 60_000, intervals: [3000] }).toBe(1);
  await expect(viewer.locator(`[data-testid="history-row"] a[href="/record/${r.record}"]`).first()).toBeVisible();
  await common(viewer);
  // 5) SCR-07: 해지 (서명자 목록 약 24명 한도 D-35 때문에 시험이 만든 보유자는 끝에 해지)
  await open(holder, "/admin/holders", "admin");
  await holder.getByTestId("revoke-target-select").selectOption(addr);
  await holder.getByTestId("revoke-reason-select").selectOption("1");
  await holder.getByTestId("holder-revoke").click();
  await expect(holder.locator(`[data-testid="holder-row"][data-pubkey="${addr}"]`)).toHaveAttribute("data-status", "revoked", { timeout: 120_000 });
  await common(holder);
  // 6) 해지된 보유자의 SCR-05: 올릴 수 없다는 문구 (서명자 목록에 없음. 6번 탭 TC-ISS-03의 화면 부분)
  await connectNew(holder, "/holder/upload");
  await expect(holder.getByTestId("upload-not-registered")).toBeVisible();
  // 해지 전에 올린 기록은 그대로 보임 (TC-ISS-03)
  await open(viewer, `/record/${r.record}`);
  await expect(viewer.getByTestId("record-address")).toHaveAttribute("data-full", r.record);
  await common(viewer);
});

test("TC-CON-01 끝·TC-ENC-06 화면: 7일 뒤 연락 방법은 지워지고 상태는 승인됨, 받지 않은 전달함은 기한 지남", async () => {
  const restart = process.env.E2E_RELAY_RESTART;
  // 건너뛰지 않음: 서버 시각을 옮길 명령이 없으면 이 확인을 할 수 없으므로 실패로 알림 (CLAUDE.md 4절)
  expect(restart, "E2E_RELAY_RESTART(서버를 PPR_TEST_NOW_OFFSET_SEC=605000으로 다시 띄우는 명령)가 없어 7일 뒤를 확인할 수 없음").toBeTruthy();
  // 받지 않은 전달함을 하나 만듦
  await open(holder, "/holder/requests", "holder-1");
  const hrow = holder.locator(`[data-testid="request-row"][data-request-id="${st.reqId}"]`);
  await hrow.getByTestId("request-handoff-start").click();
  await hrow.getByTestId("request-handoff-file").setInputFiles({ name: "merged.zip", mimeType: "application/zip", buffer: st.merged! });
  await hrow.getByTestId("request-handoff-confirm").click();
  await expect(holder.locator(`[data-testid="request-row"][data-request-id="${st.reqId}"]`).getByTestId("request-handoff-state")).toHaveAttribute("data-state", "uploaded", { timeout: 60_000 });
  // 서버의 시각을 7일 뒤로 옮겨 다시 켬 (켤 때 지우는 일이 한 번 돎, 7-1번 탭 14.2절)
  execSync(restart!, { stdio: "inherit" });
  // 화면은 표가 틀렸다는 답을 받으면 다시 본인 확인을 하고 부름
  await open(viewer, "/viewer/requests", "viewer-1");
  const vrow = viewer.locator(`[data-testid="request-row"][data-request-id="${st.reqId}"]`);
  await expect(vrow).toHaveAttribute("data-status", "approved");
  await expect(vrow.getByTestId("request-contact-deleted")).toHaveText("연락 방법은 승인 뒤 7일이 지나 지워졌습니다");
  await expect(vrow.getByTestId("request-contact")).toHaveCount(0);
  await expect(vrow.getByTestId("request-handoff-state")).toHaveAttribute("data-state", "expired");
  await expect(vrow.getByTestId("request-handoff-state")).toContainText("기한 지남");
  await common(viewer);
  await shot(viewer, "scr08-after-7days");
});
