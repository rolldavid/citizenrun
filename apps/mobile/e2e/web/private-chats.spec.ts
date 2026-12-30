/// <reference lib="dom" />
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

import { MeSchema } from '@citizenrun/shared';
import { expect, test } from '@playwright/test';
import type { Browser, BrowserContext, Locator, Page } from '@playwright/test';

import { SELECTORS } from '../selectors.ts';
import { expectNoA11yViolations } from './helpers/a11y.ts';
import { signUpThroughApi } from './helpers/accounts.ts';
import { apiHeaders, operationPath } from './helpers/api.ts';
import { t } from './helpers/catalog.ts';
import { clientAddress, newRunId } from './helpers/run-id.ts';

// Private chats of two people, encrypted in their browsers by the files the app ships, on the real
// server. They are switched on for the whole stack, so this is a project of its own
// (playwright.config.ts). Everybody here is new.

const { messages, profile, sealed, settings } = SELECTORS;

const ROOT = resolve(import.meta.dirname, '../../../..');
/** The server keeps its switches for 30 seconds. */
const SWITCHED_MS = 45_000;
/** What somebody else does is here without a reload. */
const LIVE_MS = 15_000;
/** The first time a browser makes its keys. */
const OPENED_MS = 30_000;
const JOURNEY_MS = 300_000;
const SWITCHING_MS = 60_000;

const SIZES = {
  phone: { viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true },
  desktop: { viewport: { width: 1440, height: 900 } },
} as const;

const HELLO = 'The keys are under the blue pot.';
const ANSWER = 'Found them, thank you.';
const OFFLINE = 'Written on the train.';
const WHILE_AWAY = 'Said while you were away.';
const AGAIN = 'A new start.';
const AFTER = 'Reached you again.';
const WORDS = [HELLO, ANSWER, OFFLINE, WHILE_AWAY, AGAIN, AFTER];

type Person = { id: string; handle: string; context: BrowserContext; page: Page };

