/// <reference lib="dom" />
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

import { MeSchema } from '@citizenrun/shared';
import { expect, test } from '@playwright/test';
import type { Browser, BrowserContext, Locator, Page } from '@playwright/test';

import { SELECTORS } from '../selectors.ts';
import { expectNoA11yViolations } from './helpers/a11y.ts';
import { signUpThroughApi } from './helpers/accounts.ts';
import { apiHeaders, operationPath, pathOf as pathOfOperation } from './helpers/api.ts';
import { t } from './helpers/catalog.ts';
import { clientAddress, newRunId } from './helpers/run-id.ts';

// A private group of three people, encrypted in their browsers by the files the app ships, on the real
// server: it is made, joined from the list and from its page, written in by all of them, and left. Groups are
// private for the whole stack once there is one, so this runs after everything else (playwright.config.ts).

const { messages, sealed } = SELECTORS;
const ROOT = resolve(import.meta.dirname, '../../../..');
/** The server keeps its switches for 30 seconds. */
const SWITCHED_MS = 45_000;
/** What somebody else does is here without a reload. */
const LIVE_MS = 15_000;
/** The first time a browser makes its keys, and a device of the group lets somebody in. */
const OPENED_MS = 30_000;
const JOURNEY_MS = 300_000;
/** So long the server takes for what a scene presses ahead of. */
const SLOW_MS = 1_500;
/** Longer than any sheet takes to come up. */
const REST_MS = 600;

const GROUP = 'Neighbors for Cedar Bend';
const BEFORE = 'Written before anybody joined.';
const HELLO = 'Is there an agenda yet?';
const ANSWER = 'It comes on Thursday.';
const THIRD = 'I can bring copies.';
const AFTER = 'Only two of us read this.';
const WORDS = [BEFORE, HELLO, ANSWER, THIRD, AFTER];

const SIZES = {
  phone: {
    viewport: { width: 360, height: 740 },
    isMobile: true,
    hasTouch: true,
    colorScheme: 'light',
  },
  desktop: { viewport: { width: 1440, height: 900 }, colorScheme: 'dark' },
} as const;

type Person = { id: string; handle: string; context: BrowserContext; page: Page };

