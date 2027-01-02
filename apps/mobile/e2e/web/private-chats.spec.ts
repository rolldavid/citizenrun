/// <reference lib="dom" />
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

import { ApiError, ChatsPageSchema, ConversationViewSchema, MeSchema } from '@citizenrun/shared';
import { expect, test } from '@playwright/test';
import type { Browser, BrowserContext, Locator, Page } from '@playwright/test';

import { SELECTORS } from '../selectors.ts';
import { expectNoA11yViolations } from './helpers/a11y.ts';
import { signUpThroughApi } from './helpers/accounts.ts';
import { apiHeaders, operationPath, pathOf } from './helpers/api.ts';
import { authenticator } from './helpers/authenticator.ts';
import { t } from './helpers/catalog.ts';
import { readCode } from './helpers/mailbox.ts';
import { clientAddress, newRunId } from './helpers/run-id.ts';
import { readSeedFacts } from './helpers/seed-facts.ts';

// Private chats of two people, encrypted in their browsers by the files the app ships, on the real
// server. They are switched on for the whole stack, so this is a project of its own
// (playwright.config.ts). Everybody here is new.

const { auth, messages, office, profile, safety, sealed, settings, share, shell, system, unlock } =
  SELECTORS;

const ROOT = resolve(import.meta.dirname, '../../../..');
/** The build of the encryption the app ships, as its package is named. */
const BUILD =
  /messaging-[\d.]+-(preview\.\d+)[\d.]*\.tgz/u.exec(
    readFileSync(resolve(ROOT, 'apps/mobile/package.json'), 'utf8'),
  )?.[1] ?? null;
/** What these builds cannot do yet. A step that needs it runs by itself once another build is in. */
const NO_REPAIR = ['preview.5'];
/** They say of a text that was read before a repair, too, that it may not have been. */
const READ_IS_MARKED = ['preview.5', 'preview.6'];
const NO_LIST_NAME = ['preview.5', 'preview.6'];
/** The words of that warning, which come into the app with it. */
const STARTED_FRESH =
  "Your private chats were started fresh. If that wasn't you, check how you sign in.";
/** The server keeps its switches for 30 seconds. */
const SWITCHED_MS = 45_000;
/** What somebody else does is here without a reload. */
const LIVE_MS = 15_000;
/** The first time a browser makes its keys. */
const OPENED_MS = 30_000;
/** An answer of the server that comes late. */
const SLOW_MS = 1_500;
/** Whoever a text waits for is looked for every half minute. */
const LEAVES_MS = 50_000;
const JOURNEY_MS = 300_000;
const SWITCHING_MS = 60_000;

const SIZES = {
  phone: { viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true },
  desktop: { viewport: { width: 1440, height: 900 } },
} as const;

const HELLO = 'The keys are under the blue pot.';
const ANSWER = 'Found them, thank you.';
const SHARED = 'This is the one I meant.';
const OFFLINE = 'Written on the train.';
const WHILE_AWAY = 'Said while you were away.';
const ELSEWHERE = 'Are you still there?';
const CLOSED = 'Then until tomorrow.';
const AGAIN = 'A new start.';
const AFTER = 'Reached you again.';
/** How the name of a row in the list begins while something in it is new. */
const UNREAD = new RegExp(`^${t('common:ui.row.unread', { label: '' }).trim()}`, 'u');
const WORDS = [HELLO, ANSWER, SHARED, OFFLINE, WHILE_AWAY, ELSEWHERE, CLOSED, AGAIN, AFTER];

/** A step for what the builds named here cannot do: with one of them it is shown as left out. */
async function stepBeyond(
  builds: readonly string[],
  title: string,
  body: () => Promise<void>,
): Promise<void> {
  const isLeftOut = BUILD !== null && builds.includes(BUILD);
  await (isLeftOut ? test.step.skip(title, body) : test.step(title, body));
}

type Person = {
  id: string;
  handle: string;
  email: string;
  context: BrowserContext;
  page: Page;
};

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
  const email = `${handle}@example.test`;
  const address = clientAddress(runId);
  const context = await browser.newContext({ extraHTTPHeaders: { 'x-real-ip': address } });
  await signUpThroughApi(context, { email, handle, address });
  const page = context.pages()[0] ?? (await context.newPage());
  context.on('request', (request) => sent.push(request.postData() ?? ''));
  await expect
    .poll(
      async () => {
        const { protectedChats, protectedRecovery } = (await me(page)).flags;
        return { isOpen: protectedChats.enabled, hasPasskeys: protectedRecovery.enabled };
      },
      {
        timeout: SWITCHED_MS,
        message:
          'private chats are open and no passkey keeps any; where one does, private-passkey.spec.ts has run before on this stack, and a new stack is needed',
      },
    )
    .toEqual({ isOpen: true, hasPasskeys: false });
  return { id: (await me(page)).id, handle, email, context, page };
}

/** Signs in as a person does, on the way to the chats or to another page. */
async function signIn(page: Page, email: string, next = '/chats'): Promise<void> {
  await page.goto(`/sign-in?next=${next}`);
  await page.getByTestId(auth.emailOpen).click();
  await page.getByTestId(auth.emailField).fill(email);
  await page.getByTestId(auth.emailContinue).click();
  await expect(page.getByTestId(auth.codeField)).toBeVisible();
  await page.getByTestId(auth.codeField).fill(await readCode(page.request, email));
  await expect(page.getByTestId(auth.codeField)).toHaveCount(0);
  await expect(page).toHaveURL((url) => url.pathname === next);
}

/** On a phone a page under the one in view is kept, out of sight. */
function seen(page: Page, testId: string): Locator {
  return page.getByTestId(testId).filter({ visible: true });
}

/** Whether the menu stands beside the page, and not under it. */
function isWide(page: Page): boolean {
  return (page.viewportSize()?.width ?? 0) >= 1024;
}

function bubble(page: Page, text: string): Locator {
  return seen(page, messages.bubble).filter({ hasText: text });
}

/** The texts of the chat in view, from the top down as they are drawn. */
async function inOrder(page: Page): Promise<string[]> {
  const drawn = await seen(page, messages.bubble).all();
  const found = await Promise.all(
    drawn.map(async (one) => ({
      y: (await one.boundingBox())?.y ?? 0,
      text: await one.innerText(),
    })),
  );
  return found.sort((a, b) => a.y - b.y).map(({ text }) => text.trim());
}

async function say(page: Page, text: string): Promise<void> {
  await seen(page, messages.composer).fill(text);
  await seen(page, messages.send).click();
  await expect(bubble(page, text)).toBeVisible();
}

/** What the server knows of the person's devices. Others can write to them once one has left its keys. */
async function devicesOf(page: Page): Promise<number> {
  const answer = await page.request.get(operationPath('listChatDevices'), {
    headers: await apiHeaders(page),
  });
  if (!answer.ok()) return 0;
  const { entries, packagesLeft } = (await answer.json()) as {
    entries: unknown[];
    packagesLeft: number;
  };
  return packagesLeft === 0 ? 0 : entries.length;
}

/** The browser becomes a device of its person by itself, on a page that is not one of Chats. */
async function reachable(page: Page): Promise<void> {
  await page.goto('/explore');
  await expect.poll(() => devicesOf(page), { timeout: OPENED_MS }).toBeGreaterThan(0);
  await expect(page).toHaveURL(/\/explore/u);
}

/** The row of the menu that leads to Chats, or to Explore. */
function menuItem(page: Page, name: 'chats' | 'explore'): Locator {
  return seen(page, (isWide(page) ? shell.rail : shell.tab).id(name));
}

