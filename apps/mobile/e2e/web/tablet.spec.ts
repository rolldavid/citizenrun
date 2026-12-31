/// <reference lib="dom" />
import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { SELECTORS } from '../selectors.ts';
import { expectNoA11yViolations } from './helpers/a11y.ts';
import { signUpThroughApi } from './helpers/accounts.ts';
import { t } from './helpers/catalog.ts';
import { clientAddress, newRunId } from './helpers/run-id.ts';
import { readSeedFacts } from './helpers/seed-facts.ts';

// A tablet held upright, between the widths of the other projects: each of the main pages stands whole
// in it with the way to the others, and a member gets from Explore to an office, follows it and finds it.

const { campaigns, explore, office } = SELECTORS;
const TABLET = { width: 820, height: 1180 } as const;
/** A phone, a tablet and a desk: the first view of a page has a frame of its own at each. */
const FIRST_VIEW_WIDTHS = [360, TABLET.width, 1440] as const;
const PLACES = ['explore', 'campaigns', 'chats', 'activity', 'profile'] as const;

function seen(page: Page, testId: string): Locator {
  return page.getByTestId(testId).filter({ visible: true });
}

/** Nothing reaches past the side of the window, and nobody has to push a page sideways. */
async function expectWhole(page: Page): Promise<void> {
  const { inner, outer } = await page.evaluate(() => ({
    inner: document.documentElement.scrollWidth,
    outer: document.documentElement.clientWidth,
  }));
  expect(inner, `${new URL(page.url()).pathname} is as wide as the window`).toBe(outer);
}

test('a tablet has every main page whole, and the way between them', async ({ browser }) => {
  test.setTimeout(120_000);
  const runId = newRunId();
  const address = clientAddress(runId);
  const handle = `tab${runId}`;
  const context = await browser.newContext({
    viewport: TABLET,
    hasTouch: true,
    extraHTTPHeaders: { 'x-real-ip': address },
  });
  await signUpThroughApi(context, { email: `e2e_tablet_${runId}@example.test`, handle, address });
  const page = context.pages()[0] ?? (await context.newPage());
  const { officeWithDeadline: slug, unclaimedPerson } = readSeedFacts();
  const menu = page
    .getByRole('navigation', { name: t('common:ui.nav.main') })
    .filter({ visible: true });

  await test.step('each place of the menu', async () => {
    await page.goto('/explore');
    await expect(seen(page, explore.topicsOpen)).toBeVisible();
    for (const place of PLACES) {
      const link = menu.getByRole('link', { name: t(`common:ui.nav.${place}`), exact: false });
      await link.click();
      await expect(link).toHaveAttribute('aria-current', 'page');
      await expect(page.getByRole('main').filter({ visible: true })).toBeVisible();
      await expectWhole(page);
      await expectNoA11yViolations(page);
    }
  });

  await test.step('an office, followed, stands in Campaigns', async () => {
    await page.goto(`/office/${slug}`);
    const title = await page.getByRole('heading', { level: 1 }).innerText();
    const follow = seen(page, office.followButton);
    await expect(follow).toBeInViewport({ ratio: 1 });
    await expect(seen(page, office.runButton)).toBeInViewport({ ratio: 1 });
    await expectWhole(page);
    await follow.click();
    await expect(follow).toHaveText(t('common:ui.actions.following'));
    await page.goto('/campaigns');
    await expect(seen(page, campaigns.row)).toContainText(title);
    await expectWhole(page);
  });

  await test.step('the pages without a menu entry of their own', async () => {
    for (const path of [`/c/${unclaimedPerson}`, '/settings', '/settings/issues']) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 }).filter({ visible: true })).toBeVisible();
      await expectWhole(page);
      await expectNoA11yViolations(page);
    }
  });

  await test.step('the same pages as the server writes them, before the app has started', async () => {
    // The landing and the first offices of Explore are written for a visitor alone.
    for (const [storageState, paths, part] of [
      [await context.storageState(), [`/office/${slug}`, `/c/${unclaimedPerson}`], '#os-hero h1'],
      [undefined, ['/', '/explore'], '#os-hero a[href^="/office/"]'],
    ] as const) {
      const early = await browser.newContext({
        viewport: TABLET,
        extraHTTPHeaders: { 'x-real-ip': address },
        serviceWorkers: 'block',
        ...(storageState === undefined ? {} : { storageState }),
      });
      const first = await early.newPage();
      await first.route('**/*', async (route) => {
        await (route.request().resourceType() === 'script' ? route.abort() : route.continue());
      });
      for (const path of paths) {
        for (const width of FIRST_VIEW_WIDTHS) {
          await first.setViewportSize({ width, height: TABLET.height });
          // A page goes out without its offices where the list is not read in time.
          await expect(async () => {
            await first.goto(path);
            await expect(first.locator(part).first()).toBeVisible({ timeout: 1_000 });
          }).toPass();
          await expectNoA11yViolations(first);
        }
      }
      await early.close();
    }
  });
  await context.close();
});