function privateGroups(word: '--groups' | '--close'): void {
  const done = spawnSync('pnpm', ['exec', 'tsx', 'scripts/e2e-protected-chats.ts', word], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  expect(done.status, `${done.stdout}${done.stderr}`).toBe(0);
}

/** Somebody new whose browser has its keys, and everything it sends. */
async function somebody(browser: Browser, sent: string[]): Promise<Person> {
  const runId = newRunId();
  const handle = `group${runId}`;
  const address = clientAddress(runId);
  const context = await browser.newContext({ extraHTTPHeaders: { 'x-real-ip': address } });
  await signUpThroughApi(context, { email: `${handle}@example.test`, handle, address });
  const page = context.pages()[0] ?? (await context.newPage());
  context.on('request', (request) => sent.push(request.postData() ?? ''));
  const headers = await apiHeaders(page);
  let id = '';
  await expect
    .poll(
      async () => {
        const answer = await page.request.get(operationPath('getMe'), { headers });
        const me = MeSchema.parse(await answer.json());
        ({ id } = me);
        return me.flags.protectedGroups.enabled;
      },
      { timeout: SWITCHED_MS },
    )
    .toBe(true);
  await page.goto('/explore');
  await expect
    .poll(
      async () => {
        const answer = await page.request.get(operationPath('listChatDevices'), { headers });
        return answer.ok() ? ((await answer.json()) as { packagesLeft: number }).packagesLeft : 0;
      },
      { timeout: OPENED_MS },
    )
    .toBeGreaterThan(0);
  return { id, handle, context, page };
}

/** On a phone a page under the one in view is kept, out of sight. */
function seen(page: Page, testId: string): Locator {
  return page.getByTestId(testId).filter({ visible: true });
}

const pathOf = (page: Page): string => new URL(page.url()).pathname;

function bubble(page: Page, text: string): Locator {
  return seen(page, messages.bubble).filter({ hasText: text });
}

async function say(from: Page, text: string, readers: readonly Page[]): Promise<void> {
  await seen(from, messages.composer).fill(text);
  await seen(from, messages.send).click();
  for (const page of [from, ...readers]) {
    await expect(bubble(page, text)).toBeVisible({ timeout: LIVE_MS });
  }
}

/** The page as it stands, beside the results of this run. */
async function picture(page: Page, name: string): Promise<void> {
  // What moves in comes to rest first.
  await page.waitForTimeout(REST_MS);
  await page.screenshot({ path: test.info().outputPath(`${name}.png`) });
}

/**
 * TO COME OUT once the server tells whoever leads of a yes at once: until then their device looks at the
 * people of the group only as its page is opened.
 */
async function looksAgain(page: Page): Promise<void> {
  await page.reload();
}

/** From New chat to the page of the new group, with these people invited. */
async function makes(page: Page, invited: readonly Person[], name: string): Promise<void> {
  await seen(page, messages.newMessage).first().click();
  await page.getByTestId(messages.newGroup).click();
  for (const { handle } of invited) {
    await page.getByTestId(messages.pickerSearch).fill(handle);
    await page.getByRole('checkbox', { name: new RegExp(handle, 'u') }).click();
  }
  await page.getByTestId(messages.newNext).click();
  await page.getByTestId(messages.groupName).fill(name);
  await page.getByTestId(messages.newCreate).click();
  await expect(page).toHaveURL(/\/chats\/group\/[^/]+$/u);
}

/** What is pressed before the app knows everything of it is not lost. */
async function presses(browser: Browser): Promise<void> {
  const a = await somebody(browser, []);
  const b = await somebody(browser, []);
  const { page } = a;

  await test.step('New chat, pressed before it is known who this is, offers a group all the same', async () => {
    const waits: (() => void)[] = [];
    const ofMe = (url: URL): boolean => url.pathname === operationPath('getMe');
    let isHeld = true;
    await page.route(ofMe, async (route) => {
      if (isHeld) await new Promise<void>((done) => waits.push(done));
      await route.continue();
    });
    await page.goto('/chats');
    await seen(page, messages.newMessage).first().click();
    await expect(page.getByTestId(messages.newDirect)).toBeVisible();
    isHeld = false;
    for (const done of waits) done();
    await expect(page.getByTestId(messages.newGroup)).toBeVisible({ timeout: LIVE_MS });
  });

  await test.step('a text sent at the first moment of a group stands in it, also after a reload', async () => {
    await page.goto('/chats');
    // The server takes its time to begin the encrypted group.
    await page.route(
      (url) => url.pathname === '/v1/protected-chats',
      async (route) => {
        await new Promise((done) => setTimeout(done, SLOW_MS));
        await route.continue();
      },
    );
    await makes(page, [b], GROUP);
    await seen(page, messages.composer).fill(BEFORE);
    await seen(page, messages.send).click();
    await expect(bubble(page, BEFORE)).toBeVisible({ timeout: OPENED_MS });
    await page.reload();
    await expect(bubble(page, BEFORE)).toBeVisible({ timeout: OPENED_MS });
  });
  for (const { context } of [a, b]) await context.close();
}

async function joins({ page }: Person, path: string): Promise<void> {
  await page.goto(path);
  await seen(page, messages.invitedJoin).click({ timeout: OPENED_MS });
  await expect(seen(page, messages.invitedRoom)).toHaveCount(0);
}

async function opensPeople({ page }: Person): Promise<void> {
  await seen(page, messages.menu).click();
  await page.getByRole('menuitem', { name: t('messages:members.title') }).click();
  await expect(page.getByTestId(messages.member).first()).toBeVisible();
}

const closesPeople = ({ page }: Person): Promise<void> =>
  page.getByRole('button', { name: t('common:done') }).click();

/** What only a person can say of a group, and who runs it after its owner. */
async function questions(browser: Browser): Promise<void> {
  const a = await somebody(browser, []);
  const b = await somebody(browser, []);
  const c = await somebody(browser, []);
  await a.page.goto('/chats');
  await makes(a.page, [b], GROUP);
  const path = pathOf(a.page);
  const room = path.split('/').at(-1) ?? '';
  const row = (of: Person, who: Person): Locator =>
    of.page.getByTestId(messages.member).filter({ hasText: who.handle });
  await expect(seen(a.page, messages.composer)).toBeVisible({ timeout: OPENED_MS });
  await joins(b, path);
  await looksAgain(a.page);
  await expect(seen(b.page, messages.composer)).toBeVisible({ timeout: OPENED_MS });

  await test.step('somebody whom no device has chosen is asked about, and a no keeps them outside', async () => {
    // The room is told, and the device of the one who invites hears nothing of it.
    const answer = await a.page.request.post(pathOfOperation('inviteToGroup', room), {
      headers: await apiHeaders(a.page),
      data: { inviteeIds: [c.id] },
    });
    expect(answer.ok()).toBe(true);
    await joins(c, path);
    await looksAgain(a.page);
    const question = seen(a.page, messages.question);
    await expect(question).toContainText(c.handle, { timeout: OPENED_MS });
    await expectNoA11yViolations(a.page);
    await picture(a.page, '21-asked');
    await seen(a.page, messages.questionNo).click();
    await expect(question).toHaveCount(0, { timeout: LIVE_MS });
    await say(a.page, BEFORE, [b.page]);
    await expect(seen(c.page, messages.barClosed)).toHaveText(t('sealed:shut.joining'));
  });

  await test.step('their row leads back to the question, and a yes lets them in', async () => {
    await opensPeople(a);
    await expect(row(a, c)).toContainText(t('sealed:group.notIn'));
    await picture(a.page, '22-not-in');
    await row(a, c).click();
    await picture(a.page, '23-person');
    await a.page.getByTestId(messages.memberAnswer).click();
    await expect(seen(a.page, messages.question)).toContainText(c.handle);
    // A question that has just come takes no press for a moment.
    await a.page.waitForTimeout(REST_MS);
    await seen(a.page, messages.questionYes).click();
    await expect(seen(c.page, messages.composer)).toBeVisible({ timeout: OPENED_MS });
    await say(c.page, HELLO, [a.page, b.page]);
    await expect(bubble(c.page, BEFORE)).toHaveCount(0);
  });

  await test.step('an admin can invite, by the keys as well', async () => {
    await opensPeople(a);
    await row(a, b).click();
    await a.page.getByTestId(messages.memberAdmin).click();
    await expect(row(a, b)).toContainText(t('messages:members.admin'), { timeout: LIVE_MS });
    await closesPeople(a);
    await opensPeople(b);
    await expect(b.page.getByTestId(messages.groupInvite)).toBeVisible({ timeout: OPENED_MS });
    await closesPeople(b);
    for (const { page } of [a, b, c]) await expect(seen(page, messages.question)).toHaveCount(0);
  });

  await test.step('the owner chooses who takes over, and is out', async () => {
    await seen(a.page, messages.menu).click();
    await a.page.getByRole('menuitem', { name: t('sealed:group.leave') }).click();
    await picture(a.page, '24-successor');
    await row(a, b).click();
    await a.page.getByTestId(messages.groupConfirm).click();
    await expect.poll(() => pathOf(a.page), { timeout: LIVE_MS }).toBe('/chats');
    await expect(seen(a.page, messages.row)).toContainText(t('sealed:group.left'), {
      timeout: OPENED_MS,
    });
    await opensPeople(b);
    await expect(row(b, b)).toContainText(t('messages:members.owner'), { timeout: OPENED_MS });
    await expect(row(b, a)).toHaveCount(0, { timeout: OPENED_MS });
    await picture(b.page, '25-owner');
    await closesPeople(b);
    await say(b.page, AFTER, [c.page]);
  });

  await test.step('whoever reports the group leaves it', async () => {
    await seen(c.page, messages.menu).click();
    await c.page.getByRole('menuitem', { name: t('messages:room.report') }).click();
    await picture(c.page, '26-report');
    await c.page.getByTestId(sealed.reportConfirm).click();
    await expect.poll(() => pathOf(c.page), { timeout: LIVE_MS }).toBe('/chats');
    await expect(seen(c.page, messages.row)).toContainText(t('sealed:group.left'), {
      timeout: OPENED_MS,
    });
  });
  for (const { context } of [a, b, c]) await context.close();
}

async function journey(browser: Browser): Promise<void> {
  const sent: string[] = [];
  const a = await somebody(browser, sent);
  const b = await somebody(browser, sent);
  const c = await somebody(browser, sent);
  let path = '';

  await test.step('one of them makes it, and can write at once', async () => {
    await a.page.goto('/chats');
    await seen(a.page, messages.newMessage).first().click();
    await a.page.getByTestId(messages.newGroup).click();
    for (const { handle } of [b, c]) {
      await a.page.getByTestId(messages.pickerSearch).fill(handle);
      await a.page.getByRole('checkbox', { name: new RegExp(handle, 'u') }).click();
    }
    await picture(a.page, '01-invite');
    await a.page.getByTestId(messages.newNext).click();
    await a.page.getByTestId(messages.groupName).fill(GROUP);
    await picture(a.page, '02-name');
    await a.page.getByTestId(messages.newCreate).click();
    await expect(a.page).toHaveURL(/\/chats\/group\/[^/]+$/u);
    path = pathOf(a.page);
    await expect(seen(a.page, messages.composer)).toBeVisible({ timeout: OPENED_MS });
    await expect(seen(a.page, messages.encrypted)).toHaveCount(1);
    await picture(a.page, '03-made');
    await say(a.page, BEFORE, []);
    await expectNoA11yViolations(a.page);
  });

  await test.step('one joins on its page, and is let in by itself', async () => {
    await b.page.goto(path);
    const page = seen(b.page, messages.invitedRoom);
    await expect(page).toContainText(GROUP, { timeout: OPENED_MS });
    await expect(page).toContainText(a.handle);
    await expectNoA11yViolations(b.page);
    await picture(b.page, '04-invited');
    await seen(b.page, messages.invitedJoin).click();
    await expect(page).toHaveCount(0);
    await picture(b.page, '05-joining');
    await looksAgain(a.page);
    await expect(seen(b.page, messages.composer)).toBeVisible({ timeout: OPENED_MS });
    await picture(b.page, '06-in');
  });

  await test.step('the other one joins from the list', async () => {
    await c.page.goto('/chats');
    const invitation = seen(c.page, messages.invitation);
    await expect(invitation).toContainText(GROUP);
    await picture(c.page, '07-list');
    await expectNoA11yViolations(c.page);
    await seen(c.page, messages.invitationAccept).click();
    await expect.poll(() => pathOf(c.page)).toBe(path);
    await looksAgain(a.page);
    await expect(seen(c.page, messages.composer)).toBeVisible({ timeout: OPENED_MS });
  });

  await test.step('each of them writes, and the others read it; what was before stays outside', async () => {
    await say(b.page, HELLO, [a.page, c.page]);
    await say(a.page, ANSWER, [b.page, c.page]);
    await say(c.page, THIRD, [a.page, b.page]);
    for (const { page } of [b, c]) await expect(bubble(page, BEFORE)).toHaveCount(0);
    for (const { page } of [a, b, c]) {
      await expect(seen(page, messages.barClosed)).toHaveCount(0);
      await expectNoA11yViolations(page);
    }
    await picture(a.page, '08-texts-owner');
    await picture(b.page, '09-texts-member');
    // It is this device's own, so it is there again after a reload.
    await b.page.reload();
    await expect(bubble(b.page, THIRD)).toBeVisible({ timeout: OPENED_MS });
  });

  await test.step('somebody taken out keeps what they read, and reads nothing more', async () => {
    await seen(a.page, messages.menu).click();
    await a.page.getByRole('menuitem', { name: t('messages:members.title') }).click();
    await expect(a.page.getByTestId(messages.member)).toHaveCount(3);
    await picture(a.page, '10-people');
    await a.page.getByTestId(messages.member).filter({ hasText: c.handle }).click();
    await a.page.getByTestId(messages.memberRemove).click();
    await picture(a.page, '11-take-out');
    await a.page.getByTestId(messages.groupConfirm).click();
    await expect(a.page.getByTestId(messages.member)).toHaveCount(2, { timeout: LIVE_MS });
    await a.page.getByRole('button', { name: t('common:done') }).click();
    await expect(seen(c.page, messages.barClosed)).toHaveText(t('sealed:shut.removed'), {
      timeout: OPENED_MS,
    });
    await expect(bubble(c.page, THIRD)).toBeVisible();
    await picture(c.page, '12-out');
    await say(a.page, AFTER, [b.page]);
    await expect(bubble(c.page, AFTER)).toHaveCount(0);
    await c.page.reload();
    await expect(bubble(c.page, THIRD)).toBeVisible({ timeout: OPENED_MS });
    await expect(c.page.getByText(GROUP).filter({ visible: true }).first()).toBeVisible();
  });

  await test.step('who leaves keeps it in the list, and the group goes on', async () => {
    await seen(b.page, messages.menu).click();
    await b.page.getByRole('menuitem', { name: t('sealed:group.leave') }).click();
    await picture(b.page, '13-leave');
    await b.page.getByTestId(messages.leaveConfirm).click();
    await expect.poll(() => pathOf(b.page)).toBe('/chats');
    const row = seen(b.page, messages.row);
    await expect(row).toContainText(t('sealed:group.left'), { timeout: OPENED_MS });
    await expect(row).toContainText(GROUP);
    await expect(seen(a.page, messages.composer)).toBeVisible();
    await picture(b.page, '14-list-left');
    await row.click();
    await expect(seen(b.page, messages.barClosed)).toHaveText(t('sealed:shut.left'));
    await expect(bubble(b.page, AFTER)).toBeVisible();
    await picture(b.page, '15-left');
  });

  await test.step('who is out of it takes it off their own devices', async () => {
    await seen(b.page, messages.menu).click();
    await b.page.getByRole('menuitem', { name: t('messages:menu.delete') }).click();
    await picture(b.page, '16-delete');
    await b.page.getByTestId(messages.deleteConfirm).click();
    await expect.poll(() => pathOf(b.page)).toBe('/chats');
    await expect(seen(b.page, messages.row)).toHaveCount(0, { timeout: LIVE_MS });
  });

  // Nothing of what they wrote was in any request of any browser.
  for (const word of WORDS) expect(sent.filter((body) => body.includes(word))).toEqual([]);
  for (const { context } of [a, b, c]) await context.close();
}

test.describe('private groups', () => {
  test.beforeAll(() => {
    privateGroups('--groups');
  });
  test.afterAll(() => {
    privateGroups('--close');
  });
  for (const [size, use] of Object.entries(SIZES)) {
    test.describe(size, () => {
      test.use(use);
      test('three people, from making it to leaving it', async ({ browser }) => {
        test.setTimeout(JOURNEY_MS);
        await journey(browser);
      });
      test('a question, an admin, another owner and a report', async ({ browser }) => {
        test.setTimeout(JOURNEY_MS);
        await questions(browser);
      });
      test('a press before everything is known is not lost', async ({ browser }) => {
        test.setTimeout(JOURNEY_MS);
        await presses(browser);
      });
    });
  }
});
