/// <reference lib="dom" />
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

import { ChatsPageSchema } from '@citizenrun/shared';
import { expect, test } from '@playwright/test';
import type { Browser, BrowserContext, Locator, Page } from '@playwright/test';

import { SELECTORS } from '../selectors.ts';
import { expectNoA11yViolations } from './helpers/a11y.ts';
import { signUpThroughApi } from './helpers/accounts.ts';
import { apiHeaders, operationPath } from './helpers/api.ts';
import { t } from './helpers/catalog.ts';
import { readCode } from './helpers/mailbox.ts';
import { clientAddress, newRunId } from './helpers/run-id.ts';
import { readSeedFacts } from './helpers/seed-facts.ts';
import { expectKeptPress, signUpAfterPress } from './helpers/sign-up.ts';

// Discussions and groups with the real app on the real server: two people, one of them in two browsers,
// and a third who takes over a browser. The chats are opened with the tool that opens them on staging,
// for the whole stack, so this is a project of its own (playwright.config.ts). Everybody here is new.

const { auth, campaigns, messages, office, settings } = SELECTORS;

const ROOT = resolve(import.meta.dirname, '../../../..');
const PHOTO = resolve(import.meta.dirname, '../fixtures/photo-1600x2000.jpg');
/** The server keeps its switches for 30 seconds. */
const SWITCHED_MS = 45_000;
/** What somebody else does is here without a reload. */
const LIVE_MS = 6_000;
/** The same for a list alone, which reads itself at most every five seconds; by itself after 24. */
const LISTED_MS = 10_000;
/** A photo is delivered once it is checked. */
const CHECKED_MS = 60_000;
const JOURNEY_MS = 240_000;
const SWITCHING_MS = 120_000;

const SIZES = {
  phone: { viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true },
  desktop: { viewport: { width: 1440, height: 900 } },
} as const;

const GROUP = 'Library hours';
const HELLO = 'Here is the hall.';
const THANKS = 'Thank you, see you there.';

type Person = {
  handle: string;
  email: string;
  address: string;
  context: BrowserContext;
  page: Page;
};

function chats(...args: readonly string[]): void {
  const done = spawnSync('pnpm', ['exec', 'tsx', 'scripts/e2e-open-chats.ts', ...args], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  expect(done.status, `${done.stdout}${done.stderr}`).toBe(0);
}

/** Somebody new, signed in to a browser of their own. */
async function somebody(browser: Browser): Promise<Person> {
  const runId = newRunId();
  const handle = `room${runId}`;
  const email = `${handle}@example.test`;
  const address = clientAddress(runId);
  const context = await browser.newContext({ extraHTTPHeaders: { 'x-real-ip': address } });
  await signUpThroughApi(context, { email, handle, address });
  const page = context.pages()[0] ?? (await context.newPage());
  return { handle, email, address, context, page };
}

/** Signs in on the page as a person does. */
async function signIn(page: Page, email: string): Promise<void> {
  await page.getByTestId(auth.emailField).fill(email);
  await page.getByTestId(auth.emailContinue).click();
  await expect(page.getByTestId(auth.codeField)).toBeVisible();
  await page.getByTestId(auth.codeField).fill(await readCode(page.request, email));
  await expect(page.getByTestId(auth.codeField)).toHaveCount(0);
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

/** Whether the list of chats stands beside the open one. */
function hasPanes(page: Page): boolean {
  return (page.viewportSize()?.width ?? 0) >= SIZES.desktop.viewport.width;
}

function pathOf(page: Page): string {
  return new URL(page.url()).pathname;
}

/** Everything the browser keeps for the site, as one text. */
function keptBy(page: Page): Promise<string> {
  return page.evaluate(() =>
    JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)]),
  );
}

