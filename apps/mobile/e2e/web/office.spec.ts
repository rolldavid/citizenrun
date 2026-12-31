/// <reference lib="dom" />
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import { EmailStartResultSchema, MeSchema } from '@citizenrun/shared';
import type { StartEmailSignInBody, VerifyEmailSignInBody } from '@citizenrun/shared';
import { expect, test } from '@playwright/test';
import type { Browser, Locator, Page } from '@playwright/test';
import { z } from 'zod';

import { SELECTORS } from '../selectors.ts';
import { expectNoA11yViolations } from './helpers/a11y.ts';
import { apiHeaders, operationPath } from './helpers/api.ts';
import { cards, common } from './helpers/catalog.ts';
import { freezeClock } from './helpers/clock.ts';
import { readCode } from './helpers/mailbox.ts';
import { shot } from './helpers/shot.ts';

// TEST-e2e-office: the office page of a seeded office with a known deadline, its sections, Follow and
// Bookmark, an office whose pay is not known, and Run in the action bar beside Follow and Bookmark,
// as seed user 01 in all four projects; then the same page for a visitor with no session.

const { office, appbar } = SELECTORS;

const JOURNEY_TIMEOUT_MS = 90_000;
/** How soon a press shows its done state: before the server has answered (00 section 8.7). */
const OPTIMISTIC_MS = 1_000;
/** The seed user every step is signed in as, and the one client address it sends (TC-26). */
const SEED_USER = { handle: 'seed_user_01', email: 'seed_user_01@example.test' } as const;
const SEED_USER_ADDRESS = '198.51.100.101';
/** The one client address of a visitor with no session. */
const VISITOR_ADDRESS = '198.51.100.200';
const MOBILE_DIR = resolve(import.meta.dirname, '../..');
/** The seeded stack's facts (TC-33), written at each start of the stack. */
const SEED_FACTS_FILE = resolve(MOBILE_DIR, 'e2e/.stack/seed-facts.json');
/** The saved session of the seed user, shared by the four projects; git-ignored. */
const STATE_FILE = resolve(MOBILE_DIR, `e2e/.auth/${SEED_USER.handle}.json`);
/** What a page never says of its own facts, in any part (D-1175). */
const TALK =
  /not known yet|confidence|checked (?:today|[A-Z][a-z]{2} \d)|public records|still collecting|report a (?:problem|mistake)|all sources|may be out of date/i;

const SeedFactsSchema = z.object({
  durhamPoint: z.object({ lat: z.number(), lng: z.number() }),
  officeWithDeadline: z.string().min(1),
  officeNotKnown: z.string().min(1),
});
const OfficeIdSchema = z.object({ id: z.string().min(1) });

/** The seed facts; a missing file or key fails the journey. */
function seedFacts(): z.infer<typeof SeedFactsSchema> {
  return SeedFactsSchema.parse(JSON.parse(readFileSync(SEED_FACTS_FILE, 'utf8')));
}

/** An operation's path with its one path parameter filled in. */
function pathOf(operationId: string, value: string): string {
  return operationPath(operationId).replace(/\{[^}]+\}/, encodeURIComponent(value));
}

/** Whether the saved session still answers as the seed user: a reseeded stack ends it. */
async function stateIsValid(browser: Browser, baseURL: string): Promise<boolean> {
  if (!existsSync(STATE_FILE)) {
    return false;
  }
  const context = await browser.newContext({
    baseURL,
    storageState: STATE_FILE,
    extraHTTPHeaders: { 'x-real-ip': SEED_USER_ADDRESS },
  });
  try {
    const page = await context.newPage();
    const response = await context.request.get(operationPath('getMe'), {
      headers: await apiHeaders(page),
    });
    if (response.status() !== 200) {
      return false;
    }
    return MeSchema.parse(await response.json()).handle === SEED_USER.handle;
  } finally {
    await context.close();
  }
}

/**
 * The seed user's saved session, signed in once for the four projects through the real email-code
 * routes, the code read from the dev mailbox (10 section 6.1 rule 2). Nothing typed is printed.
 */
