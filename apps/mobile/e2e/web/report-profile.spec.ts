/// <reference lib="dom" />
import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { SELECTORS } from '../selectors.ts';
import { expectNoA11yViolations } from './helpers/a11y.ts';
import { signUpThroughApi } from './helpers/accounts.ts';
import { t } from './helpers/catalog.ts';
import { clientAddress, newRunId } from './helpers/run-id.ts';

// A member reports the profile of somebody else from its menu. The page itself names no report, and
// neither a visitor nor the person of the profile is offered one.

const { profile, safety } = SELECTORS;
const SOMEBODY = 'seed_user_02';
const REPORT = t('common:ui.message.report');

function seen(page: Page, testId: string): Locator {
  return page.getByTestId(testId).filter({ visible: true });
}

/** Opens the three-dot menu of a profile, which a phone has in its bar. */
async function openMenu(page: Page, path: string): Promise<Locator> {
  await page.goto(path);
  await seen(page, profile.more).or(seen(page, profile.moreBar)).click();
  const items = page.getByRole('menuitem').filter({ visible: true });
  await expect(items.first()).toBeVisible();
  return items;
}

test("another person's profile is reported from its menu", async ({ browser, contextOptions }) => {
  const runId = newRunId();
  const address = clientAddress(runId);
  const handle = `rep${runId}`;
  const context = await browser.newContext({
    ...contextOptions,
    extraHTTPHeaders: { 'x-real-ip': address },
  });
  try {
    const page = await context.newPage();
    await test.step('a visitor is offered to share it alone', async () => {
      await expect(await openMenu(page, `/u/${SOMEBODY}`)).toHaveText([
        t('common:device.share.share'),
      ]);
    });

    await signUpThroughApi(context, { email: `e2e_report_${runId}@example.test`, handle, address });
    const items = await openMenu(page, `/u/${SOMEBODY}`);
    await expect(items).toHaveText([
      t('common:device.share.share'),
      REPORT,
      t('common:block', { handle: SOMEBODY }),
    ]);
    await expect(
      seen(page, profile.content).getByText(REPORT, { exact: true }),
      'nothing on the page names a report',
    ).toHaveCount(0);
    await expectNoA11yViolations(page);

    await items.filter({ hasText: REPORT }).click();
    const sheet = page.getByTestId(safety.reportSheet);
    await expect(sheet.getByRole('heading', { name: t('safety:report.title.user') })).toBeVisible();
    await expect(sheet.getByRole('radio')).toHaveCount(12);
    await expectNoA11yViolations(page);
    await sheet.getByRole('radio', { name: t('safety:reason.impersonation') }).click();
    await sheet.getByRole('button', { name: t('safety:report.send') }).click();
    await expect(sheet.getByText(t('safety:report.sentTitle'))).toBeVisible();
    await expectNoA11yViolations(page);

    await test.step('their own profile has no report in its menu', async () => {
      await expect(await openMenu(page, `/u/${handle}`)).toHaveText([
        t('common:device.share.share'),
      ]);
    });
  } finally {
    await context.close();
  }
});
