import { test } from '@playwright/test';
import type { Page } from '@playwright/test';

/**
 * Keeps a picture of the page with the test's own results, for a person to look at. It is compared
 * with nothing, so it can fail no test; `shot` is the one that compares.
 */
export async function picture(page: Page, name: string): Promise<void> {
  await page.screenshot({
    path: test.info().outputPath(`${name}.png`),
    animations: 'disabled',
  });
}