async function seedUserState(browser: Browser, baseURL: string | undefined): Promise<string> {
  if (baseURL === undefined) {
    throw new Error('The project has no base URL');
  }
  if (await stateIsValid(browser, baseURL)) {
    return STATE_FILE;
  }
  const context = await browser.newContext({
    baseURL,
    extraHTTPHeaders: { 'x-real-ip': SEED_USER_ADDRESS },
  });
  try {
    const page = await context.newPage();
    const headers = await apiHeaders(page);
    const { request } = context;
    const startBody: StartEmailSignInBody = { email: SEED_USER.email };
    const started = await request.post(operationPath('startEmailSignIn'), {
      headers,
      data: startBody,
    });
    expect(started.status(), 'E-AUTH-01 starts the sign-in').toBe(200);
    const { pendingToken } = EmailStartResultSchema.parse(await started.json());
    const code = await readCode(request, SEED_USER.email);
    const verifyBody: VerifyEmailSignInBody = { pendingToken, code, intent: 'sign_in' };
    const verified = await request.post(operationPath('verifyEmailSignIn'), {
      headers,
      data: verifyBody,
    });
    expect(verified.status(), 'E-AUTH-02 signs the seed user in').toBe(200);
    mkdirSync(dirname(STATE_FILE), { recursive: true });
    await context.storageState({ path: STATE_FILE });
  } finally {
    await context.close();
  }
  return STATE_FILE;
}

test.use({
  extraHTTPHeaders: { 'x-real-ip': SEED_USER_ADDRESS },
  storageState: async ({ browser, baseURL }, use) => {
    await use(await seedUserState(browser, baseURL));
  },
});

/** Scrolls every scrolling element of the page, and the window, to its end or back to its top. */
async function scrollPage(page: Page, to: 'end' | 'top'): Promise<void> {
  await page.evaluate((where) => {
    const scrollers = [...document.querySelectorAll<HTMLElement>('*')].filter((element) => {
      const { overflowY } = getComputedStyle(element);
      return (
        (overflowY === 'auto' || overflowY === 'scroll') &&
        element.scrollHeight > element.clientHeight
      );
    });
    for (const scroller of scrollers) {
      scroller.scrollTop = where === 'end' ? scroller.scrollHeight : 0;
    }
    window.scrollTo(0, where === 'end' ? document.documentElement.scrollHeight : 0);
  }, to);
}

async function boxOf(
  locator: Locator,
  name: string,
): Promise<{ x: number; y: number; width: number; height: number }> {
  const box = await locator.boundingBox();
  if (box === null) {
    throw new Error(`${name} has no box`);
  }
  return box;
}

/**
 * Holds every request of `method` to a path ending in `suffix` until the returned function is
 * called, so a journey sees what the page shows before the server answers.
 */
async function holdRequests(page: Page, method: string, suffix: string): Promise<() => void> {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolveGate) => {
    release = resolveGate;
  });
  await page.route(
    (url) => url.pathname.endsWith(suffix),
    async (route) => {
      if (route.request().method() !== method) {
        await route.fallback();
        return;
      }
      await gate;
      await route.continue();
    },
  );
  return release;
}

/** Undoes the seed user's follow and bookmark of the office, so every project starts clean. */
async function resetToggles(page: Page, slug: string): Promise<string> {
  const { request } = page.context();
  const headers = await apiHeaders(page);
  const found = await request.get(pathOf('getOffice', slug), { headers });
  expect(found.status(), 'E-OFF-01 answers the office').toBe(200);
  const { id } = OfficeIdSchema.parse(await found.json());
  for (const operation of ['unfollowOffice', 'unbookmarkOffice']) {
    const response = await request.delete(pathOf(operation, id), { headers });
    expect(response.ok(), `${operation} answers`).toBe(true);
  }
  return id;
}

test.beforeEach(async ({ page }) => {
  test.setTimeout(JOURNEY_TIMEOUT_MS);
  await freezeClock(page);
});

