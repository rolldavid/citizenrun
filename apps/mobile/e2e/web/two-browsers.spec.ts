/// <reference lib="dom" />
import { expect, test } from '@playwright/test';
import type { Browser, BrowserContext, Locator, Page } from '@playwright/test';

import { SELECTORS } from '../selectors.ts';
import { signUpThroughApi } from './helpers/accounts.ts';
import { t } from './helpers/catalog.ts';
import { clientAddress, newRunId } from './helpers/run-id.ts';
import { readSeedFacts } from './helpers/seed-facts.ts';

// One person with the app open in two browsers: what they end or like in one is so in the other when
// they come back to it, without a reload.

const { campaigns, explore, office, onboarding } = SELECTORS;
/** A topic nobody has who signs up through the API. */
const TOPIC = 'policing-justice';
const JOURNEY_MS = 60_000;

type Two = { here: Page; there: Page; close: () => Promise<void> };

async function twoBrowsers(browser: Browser): Promise<Two> {
  const runId = newRunId();
  const address = clientAddress(runId);
  const options = { extraHTTPHeaders: { 'x-real-ip': address } };
  const first = await browser.newContext(options);
  await signUpThroughApi(first, {
    email: `e2e_two_${runId}@example.test`,
    handle: `two${runId}`,
    address,
  });
  const second: BrowserContext = await browser.newContext({
    ...options,
    storageState: await first.storageState(),
  });
  return {
    here: first.pages()[0] ?? (await first.newPage()),
    there: await second.newPage(),
    close: async () => {
      await first.close();
      await second.close();
    },
  };
}

function seen(page: Page, testId: string): Locator {
  return page.getByTestId(testId).filter({ visible: true });
}

/** The person looks at this window again. */
async function comeBackTo(page: Page): Promise<void> {
  await page.bringToFront();
  await page.evaluate(() => {
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
  });
}

test('an unfollow in one browser is seen in the other', async ({ browser }) => {
  test.setTimeout(JOURNEY_MS);
  const { here, there, close } = await twoBrowsers(browser);
  const { officeWithDeadline: slug } = readSeedFacts();
  await here.goto(`/office/${slug}`);
  await seen(here, office.followButton).click();
  await expect(seen(here, office.followButton)).toHaveText(t('common:ui.actions.following'));

  await there.goto('/campaigns');
  await expect(seen(there, campaigns.row)).toHaveCount(1);
  await seen(here, office.followButton).click();
  await expect(seen(here, office.followButton)).toHaveText(t('common:ui.actions.follow'));
  await expect
    .poll(async () => {
      await comeBackTo(there);
      return seen(there, campaigns.row).count();
    })
    .toBe(0);
  await expect(seen(there, campaigns.emptyExplore)).toBeVisible();

  // And the page of the office, which is open in both.
  await there.goto(`/office/${slug}`);
  await expect(seen(there, office.followButton)).toHaveText(t('common:ui.actions.follow'));
  await seen(here, office.followButton).click();
  await expect(seen(here, office.followButton)).toHaveText(t('common:ui.actions.following'));
  await expect
    .poll(async () => {
      await comeBackTo(there);
      return seen(there, office.followButton).textContent();
    })
    .toBe(t('common:ui.actions.following'));
  await close();
});

test('a like in one browser is seen in the other and in Settings', async ({ browser }) => {
  test.setTimeout(JOURNEY_MS);
  const { here, there, close } = await twoBrowsers(browser);
  const heartOf = async (page: Page): Promise<Locator> => {
    await page.goto('/explore');
    await page.getByTestId(explore.topicsOpen).click();
    return page.getByTestId(explore.topicsPanel).getByTestId(explore.issueHeart.id(TOPIC));
  };
  const [mine, theirs] = [await heartOf(here), await heartOf(there)];
  await expect(theirs).toHaveAccessibleName(/^Like /);
  await mine.click();
  await expect(mine).toHaveAccessibleName(/^Unlike /);
  await expect
    .poll(async () => {
      await comeBackTo(there);
      return theirs.getAttribute('aria-label');
    })
    .toMatch(/^Unlike /);

  await there.goto('/settings/issues');
  await expect(there.getByTestId(onboarding.issue.id(TOPIC))).toBeChecked();
  await close();
});
