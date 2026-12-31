/// <reference lib="dom" />
import { expect, test } from '@playwright/test';
import type { BrowserContext, Page, Response } from '@playwright/test';

import { SELECTORS } from '../selectors.ts';
import { signUpThroughApi } from './helpers/accounts.ts';
import { apiHeaders, operationPath } from './helpers/api.ts';
import { t } from './helpers/catalog.ts';
import { readCode } from './helpers/mailbox.ts';
import { clientAddress, newRunId } from './helpers/run-id.ts';

// CTL-11: logging out is over on the device at once, in every tab, and stays so while the server has not
// heard of it; the server is told again until it has, and a later sign-in is never ended by that.

const { auth, explore, landing, profile, settings, shell } = SELECTORS;

const JOURNEY_TIMEOUT_MS = 90_000;
const LOGOUT = '**/v1/auth/logout';
const DRAFT_NAME = 's1:draft:post';
const DRAFT_TEXT = 'fixture private words';
const WORDS = 'quiet river';
const MARK = 'data-first-person';

function emailOf(handle: string): string {
  return `${handle}@example.test`;
}

async function signUp(context: BrowserContext): Promise<string> {
  const runId = newRunId();
  const handle = `out${runId}`;
  const address = clientAddress(runId);
  await context.setExtraHTTPHeaders({ 'x-real-ip': address });
  await signUpThroughApi(context, { email: emailOf(handle), handle, address });
  return handle;
}

/** Who the server takes the browser's cookie for; null when it is nobody's. */
async function handleOnServer(page: Page): Promise<string | null> {
  const me = await page.request.get(operationPath('getMe'), { headers: await apiHeaders(page) });
  if (me.status() === 401) return null;
  const body: unknown = await me.json();
  return typeof body === 'object' && body !== null && 'handle' in body ? String(body.handle) : null;
}

/**
 * The first answer to a log-out in any tab. Each tab tells the server again by itself, at its start, on
 * focus and after a while, so this is called before the server can be reached: a blocked request has no
 * answer, and the first one that has may be sent as soon as the block is lifted.
 */
function logoutAnswer(context: BrowserContext): Promise<Response> {
  return context.waitForEvent('response', {
    predicate: (response) => new URL(response.url()).pathname === operationPath('logout'),
  });
}

/** Leaves words of the person who is here in the browser, as an older version's composer kept them. */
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