test('step 1: the office page answers at a glance', async ({ page }, testInfo) => {
  const { officeWithDeadline } = seedFacts();
  await page.goto(`/office/${officeWithDeadline}`);
  await expect(page.getByTestId(office.now)).toBeVisible();
  // The page is shot with the office neither followed nor bookmarked, whatever ran before.
  await resetToggles(page, officeWithDeadline);
  await page.reload();
  const facts = page.getByTestId(office.now);
  await expect(facts).toBeVisible();
  await expect(page.getByTestId(office.nextDate)).toBeVisible();
  await expect(page.getByTestId(office.followButton)).toHaveText(common.ui.actions.follow);
  await expect(page.getByTestId(office.bookmarkButton)).toHaveAccessibleName(
    common.ui.actions.bookmark,
  );
  // Nothing on it is about the data: no source, no check, no gap and nothing to report.
  await expect(page.getByTestId(office.screen)).not.toContainText(TALK);
  const viewport = page.viewportSize();
  if (viewport === null) {
    throw new Error('The project has no viewport');
  }
  if (testInfo.project.name.startsWith('desktop')) {
    // Two columns, the action card in the right one, and it stays in view.
    const card = page.getByTestId(office.actionCard);
    await expect(card).toBeVisible();
    const factsBox = await boxOf(facts, office.now);
    expect((await boxOf(card, office.actionCard)).x).toBeGreaterThanOrEqual(
      factsBox.x + factsBox.width,
    );
    await scrollPage(page, 'end');
    await expect
      .poll(
        async () => {
          const box = await boxOf(card, office.actionCard);
          return box.y >= 0 && box.y + box.height <= viewport.height;
        },
        { message: 'the action card stays in the viewport at the end of the page' },
      )
      .toBe(true);
    await scrollPage(page, 'top');
  } else {
    // The bar of actions sticks to the bottom of the screen.
    const actions = page.getByTestId(office.actions);
    await expect(actions).toBeVisible();
    const box = await boxOf(actions, office.actions);
    expect(Math.abs(box.y + box.height - viewport.height)).toBeLessThanOrEqual(1);
  }
  await expectNoA11yViolations(page);
  await shot(page, 'office-top');
});

test('step 2: a section link opens its part and closes it', async ({ page }) => {
  const { officeWithDeadline } = seedFacts();
  await page.goto(`/office/${officeWithDeadline}`);
  await expect(page.getByTestId(office.now)).toBeVisible();
  const links = page.locator(`[data-testid^="${office.detail.id('')}"][aria-expanded]`);
  const link = links.first();
  await expect(link).toHaveAttribute('aria-expanded', 'false');
  await link.click();
  await expect(link).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByTestId(office.screen)).not.toContainText(TALK);
  await expectNoA11yViolations(page);
  await shot(page, 'office-section');
  await link.click();
  await expect(link).toHaveAttribute('aria-expanded', 'false');
});

test('step 3: Follow and Bookmark change at once and persist', async ({ page }) => {
  const { officeWithDeadline } = seedFacts();
  await page.goto(`/office/${officeWithDeadline}`);
  await expect(page.getByTestId(office.now)).toBeVisible();
  const officeId = await resetToggles(page, officeWithDeadline);
  try {
    await page.reload();
    const follow = page.getByTestId(office.followButton);
    const bookmark = page.getByTestId(office.bookmarkButton);
    await expect(follow).toHaveText(common.ui.actions.follow);
    await expect(bookmark).toHaveAccessibleName(common.ui.actions.bookmark);

    // Each press shows its done state while its request is still held back.
    const releaseFollow = await holdRequests(page, 'POST', `/${officeId}/follow`);
    const followed = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' && response.url().endsWith(`/${officeId}/follow`),
    );
    await follow.click();
    await expect(follow).toHaveText(common.ui.actions.following, { timeout: OPTIMISTIC_MS });
    releaseFollow();
    expect((await followed).ok(), 'E-OFF-04 answers').toBe(true);

    const releaseBookmark = await holdRequests(page, 'POST', `/${officeId}/bookmark`);
    const bookmarked = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' && response.url().endsWith(`/${officeId}/bookmark`),
    );
    await bookmark.click();
    await expect(bookmark).toHaveAccessibleName(common.ui.actions.bookmarked, {
      timeout: OPTIMISTIC_MS,
    });
    releaseBookmark();
    expect((await bookmarked).ok(), 'E-OFF-06 answers').toBe(true);
    await page.unrouteAll({ behavior: 'wait' });

    await page.reload();
    await expect(page.getByTestId(office.followButton)).toHaveText(common.ui.actions.following);
    await expect(page.getByTestId(office.bookmarkButton)).toHaveAccessibleName(
      common.ui.actions.bookmarked,
    );
    await expectNoA11yViolations(page);
  } finally {
    await resetToggles(page, officeWithDeadline);
  }
});