async function journey(browser: Browser): Promise<void> {
  const slug = readSeedFacts().officeWithDeadline;
  const a = await somebody(browser);
  const b = await somebody(browser);
  // The discussion is one for everybody: each run has words of its own in it.
  const question = `Is there a meeting this week? ${newRunId()}`;
  const answer = `Yes, on Thursday at seven. ${newRunId()}`;
  // The switches are read again after a while.
  await expect
    .poll(
      async () => {
        const page = await a.page.request.get(operationPath('listChats'), {
          headers: await apiHeaders(a.page),
        });
        return ChatsPageSchema.parse(await page.json()).joinsOpen;
      },
      { timeout: SWITCHED_MS },
    )
    .toBe(true);

  // The same person as `a`, in a second browser.
  const secondBrowser = await browser.newContext({
    storageState: { cookies: [], origins: [] },
    extraHTTPHeaders: { 'x-real-ip': a.address },
  });
  const a2 = await secondBrowser.newPage();
  let roomPath = '';
  let groupPath = '';

  await test.step('a follow adds the discussion, and it stays when the follow ends', async () => {
    await a.page.goto(`/office/${slug}`);
    const follow = seen(a.page, office.followButton);
    await follow.click();
    await expect(follow).toHaveText(t('common:ui.actions.following'));
    await expect(a.page.getByTestId('follow-notice')).toContainText('Discussion added to Chats');
    await follow.click();
    await expect(follow).toHaveText(t('common:ui.actions.follow'));

    await a2.goto('/sign-in?next=/chats');
    await signIn(a2, a.email);
    await expect(a2).toHaveURL(/\/chats$/u);
    await expect(seen(a2, messages.row)).toHaveCount(1);
    await expectNoA11yViolations(a2);
    await seen(a2, messages.row).click();
    await expect(seen(a2, messages.composer)).toBeVisible();
    await expect(a2).toHaveURL(/\/chats\/discussion\/[^/]+$/u);
    roomPath = pathOf(a2);
  });

  await test.step('Discuss leads to that chat from the record and from Campaigns', async () => {
    await b.page.goto(`/office/${slug}`);
    await b.page.getByRole('button', { name: /^Discuss/u }).click();
    await expect(seen(b.page, messages.composer)).toBeVisible();
    await expect.poll(() => pathOf(b.page)).toBe(roomPath);
    await b.page.goBack();
    await seen(b.page, office.followButton).click();
    await expect(seen(b.page, office.followButton)).toHaveText(t('common:ui.actions.following'));
    await b.page.goto('/campaigns');
    await expect(seen(b.page, campaigns.row)).toHaveCount(1);
    await seen(b.page, campaigns.discuss).click();
    await expect(seen(b.page, messages.composer)).toBeVisible();
    await expect.poll(() => pathOf(b.page)).toBe(roomPath);
    // Back is the page the press was made on, not the list of chats.
    await b.page.goBack();
    await expect.poll(() => pathOf(b.page)).toBe('/campaigns');
    await expect(seen(b.page, campaigns.row)).toHaveCount(1);
    await b.page.goForward();
    await expect(seen(b.page, messages.composer)).toBeVisible();
  });

  await test.step('what one writes is there for the other, and in every browser', async () => {
    await say(a2, question);
    await expect(bubble(b.page, question)).toBeVisible({ timeout: LIVE_MS });
    await say(b.page, answer);
    await expect(bubble(a2, answer)).toBeVisible({ timeout: LIVE_MS });
    await expect(bubble(a2, question)).toHaveCount(1);
    // Beside the open chat its row says the same.
    if (hasPanes(a2)) await expect(seen(a2, messages.row)).toContainText(answer);
    // Of a discussion a list alone hears in its own time; opened now, it has the last words.
    await a.page.goto('/chats');
    await expect(seen(a.page, messages.row)).toContainText(answer);
    await expectNoA11yViolations(b.page);
  });

  await test.step('a group is made, and joined by its invitation', async () => {
    await seen(a.page, messages.newMessage).first().click();
    await a.page.getByTestId(messages.newGroup).click();
    await a.page.getByTestId(messages.pickerSearch).fill(b.handle);
    await a.page.getByRole('checkbox', { name: new RegExp(b.handle, 'u') }).click();
    await a.page.getByTestId(messages.newNext).click();
    await a.page.getByTestId(messages.groupName).fill(GROUP);
    await a.page.getByTestId(messages.newCreate).click();
    await expect(a.page).toHaveURL(/\/chats\/group\/[^/]+$/u);
    await expect(a.page.getByRole('heading', { level: 1, name: GROUP })).toBeVisible();
    groupPath = pathOf(a.page);

    await b.page.goto('/chats/requests');
    const invitation = seen(b.page, messages.invitation);
    await expect(invitation).toContainText(GROUP);
    await expect(invitation).toContainText(a.handle);
    await expectNoA11yViolations(b.page);
    await seen(b.page, messages.invitationAccept).click();
    await expect.poll(() => pathOf(b.page)).toBe(groupPath);
    await expect(seen(b.page, messages.composer)).toBeVisible();
  });

  await test.step('a photo reaches the other member once it is checked', async () => {
    const chooser = a.page.waitForEvent('filechooser');
    await seen(a.page, messages.attach).click();
    await a.page.getByRole('menuitem', { name: t('messages:composer.photo') }).click();
    await (await chooser).setFiles(PHOTO);
    await expect(seen(a.page, messages.attachment)).toBeVisible();
    await say(a.page, HELLO);
    const arrived = bubble(b.page, HELLO);
    await expect(arrived).toBeVisible({ timeout: CHECKED_MS });
    const picture = arrived.locator('img').first();
    await expect
      .poll(() => picture.evaluate((image) => (image as HTMLImageElement).naturalWidth))
      .toBeGreaterThan(0);
    await expectNoA11yViolations(b.page);
  });

  await test.step('a list alone changes as somebody writes in a group', async () => {
    await a2.goto('/chats');
    const row = seen(a2, messages.row).filter({ hasText: GROUP });
    await expect(row).toContainText(HELLO);
    await say(b.page, THANKS);
    await expect(row).toContainText(THANKS, { timeout: LISTED_MS });
  });

  await test.step('whoever is taken out stops reading at once, and is told', async () => {
    await seen(a.page, messages.menu).click();
    await a.page.getByRole('menuitem', { name: 'Group members' }).click();
    await expect(a.page.getByTestId(messages.member)).toHaveCount(2);
    await a.page.getByTestId(messages.member).filter({ hasText: b.handle }).click();
    await a.page.getByTestId(messages.memberRemove).click();
    await a.page.getByTestId(messages.groupConfirm).click();
    await expect(a.page.getByTestId(messages.member)).toHaveCount(1);

    await expect(seen(b.page, messages.bubble)).toHaveCount(0, { timeout: LIVE_MS });
    await expect(seen(b.page, messages.composer)).toHaveCount(0);
    await expect(b.page.getByText(t('messages:thread.noAccess'))).toBeVisible();
    await expectNoA11yViolations(b.page);
    await b.page.goto('/chats');
    await expect(seen(b.page, messages.row)).toHaveCount(1);
    await expect(b.page.getByText(GROUP)).toHaveCount(0);
  });

  await test.step('a chat that is left in one browser is gone from the list in the other', async () => {
    await expect(seen(a2, messages.row)).toHaveCount(2);
    await a.page.goto(roomPath);
    await seen(a.page, messages.menu).click();
    await a.page.getByRole('menuitem', { name: t('messages:leave.confirm') }).click();
    await a.page.getByTestId(messages.leaveConfirm).click();
    await expect(seen(a.page, messages.join)).toBeVisible();
    await expect(seen(a.page, messages.bubble)).toHaveCount(0);
    await expect(seen(a2, messages.row)).toHaveCount(1, { timeout: LISTED_MS });
    await expect(seen(a2, messages.row)).toContainText(GROUP);
  });

  await test.step('the next person in that browser finds nothing of it', async () => {
    const c = await somebody(browser);
    await b.page.goto(roomPath);
    await expect(bubble(b.page, question)).toBeVisible();
    await b.page.goto('/settings');
    await b.page.getByTestId(settings.logout).click();
    await expect(b.page).toHaveURL(/^https?:\/\/[^/]+\/$/u);
    await b.page.goto(`/sign-in?next=${roomPath}`);
    await signIn(b.page, c.email);
    // The address of the discussion is open to everybody who signs in; what was said there is not.
    await expect(seen(b.page, messages.join)).toBeVisible();
    await expect(seen(b.page, messages.bubble)).toHaveCount(0);
    await expect(b.page.getByText(question)).toHaveCount(0);
    await b.page.goto(groupPath);
    await expect(b.page.getByRole('heading', { level: 1 }).first()).toBeVisible();
    await expect(b.page.getByText(GROUP)).toHaveCount(0);
    await b.page.goto('/chats');
    await expect(seen(b.page, messages.emptyExplore)).toBeVisible();
    await expect(seen(b.page, messages.row)).toHaveCount(0);
    const kept = await keptBy(b.page);
    for (const word of [question, answer, GROUP, HELLO, THANKS, a.handle, b.handle]) {
      expect(kept).not.toContain(word);
    }
    await c.context.close();
  });

  for (const context of [a.context, secondBrowser, b.context]) await context.close();
}