async function signOut(page: Page): Promise<void> {
  await page.goto('/settings');
  await page.getByTestId(settings.logout).click();
  await expect(page).toHaveURL(/^https?:\/\/[^/]+\/$/u);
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

  await test.step('who is here can be written to on any page, and a press on a person opens the chat', async () => {
    await reachable(b.page);
    await writeTo(a.page, b);
    await expect(seen(a.page, messages.composer)).toBeVisible({ timeout: OPENED_MS });
    await expect(a.page.getByRole('dialog')).toHaveCount(0);
    await expectNoA11yViolations(a.page);
  });

  await test.step('a first message stands in the list like every other, and is accepted over the chat', async () => {
    await say(a.page, HELLO);
    // They stand on another page, and never were in Chats.
    await expect(seen(b.page, messages.unreadBadge)).toBeVisible({ timeout: OPENED_MS });
    await menuItem(b.page, 'chats').click();
    await expect(seen(b.page, sealed.card)).toHaveCount(0);
    const row = seen(b.page, messages.row);
    await expect(row).toContainText(HELLO, { timeout: LIVE_MS });
    // A way from before leads to the same list.
    await b.page.goto('/chats/requests');
    await expect(b.page).toHaveURL(/\/chats$/u);
    await expect(row).toContainText(HELLO, { timeout: OPENED_MS });
    await expectNoA11yViolations(b.page);
    await expect(row).toHaveAccessibleName(UNREAD);
    const told: string[] = [];
    b.context.on('request', (request) => {
      if (/\/read$/u.test(new URL(request.url()).pathname)) told.push(request.url());
    });
    await row.click();
    await expect(bubble(b.page, HELLO)).toBeVisible();
    const bar = seen(b.page, messages.request);
    await expect(bar).toBeVisible();
    await expect(seen(b.page, messages.composer)).toBeVisible();
    await expectNoA11yViolations(b.page);
    // Looked at, it is not new any more on this device, and who wrote it hears nothing of that.
    await b.page.goBack();
    await expect(b.page).toHaveURL(/\/chats$/u);
    await expect(row).toContainText(HELLO, { timeout: OPENED_MS });
    await expect(row).not.toHaveAccessibleName(UNREAD);
    await row.click();
    await expect(bubble(b.page, HELLO)).toBeVisible();
    await expect(seen(a.page, messages.seen)).toHaveCount(0);
    expect(told).toEqual([]);
    await seen(b.page, messages.requestAccept).click();
    await expect(bar).toHaveCount(0);
    await expect(seen(b.page, messages.composer)).toBeVisible();
    await expect.poll(() => told.length, { timeout: LIVE_MS }).toBeGreaterThan(0);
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

  await test.step('an office is shared as an encrypted message, and only its page tells what it is', async () => {
    const chat = a.page.url();
    await a.page.goto(`/office/${readSeedFacts().officeWithDeadline}`);
    await seen(a.page, office.share).click();
    await a.page.getByTestId(share.message).click();
    await expect(a.page).toHaveURL(
      (url) => url.pathname === '/chats' && url.searchParams.has('share'),
    );
    await seen(a.page, messages.pickerRow).first().click();
    await expect(seen(a.page, messages.attachment)).toBeVisible({ timeout: OPENED_MS });
    const before = sent.length;
    await seen(a.page, messages.composer).fill(SHARED);
    await seen(a.page, messages.send).click();
    for (const { page } of [a, b]) {
      await expect(bubble(page, SHARED)).toBeVisible({ timeout: LIVE_MS });
      const card = seen(page, messages.shared);
      await expect(card).toContainText(t('messages:sharedPage.office'));
      // It has its name from the message; without one it says what a press does.
      await expect(card).not.toContainText(t('messages:sharedPage.open'));
      const href = (await card.getAttribute('href')) ?? '';
      expect(href).toMatch(/^\/office\/[0-9a-f-]{36}$/u);
      // Which office it is was in no request.
      const id = href.split('/').at(-1) ?? '';
      expect(sent.slice(before).filter((body) => body.includes(id))).toEqual([]);
    }
    await a.page.goto(chat);
    await expect(bubble(a.page, SHARED)).toBeVisible({ timeout: OPENED_MS });
  });

  await test.step('what is written without a connection leaves once there is one', async () => {
    await a.context.setOffline(true);
    await say(a.page, OFFLINE);
    // Beside it, on a wide window, the list says so as well.
    await expect(bubble(a.page, OFFLINE).getByText(t('sealed:sending.waiting'))).toBeVisible({
      timeout: LIVE_MS,
    });
    await say(b.page, WHILE_AWAY);
    await expect(bubble(b.page, OFFLINE)).toHaveCount(0);
    await a.context.setOffline(false);
    await expect(bubble(b.page, OFFLINE)).toBeVisible({ timeout: LIVE_MS * 2 });
    await expect(bubble(a.page, WHILE_AWAY)).toBeVisible({ timeout: LIVE_MS });
    await expect(a.page.getByText(t('sealed:sending.waiting'))).toHaveCount(0);
  });

  await test.step('on another page Chats says that something is new, and not once they were opened', async () => {
    const item = (name: 'chats' | 'explore'): Locator => menuItem(a.page, name);
    const badge = seen(a.page, messages.unreadBadge);
    const chats = t('common:ui.nav.chats');
    const isNew = t('common:ui.nav.itemNew', { item: chats });
    const toChats = async (text: string): Promise<void> => {
      await item('chats').click();
      await expect(seen(a.page, messages.row)).toContainText(text, { timeout: OPENED_MS });
      await expect(badge).toHaveCount(0);
    };

    // The chats of this device still run, and are not to take the text before anybody was told.
    await a.page.goto('/chats');
    await expect(seen(a.page, messages.row)).toBeVisible({ timeout: OPENED_MS });
    await item('explore').click();
    await expect(a.page).toHaveURL(/\/explore/u);
    await expect(badge).toHaveCount(0);
    await say(b.page, ELSEWHERE);
    await expect(badge).toBeVisible({ timeout: LIVE_MS });
    await expect(badge).toHaveText('');
    await expect(item('chats')).toHaveAccessibleName(isNew);
    await expectNoA11yViolations(a.page);
    await toChats(ELSEWHERE);

    // Written while the app was closed, and nothing of the chats is loaded by the page it opens with.
    await a.page.goto('about:blank');
    await say(b.page, CLOSED);
    await a.page.goto('/explore');
    await expect(badge).toBeVisible({ timeout: OPENED_MS });
    await expect(item('chats')).toHaveAccessibleName(isNew);
    await toChats(CLOSED);
    await seen(a.page, messages.row).click();
    await expect(bubble(a.page, CLOSED)).toBeVisible();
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

  await test.step('a sign-out is one press, and the chats are there again after signing in', async () => {
    const second = await a.context.newPage();
    await second.goto('/chats');
    await expect(seen(second, messages.row)).toContainText(AGAIN, { timeout: OPENED_MS });
    const kept = { databases: [`private-chats/${a.id}`], keys: 1, tab: [] };
    await signOut(a.page);
    await expect(second).toHaveURL(/\/sign-in/u);
    for (const page of [a.page, second]) expect(await leftIn(page)).toEqual(kept);
    await second.close();
    await signIn(a.page, a.email);
    await expect(seen(a.page, messages.row)).toContainText(AGAIN, { timeout: OPENED_MS });
  });

  // Nothing of what they wrote was in any request of either browser.
  for (const word of WORDS) expect(sent.filter((body) => body.includes(word))).toEqual([]);
  for (const context of [a.context, b.context]) await context.close();
}

async function sessions(browser: Browser): Promise<void> {
  const a = await somebody(browser, []);
  const b = await somebody(browser, []);
  const c = await somebody(browser, []);
  const nameOf = ({ id }: Person): string => `private-chats/${id}`;

  await test.step('a session that ran out leaves the chats closed, and the next person sees nothing', async () => {
    await reachable(b.page);
    await reachable(a.page);
    await writeTo(a.page, b);
    await say(a.page, HELLO);
    await a.context.clearCookies();
    await a.page.goto('/chats');
    await expect(a.page).toHaveURL(/\/sign-in/u);
    expect(await leftIn(a.page)).toMatchObject({ databases: [nameOf(a)], keys: 1 });

    // They have their own here at once, beside those of the one before.
    await signIn(a.page, c.email);
    await expect.poll(() => devicesOf(a.page), { timeout: OPENED_MS }).toBe(1);
    await expect(seen(a.page, messages.row)).toHaveCount(0);
    for (const word of [HELLO, b.handle]) await expect(a.page.getByText(word)).toHaveCount(0);
    expect((await leftIn(a.page)).databases.sort()).toEqual([nameOf(a), nameOf(c)].sort());
    await a.context.clearCookies();
  });

  await test.step('the same person finds them again, without a question', async () => {
    await signIn(a.page, a.email);
    await expect(seen(a.page, messages.row)).toContainText(HELLO, { timeout: OPENED_MS });
    await expect(a.page.getByTestId(sealed.card)).toHaveCount(0);
  });

  await test.step('a store that was emptied, with the session kept, ends at the chats all the same', async () => {
    await a.page.evaluate(() => {
      localStorage.clear();
      sessionStorage.clear();
    });
    await a.page.goto('/chats');
    await expect(seen(a.page, messages.row)).toContainText(HELLO, { timeout: OPENED_MS });
    await expect(a.page).toHaveURL(/\/chats$/u);
    // What the server draws for a visitor never stands here.
    await expect(a.page.locator('#os-hero')).toHaveCount(0);
  });

  await test.step('logged out everywhere from another browser, this one keeps them, closed', async () => {
    await a.page.close();
    const other = await browser.newContext();
    const there = await other.newPage();
    await signIn(there, a.email);
    const ended = await there.request.post(operationPath('logoutAll'), {
      headers: await apiHeaders(there),
      data: { store: null },
    });
    expect(ended.status()).toBe(204);
    // The next time the app runs here, on whatever page.
    const page = await a.context.newPage();
    await page.goto('/');
    await expect
      .poll(async () => (await leftIn(page)).databases.sort())
      .toEqual([nameOf(a), nameOf(c)].sort());
    await expect(page.getByText(HELLO)).toHaveCount(0);
    // Without a passkey, and with no other device that could say yes, nothing opens them, and it says so.
    await signIn(page, a.email);
    await expect(seen(page, unlock.locked)).toBeVisible({ timeout: OPENED_MS });
    await expect(seen(page, unlock.startOver)).toBeVisible();
    await expect(seen(page, unlock.sayYes)).toHaveCount(0);
    await expect(seen(page, messages.row)).toHaveCount(0);
    expect((await leftIn(page)).databases).toContain(nameOf(a));
    await other.close();
  });
  for (const { context } of [a, b, c]) await context.close();
}

/** A way to sign in goes in one browser, and the other one is logged out with it. */
async function wayRemoved(browser: Browser): Promise<void> {
  const a = await somebody(browser, []);
  const b = await somebody(browser, []);
  await reachable(b.page);
  await reachable(a.page);
  await writeTo(a.page, b);
  await say(a.page, HELLO);
  await b.page.goto('/chats');
  await seen(b.page, messages.row).click();
  await seen(b.page, messages.requestAccept).click();
  await say(b.page, ANSWER);
  await expect(bubble(a.page, ANSWER)).toBeVisible({ timeout: LIVE_MS });
  const kept = await leftIn(a.page);
  expect(kept.databases).toEqual([`private-chats/${a.id}`]);
  const other = await browser.newContext();
  const there = await other.newPage();

  await test.step('a passkey is added and removed in another browser', async () => {
    await authenticator(there);
    await signIn(there, a.email, '/settings/account');
    await there.getByTestId(settings.accountAddPasskey).click();
    await expect(there.getByTestId(settings.accountPasskey)).toBeVisible();
    await there.getByTestId(settings.accountRemovePasskey).click();
    await there.getByTestId(auth.reauthEmail).click();
    await expect(there.getByTestId(auth.codeField)).toBeVisible();
    await there.getByTestId(auth.codeField).fill(await readCode(there.request, a.email));
    await expect(there.getByTestId(settings.accountPasskey)).toHaveCount(0);
  });

  await test.step('this one is logged out, says why, and keeps the chats, closed', async () => {
    await expect(a.page).toHaveURL(/\/sign-in/u, { timeout: LIVE_MS });
    await expect(a.page.getByText(t('errors:session_closed_way_removed'))).toBeVisible();
    await expect(a.page.getByText(ANSWER)).toHaveCount(0);
    expect(await leftIn(a.page)).toEqual(kept);
    await say(b.page, WHILE_AWAY);
  });

  await test.step('the same person signs in: all of it is there, the new text too, and both write on', async () => {
    await signIn(a.page, a.email);
    const row = seen(a.page, messages.row);
    await expect(row).toContainText(WHILE_AWAY, { timeout: OPENED_MS });
    await expect(seen(a.page, sealed.card)).toHaveCount(0);
    await row.click();
    for (const word of [HELLO, ANSWER, WHILE_AWAY]) {
      await expect(bubble(a.page, word)).toBeVisible({ timeout: OPENED_MS });
    }
    await say(a.page, AGAIN);
    await expect(bubble(b.page, AGAIN)).toBeVisible({ timeout: LIVE_MS });
    await say(b.page, CLOSED);
    await expect(bubble(a.page, CLOSED)).toBeVisible({ timeout: LIVE_MS });
  });
  for (const context of [a.context, b.context, other]) await context.close();
}

/** What is written with the arrow, and where the keyboard is then; in the end somebody is reported. */
async function writesOn(browser: Browser): Promise<void> {
  const other = await somebody(browser, []);
  const writer = await somebody(browser, []);
  const third = await somebody(browser, []);
  // Whom one follows stands in the list at once. The device knows nobody yet, and asks all the same.
  for (const { id } of [writer, third]) {
    const followed = await other.context.request.post(pathOf('followUser', id), {
      headers: await apiHeaders(other.page),
    });
    expect(followed.ok(), 'the writer is followed').toBe(true);
  }
  for (const { page } of [other, writer, third]) await reachable(page);
  await writeTo(third.page, other);
  await say(third.page, HELLO);
  const { page } = writer;
  const isMouse = isWide(page);
  const send = async (from: Page, text: string): Promise<void> => {
    await from.keyboard.type(text);
    await seen(from, messages.send).click();
    await expect(bubble(from, text)).toHaveCount(1);
  };

  await test.step('the next words need no press, also after the first message', async () => {
    await writeTo(page, other);
    const field = seen(page, messages.composer);
    await field.click();
    for (const text of ['First', 'Second']) {
      await send(page, text);
      await expect(field).toBeFocused();
    }
    // Whoever put the keyboard away before the press does not get it back; a mouse has none.
    await page.keyboard.type('Third');
    await field.blur();
    await seen(page, messages.send).click();
    await expect(bubble(page, 'Third')).toHaveCount(1);
    await (isMouse ? expect(field) : expect(field).not).toBeFocused();
  });

  await test.step('it brings no keyboard up in the next chat that is opened', async () => {
    await other.page.goto('/chats');
    const rows = seen(other.page, messages.row);
    await rows.filter({ hasText: 'Third' }).click();
    await expect(bubble(other.page, 'Third')).toBeVisible();
    expect(await inOrder(other.page), 'in the order they were written').toEqual([
      'First',
      'Second',
      'Third',
    ]);
    await seen(other.page, messages.requestAccept).click();
    await seen(other.page, messages.composer).click();
    await send(other.page, 'Fourth');
    if (isMouse) return;
    await other.page.goBack();
    await rows.filter({ hasText: HELLO }).click();
    await expect(bubble(other.page, HELLO)).toBeVisible();
    await seen(other.page, messages.requestAccept).click();
    await expect(seen(other.page, messages.composer)).toBeVisible();
    await expect(seen(other.page, messages.composer)).not.toBeFocused();
  });

  await test.step('a report names the account and nothing else, and blocks it as well', async () => {
    const reported = page.waitForRequest(
      (request) => new URL(request.url()).pathname === operationPath('reportFromProtectedChat'),
    );
    const blocked = page.waitForRequest(
      (request) =>
        request.method() !== 'DELETE' &&
        new URL(request.url()).pathname === pathOf('blockUser', other.id),
    );
    // With the first message the two have a conversation, and its page offers all that one does.
    await expect(page).toHaveURL(/\/chats\/dm\/[0-9a-f-]+$/u);
    await openMenuItem(page, t('sealed:report.report'));
    await page.getByTestId(sealed.reportConfirm).click();
    const said = (await reported).postDataJSON() as Record<string, unknown>;
    expect(Object.keys(said).sort()).toEqual(['id', 'person']);
    expect(said['person']).toBe(other.id);
    expect((await (await blocked).response())?.ok()).toBe(true);
    await expect(page).toHaveURL(/\/chats$/u);
    await expect(seen(page, messages.row)).toHaveCount(0);
  });
  for (const { context } of [other, writer, third]) await context.close();
}

/** Somebody lost the browser their chats were in, and begins anew in another one. */
async function freshStart(browser: Browser): Promise<void> {
  const a = await somebody(browser, []);
  const b = await somebody(browser, []);
  const other = await browser.newContext();
  const page = await other.newPage();

  await reachable(b.page);
  await reachable(a.page);
  await writeTo(a.page, b);
  await say(a.page, HELLO);
  await b.page.goto('/chats');
  await seen(b.page, messages.row).click();
  await seen(b.page, messages.requestAccept).click();
  await say(b.page, ANSWER);

  await test.step('another browser says that the chats are not in it, and never takes them by itself', async () => {
    await signIn(page, a.email);
    await expect(seen(page, sealed.card)).toContainText(t('sealed:card.notHere'));
    await expect(page.getByText(ANSWER)).toHaveCount(0);
    await expectNoA11yViolations(page);
  });

  await test.step('a fresh start brings nothing back, and new messages arrive', async () => {
    await seen(page, sealed.card)
      .getByRole('button', { name: t('unlock:startOver') })
      .click();
    await expectNoA11yViolations(page);
    // What is written before the server has the new device is still for the old one alone.
    const isFresh = page.waitForResponse(
      (answer) => answer.url().endsWith('/chat-devices/reset') && answer.ok(),
    );
    await page.getByTestId(sealed.fresh).click();
    await isFresh;
    await say(b.page, AFTER);
    const row = seen(page, messages.row);
    await expect(row).toContainText(AFTER, { timeout: OPENED_MS });
    await row.click();
    await expect(bubble(page, AFTER)).toBeVisible();
    await expect(seen(page, messages.bubble)).toHaveCount(1);
    // Who starts fresh knows nobody any more: the first message of each one asks again.
    await seen(page, messages.requestAccept).click();
    await say(page, AGAIN);
    await expect(bubble(b.page, AGAIN)).toBeVisible({ timeout: LIVE_MS });
  });

  await test.step('the browser from before is logged out, and keeps its chats for the same person', async () => {
    await a.page.goto('/chats');
    await expect(a.page).toHaveURL(/\/sign-in/u);
    for (const text of WORDS) await expect(a.page.getByText(text)).toHaveCount(0);
    expect((await leftIn(a.page)).databases).toEqual([`private-chats/${a.id}`]);
    await signIn(a.page, a.email);
    await expect(seen(a.page, sealed.card)).toBeVisible({ timeout: OPENED_MS });
    await expect(seen(a.page, messages.row)).toContainText(ANSWER);
    await expect(a.page.getByText(AFTER)).toHaveCount(0);
  });

  await stepBeyond(NO_LIST_NAME, 'it says once that the chats were started fresh', async () => {
    const card = seen(a.page, sealed.card);
    await expect(card).toContainText(STARTED_FRESH);
    await card.getByRole('button', { name: t('common:ui.close') }).click();
    await a.page.reload();
    await expect(card).toContainText(t('sealed:card.replaced'), { timeout: OPENED_MS });
    await expect(card.getByRole('button', { name: t('unlock:startOver') })).toBeVisible();
    await expect(a.page.getByText(STARTED_FRESH)).toHaveCount(0);
  });
  for (const context of [a.context, b.context, other]) await context.close();
}

/** Somebody writes to a person who has not been here since private chats are open. */
async function firstTextWaits(browser: Browser): Promise<void> {
  const a = await somebody(browser, []);
  const b = await somebody(browser, []);
  const { page } = a;
  const waits = t('sealed:sending.waiting');
  await reachable(page);
  await writeTo(page, b);
  await say(page, HELLO);
  await expect(bubble(page, HELLO).getByText(waits)).toBeVisible({ timeout: LIVE_MS });
  await expect(page).toHaveURL(new RegExp(`/chats/dm/to-${b.id}$`, 'u'));

  await test.step('after a reload its page has the text and the person, and says that it waits', async () => {
    await page.reload();
    await expect(bubble(page, HELLO)).toBeVisible({ timeout: OPENED_MS });
    await expect(seen(page, messages.threadProfile)).toContainText(b.handle);
    await expect(bubble(page, HELLO).getByText(waits)).toBeVisible();
    await expect(seen(page, messages.composer)).toBeVisible();
    await expectNoA11yViolations(page);
  });

  await test.step('it stands in the list, which says so too, and leads there', async () => {
    await page.goto('/chats');
    const row = seen(page, messages.row);
    await expect(row).toContainText(waits, { timeout: OPENED_MS });
    await expect(row).toContainText(b.handle);
    await row.click();
    await expect(bubble(page, HELLO)).toBeVisible();
  });

  await test.step('it leaves by itself once the other one is here, whatever page either is on', async () => {
    const there = b.page;
    await page.goto('/explore');
    await signOut(there);
    await signIn(there, b.email, '/explore');
    await expect.poll(() => devicesOf(there), { timeout: OPENED_MS }).toBe(1);
    await expect(seen(there, messages.unreadBadge)).toBeVisible({ timeout: LEAVES_MS });
    await expect(there).toHaveURL(/\/explore/u);
    await expect(page).toHaveURL(/\/explore/u);
    await menuItem(page, 'chats').click();
    await seen(page, messages.row).click();
    await expect(bubble(page, HELLO)).toBeVisible({ timeout: OPENED_MS });
    await expect(page.getByText(waits)).toHaveCount(0);
    await menuItem(there, 'chats').click();
    await expect(seen(there, messages.row)).toContainText(HELLO, { timeout: OPENED_MS });
    await seen(there, messages.row).click();
    await seen(there, messages.requestAccept).click();
    await say(there, ANSWER);
    await expect(bubble(page, ANSWER)).toBeVisible({ timeout: LIVE_MS });
  });
  for (const { context } of [a, b]) await context.close();
}

/**
 * Two accounts take turns in one browser, as somebody does who tries it out alone. An address gets three
 * codes in an hour, the one of the sign-up among them: nobody signs in more than twice here, and the
 * second one comes with the session of their sign-up at first.
 */
async function takingTurns(browser: Browser): Promise<void> {
  const a = await somebody(browser, []);
  const b = await somebody(browser, []);
  const { page } = a;
  const waits = page.getByText(t('sealed:sending.waiting'));

  await test.step('one writes to somebody who was never here, and signs out', async () => {
    await reachable(page);
    await writeTo(page, b);
    await say(page, HELLO);
    await expect(waits.first()).toBeVisible({ timeout: LIVE_MS });
    await signOut(page);
  });

  await test.step('who is here after somebody else can be written to from then on', async () => {
    const session = await b.context.cookies();
    await b.context.close();
    // A late answer to the one who has just signed out may still take the cookie away.
    await expect(async () => {
      await a.context.addCookies(session);
      await page.goto('/chats');
      expect((await me(page)).id).toBe(b.id);
    }).toPass({ timeout: OPENED_MS });
    await expect.poll(() => devicesOf(page), { timeout: OPENED_MS }).toBe(1);
    await expect(page.getByText(HELLO)).toHaveCount(0);
    await signOut(page);
  });

  await test.step('what waited leaves by itself once its writer is back', async () => {
    await signIn(page, a.email);
    await expect(seen(page, messages.row)).toContainText(HELLO, { timeout: OPENED_MS });
    await expect(waits).toHaveCount(0, { timeout: LEAVES_MS });
    await seen(page, messages.row).click();
    await expect(bubble(page, HELLO)).toBeVisible();
    await expect(page).toHaveURL(/\/chats\/dm\/[0-9a-f-]{36}$/u, { timeout: OPENED_MS });
    await signOut(page);
  });

  await test.step('the other one signs in, accepts and answers', async () => {
    await signIn(page, b.email);
    await expect(page.getByText(HELLO)).toHaveCount(0);
    await page.goto('/chats');
    await seen(page, messages.row).click();
    await expect(bubble(page, HELLO)).toBeVisible({ timeout: OPENED_MS });
    await seen(page, messages.requestAccept).click();
    await say(page, ANSWER);
    await expect(waits).toHaveCount(0);
    await page.goto('/chats');
    await expect(seen(page, messages.row)).toContainText(ANSWER, { timeout: OPENED_MS });
    await signOut(page);
  });

  await test.step('who removes theirs loses them alone, and stays signed in', async () => {
    await signIn(page, a.email);
    await expect(seen(page, messages.row)).toContainText(ANSWER, { timeout: OPENED_MS });
    await seen(page, messages.row).click();
    for (const word of [HELLO, ANSWER]) await expect(bubble(page, word)).toBeVisible();
    // The page of the places is closed: its address leads back, and the row asks here.
    await page.goto('/settings/devices');
    await expect(page).toHaveURL(/\/settings$/u);
    await page.getByTestId(settings.removeChats).click();
    await page.getByTestId(settings.removeChatsConfirm).click();
    await expect(page.getByTestId(settings.removeChats)).toHaveCount(0);
    await page.goto('/chats');
    await expect(seen(page, sealed.card)).toBeVisible({ timeout: OPENED_MS });
    await expect(page.getByText(ANSWER)).toHaveCount(0);
    await signOut(page);
    await signIn(page, b.email);
    await expect(seen(page, messages.row)).toContainText(ANSWER, { timeout: OPENED_MS });
    await seen(page, messages.row).click();
    for (const word of [HELLO, ANSWER]) await expect(bubble(page, word)).toBeVisible();
  });
  await a.context.close();
}

/** Somebody is blocked and unblocked in one window that is never loaded again. */
async function blockedAndBack(browser: Browser): Promise<void> {
  const a = await somebody(browser, []);
  const b = await somebody(browser, []);
  const { page } = a;
  const blockItem = t('common:block', { handle: b.handle });
  await reachable(b.page);
  await reachable(page);
  await writeTo(page, b);
  await say(page, HELLO);
  await b.page.goto('/chats');
  await seen(b.page, messages.row).click();
  // An answer is a yes as well.
  await expect(seen(b.page, messages.request)).toBeVisible({ timeout: OPENED_MS });
  await say(b.page, ANSWER);
  await expect(seen(b.page, messages.request)).toHaveCount(0);
  await expect(bubble(page, ANSWER)).toBeVisible({ timeout: LIVE_MS });
  let starts = 0;
  page.on('load', () => {
    starts += 1;
  });
  const go = async (name: string): Promise<void> => {
    await seen(page, shell.rail.id(name)).click();
  };
  const unblock = async (): Promise<void> => {
    await go('profile');
    await seen(page, profile.settings).click();
    await seen(page, settings.rowBlocked).click();
    await seen(page, settings.blockedUnblock).click();
    await expect(seen(page, settings.blockedUnblock)).toHaveCount(0);
    await go('chats');
  };

  await test.step('unblocked in Settings, the chat has its history, and takes and shows new texts', async () => {
    await openMenuItem(page, blockItem);
    await page.getByTestId(safety.blockConfirm).click();
    await expect(page).toHaveURL(/\/chats$/u);
    await expect(seen(page, messages.row)).toHaveCount(0);
    await unblock();
    await seen(page, messages.row).click();
    for (const word of [HELLO, ANSWER]) await expect(bubble(page, word)).toBeVisible();
    await say(page, AFTER);
    // Their page of the chat stood open all the while.
    await expect(bubble(b.page, AFTER)).toBeVisible({ timeout: OPENED_MS });
  });

  await test.step('blocked on their profile, the chat is gone from the list as well', async () => {
    await seen(page, messages.threadProfile).click();
    await seen(page, profile.more).click();
    await page.getByRole('menuitem', { name: blockItem }).click();
    await page.getByTestId(safety.blockConfirm).click();
    await expect(seen(page, profile.unblock)).toBeVisible();
    await go('chats');
    await expect(page).toHaveURL(/\/chats$/u);
    await expect(seen(page, messages.row)).toHaveCount(0);
    await unblock();
    await expect(seen(page, messages.row)).toContainText(AFTER);
  });
  expect(starts, 'the window was never loaded again').toBe(0);
  for (const { context } of [a, b]) await context.close();
}

/** The server names somebody else as the person of a private chat. */
async function mixedUp(browser: Browser): Promise<void> {
  const sent: string[] = [];
  const a = await somebody(browser, sent);
  const b = await somebody(browser, sent);
  const c = await somebody(browser, sent);
  const { page } = a;

  await reachable(b.page);
  await reachable(page);
  await writeTo(page, b);
  await say(page, HELLO);
  await page.goto('/chats');
  await expect(seen(page, messages.row)).toContainText(HELLO, { timeout: OPENED_MS });
  await seen(page, messages.row).click();
  await expect(bubble(page, HELLO)).toBeVisible();
  // The page of a chat that has just begun is named after the person until the server has named it.
  await expect(page).toHaveURL(/\/chats\/dm\/[0-9a-f-]{36}$/u, { timeout: LIVE_MS });
  const chat = new URL(page.url()).pathname;
  const id = chat.split('/').at(-1) ?? '';

  const list = `**${operationPath('listChats')}*`;
  const one = `**${pathOf('getConversation', id)}`;
  await page.route(list, async (route) => {
    const answer = await route.fetch();
    const said = ChatsPageSchema.parse(await answer.json());
    const threads = said.threads.map((row) =>
      row.id === id ? { ...row, title: c.handle, personId: c.id } : row,
    );
    await route.fulfill({ response: answer, json: { ...said, threads } });
  });
  await page.route(one, async (route) => {
    const answer = await route.fetch();
    const said = ConversationViewSchema.parse(await answer.json());
    const other = { ...said.other, id: c.id, handle: c.handle, name: c.handle };
    await route.fulfill({ response: answer, json: { ...said, other } });
  });

  await test.step('the words of one person never stand under the name of another', async () => {
    await page.goto('/chats');
    const row = seen(page, messages.row);
    await expect(row).toContainText(c.handle, { timeout: OPENED_MS });
    await page.goto(chat);
    await expect(page.getByText(t('sealed:shut.unsure'))).toBeVisible({ timeout: OPENED_MS });
    await expect(seen(page, messages.composer)).toHaveCount(0);
    await expect(page.getByText(HELLO)).toHaveCount(0);
    await expectNoA11yViolations(page);
  });

  await test.step('another account under a known name is told of before the first word', async () => {
    const search = `**${operationPath('search')}?*`;
    await page.route(search, async (route) => {
      const answer = await route.fetch();
      const body = (await answer.text()).replaceAll(c.handle, b.handle);
      await route.fulfill({ response: answer, body });
    });
    await page.goto('/chats');
    await seen(page, messages.newMessage).first().click();
    // Pressed before the page knows that groups are closed here, the sheet asks for the kind first.
    const [direct, find] = [seen(page, messages.newDirect), seen(page, messages.pickerSearch)];
    await expect(direct.or(find)).toBeVisible();
    if (await direct.isVisible()) await direct.click();
    await find.fill(c.handle);
    const row = seen(page, messages.pickerRow).filter({ hasText: b.handle });
    await expect(row).toHaveCount(1);
    await row.click();
    await expect(page).toHaveURL(new RegExp(`/chats/dm/to-${c.id}$`, 'u'));
    await expect(seen(page, messages.composer)).toBeVisible({ timeout: OPENED_MS });
    await expect(page.getByText(t('sealed:line.alsoNamed', { handle: b.handle }))).toBeVisible();
    await expect(seen(page, messages.bubble)).toHaveCount(0);
    await page.unroute(search);
  });

  await test.step('a Me that names somebody who did not sign in opens no field', async () => {
    const mine = `**${operationPath('getMe')}`;
    // An answer that is still on its way through them comes first.
    await page.unrouteAll({ behavior: 'wait' });
    await page.goto(chat);
    await expect(seen(page, messages.composer)).toBeVisible({ timeout: OPENED_MS });
    await page.route(mine, async (route) => {
      const answer = await route.fetch();
      const said = MeSchema.parse(await answer.json());
      const off = { enabled: false, message: null };
      const flags = { ...said.flags, protectedChats: off, protectedOnly: off };
      await route.fulfill({ response: answer, json: { ...said, id: c.id, flags } });
    });
    let starts = 0;
    page.on('load', () => {
      starts += 1;
    });
    await page.goto(chat);
    await expect(page.getByText(t('sealed:shut.paused'))).toBeVisible({ timeout: OPENED_MS });
    await expect(seen(page, messages.composer)).toHaveCount(0);
    // It starts over once, and not again and again.
    await expect.poll(() => starts, { timeout: LIVE_MS }).toBe(2);
    await expect(page.getByText(t('sealed:shut.paused'))).toBeVisible({ timeout: OPENED_MS });
    await expect(seen(page, messages.composer)).toHaveCount(0);
    expect(starts).toBe(2);
    await page.unroute(mine);
  });

  await test.step('with the right name the chat is there again', async () => {
    await page.reload();
    await expect(bubble(page, HELLO)).toBeVisible({ timeout: OPENED_MS });
    await expect(page.getByText(t('sealed:shut.unsure'))).toHaveCount(0);
  });
  expect(sent.filter((body) => body.includes(HELLO))).toEqual([]);
  for (const { context } of [a, b, c]) await context.close();
}

/** Both write first, and neither knows of the other. */
async function sameMoment(browser: Browser): Promise<void> {
  const a = await somebody(browser, []);
  const b = await somebody(browser, []);
  await reachable(a.page);
  await reachable(b.page);
  await writeTo(a.page, b);
  await writeTo(b.page, a);
  await seen(a.page, messages.composer).fill(HELLO);
  await seen(b.page, messages.composer).fill(ANSWER);
  await Promise.all([a, b].map(({ page }) => seen(page, messages.send).click()));
  // A page that is left before its words are drawn may not have stored them.
  await expect(bubble(a.page, HELLO)).toBeVisible();
  await expect(bubble(b.page, ANSWER)).toBeVisible();

  await test.step('one of them has the request of the other, and loses no words of their own', async () => {
    const accept = (page: Page): Locator => seen(page, messages.requestAccept);
    // Whichever of the two has it first.
    const page = await Promise.any(
      [a.page, b.page].map(async (each) => {
        await expect(accept(each)).toBeVisible({ timeout: OPENED_MS * 2 });
        return each;
      }),
    );
    await accept(page).click();
    await expect(accept(page)).toHaveCount(0);
    await expect(seen(page, messages.composer)).toBeVisible();
  });

  await test.step('both have both messages, in one chat', async () => {
    for (const { page } of [a, b]) {
      await page.goto('/chats');
      await expect(seen(page, messages.row)).toHaveCount(1, { timeout: OPENED_MS });
      await seen(page, messages.row).click();
      for (const word of [HELLO, ANSWER]) {
        await expect(bubble(page, word)).toBeVisible({ timeout: OPENED_MS });
      }
      await expect(page.getByText(t('sealed:sending.waiting'))).toHaveCount(0, {
        timeout: OPENED_MS,
      });
    }
  });
  for (const { context } of [a, b]) await context.close();
}

/** The server says once that a change of a chat was lost, while a request waits in it. */
async function lostWhileAsked(browser: Browser): Promise<void> {
  const a = await somebody(browser, []);
  const b = await somebody(browser, []);
  const told: string[] = [];
  b.context.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (request.method() === 'POST' && /\/(read|accept)$/u.test(pathname)) told.push(pathname);
  });
  await reachable(b.page);
  await reachable(a.page);
  await writeTo(a.page, b);
  await say(a.page, HELLO);
  await b.page.goto('/chats');
  await seen(b.page, messages.row).click();
  await expect(bubble(b.page, HELLO)).toBeVisible({ timeout: OPENED_MS });
  await expect(seen(b.page, messages.requestAccept)).toBeVisible();

  let lies = 0;
  const waiting = `**${operationPath('readChatEnvelopes')}`;
  await b.page.route(waiting, async (route) => {
    const answer = await route.fetch();
    if (!answer.ok()) return route.fulfill({ response: answer });
    const said = (await answer.json()) as { queues: { head: number }[] };
    if (lies > 0 || said.queues.length === 0) return route.fulfill({ response: answer });
    lies += 1;
    const queues = said.queues.map((one) => ({ ...one, ended: one.head, lostChange: true }));
    return route.fulfill({ response: answer, json: { ...said, queues } });
  });
  await say(a.page, WHILE_AWAY);
  await expect.poll(() => lies, { timeout: OPENED_MS }).toBe(1);

  await test.step('it is still a request, and nobody is told otherwise', async () => {
    // Each start of the page is a round of its own, in which the device would mend the chat.
    for (let round = 0; round < 3; round += 1) {
      await b.page.reload();
      await expect(bubble(b.page, HELLO)).toBeVisible({ timeout: OPENED_MS });
      await b.page.waitForTimeout(LIVE_MS / 3);
      await expect(seen(b.page, messages.requestAccept)).toBeVisible();
    }
    expect(told).toEqual([]);
    await expect(seen(a.page, messages.seen)).toHaveCount(0);
  });

  await test.step('once it is accepted the gap has its line, and nobody is told that it was read', async () => {
    // Nobody can say any more what the keys of the lost change were for: the text is not shown as good.
    await expect(b.page.getByText(/ are missing\.$/u)).toBeVisible();
    await seen(b.page, messages.requestAccept).click();
    // Read is what arrived: "Seen" stands under the first text, and never under the lost one.
    await expect(seen(a.page, messages.seen)).toBeVisible({ timeout: LIVE_MS });
    const [mark, lost] = [seen(a.page, messages.seen), bubble(a.page, WHILE_AWAY)];
    expect((await mark.boundingBox())?.y).toBeLessThan((await lost.boundingBox())?.y ?? 0);
    await say(b.page, ANSWER);
  });

  await stepBeyond(NO_REPAIR, 'what is written then arrives on both sides', async () => {
    await expect(bubble(a.page, ANSWER)).toBeVisible({ timeout: OPENED_MS });
    await say(a.page, AFTER);
    await expect(bubble(b.page, AFTER)).toBeVisible({ timeout: OPENED_MS });
    await expect(bubble(b.page, HELLO)).toBeVisible();
    await expect(bubble(b.page, WHILE_AWAY)).toHaveCount(0);
  });

  const unread = a.page.getByText(t('sealed:sending.maybeUnread'));
  await stepBeyond(
    NO_REPAIR,
    'who wrote the lost text learns of it, and sends it again',
    async () => {
      await expect(unread.last()).toBeVisible();
      const marked = await unread.count();
      // The lost text is the last of them.
      await a.page
        .getByRole('button', { name: t('sealed:sending.again') })
        .last()
        .click();
      await expect(bubble(b.page, WHILE_AWAY)).toBeVisible({ timeout: OPENED_MS });
      await expect(unread).toHaveCount(marked - 1);
      await expect(bubble(a.page, WHILE_AWAY)).toHaveCount(1);
      expect((await inOrder(a.page)).at(-1)).toContain(WHILE_AWAY);
    },
  );

  await stepBeyond(READ_IS_MARKED, 'nothing is said of a text that was read', async () => {
    await expect(unread).toHaveCount(0);
  });
  for (const { context } of [a, b]) await context.close();
}

/**
 * An answer whose yes did not reach the server is not lost with the page, and nobody hears of it before.
 * `isHasty`: the page goes as soon as the bubble stands there, whatever the app is doing then.
 */
async function answerOutlasts(browser: Browser, isHasty: boolean): Promise<void> {
  const a = await somebody(browser, []);
  const b = await somebody(browser, []);
  await reachable(b.page);
  await reachable(a.page);
  await writeTo(a.page, b);
  await say(a.page, HELLO);
  if (isHasty) {
    // The press comes while the device is still busy with the request: until then a text that was stored
    // does not say that it waits.
    await b.page.route('**/v1/chat-queues/**', async (route) => {
      if (route.request().method() === 'POST') await sleep(SLOW_MS);
      await route.continue().catch(() => undefined);
    });
  }
  await b.page.goto('/chats');
  await seen(b.page, messages.row).click();
  await expect(seen(b.page, messages.request)).toBeVisible({ timeout: OPENED_MS });
  // From the page of the chat no yes arrives.
  let tries = 0;
  await b.page.route(`**${pathOf('acceptConversation', '*')}`, async (route) => {
    if (!route.request().frame().url().includes('/chats/dm/')) return route.fallback();
    tries += 1;
    return route.abort('connectionfailed');
  });
  await say(b.page, ANSWER);
  const inChat = seen(b.page, messages.thread);
  if (!isHasty) {
    await expect.poll(() => tries, { timeout: OPENED_MS }).toBeGreaterThan(0);
    await expect(inChat.getByText(t('sealed:sending.waiting'))).toBeVisible({ timeout: OPENED_MS });
    await expect(seen(b.page, messages.request)).toBeVisible();
    await expect(bubble(a.page, HELLO)).toBeVisible();
    await expect(bubble(a.page, ANSWER)).toHaveCount(0);
  }

  // Any page of the app says it again: nobody has to go back to the chat.
  await b.page.goto('/explore');
  await expect(bubble(a.page, ANSWER)).toBeVisible({ timeout: LIVE_MS });
  await b.page.goto('/chats');
  await seen(b.page, messages.row).click();
  await expect(bubble(b.page, ANSWER)).toBeVisible({ timeout: OPENED_MS });
  await expect(seen(b.page, messages.request)).toHaveCount(0);
  await expect(inChat.getByText(t('sealed:sending.waiting'))).toHaveCount(0);
  for (const { context } of [a, b]) await context.close();
}

/** A first message that is turned away: who wrote it is not told. */
async function declined(browser: Browser): Promise<void> {
  const a = await somebody(browser, []);
  const b = await somebody(browser, []);
  await reachable(a.page);
  await reachable(b.page);
  await writeTo(a.page, b);
  await say(a.page, HELLO);
  await b.page.goto('/chats');
  await seen(b.page, messages.row).click();
  await openMenuItem(b.page, t('messages:menu.delete'));
  await b.page.getByTestId(messages.deleteConfirm).click();
  // The page leaves the chat once the deletion is done; a reload before that would cut it off.
  await expect(b.page).not.toHaveURL(/\/chats\/dm\//u);
  await b.page.goto('/chats');
  await expect(seen(b.page, messages.inbox)).toBeVisible({ timeout: OPENED_MS });
  await expect(seen(b.page, messages.row)).toHaveCount(0);

  await test.step('the next message of who asked stands as sent', async () => {
    await say(a.page, ANSWER);
    await expect(a.page.getByText(t('sealed:sending.waiting'))).toHaveCount(0, {
      timeout: OPENED_MS,
    });
    await expect(a.page.getByText(t('messages:bubble.failed'))).toHaveCount(0);
  });

  await test.step('the other one can write later: it asks like any first message, and the two go on', async () => {
    await writeTo(b.page, a);
    await say(b.page, AFTER);
    await a.page.goto('/chats');
    const row = seen(a.page, messages.row);
    await expect(row).toContainText(AFTER, { timeout: OPENED_MS });
    await row.click();
    await expect(bubble(a.page, AFTER)).toBeVisible();
    await seen(a.page, messages.requestAccept).click();
    await say(a.page, AGAIN);
    await expect(bubble(b.page, AGAIN)).toBeVisible({ timeout: LIVE_MS });
    // What was turned away stays away.
    await expect(bubble(b.page, HELLO)).toHaveCount(0);
  });
  for (const { context } of [a, b]) await context.close();
}

/** What the server answers an app that is older than the smallest version it takes. */
function refusedAsTooOld() {
  const { code, status, message } = new ApiError('upgrade_required');
  return { status, json: { error: { code, message, fields: {} } } };
}

/**
 * The server refuses the app of these pages as too old, until each has loaded anew. What a page asks
 * for the first time after that is the app the server takes. Answers how often each of them did.
 */
async function refuseUntilLoadedAnew(
  context: BrowserContext,
  pages: readonly Page[],
): Promise<(page: Page) => number> {
  const loads = new Map(pages.map((page) => [page, 0]));
  context.on('request', (request) => {
    if (!request.isNavigationRequest()) return;
    const page = request.frame().page();
    const count = loads.get(page);
    if (count !== undefined) loads.set(page, count + 1);
  });
  await context.route('**/v1/**', async (route) => {
    if (loads.get(route.request().frame().page()) !== 0) {
      await route.continue();
      return;
    }
    await route.fulfill(refusedAsTooOld());
  });
  return (page) => loads.get(page) ?? 0;
}

/** A page of before stays open while a new version of the app comes, alone and as one of two tabs. */
async function newVersion(browser: Browser): Promise<void> {
  const a = await somebody(browser, []);
  const b = await somebody(browser, []);
  const waits = t('sealed:sending.waiting');
  await reachable(b.page);
  await reachable(a.page);
  await writeTo(a.page, b);
  await say(a.page, HELLO);
  await b.page.goto('/chats');
  await seen(b.page, messages.row).click();
  await seen(b.page, messages.requestAccept).click();
  await say(b.page, ANSWER);
  await expect(bubble(a.page, ANSWER)).toBeVisible({ timeout: LIVE_MS });
  const chat = a.page.url();

  await test.step('a page the server refuses loads anew by itself, once, and what waits in it leaves', async () => {
    await b.context.setOffline(true);
    await say(b.page, OFFLINE);
    await expect(bubble(b.page, OFFLINE).getByText(waits)).toBeVisible({ timeout: LIVE_MS });
    const loadsOf = await refuseUntilLoadedAnew(b.context, [b.page]);
    await b.context.setOffline(false);
    await expect.poll(() => loadsOf(b.page), { timeout: LEAVES_MS }).toBe(1);
    for (const { page } of [a, b]) {
      for (const word of [HELLO, ANSWER, OFFLINE]) {
        await expect(bubble(page, word)).toBeVisible({ timeout: LEAVES_MS });
      }
    }
    await expect(b.page.getByText(waits)).toHaveCount(0, { timeout: LEAVES_MS });
    expect(loadsOf(b.page)).toBe(1);
  });

  await test.step('a page that has loaded anew already is not sent round: it waits for a press', async () => {
    const mine = '**/v1/**';
    await b.page.route(mine, (route) => route.fulfill(refusedAsTooOld()));
    let loads = 0;
    b.page.on('request', (request) => {
      if (request.isNavigationRequest()) loads += 1;
    });
    await b.page.reload();
    const update = seen(b.page, system.updateAction);
    await expect(update).toBeVisible({ timeout: OPENED_MS });
    await expectNoA11yViolations(b.page);
    await b.page.waitForTimeout(SLOW_MS);
    expect(loads).toBe(1);
    await b.page.unroute(mine);
    await update.click();
    await expect(bubble(b.page, OFFLINE)).toBeVisible({ timeout: OPENED_MS });
    expect(loads).toBe(2);
  });

  const second = await a.context.newPage();
  await test.step('a second tab reads and writes as the first does', async () => {
    await second.goto(chat);
    await expect(bubble(second, OFFLINE)).toBeVisible({ timeout: OPENED_MS });
    await say(second, WHILE_AWAY);
    for (const page of [a.page, b.page]) {
      await expect(bubble(page, WHILE_AWAY)).toBeVisible({ timeout: LIVE_MS });
    }
  });

  await test.step('the first tab goes while the server refuses the app: the second has all of it again', async () => {
    const loadsOf = await refuseUntilLoadedAnew(a.context, [second]);
    await a.page.close();
    await say(b.page, ELSEWHERE);
    await expect.poll(() => loadsOf(second), { timeout: LEAVES_MS }).toBe(1);
    for (const word of [HELLO, ANSWER, OFFLINE, WHILE_AWAY, ELSEWHERE]) {
      await expect(bubble(second, word)).toBeVisible({ timeout: LEAVES_MS });
    }
    await say(second, CLOSED);
    await expect(bubble(b.page, CLOSED)).toBeVisible({ timeout: LIVE_MS });
    expect(await inOrder(second)).toEqual(await inOrder(b.page));
  });
  for (const { context } of [a, b]) await context.close();
}

/** The switches go off while private chats exist. Runs last: it switches for the whole stack. */
async function stayOpen(browser: Browser): Promise<void> {
  const sent: string[] = [];
  const a = await somebody(browser, sent);
  const b = await somebody(browser, sent);

  await reachable(b.page);
  await reachable(a.page);
  await writeTo(a.page, b);
  await say(a.page, HELLO);
  await b.page.goto('/chats');
  await seen(b.page, messages.row).click();
  await seen(b.page, messages.requestAccept).click();
  await say(b.page, ANSWER);
  await expect(bubble(a.page, ANSWER)).toBeVisible({ timeout: LIVE_MS });
  const chat = a.page.url();

  privateChats('--close');

  await test.step('both go on writing, with the page they have and with one that is loaded anew', async () => {
    await say(b.page, WHILE_AWAY);
    await expect(bubble(a.page, WHILE_AWAY)).toBeVisible({ timeout: LIVE_MS });
    await a.page.goto(chat);
    for (const word of [HELLO, ANSWER, WHILE_AWAY]) {
      await expect(bubble(a.page, word)).toBeVisible({ timeout: OPENED_MS });
    }
    await say(a.page, AFTER);
    await expect(bubble(b.page, AFTER)).toBeVisible({ timeout: LIVE_MS });
    const { flags } = await me(a.page);
    expect([flags.protectedChats.enabled, flags.dmsOpen.enabled]).toEqual([true, true]);
  });

  await test.step('somebody new begins a chat', async () => {
    const c = await somebody(browser, sent);
    await reachable(c.page);
    await writeTo(c.page, b);
    await say(c.page, AGAIN);
    await b.page.goto('/chats');
    await expect(seen(b.page, messages.row)).toHaveCount(2, { timeout: OPENED_MS });
    await c.context.close();
  });

  await test.step('a server that denies them all opens no ordinary field', async () => {
    const mine = `**${operationPath('getMe')}`;
    await a.page.route(mine, async (route) => {
      const answer = await route.fetch();
      const said = MeSchema.parse(await answer.json());
      const off = { enabled: false, message: null };
      const flags = { ...said.flags, protectedChats: off, protectedOnly: off };
      await route.fulfill({ response: answer, json: { ...said, flags } });
    });
    await a.page.reload();
    await expect(a.page.getByText(t('sealed:shut.paused'))).toBeVisible({ timeout: OPENED_MS });
    for (const word of [HELLO, ANSWER]) await expect(bubble(a.page, word)).toBeVisible();
    await expect(seen(a.page, messages.composer)).toHaveCount(0);
    await expectNoA11yViolations(a.page);
    await a.page.unroute(mine);
  });

  await test.step('a browser without its own private chats has no field either', async () => {
    const other = await browser.newContext();
    const page = await other.newPage();
    await signIn(page, a.email);
    await page.goto(chat);
    await expect(seen(page, 'messages.composer-closed')).toBeVisible({ timeout: OPENED_MS });
    await expect(seen(page, messages.composer)).toHaveCount(0);
    await expect(page.getByText(HELLO)).toHaveCount(0);
    await other.close();
  });
  for (const word of [HELLO, ANSWER, WHILE_AWAY, AFTER, AGAIN]) {
    expect(sent.filter((body) => body.includes(word))).toEqual([]);
  }
  for (const { context } of [a, b]) await context.close();
}

test.beforeAll(async ({ browser }) => {
  test.setTimeout(SWITCHING_MS + SWITCHED_MS);
  privateChats();
  // Once a passkey has kept chats on this stack no switch takes that back, and the first private chat asks
  // for one: every journey here would wait for what never comes.
  const { context } = await somebody(browser, []);
  await context.close();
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

test('private chats stay with the person whose session ran out or was closed elsewhere', async ({
  browser,
}) => {
  test.setTimeout(JOURNEY_MS);
  await sessions(browser);
});

test('private chats stay where a way to sign in was removed', async ({ browser }) => {
  test.setTimeout(JOURNEY_MS);
  await wayRemoved(browser);
});

test('who has no other device any more starts fresh, and everybody is told', async ({
  browser,
}) => {
  test.setTimeout(JOURNEY_MS);
  await freshStart(browser);
});

test('a first text that has to wait keeps its chat, and leaves by itself', async ({ browser }) => {
  test.setTimeout(JOURNEY_MS);
  await firstTextWaits(browser);
});

test('two accounts take turns in one browser, and each finds their chats', async ({ browser }) => {
  test.setTimeout(JOURNEY_MS);
  await takingTurns(browser);
});

test.describe('in one window', () => {
  test.use({ ...SIZES.desktop, actionTimeout: OPENED_MS });
  test('who is blocked and unblocked again has the chat as before', async ({ browser }) => {
    test.setTimeout(JOURNEY_MS);
    await blockedAndBack(browser);
  });
});

test('a private chat is shown with its own person or not at all', async ({ browser }) => {
  test.setTimeout(JOURNEY_MS);
  await mixedUp(browser);
});

test('two people who begin at the same moment have one chat', async ({ browser }) => {
  test.setTimeout(JOURNEY_MS);
  await sameMoment(browser);
});

for (const [size, use] of Object.entries(SIZES)) {
  test.describe(`${size}, writing on`, () => {
    test.use({ ...use, actionTimeout: OPENED_MS });
    test('who sends with the arrow goes on writing, and reports the account alone', async ({
      browser,
    }) => {
      test.setTimeout(JOURNEY_MS);
      await writesOn(browser);
    });
  });
}

test('a request keeps its Accept, and the chat goes on, when the server says that a change was lost', async ({
  browser,
}) => {
  test.setTimeout(JOURNEY_MS);
  await lostWhileAsked(browser);
});

for (const [when, isHasty] of [
  ['before its yes has arrived', false],
  ['as soon as it stands there', true],
] as const) {
  test(`an answer outlasts a page that is closed ${when}`, async ({ browser }) => {
    test.setTimeout(JOURNEY_MS);
    await answerOutlasts(browser, isHasty);
  });
}

test('who turned a request away can write later, and nobody is told', async ({ browser }) => {
  test.setTimeout(JOURNEY_MS);
  await declined(browser);
});

test('a page of the version before loads anew and loses nothing, alone and beside another tab', async ({
  browser,
}) => {
  test.setTimeout(JOURNEY_MS);
  await newVersion(browser);
});

test('private chats go on when every switch of them is off, and never turn into ordinary ones', async ({
  browser,
}) => {
  test.setTimeout(JOURNEY_MS);
  await stayOpen(browser);
});
