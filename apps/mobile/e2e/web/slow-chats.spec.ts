import { expect, test } from '@playwright/test';

import { SELECTORS } from '../selectors.ts';
import { signUpThroughApi } from './helpers/accounts.ts';
import { t } from './helpers/catalog.ts';
import { clientAddress, newRunId } from './helpers/run-id.ts';
import { readSeedFacts } from './helpers/seed-facts.ts';

// The chats are a guest on the public pages: while their answers do not come, a member reads an office,
// follows it and goes on to Explore as ever.

const { explore, office } = SELECTORS;
const CHATS = /\/v1\/(chats|conversations|discussions|invitations|rooms)(\/|\?|$)/u;

test('a public page does not wait for the chats', async ({ browser }) => {
  const runId = newRunId();
  const address = clientAddress(runId);
  const context = await browser.newContext({ extraHTTPHeaders: { 'x-real-ip': address } });
  await signUpThroughApi(context, {
    email: `e2e_slow_${runId}@example.test`,
    handle: `slow${runId}`,
    address,
  });
  const page = context.pages()[0] ?? (await context.newPage());
  let held = 0;
  let release: () => void = () => undefined;
  const answers = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(CHATS, async (route) => {
    held += 1;
    await answers;
    await route.continue();
  });

  const { officeWithDeadline: slug } = readSeedFacts();
  await page.goto(`/office/${slug}`);
  await expect(page.locator('#os-hero')).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  const follow = page.getByTestId(office.followButton).filter({ visible: true });
  await follow.click();
  await expect(follow).toHaveText(t('common:ui.actions.following'));
  await page
    .getByRole('button', { name: t('common:ui.nav.back'), exact: true })
    .filter({ visible: true })
    .click();
  await expect(page.getByTestId(explore.topicsOpen)).toBeVisible();
  // Something of the chats was asked for all along, and nothing of it had come.
  expect(held).toBeGreaterThan(0);

  release();
  await page.goto(`/office/${slug}`);
  await expect(follow).toHaveText(t('common:ui.actions.following'));
  await context.close();
});