test('Follow and Bookmark pressed before it is known who is here show at once and are sent after', async ({
  page,
}) => {
  const { officeWithDeadline } = seedFacts();
  await page.goto(`/office/${officeWithDeadline}`);
  await expect(page.getByTestId(office.now)).toBeVisible();
  const officeId = await resetToggles(page, officeWithDeadline);
  const sent: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().includes(officeId)) sent.push(request.url());
  });
  try {
    const sayWhoIsHere = await holdRequests(page, 'GET', operationPath('getMe'));
    await page.reload();
    const follow = page.getByTestId(office.followButton);
    const bookmark = page.getByTestId(office.bookmarkButton);
    await follow.click();
    await expect(follow).toHaveText(common.ui.actions.following, { timeout: OPTIMISTIC_MS });
    await bookmark.click();
    await expect(bookmark).toHaveAccessibleName(common.ui.actions.bookmarked, {
      timeout: OPTIMISTIC_MS,
    });
    expect(sent).toEqual([]);
    sayWhoIsHere();
    await expect.poll(() => sent.length).toBe(2);
    await expect(follow).toHaveText(common.ui.actions.following);
    await page.unrouteAll({ behavior: 'wait' });
    await page.waitForLoadState('networkidle');

    await page.reload();
    await expect(follow).toHaveText(common.ui.actions.following);
    await expect(bookmark).toHaveAccessibleName(common.ui.actions.bookmarked);
  } finally {
    await resetToggles(page, officeWithDeadline);
  }
});

test('step 4: an office whose pay is not known says nothing of it', async ({ page }) => {
  const { officeNotKnown } = seedFacts();
  await page.goto(`/office/${officeNotKnown}`);
  await expect(page.getByTestId(office.runButton).filter({ visible: true })).toBeVisible();
  await expect(page.getByTestId(office.field.id('payAmountCents'))).toHaveCount(0);
  await expect(page.getByTestId(office.screen)).not.toContainText(TALK);
  await expect(page.getByTestId(office.screen)).not.toContainText(cards.deal.payUnknown);
  await expectNoA11yViolations(page);
  await shot(page, 'office-not-known');
});

test('step 5: Run stands in the action bar before Follow, and Bookmark in the bar of the page', async ({
  page,
}) => {
  const { officeWithDeadline } = seedFacts();
  await page.goto(`/office/${officeWithDeadline}`);
  await expect(page.getByTestId(office.now)).toBeVisible();
  // The sticky bar on a phone, the action card on a desktop: the one that is drawn.
  const actions = page.locator(`[data-testid="${office.actions}"]:visible`);
  await expect(actions).toHaveCount(1);
  const parts = [office.runButton, office.followButton];
  const order = await actions
    .locator(parts.map((id) => `[data-testid="${id}"]`).join(', '))
    .evaluateAll((elements) => elements.map((element) => element.getAttribute('data-testid')));
  expect(order, 'Run and Follow in that order').toEqual(parts);
  await expect(page.getByTestId(office.bookmarkButton).filter({ visible: true })).toHaveCount(1);
  await expect(actions.getByTestId(office.bookmarkButton)).toHaveCount(0);
  const run = actions.getByTestId(office.runButton);
  await expect(run).toBeEnabled();
  // The seed may have the user running for the office: Running keeps Run's name after its own.
  const { runLong, running } = common.ui.actions;
  const name = (await run.getAttribute('aria-label')) ?? '';
  expect([runLong, `${running}. ${runLong}`], 'Run is named for the office').toContain(name);
  await expectNoA11yViolations(page);
});

test('step 6: a visitor with no session has the same actions and signs up in place', async ({
  browser,
}) => {
  const { officeWithDeadline } = seedFacts();
  const path = `/office/${officeWithDeadline}`;
  // A new context with no session stands in for logging out, which would end the stored session
  // the other journeys reuse.
  const context = await browser.newContext({
    storageState: { cookies: [], origins: [] },
    extraHTTPHeaders: { 'x-real-ip': VISITOR_ADDRESS },
  });
  try {
    const page = await context.newPage();
    await freezeClock(page);
    await page.goto(path);
    await expect(page.getByTestId(office.now)).toBeVisible();
    await expect(page.locator('#os-hero')).toHaveCount(0);
    // The actions everyone has, and the announcement bar.
    const follow = page.getByTestId(office.followButton).filter({ visible: true });
    await expect(page.getByTestId(office.runButton).filter({ visible: true })).toHaveCount(1);
    await expect(follow).toHaveCount(1);
    await expect(page.getByTestId(appbar.close)).toBeVisible();
    await expectNoA11yViolations(page);
    await shot(page, 'office-public');
    // The page stays under the prompt, whose way to log in comes back to it.
    await follow.click();
    await expect(page.getByTestId(SELECTORS.signUp.prompt)).toBeVisible();
    expect(new URL(page.url()).pathname).toBe(path);
    await page.getByTestId(SELECTORS.signUp.promptPart.id('log-in')).click();
    await expect(page).toHaveURL((url) => url.pathname === '/sign-in');
    expect(new URL(page.url()).searchParams.get('next')).toBe(path);
  } finally {
    await context.close();
  }
});
