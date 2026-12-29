/// <reference lib="dom" />
import { expect, test } from '@playwright/test';
import type { BrowserContext, Page } from '@playwright/test';

import { SELECTORS } from '../selectors.ts';
import { signUpThroughApi } from './helpers/accounts.ts';
import { apiHeaders, operationPath } from './helpers/api.ts';
import { t } from './helpers/catalog.ts';
import { clientAddress, newRunId } from './helpers/run-id.ts';

// CTL-11: logging out is over on the device at once, in every tab, and stays so while the server has not
// heard of it; the server is told again until it has, and a later sign-in is never ended by that.

const { settings } = SELECTORS;

const JOURNEY_TIMEOUT_MS = 90_000;
const LOGOUT = '**/v1/auth/logout';
const DRAFT_NAME = 's1:draft:post';
const DRAFT_TEXT = 'fixture private words';

async function signUp(context: BrowserContext): Promise<string> {
  const runId = newRunId();
  const handle = `out${runId}`;
  const address = clientAddress(runId);
  await context.setExtraHTTPHeaders({ 'x-real-ip': address });
  await signUpThroughApi(context, { email: `out_${runId}@example.test`, handle, address });
  return handle;
}

/** Who the server takes the browser's cookie for; null when it is nobody's. */
async function handleOnServer(page: Page): Promise<string | null> {
  const me = await page.request.get(operationPath('getMe'), { headers: await apiHeaders(page) });
  if (me.status() === 401) return null;
  const body: unknown = await me.json();
  return typeof body === 'object' && body !== null && 'handle' in body ? String(body.handle) : null;
}

/** Leaves a caption of the person who is here in the browser, as the composer keeps it. */
async function leaveDraft(page: Page): Promise<void> {
  const me = await page.request.get(operationPath('getMe'), { headers: await apiHeaders(page) });
  const { id } = (await me.json()) as { id: string };
  await page.evaluate(
    ([name, owner, text]) => {
      const value = { text, savedAt: new Date().toISOString() };
      localStorage.setItem(name, JSON.stringify({ owner, value }));
    },
    [DRAFT_NAME, id, DRAFT_TEXT] as const,
  );
}

/**
 * A page of an account opens for nobody. The server turns a browser away that has no cookie; where the
 * cookie of the session that is over is still there, the app does. Both lead to the same page.
 */
async function expectSignedOut(page: Page): Promise<void> {
  await page.goto('/settings');
  await expect(page).toHaveURL(
    (url) => url.pathname === '/sign-in' && url.searchParams.get('next') === '/settings',
  );
}

test('a log-out the server hears of says nothing', async ({ context, page }) => {
  test.setTimeout(JOURNEY_TIMEOUT_MS);
  await signUp(context);
  await page.goto('/settings');
  const told = page.waitForResponse(LOGOUT);
  await page.getByTestId(settings.logout).click();
  expect((await told).status()).toBe(204);
  await expect(page).toHaveURL(/^https?:\/\/[^/]+\/explore$/);
  await expect(page.getByText(t('common:ui.optimistic.logOutUnconfirmed'))).toHaveCount(0);
  expect(await handleOnServer(page)).toBeNull();
  await expectSignedOut(page);
});

test('a log-out the server does not hear of is over here, in every tab, and told again', async ({
  context,
  page,
}) => {
  test.setTimeout(JOURNEY_TIMEOUT_MS);
  const handle = await signUp(context);
  await page.goto('/settings');
  await expect(page.getByTestId(settings.logout)).toBeVisible();
  await leaveDraft(page);
  const other = await context.newPage();
  await other.goto('/settings');
  await expect(other.getByTestId(settings.logout)).toBeVisible();

  await context.route(LOGOUT, (route) => route.abort('internetdisconnected'));
  await page.getByTestId(settings.logout).click();
  await expect(page).toHaveURL(/^https?:\/\/[^/]+\/explore$/);
  await expect(page.getByText(t('common:ui.optimistic.logOutUnconfirmed'))).toBeVisible();
  // The other tab starts again as a visitor's, and what was written is gone.
  await expect(other).toHaveURL(/\/sign-in\?next=/);
  const kept = await page.evaluate(() => JSON.stringify(Object.entries(localStorage)));
  expect(kept).not.toContain(DRAFT_TEXT);

  // The cookie still names the account, and nobody is taken back into it.
  expect(await handleOnServer(page)).toBe(handle);
  await expectSignedOut(page);

  // Heard from here on: the page may try again by itself before it starts anew.
  const told = page.waitForResponse(LOGOUT);
  await context.unroute(LOGOUT);
  await page.reload();
  expect((await told).status()).toBe(204);
  await expect.poll(() => handleOnServer(page)).toBeNull();
});

test('a late try never ends the session of whoever signed in since', async ({ context, page }) => {
  test.setTimeout(JOURNEY_TIMEOUT_MS);
  await signUp(context);
  await page.goto('/settings');
  await context.route(LOGOUT, (route) => route.abort('internetdisconnected'));
  await page.getByTestId(settings.logout).click();
  await expect(page.getByText(t('common:ui.optimistic.logOutUnconfirmed'))).toBeVisible();

  // The next person's cookie is there before the server hears of the first one's log-out.
  const next = await signUp(context);
  await context.unroute(LOGOUT);
  const told = page.waitForResponse(LOGOUT);
  await page.reload();
  const answer = await told;
  expect(answer.status()).toBe(204);
  expect(await answer.headerValue('set-cookie')).toBeNull();
  expect(await handleOnServer(page)).toBe(next);
});
