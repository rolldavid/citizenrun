import type { IssuePicks } from '@citizenrun/shared';
import { expect, test } from '@playwright/test';
import type { Page, Response } from '@playwright/test';

import { SELECTORS } from '../selectors.ts';
import { expectNoA11yViolations } from './helpers/a11y.ts';
import { operationPath } from './helpers/api.ts';
import { freezeClock } from './helpers/clock.ts';
import { seedUser, signedInState } from './helpers/session.ts';

// TEST-e2e-explore-topics: a topic's label filters Explore and saves nothing, its heart saves it and
// filters nothing, and what was saved is there after a reload, in all four projects.

const { explore } = SELECTORS;
const SEED_USER = seedUser('seed_user_35');
/** A topic the seed account does not pick. */
const TOPIC = 'schools';

test.use({
  extraHTTPHeaders: { 'x-real-ip': SEED_USER.address },
  storageState: async ({ browser, baseURL }, use) => {
    await use(await signedInState(browser, baseURL, SEED_USER));
  },
});

/** The first page of Explore's own list, of one issue or, with null, of all of them. */
function firstPage(issue: string | null) {
  return (response: Response): boolean => {
    const { pathname, searchParams } = new URL(response.url());
    return (
      response.request().method() === 'GET' &&
      pathname === operationPath('listExplore') &&
      !searchParams.has('cursor') &&
      (issue === null
        ? searchParams.get('allIssues') === 'true' && !searchParams.has('issue')
        : searchParams.get('issue') === issue && !searchParams.has('allIssues'))
    );
  };
}

/** The panel with every topic, opened. */
async function openTopics(page: Page) {
  await page.getByTestId(explore.topicsOpen).click();
  const panel = page.getByTestId(explore.topicsPanel);
  await expect(panel).toBeVisible();
  return {
    panel,
    label: panel.getByTestId(explore.issueChip.id(TOPIC)),
    heart: panel.getByTestId(explore.issueHeart.id(TOPIC)),
  };
}

/** Presses the topic's heart and gives the ids the account likes once the server has saved it. */
async function pressHeart(page: Page): Promise<string[]> {
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === 'PATCH' &&
      new URL(response.url()).pathname === operationPath('changeIssues'),
  );
  await page.getByTestId(explore.topicsPanel).getByTestId(explore.issueHeart.id(TOPIC)).click();
  const answer = await saved;
  expect(answer.ok(), 'PATCH /v1/me/issues answers').toBe(true);
  const { issues } = (await answer.json()) as IssuePicks;
  return issues.map((pick) => pick.issueId);
}

test('a label filters, a heart saves, and neither does the work of the other', async ({ page }) => {
  await freezeClock(page);
  const opened = page.waitForResponse(firstPage(null));
  await page.goto('/explore');
  expect((await opened).ok(), 'GET /v1/explore of all issues answers').toBe(true);
  const all = page.getByTestId(explore.issueChipAll.id('all'));
  await expect(all.first()).toBeChecked();

  const topics = await openTopics(page);
  await expect(topics.label).not.toBeChecked();
  // An attempt that stopped half way has left the topic liked.
  if ((await topics.heart.getAttribute('aria-label'))?.startsWith('Unlike') === true) {
    await pressHeart(page);
  }
  await expect(topics.heart).toHaveAccessibleName(/^Like /);
  await expectNoA11yViolations(page);

  const liked = await pressHeart(page);
  expect(liked).toContain(TOPIC);
  // The heart is full, every issue is still what is shown, and the panel stays for the next one.
  await expect(topics.heart).toHaveAccessibleName(/^Unlike /);
  await expect(topics.label).not.toBeChecked();
  await expect(topics.panel).toBeVisible();

  const filtered = page.waitForResponse(firstPage(TOPIC));
  await topics.label.click();
  expect((await filtered).ok(), 'GET /v1/explore of one issue answers').toBe(true);
  await expect(topics.panel).toBeHidden();
  await expect(all.first()).not.toBeChecked();
  const chosen = page.getByTestId(explore.issueChip.id(TOPIC));
  await expect(chosen).toBeChecked();
  await expect(chosen).toBeInViewport();
  await all.first().click();
  await expect(all.first()).toBeChecked();

  // Saved with the account: it is there again after a reload, and the filter is not.
  await page.reload();
  await expect(all.first()).toBeChecked();
  const again = await openTopics(page);
  await expect(again.heart).toHaveAccessibleName(/^Unlike /);
  expect(await pressHeart(page)).toEqual(liked.filter((id) => id !== TOPIC));
  await expect(again.heart).toHaveAccessibleName(/^Like /);
});

test('the heading on top names the part of the list that is being read', async ({ page }) => {
  await freezeClock(page);
  await page.goto('/explore');
  const topics = await openTopics(page);
  await topics.label.click();
  await expect(topics.panel).toBeHidden();
  const list = page.getByTestId(explore.gridList);
  await list.locator('a[href]').first().waitFor();
  const top = page.getByTestId(explore.resultsSentence);
  const first = (await top.textContent()) ?? '';
  const later = list.getByRole('heading', { level: 2, name: /^(More offices in|Offices across)/ });
  await list.hover();
  await expect(async () => {
    await page.mouse.wheel(0, 300);
    await expect(later.first()).toBeInViewport({ timeout: 300 });
  }).toPass();
  const words = (await later.first().textContent()) ?? '';
  expect(first).not.toContain(words);
  await expect(async () => {
    await page.mouse.wheel(0, 20);
    await expect(top).toHaveText(words, { timeout: 100 });
  }).toPass({ intervals: [0] });
  // Not before the part's own heading has gone up out of view.
  const bar = await top.boundingBox();
  const row = (await later.count()) === 0 ? null : await later.first().boundingBox();
  expect(row?.y ?? 0).toBeLessThan((bar?.y ?? 0) + (bar?.height ?? 0));
  await page.mouse.wheel(0, -20_000);
  await expect(top).toHaveText(first);
});
