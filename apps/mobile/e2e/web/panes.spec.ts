/// <reference lib="dom" />
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { SELECTORS } from '../selectors.ts';
import { signUpThroughApi } from './helpers/accounts.ts';
import { expectNoA11yViolations } from './helpers/a11y.ts';
import { t } from './helpers/catalog.ts';
import { clientAddress, newRunId } from './helpers/run-id.ts';

// On a wide window Settings is a list beside its page and Messages a list beside its thread; on a
// phone each is one column. Every page keeps its own address, so Back and a reload lead where they
// did.

const { messages, settings } = SELECTORS;
const JOURNEY_TIMEOUT_MS = 90_000;
/** Where the two panes stand side by side, of the windows the projects open. */
const WIDE_FROM = 1000;

function isWide(page: Page): boolean {
  return (page.viewportSize()?.width ?? 0) >= WIDE_FROM;
}

/** The id of the element with the focus. */
function focusedId(page: Page): Promise<string | null> {
  return page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? null);
}

test.beforeEach(async ({ context }) => {
  test.setTimeout(JOURNEY_TIMEOUT_MS);
  const runId = newRunId();
  const address = clientAddress(runId);
  await context.setExtraHTTPHeaders({ 'x-real-ip': address });
  await signUpThroughApi(context, {
    email: `pane_${runId}@example.test`,
    handle: `pane${runId}`,
    address,
  });
});

test('settings keeps an address for every page', async ({ page }) => {
  const list = page.getByTestId(settings.listPane);
  const about = page.getByTestId(settings.about);
  const profile = page.getByTestId(settings.profile);
  await page.goto('/settings');

  if (!isWide(page)) {
    // One column: the list, then the page in its place, and Back leads to the list.
    await expect(page.getByTestId(settings.rowAbout)).toBeVisible();
    await expect(list).toHaveCount(0);
    await page.getByTestId(settings.rowAbout).click();
    await expect(page).toHaveURL('/settings/about');
    await expect(about).toBeVisible();
    await expect(page.getByTestId(settings.rowAbout)).toBeHidden();
    await page.goBack();
    await expect(page).toHaveURL('/settings');
    await expect(page.getByTestId(settings.rowAbout)).toBeVisible();
    return;
  }

  // The list address shows the first page beside the list.
  await expect(list).toBeVisible();
  await expect(profile).toBeVisible();
  await expect(page.getByTestId(settings.rowProfile)).toHaveAttribute('aria-current', 'page');
  await expectNoA11yViolations(page);

  // From the keyboard: the arrows move through the rows and Enter opens one, whose title then has
  // the focus.
  await page.getByTestId(settings.rowProfile).focus();
  await page.keyboard.press('ArrowDown');
  expect(await focusedId(page)).toBe(settings.rowIssues);
  await page.keyboard.press('End');
  expect(await focusedId(page)).toBe(settings.rowDeleteAccount);
  await page.getByTestId(settings.rowAbout).focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL('/settings/about');
  await expect(about.getByRole('heading', { name: t('settings:row.about') })).toBeFocused();
  await expect(list).toBeVisible();
  await expectNoA11yViolations(page);

  // A reload stays on the page, and Back leaves it for the one before.
  await page.reload();
  await expect(about).toBeVisible();
  await expect(page.getByTestId(settings.rowAbout)).toHaveAttribute('aria-current', 'page');
  await page.goBack();
  await expect(page).toHaveURL('/settings');
  await expect(profile).toBeVisible();

  // What is typed and not saved is asked about before another page takes its place.
  await page.getByTestId(settings.profileBio).fill('A line that is not saved.');
  await page.getByTestId(settings.rowAbout).click();
  await page.getByTestId(settings.unsavedKeep).click();
  await expect(page.getByTestId(settings.profileBio)).toHaveValue('A line that is not saved.');
  await expect(page).toHaveURL('/settings');
  await page.getByTestId(settings.rowAbout).click();
  await page.getByTestId(settings.unsavedDiscard).click();
  await expect(page).toHaveURL('/settings/about');
  await expect(about).toBeVisible();
});

test('messages waits for a conversation beside the list', async ({ page }) => {
  await page.goto('/chats');
  await expect(page.getByTestId(messages.newMessage)).toBeVisible();
  const wide = isWide(page);
  await expect(page.getByTestId(messages.listPane)).toHaveCount(wide ? 1 : 0);
  await expect(page.getByTestId(messages.paneNew)).toHaveCount(wide ? 1 : 0);
  await expectNoA11yViolations(page);
  await page.getByTestId(wide ? messages.paneNew : messages.newMessage).click();
  // While nobody can join a group, New chat begins with the people.
  await expect(page.getByTestId(messages.pickerSearch)).toBeVisible();
});