function privateChats(...args: readonly string[]): void {
  const done = spawnSync('pnpm', ['exec', 'tsx', 'scripts/e2e-protected-chats.ts', ...args], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  expect(done.status, `${done.stdout}${done.stderr}`).toBe(0);
}

async function me(page: Page) {
  const answer = await page.request.get(operationPath('getMe'), {
    headers: await apiHeaders(page),
  });
  return MeSchema.parse(await answer.json());
}

/** Somebody new, signed in to a browser of their own, and everything it sends. */
async function somebody(browser: Browser, sent: string[]): Promise<Person> {
  const runId = newRunId();
  const handle = `seal${runId}`;
  const address = clientAddress(runId);
  const context = await browser.newContext({ extraHTTPHeaders: { 'x-real-ip': address } });
  await signUpThroughApi(context, { email: `${handle}@example.test`, handle, address });
  const page = context.pages()[0] ?? (await context.newPage());
  context.on('request', (request) => sent.push(request.postData() ?? ''));
  await expect
    .poll(async () => (await me(page)).flags.protectedChats.enabled, { timeout: SWITCHED_MS })
    .toBe(true);
  return { id: (await me(page)).id, handle, context, page };
}

/** On a phone a page under the one in view is kept, out of sight. */
function seen(page: Page, testId: string): Locator {
  return page.getByTestId(testId).filter({ visible: true });
}

function bubble(page: Page, text: string): Locator {
  return seen(page, messages.bubble).filter({ hasText: text });
}

async function say(page: Page, text: string): Promise<void> {
  await seen(page, messages.composer).fill(text);
  await seen(page, messages.send).click();
  await expect(bubble(page, text)).toBeVisible();
}

/** Takes private chats into the browser from the card over the list, which stands before no chat. */
async function openHere(page: Page): Promise<void> {
  await page.goto('/chats');
  await seen(page, sealed.cardKeep).click();
  await expect(seen(page, sealed.card)).toHaveCount(0, { timeout: OPENED_MS });
}

async function writeTo(from: Page, to: Person): Promise<void> {
  await from.goto(`/u/${to.handle}`);
  await seen(from, profile.messageButton).click();
}

async function openMenuItem(page: Page, name: string): Promise<void> {
  await seen(page, messages.menu).click();
  await page.getByRole('menuitem', { name }).click();
}

/** What a browser holds of private chats: its databases, the keys in them, the tab's own storage. */
function leftIn(page: Page): Promise<{ databases: string[]; keys: number; tab: string[] }> {
  return page.evaluate(async () => {
    const settled = <T>(request: IDBRequest<T>) =>
      new Promise<T>((done, failed) => {
        request.onsuccess = () => {
          done(request.result);
        };
        request.onerror = () => {
          failed(new Error('the browser refused'));
        };
      });
    const names = (await indexedDB.databases()).map(({ name }) => name ?? '');
    let keys = 0;
    if (names.includes('protected-core')) {
      const database = await settled(indexedDB.open('protected-core'));
      keys = await settled(database.transaction('keys').objectStore('keys').count());
      database.close();
    }
    return {
      databases: names.filter((name) => name.startsWith('private-chats')),
      keys,
      tab: Object.keys(sessionStorage).filter((name) => name.startsWith('private-chats')),
    };
  });
}

async function journey(browser: Browser): Promise<void> {
  const sent: string[] = [];
  const a = await somebody(browser, sent);
  const b = await somebody(browser, sent);

  await test.step('a card over the list asks what the browser keeps, and a chat asks too', async () => {
    await b.page.goto('/chats');
    await expect(seen(b.page, sealed.card)).toBeVisible();
    await expect(b.page.getByTestId(sealed.keepSheet)).toHaveCount(0);
    await expectNoA11yViolations(b.page);
    await openHere(b.page);

    await writeTo(a.page, b);
    const sheet = a.page.getByTestId(sealed.keepSheet);
    await expect(sheet).toBeVisible();
    await expect(seen(a.page, messages.composer)).toHaveCount(0);
    await expectNoA11yViolations(a.page);
    await sheet.getByRole('button', { name: t('sealed:keep.here') }).click();
    await expect(seen(a.page, messages.composer)).toBeVisible({ timeout: OPENED_MS });
  });

  await test.step('a first message arrives as a request, and is accepted', async () => {
    await say(a.page, HELLO);
    await b.page.goto('/chats/requests');
    const row = seen(b.page, messages.row);
    await expect(row).toContainText(HELLO, { timeout: LIVE_MS });
    await expectNoA11yViolations(b.page);
    await row.click();
    await expect(bubble(b.page, HELLO)).toBeVisible();
    await expect(seen(b.page, messages.composer)).toHaveCount(0);
    await seen(b.page, messages.requestAccept).click();
    await expect(seen(b.page, messages.composer)).toBeVisible();
  });

  await test.step('the answer is there without a reload, and both see what was read', async () => {
    // An answer takes the place of the mark.
    await expect(seen(a.page, messages.seen)).toBeVisible({ timeout: LIVE_MS });
    await say(b.page, ANSWER);
    await expect(bubble(a.page, ANSWER)).toBeVisible({ timeout: LIVE_MS });
    await expect(seen(b.page, messages.seen)).toBeVisible({ timeout: LIVE_MS });
    await expectNoA11yViolations(a.page);
    // The words are this device's own, so they are there again after a reload.
    await a.page.reload();
    await expect(bubble(a.page, HELLO)).toBeVisible({ timeout: OPENED_MS });
    await expect(bubble(a.page, ANSWER)).toBeVisible();
  });

  await test.step('what is written without a connection leaves once there is one', async () => {
    await a.context.setOffline(true);
    await say(a.page, OFFLINE);
    await expect(a.page.getByText(t('sealed:sending.waiting'))).toBeVisible({ timeout: LIVE_MS });
    await say(b.page, WHILE_AWAY);
    await expect(bubble(b.page, OFFLINE)).toHaveCount(0);
    await a.context.setOffline(false);
    await expect(bubble(b.page, OFFLINE)).toBeVisible({ timeout: LIVE_MS * 2 });
    await expect(bubble(a.page, WHILE_AWAY)).toBeVisible({ timeout: LIVE_MS });
    await expect(a.page.getByText(t('sealed:sending.waiting'))).toHaveCount(0);
  });

  await test.step('a deleted chat is gone here, and comes back with a new message alone', async () => {
    await openMenuItem(a.page, t('messages:menu.delete'));
    await a.page.getByTestId(messages.deleteConfirm).click();
    await expect(a.page).toHaveURL(/\/chats$/u);
    await expect(seen(a.page, messages.row)).toHaveCount(0);
    await expect(bubble(b.page, HELLO)).toBeVisible();
    await say(b.page, AGAIN);
    const row = seen(a.page, messages.row);
    await expect(row).toContainText(AGAIN, { timeout: LIVE_MS });
    await row.click();
    await expect(bubble(a.page, AGAIN)).toBeVisible();
    await expect(seen(a.page, messages.bubble)).toHaveCount(1);
  });

  await test.step('a sign-out asks first, and leaves nothing in the browser, in no tab', async () => {
    const second = await a.context.newPage();
    await second.goto('/chats');
    await expect(seen(second, messages.row)).toContainText(AGAIN, { timeout: OPENED_MS });
    expect(await leftIn(a.page)).toMatchObject({ databases: [`private-chats/${a.id}`], keys: 1 });
    await a.page.goto('/settings');
    await a.page.getByTestId(settings.logout).click();
    await a.page.getByTestId(sealed.signOutConfirm).click();
    await expect(a.page).toHaveURL(/^https?:\/\/[^/]+\/$/u);
    await expect(second).toHaveURL(/\/sign-in/u);
    for (const page of [a.page, second]) {
      await expect.poll(() => leftIn(page)).toEqual({ databases: [], keys: 0, tab: [] });
    }
    await second.close();
  });

  // Nothing of what they wrote was in any request of either browser.
  for (const word of WORDS) expect(sent.filter((body) => body.includes(word))).toEqual([]);
  for (const context of [a.context, b.context]) await context.close();
}

test.beforeAll(() => {
  test.setTimeout(SWITCHING_MS);
  privateChats();
});
test.afterAll(() => {
  test.setTimeout(SWITCHING_MS);
  privateChats('--close');
});

for (const [name, size] of Object.entries(SIZES)) {
  test.describe(name, () => {
    test.use({ ...size, actionTimeout: OPENED_MS });
    test('a private chat of two people, from the first message to the sign-out', async ({
      browser,
    }) => {
      test.setTimeout(JOURNEY_MS);
      await journey(browser);
    });
  });
}
