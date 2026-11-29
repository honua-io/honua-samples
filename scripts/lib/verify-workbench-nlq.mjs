import assert from 'node:assert/strict';
import { expect } from '@playwright/test';

const PARTIAL_QUESTION = 'which parcels zoned residential are within 300 feet of a stream';

export async function verifyWorkbenchPartialQuestion(page) {
  const before = await page.locator('#nShown').textContent();
  await page.locator('#nlqIn').fill(PARTIAL_QUESTION);
  await page.locator('#nlqForm').evaluate((form) => form.requestSubmit());
  const notice = page.locator('#nlqMiss');
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('within 300 feet of a stream');
  await expect(notice).toContainText('zone group is Residential');
  await expect(notice).toContainText('This preview understands');
  await expect(page.locator('#nlqOut')).toBeHidden();
  assert.equal(await page.locator('#nShown').textContent(), before, 'Partial question must not change the displayed result');
  return { question: PARTIAL_QUESTION, ignored: 'within 300 feet of a stream', unchangedCount: before };
}
