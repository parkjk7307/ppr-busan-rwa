/**
 * 연 화면마다 함께 보는 것(7-3번 3절 "모든 단계에서 함께 보는 것").
 * - 아래쪽 모의 띠가 보인다(4번 탭 3.6절).
 * - 본문 글자(innerText)에 쓰지 않는 말(4번 탭 3.3절 + CLAUDE.md)이 글자 일부로도 없다. TC-N-06의 글자 부분만 대신한다.
 */
import { expect, type Page } from '@playwright/test';
import { FORBIDDEN_WORDS } from '../../lib/copy-rules';

export async function assertCommonScreen(page: Page): Promise<void> {
  await expect(page.getByTestId('mock-banner')).toBeVisible();
  const text = await page.locator('body').innerText();
  const hits = FORBIDDEN_WORDS.filter((w) => text.includes(w));
  expect(hits, '화면 글자에 쓰지 않는 말이 있음').toEqual([]);
}
