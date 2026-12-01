// 권장 화면 브라우저 시험의 공통 도구.
// - 시험용 지갑(7-3번 탭 T-02): 위쪽의 "지갑 연결"에서 keys/<이름>.json을 고름. 열쇠는 그 탭의 메모리에만 있어 주소를 새로 열 때마다 다시 연결한다.
// - 서버에 직접 묻는 확인(셋째 지갑의 API-07 등)은 같은 본인 확인(7-1번 탭 8.2절)을 Node에서 거쳐 부른다.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Download, type Locator, type Page } from "@playwright/test";
import { createKeyPairFromBytes, getAddressFromPublicKey, signBytes } from "@solana/kit";
import { FORBIDDEN_WORDS } from "../lib/messages";

export const ROOT = join(import.meta.dirname, "..", "..", "..");
export const KEYS = process.env.E2E_KEYS_DIR ?? join(ROOT, "keys");
/** 중계 서버에 직접 (화면을 거치지 않는 확인용) */
export const RELAY = (process.env.E2E_RELAY_URL ?? "http://127.0.0.1:8790").replace(/\/$/, "");

/** 4번 탭 3.3절의 쓰지 않는 말 (점검 보고서 B-13). 화면 코드와 같은 목록 한곳(apps/web/lib/messages.ts)에서 가져옴 */
const FORBIDDEN: readonly string[] = FORBIDDEN_WORDS;

export async function keyAddress(name: string): Promise<string> {
  const kp = await createKeyPairFromBytes(Uint8Array.from(JSON.parse(readFileSync(join(KEYS, `${name}.json`), "utf8"))));
  return getAddressFromPublicKey(kp.publicKey);
}

/** 누름과 파일 고르기를 어떻게 하나. 기본은 Playwright 그대로. 시연 영상의 사람 속도 모드는 human.ts의 ACT(마우스를 옮겨 누름)를 넘김 */
export type Acts = { click: (l: Locator) => Promise<void>; file: (l: Locator, path: string) => Promise<void> };
const PLAIN: Acts = { click: (l) => l.click(), file: (l, p) => l.setInputFiles(p) };

/** 시험용 지갑으로 연결하고 역할을 읽을 때까지 기다림 */
export async function connect(page: Page, name: string, act: Acts = PLAIN) {
  await act.click(page.getByTestId("wallet-connect"));
  await act.file(page.getByTestId("test-wallet-key-file"), join(KEYS, `${name}.json`));
  await expect(page.getByTestId("wallet-status")).toHaveAttribute("data-address", await keyAddress(name));
  await expect(page.getByTestId("wallet-role")).not.toHaveText(/확인 중/);
}

/** 주소를 새로 열고(지갑이 사라짐) 필요하면 다시 연결 */
export async function open(page: Page, path: string, wallet?: string, act: Acts = PLAIN) {
  await page.goto(path);
  if (wallet) await connect(page, wallet, act);
}

/** 모든 화면에서 함께 보는 것 (7-3번 탭 3절 끝): 모의 띠, 쓰지 않는 말이 없음 */
export async function common(page: Page) {
  await expect(page.getByTestId("mock-banner")).toBeVisible();
  await expect(page.getByTestId("mock-banner")).toHaveText(/개발망에서 모의 자료로 동작 중/);
  const text = await page.locator("body").innerText();
  for (const w of FORBIDDEN) expect(text.includes(w), `화면에 쓰지 않는 말 "${w}"`).toBe(false);
}

export async function downloadBytes(page: Page, click: () => Promise<void>): Promise<{ bytes: Buffer; name: string; dl: Download }> {
  const [dl] = await Promise.all([page.waitForEvent("download"), click()]);
  const p = await dl.path();
  return { bytes: readFileSync(p!), name: dl.suggestedFilename(), dl };
}

/** 서버의 본인 확인 (7-1번 탭 8.2절): 서명할 글을 받아 열쇠로 서명하고 표를 받음 (서명은 base64) */
export async function relayToken(name: string): Promise<string> {
  const kp = await createKeyPairFromBytes(Uint8Array.from(JSON.parse(readFileSync(join(KEYS, `${name}.json`), "utf8"))));
  const wallet = await getAddressFromPublicKey(kp.publicKey);
  const ch = await (await fetch(`${RELAY}/api/auth/challenge`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ wallet }) })).json();
  const sig = await signBytes(kp.privateKey, new TextEncoder().encode(ch.message));
  const v = await (await fetch(`${RELAY}/api/auth/verify`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ wallet, signature: Buffer.from(sig).toString("base64") }),
  })).json();
  if (!v.token) throw new Error(`본인 확인 실패: ${JSON.stringify(v)}`);
  return v.token;
}

export async function relayCall(method: string, path: string, token?: string, body?: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
  const res = await fetch(`${RELAY}${path}`, {
    method,
    headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : {} };
}

/** 열쇠로 글에 서명 (base64) */
export async function signWith(name: string, msg: Uint8Array): Promise<string> {
  const kp = await createKeyPairFromBytes(Uint8Array.from(JSON.parse(readFileSync(join(KEYS, `${name}.json`), "utf8"))));
  return Buffer.from(await signBytes(kp.privateKey, msg)).toString("base64");
}

/** 체인 시계가 t를 넘을 때까지 기다림 */
export async function waitChainTime(t: number) {
  const rpc = process.env.E2E_RPC_URL ?? "http://127.0.0.1:8899";
  for (let i = 0; i < 240; i++) {
    const slot = (await (await fetch(rpc, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getSlot", params: [{ commitment: "confirmed" }] }) })).json()).result;
    const bt = (await (await fetch(rpc, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getBlockTime", params: [slot] }) })).json()).result;
    if (typeof bt === "number" && bt > t) return bt;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`체인 시계가 ${t}를 넘지 않음`);
}