/** A visitor presses Discuss: the press waits through sign-up and opens the chat at its end. */
async function discussAfterSignUp(browser: Browser): Promise<void> {
  const slug = readSeedFacts().officeWithDeadline;
  const runId = newRunId();
  const context = await browser.newContext({
    storageState: { cookies: [], origins: [] },
    extraHTTPHeaders: { 'x-real-ip': clientAddress(runId) },
  });
  const page = await context.newPage();
  await page.goto(`/office/${slug}`);
  const title = await page.getByRole('heading', { level: 1 }).innerText();
  await page.getByRole('button', { name: /^Discuss/u }).click();
  await signUpAfterPress(
    page,
    { email: `e2e_discuss_${runId}@example.test`, handle: `dis${runId}` },
    async (step) => {
      await expectKeptPress(page, title, t('common:ui.pending.discussion'));
      if (step === 'email') await expectNoA11yViolations(page);
    },
  );

  await expect(page).toHaveURL(/\/chats\/discussion\/[^/]+$/u);
  await expect(seen(page, messages.composer)).toBeVisible();
  // Nobody has written for them, and to discuss an office is not to follow it.
  await expect(seen(page, messages.composer)).toHaveValue('');
  const room = pathOf(page);
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/office/${slug}$`));
  await expect(seen(page, office.followButton)).toHaveText(t('common:ui.actions.follow'));

  // Done once: the page opened again leads nowhere, and the chat is in the list.
  await page.goto(`/office/${slug}`);
  await expect(seen(page, office.followButton)).toBeVisible();
  await page.goto('/chats');
  await expect(seen(page, messages.row)).toHaveCount(1);
  await seen(page, messages.row).click();
  await expect.poll(() => pathOf(page)).toBe(room);
  await context.close();
}

/** Follow pressed on the page of an office: who has signed up is told of the chat they are in by it. */
async function followAfterSignUp(browser: Browser): Promise<void> {
  const slug = readSeedFacts().officeWithDeadline;
  const runId = newRunId();
  const context = await browser.newContext({
    storageState: { cookies: [], origins: [] },
    extraHTTPHeaders: { 'x-real-ip': clientAddress(runId) },
  });
  const page = await context.newPage();
  await page.goto(`/office/${slug}`);
  const title = await page.getByRole('heading', { level: 1 }).innerText();
  await seen(page, office.followButton).click();
  await signUpAfterPress(
    page,
    { email: `e2e_follow_chat_${runId}@example.test`, handle: `fch${runId}` },
    () => expectKeptPress(page, t('common:ui.pending.followOffice', { office: title })),
  );

  await expect(page).toHaveURL(new RegExp(`/office/${slug}$`));
  await expect(page.getByTestId('follow-notice')).toContainText('Discussion added to Chats');
  await page.getByTestId('follow-notice.open-chat').click();
  await expect(page).toHaveURL(/\/chats\/discussion\/[^/]+$/u);
  await expect(seen(page, messages.composer)).toBeVisible();
  await context.close();
}

test.beforeAll(() => {
  test.setTimeout(SWITCHING_MS);
  chats();
});
test.afterAll(() => {
  test.setTimeout(SWITCHING_MS);
  chats('--close');
});

for (const [name, size] of Object.entries(SIZES)) {
  test.describe(name, () => {
    test.use(size);
    test('a discussion and a group, from the first follow to the next person here', async ({
      browser,
    }) => {
      test.setTimeout(JOURNEY_MS);
      await journey(browser);
    });
  });
}

test.describe('a visitor', () => {
  test.use(SIZES.phone);
  test('Discuss, pressed before there is an account, opens the chat after sign-up', async ({
    browser,
  }) => {
    test.setTimeout(JOURNEY_MS);
    await discussAfterSignUp(browser);
  });
  test('Follow, pressed before there is an account, says after sign-up that the chat is there', async ({
    browser,
  }) => {
    test.setTimeout(JOURNEY_MS);
    await followAfterSignUp(browser);
  });
});
