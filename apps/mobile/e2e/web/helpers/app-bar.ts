import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';

import { SELECTORS } from '../../selectors.ts';

/**
 * Closes the announcement bar when it shows, so a journey that expects an inline nudge or the
 * get-app card sees it: the bar holds both while it shows. Returns at once when there is no bar.
 */
export async function closeAppBar(page: Page): Promise<void> {
  const close = page.getByTestId(SELECTORS.appbar.close);
  if (!(await close.isVisible())) {
    return;
  }
  await close.click();
  await expect(close).toHaveCount(0);
}