test('a browser that forgot everything but its cookie still opens as the same person', async ({
  context,
  page,
}) => {
  test.setTimeout(JOURNEY_TIMEOUT_MS);
  const handle = await signUp(context);
  await page.goto('/profile');
  await expect(page.getByTestId(profile.header)).toContainText(handle);
  // What some browsers do to a site nobody has opened for a week: the cookie alone is left.
  await page.evaluate(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
  const others = await page.context().cookies();
  expect(others.some((cookie) => cookie.httpOnly)).toBe(true);

  await page.goto('/profile');
  await expect(page).toHaveURL(/\/profile$/);
  await expect(page.getByTestId(profile.header)).toContainText(handle);
  // A page that visitors read as well has the frame of an account, and no way to sign in.
  await page.goto('/explore');
  await expect(page.locator('meta[name="os-viewer"]')).toHaveAttribute('content', 'account');
  await expect(page.locator('#os-hero')).toHaveCount(0);
  await expect(page.getByRole('link', { name: t('common:ui.visitor.logIn') })).toHaveCount(0);
  await expect(page.getByRole('link', { name: t('common:ui.nav.profile') }).first()).toBeVisible();
});

test('a log-out the server hears of says nothing', async ({ context, page }) => {
  test.setTimeout(JOURNEY_TIMEOUT_MS);
  await signUp(context);
  await page.goto('/settings');
  const told = page.waitForResponse(LOGOUT);
  await page.getByTestId(settings.logout).click();
  expect((await told).status()).toBe(204);
  await expect(page).toHaveURL(/^https?:\/\/[^/]+\/$/);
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
  await expect(page).toHaveURL(/^https?:\/\/[^/]+\/$/);
  await expect(page.getByText(t('common:ui.optimistic.logOutUnconfirmed'))).toBeVisible();
  // The other tab starts again as a visitor's, and what was written is gone.
  await expect(other).toHaveURL(/\/sign-in\?next=/);
  const kept = await page.evaluate(() => JSON.stringify(Object.entries(localStorage)));
  expect(kept).not.toContain(DRAFT_TEXT);

  // The cookie still names the account, and nobody is taken back into it.
  expect(await handleOnServer(page)).toBe(handle);
  await expectSignedOut(page);

  const told = logoutAnswer(context);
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
  const told = logoutAnswer(context);
  await context.unroute(LOGOUT);
  await page.reload();
  const answer = await told;
  // It ended nothing, and says so.
  expect(answer.status()).toBe(200);
  expect(await answer.headerValue('set-cookie')).toBeNull();
  expect(await handleOnServer(page)).toBe(next);
});

test('the next person stands in no screen of the one before', async ({
  context,
  page,
}, testInfo) => {
  test.setTimeout(JOURNEY_TIMEOUT_MS);
  const isWide = testInfo.project.name.startsWith('desktop');
  const open = async (item: string, path: string): Promise<void> => {
    // On a phone the page under Chats keeps its own bar, out of sight.
    const places = page.getByTestId((isWide ? shell.rail : shell.tab).id(item));
    await places.filter({ visible: true }).click();
    await expect(page).toHaveURL((url) => url.pathname === path);
  };
  const search = page.getByTestId(explore.searchField);
  const second = await signUp(context);
  await signUp(context);

  // The first person leaves words in Explore and opens more of the screens the app keeps. No page is
  // loaded again from here on, which would end them all by itself.
  await page.goto('/');
  await open('explore', '/explore');
  await search.fill(WORDS);
  await open('campaigns', '/campaigns');
  await open('chats', '/chats');
  await open('activity', '/activity');
  await open('profile', '/profile');
  if (isWide) {
    await page.getByTestId(shell.account).click();
  } else {
    await page.getByTestId(profile.settingsBar).click();
    await expect(page.getByTestId(settings.logout)).toBeVisible();
  }
  await page.evaluate(
    ([mark]) => {
      for (const part of document.querySelectorAll('[data-testid]')) part.setAttribute(mark, '');
    },
    [MARK] as const,
  );
  const sentLater: string[] = [];
  page.on('request', (request) => {
    sentLater.push(decodeURIComponent(`${request.url()} ${request.postData() ?? ''}`));
  });
  const told = page.waitForResponse(LOGOUT);
  if (isWide) await page.getByRole('menuitem', { name: t('settings:logout') }).click();
  else await page.getByTestId(settings.logout).click();
  expect((await told).status()).toBe(204);
  await expect(page).toHaveURL((url) => url.pathname === '/');
  // A page kept under the one in view stays out of sight.
  const logIn = page.getByTestId(landing.signIn);
  await logIn.filter({ visible: true }).click();
  await expect(page.getByTestId(auth.signIn)).toBeVisible();

  const email = emailOf(second);
  await page.getByTestId(auth.emailOpen).click();
  await page.getByTestId(auth.emailField).fill(email);
  await page.getByTestId(auth.emailContinue).click();
  await expect(page.getByTestId(auth.codeField)).toBeVisible();
  await page.getByTestId(auth.codeField).fill(await readCode(page.request, email));
  await open('explore', '/explore');
  await expect(search.filter({ visible: true })).toHaveValue('');
  const words = await search.evaluateAll((fields) =>
    fields.map((field) => (field as HTMLInputElement).value),
  );
  expect(words.filter((value) => value !== '')).toEqual([]);
  expect(await handleOnServer(page)).toBe(second);
  // Nothing of a screen stands from before; the frame around them, which holds nobody's words, may.
  const kept = await page
    .locator(`[${MARK}]`)
    .evaluateAll((parts) => parts.map((part) => part.getAttribute('data-testid') ?? ''));
  expect(kept.filter((id) => !/^(shell|appbar)\./.test(id))).toEqual([]);
  expect(sentLater.filter((request) => request.includes(WORDS))).toEqual([]);
});
