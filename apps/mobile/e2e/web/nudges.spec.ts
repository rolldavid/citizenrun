/// <reference lib="dom" />
import { resolve } from 'node:path';

import { expect, test } from '@playwright/test';
import type { Browser, Page, TestInfo } from '@playwright/test';
import { z } from 'zod';

import { SELECTORS } from '../selectors.ts';
import { expectNoA11yViolations } from './helpers/a11y.ts';
import { apiHeaders, operationPath, pathOf } from './helpers/api.ts';
import { closeAppBar } from './helpers/app-bar.ts';
import { common, t } from './helpers/catalog.ts';
import { E2E_NOW, freezeClock } from './helpers/clock.ts';
import { expectNoCspViolations, watchCsp } from './helpers/csp.ts';
import { memberFor, timeMasks } from './helpers/messages.ts';
import {
  anyNudge,
  boxOf,
  boxesIntersect,
  isUncovered,
  leavePlan,
  nudge,
  precedes,
  pressRun,
  unfollowOffice,
  watchAppEvents,
  watchBeacons,
  withdrawInPlace,
  withdrawRun,
} from './helpers/nudges.ts';
import { postOfSeed02 } from './helpers/posts.ts';
import { readSeedFacts } from './helpers/seed-facts.ts';
import { seedUser, signedInState } from './helpers/session.ts';
import { shot } from './helpers/shot.ts';

// TEST-nudges, the web half: each inline nudge in its screen's one place after the action that asks
// for it, once a visit, held while the announcement bar shows (D-552), quiet for 30 days once
// dismissed, over nothing, and measured with nothing about the person. In all four projects, which
// share one seeded database: every test first leaves the office not followed and not run for.

const { activity, appbar, auth, feed, landing, messages, office, post, run, shell } = SELECTORS;

const CASE_TIMEOUT_MS = 180_000;
/** How long the worker may take over a photo post. */
const LIVE_WITHIN_MS = 10_000;
/** The member who follows, runs and posts here; no other journey reads what it does. */
const ACTOR = seedUser('seed_user_06');
/** The member whose inbox holds conversations. */
const READER = seedUser('seed_user_01');
/** The address a visitor with no session sends (TC-26). */
const VISITOR_ADDRESS = '198.51.100.200';
const PHOTO_FILE = resolve(import.meta.dirname, '../fixtures/photo-1600x2000.jpg');
const CAPTION = 'Fixture caption from the nudge journey.';
const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
/** The announcement bar comes back this long after it was closed. */
const BAR_RETURNS_MS = 14 * DAY_MS;
/** A dismissed nudge stays quiet this long. */
const DISMISSED_MS = 30 * DAY_MS;
/** How far the deal line may stand from where it was: a rounding, never a move. */
const STILL_PX = 1;
/** The step rows' flags change with the date, inside rows whose ids are not live. */
const STEP_DEADLINES = `[data-testid="${run.stepDeadline}"]`;

const CreatedPostSchema = z.object({ id: z.string().min(1) }).loose();

function isDesktop(testInfo: TestInfo): boolean {
  return testInfo.project.name.startsWith('desktop');
}

/** Opens the office page and closes the bar, once the app has drawn the page. */
async function openOffice(page: Page, slug: string): Promise<void> {
  await page.goto(`/office/${slug}`);
  await expect(page.getByTestId(office.runButton)).toBeEnabled();
  await expect(page.getByTestId(appbar.close)).toBeVisible();
  await closeAppBar(page);
}

/** Opens the inbox and waits for its first conversation, which is when its nudge may stand. */
async function openInbox(page: Page): Promise<void> {
  await page.goto('/messages');
  await inboxReady(page);
  await expect(page.getByTestId(appbar.close)).toBeVisible();
}

async function inboxReady(page: Page): Promise<void> {
  await expect(page.getByTestId(messages.row).first()).toBeVisible();
  await page.waitForLoadState('networkidle');
}

/**
 * Reads the office page for accessibility with the row of the first declared runner whole in the
 * window. A row that the window's edge cuts through shows only some of its words, and read then it
 * has a name that does not match them.
 */
async function expectNoA11yViolationsAtRunners(page: Page): Promise<void> {
  const row = page.getByTestId(office.declaredRunner.id('0'));
  await row.scrollIntoViewIfNeeded();
  await expect(row).toBeInViewport({ ratio: 1 });
  await expectNoA11yViolations(page);
}

/** Follows the office and waits until the button says so. */
async function follow(page: Page): Promise<void> {
  const button = page.getByTestId(office.followButton);
  await expect(button).toHaveText(common.ui.actions.follow);
  await button.click();
  await expect(button).toHaveText(common.ui.actions.following);
}

/** A page of a visitor with no session, in a context of its own. */
async function visitorPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext({
    storageState: { cookies: [], origins: [] },
    extraHTTPHeaders: { 'x-real-ip': VISITOR_ADDRESS },
  });
  const page = await context.newPage();
  await watchCsp(page);
  await freezeClock(page);
  return page;
}

test.beforeEach(async ({ page }) => {
  test.setTimeout(CASE_TIMEOUT_MS);
  await watchCsp(page);
});

test.describe('a member who acts', () => {
  test.use({
    extraHTTPHeaders: { 'x-real-ip': ACTOR.address },
    storageState: async ({ browser, baseURL }, use) => {
      await use(await signedInState(browser, baseURL, ACTOR));
    },
  });

  test.beforeEach(async ({ page }) => {
    const { officeWithDeadline } = readSeedFacts();
    await unfollowOffice(page, officeWithDeadline);
    await withdrawRun(page, officeWithDeadline);
  });

  test('after_follow_office in the office footer slot', async ({ page }, testInfo) => {
    await freezeClock(page);
    await openOffice(page, readSeedFacts().officeWithDeadline);
    const dealLine = page.getByTestId(office.dealLine);
    const actions = page.getByTestId(office.actions);
    const prompt = nudge(page, 'after_follow_office');
    await expect(prompt).toHaveCount(0);
    // Measured once the bar has gone: the page moves up when the bar leaves, not when the nudge comes.
    const before = await boxOf(dealLine);
    await follow(page);
    await expect(prompt).toBeVisible();
    await expect(anyNudge(page)).toHaveCount(1);

    const place = await boxOf(prompt);
    const card = await boxOf(actions);
    if (isDesktop(testInfo)) {
      // Under the action card, in the card's column.
      expect(place.y).toBeGreaterThanOrEqual(card.y + card.height);
      expect(place.x).toBeLessThan(card.x + card.width);
      expect(card.x).toBeLessThan(place.x + place.width);
    } else {
      expect(await precedes(prompt, actions)).toBe(true);
      expect(place.y + place.height).toBeLessThanOrEqual(card.y);
    }
    const after = await boxOf(dealLine);
    for (const side of ['x', 'y', 'width', 'height'] as const) {
      expect(Math.abs(after[side] - before[side]), `the deal line's ${side}`).toBeLessThanOrEqual(
        STILL_PX,
      );
    }
    await expectNoCspViolations(page, 'the office page');
    // Taken before the page is scrolled to a row of it.
    await shot(page, 'nudges-after-follow-office');
    await expectNoA11yViolationsAtRunners(page);
  });

  test('after_run in run plan block 4', async ({ page }) => {
    await freezeClock(page);
    await openOffice(page, readSeedFacts().officeWithDeadline);
    await pressRun(page);
    const plan = page.getByTestId(run.sheet);
    const prompt = plan.getByTestId(SELECTORS.nudge.afterRun);
    await expect(prompt).toBeVisible();
    const email = plan.getByTestId(run.alertsEmail);
    await expect(email).toContainText(t('run:alerts.email'));
    expect(await precedes(prompt, email)).toBe(true);
    await expect(anyNudge(page)).toHaveCount(1);
    await expectNoA11yViolations(page);
    await expectNoCspViolations(page, 'the run plan');
    await shot(page, 'nudges-after-run', { mask: [STEP_DEADLINES] });
  });

  test('one inline nudge per screen', async ({ page }, testInfo) => {
    // The upload tickets expire by the server's clock (PM-upload) and the bar's return is counted
    // from its close, so this case keeps the real clock from the first load to the last.
    const desktop = isDesktop(testInfo);
    let postId: string | null = null;
    try {
      await page.goto('/');
      await expect(page.getByTestId(feed.item).first()).toBeVisible();
      await expect(page.getByTestId(appbar.close)).toBeVisible();
      await closeAppBar(page);
      const choose = page.getByTestId(post.fileInput);
      if (desktop) {
        await expect(nudge(page, 'right_rail')).toBeVisible();
        await page.getByTestId(shell.createOpenDesktop.id('post')).click();
        await expect(page.getByTestId(post.createDialog)).toBeVisible();
      } else {
        await page.getByTestId(shell.createOpenPhone.id('post')).click();
        await expect.poll(() => new URL(page.url()).pathname).toBe('/create');
      }
      const [chooser] = await Promise.all([page.waitForEvent('filechooser'), choose.click()]);
      await chooser.setFiles(PHOTO_FILE);
      await expect(page.getByTestId(post.canvas)).toBeVisible();
      await page.getByTestId(post.cropConfirm).click();
      await page.getByTestId(post.captionField).fill(CAPTION);

      // The answer waits until the row of the post on its way has been seen on Home.
      const createPath = operationPath('createPost');
      let release: () => void = () => undefined;
      const held = new Promise<void>((done) => {
        release = done;
      });
      await page.route(`**${createPath}`, async (route) => {
        await held;
        await route.continue();
      });
      const created = page.waitForResponse(
        (response) =>
          response.request().method() === 'POST' && new URL(response.url()).pathname === createPath,
      );
      try {
        await page.getByTestId(post.submit).click();
        await expect.poll(() => new URL(page.url()).pathname).toBe('/');
        await expect(page.getByTestId(feed.upload)).toBeVisible();
        await expect(nudge(page, 'after_post')).toHaveCount(0);
      } finally {
        release();
      }
      const answer = await created;
      expect(answer.status(), 'E-POST-01 creates the post').toBe(201);
      postId = CreatedPostSchema.parse(await answer.json()).id;
      await page.unroute(`**${createPath}`);

      // The row stays until the post is live; then the post and the prompt take its place.
      const own = page.getByTestId(feed.ownPost);
      await expect(own.getByTestId(feed.itemMedia).first()).toBeVisible({
        timeout: LIVE_WITHIN_MS,
      });
      const prompt = nudge(page, 'after_post');
      await expect(prompt).toBeVisible();
      await expect(page.getByTestId(feed.upload)).toHaveCount(0);
      const place = await boxOf(prompt);
      const newest = await boxOf(own);
      expect(place.y + place.height).toBeLessThanOrEqual(newest.y);
      // The new post is the feed's first item. The list's cells stand in no order in the document.
      await expect(own).toHaveCount(1);
      // The card is the group; its row of buttons carries the same id.
      await expect(own.getByTestId(feed.item).and(page.getByRole('group'))).toHaveCount(1);
      for (const item of await page.getByTestId(feed.item).filter({ visible: true }).all()) {
        expect((await boxOf(item)).y).toBeGreaterThanOrEqual(newest.y);
      }
      // One prompt at a time: the card of the right column leaves while the nudge stands.
      await expect(anyNudge(page)).toHaveCount(1);
      await expect(nudge(page, 'right_rail')).toHaveCount(0);
      await expectNoA11yViolations(page);
      await expectNoCspViolations(page, 'Home after a post');
      await shot(page, 'nudges-after-post');
    } finally {
      // E-POST-03: the next project's feeds and grids hold no post of this one.
      if (postId !== null) {
        const deleted = await page.request.delete(pathOf('deletePost', postId), {
          headers: await apiHeaders(page),
        });
        expect(deleted.ok(), 'E-POST-03 deletes the post').toBe(true);
      }
    }
  });

  test('the bar holds inline nudges', async ({ page }) => {
    const { officeWithDeadline } = readSeedFacts();
    await freezeClock(page);
    await page.goto(`/office/${officeWithDeadline}`);
    await expect(page.getByTestId(appbar.close)).toBeVisible();
    await pressRun(page);
    await page.waitForLoadState('networkidle');
    await expect(anyNudge(page)).toHaveCount(0);
    await expectNoA11yViolations(page);

    await leavePlan(page);
    await closeAppBar(page);
    await expect(page.getByTestId(appbar.close)).toHaveCount(0);
    await withdrawInPlace(page, officeWithDeadline);
    await pressRun(page);
    await expect(nudge(page, 'after_run')).toBeVisible();
    await expectNoA11yViolations(page);
    await expectNoCspViolations(page, 'the run plan');
  });

  test('once per visit', async ({ page }) => {
    const { officeWithDeadline } = readSeedFacts();
    const prompt = nudge(page, 'after_run');
    await freezeClock(page);
    await openOffice(page, officeWithDeadline);
    await pressRun(page);
    await expect(prompt).toBeVisible();
    await expectNoA11yViolations(page);

    await leavePlan(page);
    await withdrawInPlace(page, officeWithDeadline);
    await pressRun(page);
    await page.waitForLoadState('networkidle');
    await expect(prompt).toHaveCount(0);
    await expectNoA11yViolations(page);

    // A page load starts a new visit.
    await leavePlan(page);
    await withdrawRun(page, officeWithDeadline);
    await page.reload();
    await pressRun(page);
    await expect(prompt).toBeVisible();
    await expectNoA11yViolations(page);
    await expectNoCspViolations(page, 'the run plan');
  });

  test('never in the way', async ({ page, browser }) => {
    await freezeClock(page);
    await openOffice(page, readSeedFacts().officeWithDeadline);
    await follow(page);
    const afterFollow = nudge(page, 'after_follow_office');
    await expect(afterFollow).toBeVisible();
    expect(await isUncovered(afterFollow)).toBe(true);
    expect(
      boxesIntersect(await boxOf(afterFollow), await boxOf(page.getByTestId(office.actions))),
    ).toBe(false);
    await expectNoA11yViolationsAtRunners(page);

    await pressRun(page);
    const afterRun = nudge(page, 'after_run');
    await expect(afterRun).toBeVisible();
    expect(await isUncovered(afterRun)).toBe(true);
    const place = await boxOf(afterRun);
    for (const deadline of await page.getByTestId(run.stepDeadline).all()) {
      expect(boxesIntersect(place, await boxOf(deadline))).toBe(false);
    }
    await expectNoA11yViolations(page);
    await expectNoCspViolations(page, 'the run plan');

    // Never on the way in.
    const visitor = await visitorPage(browser);
    await visitor.goto('/sign-in');
    await expect(visitor.getByTestId(auth.emailField)).toBeVisible();
    await expect(visitor.getByTestId(appbar.close)).toBeVisible();
    await closeAppBar(visitor);
    await visitor.waitForLoadState('networkidle');
    await expect(anyNudge(visitor)).toHaveCount(0);
    await expectNoA11yViolations(visitor);
    await expectNoCspViolations(visitor, '/sign-in');
    await visitor.context().close();
  });
});

test.describe('a member who reads', () => {
  test.use({
    extraHTTPHeaders: { 'x-real-ip': READER.address },
    storageState: async ({ browser, baseURL }, use) => {
      await use(await signedInState(browser, baseURL, READER));
    },
  });

  test('messages_inbox at the top of the inbox', async ({ page }) => {
    await freezeClock(page);
    await openInbox(page);
    await closeAppBar(page);
    const prompt = nudge(page, 'messages_inbox');
    await expect(prompt).toBeVisible();
    await expect(anyNudge(page)).toHaveCount(1);
    expect(await precedes(prompt, page.getByTestId(messages.row).first())).toBe(true);
    await expectNoA11yViolations(page);
    await expectNoCspViolations(page, 'the inbox');
    await shot(page, 'nudges-messages-inbox', { mask: timeMasks(page) });
  });

  test('right_rail after the bar is closed', async ({ page }, testInfo) => {
    await freezeClock(page);
    await page.goto('/');
    await expect(page.getByTestId(feed.item).first()).toBeVisible();
    await expect(page.getByTestId(appbar.close)).toBeVisible();
    await page.waitForLoadState('networkidle');
    await expect(anyNudge(page)).toHaveCount(0);
    await closeAppBar(page);
    const card = nudge(page, 'right_rail');
    if (!isDesktop(testInfo)) {
      // Home has no right column on a phone, so no card.
      await expect(page.getByTestId(feed.rightColumn)).toHaveCount(0);
      await expect(card).toHaveCount(0);
      return;
    }
    const column = page.getByTestId(feed.rightColumn);
    await expect(card).toBeVisible();
    await expect(
      column.locator(':scope > :last-child').getByTestId(SELECTORS.nudge.rightRail),
    ).toHaveCount(1);
    for (const above of [feed.asideDeadlines, feed.asidePeople]) {
      const element = column.getByTestId(above);
      if ((await element.count()) > 0) {
        expect(await precedes(element, card), above).toBe(true);
      }
    }
    await expectNoA11yViolations(page);
    await expectNoCspViolations(page, 'Home');
    await shot(page, 'nudges-right-rail');
  });

  test('dismissed stays quiet 30 days', async ({ page }) => {
    const prompt = nudge(page, 'messages_inbox');
    const reloadAt = async (offset: number): Promise<void> => {
      await page.clock.setFixedTime(new Date(E2E_NOW.getTime() + offset));
      await page.reload();
      await inboxReady(page);
      await closeAppBar(page);
      await expect(page.getByTestId(appbar.close)).toHaveCount(0);
    };
    await freezeClock(page);
    await openInbox(page);
    await closeAppBar(page);
    await expect(prompt).toBeVisible();
    await prompt.getByTestId(SELECTORS.nudge.dismiss).click();
    await expect(prompt).toHaveCount(0);
    await expectNoA11yViolations(page);

    await reloadAt(0);
    await expect(prompt).toHaveCount(0);
    await reloadAt(DISMISSED_MS - MINUTE_MS);
    await expect(prompt).toHaveCount(0);
    await reloadAt(DISMISSED_MS + MINUTE_MS);
    await expect(prompt).toBeVisible();
    await expectNoA11yViolations(page);
    await expectNoCspViolations(page, 'the inbox');
  });

  test('measured', async ({ page, browser }) => {
    await freezeClock(page);
    const sent = watchAppEvents(page);
    const id = 'messages_inbox';
    const prompt = nudge(page, id);
    await openInbox(page);
    await closeAppBar(page);
    await expect(prompt).toBeVisible();
    // The click goes at once and takes what was waiting with it.
    await prompt.getByTestId(`nudge.${id}-button`).click();
    const code = page.getByTestId(`nudge.${id}-qr`);
    await expect(code).toBeVisible();
    await expect
      .poll(() => sent.events)
      .toEqual([
        { name: 'nudge_shown', nudge: id },
        { name: 'nudge_clicked', nudge: id },
      ]);
    await expectNoA11yViolations(page);
    await page.keyboard.press('Escape');
    await expect(code).toHaveCount(0);

    await page.reload();
    await inboxReady(page);
    await closeAppBar(page);
    await prompt.getByTestId(SELECTORS.nudge.dismiss).click();
    // Equality of the whole list: a key beside the name and the id, or an event more, fails it.
    await expect
      .poll(() => sent.events)
      .toEqual([
        { name: 'nudge_shown', nudge: id },
        { name: 'nudge_clicked', nudge: id },
        { name: 'nudge_shown', nudge: id },
        { name: 'nudge_dismissed', nudge: id },
      ]);
    await expect.poll(() => sent.statuses.length).toBeGreaterThanOrEqual(2);
    expect(sent.statuses.every((status) => status === 204)).toBe(true);
    await expectNoA11yViolations(page);
    await expectNoCspViolations(page, 'the inbox');

    // A visitor's click is one beacon with the device class and nothing else, and no event.
    const visitor = await visitorPage(browser);
    const beacons = await watchBeacons(visitor);
    const events = watchAppEvents(visitor);
    // The footer that offers the app stands under a post.
    await visitor.goto(`/p/${await postOfSeed02(visitor.request)}`);
    await expect(visitor.getByTestId(SELECTORS.public.footer)).toBeVisible();
    await visitor.getByTestId(SELECTORS.public.openInApp).click();
    await expect(visitor.getByTestId(SELECTORS.public.qr)).toBeVisible();
    await expect
      .poll(() => beacons.beacons)
      .toEqual([{ path: '/r/public_page', body: JSON.stringify({ target: 'desktop' }) }]);
    await expect.poll(() => beacons.statuses).toEqual([204]);
    await visitor.waitForLoadState('networkidle');
    expect(events.events).toEqual([]);
    await expectNoA11yViolations(visitor);
    await expectNoCspViolations(visitor, 'the post page');
    await visitor.context().close();
  });
});

test('activity_empty under the empty state', async ({ browser }) => {
  const member = await memberFor(browser, readSeedFacts().userEmptyActivity);
  const { page } = member;
  try {
    await watchCsp(page);
    await freezeClock(page);
    await page.goto('/activity');
    const title = page.getByText(t('activity:empty.title'), { exact: true });
    await expect(title, 'the account has no notification').toBeVisible();
    await expect(page.getByTestId(activity.row)).toHaveCount(0);
    await expect(page.getByTestId(appbar.close)).toBeVisible();
    await closeAppBar(page);
    const prompt = nudge(page, 'activity_empty');
    await expect(prompt).toBeVisible();
    await expect(anyNudge(page)).toHaveCount(1);
    expect(await precedes(title, prompt)).toBe(true);
    expect(await precedes(page.getByTestId(activity.emptyExplore), prompt)).toBe(true);
    await expectNoA11yViolations(page);
    await expectNoCspViolations(page, 'Activity');
    await shot(page, 'nudges-activity-empty');
  } finally {
    await member.context.close();
  }
});

test('the bar returns after 14 days', async ({ browser }) => {
  const page = await visitorPage(browser);
  const bar = page.getByTestId(appbar.close);
  const ready = async (): Promise<void> => {
    await expect(page.getByTestId(landing.logIn)).toBeVisible();
    await page.waitForLoadState('networkidle');
  };
  const reloadAt = async (offset: number): Promise<void> => {
    await page.clock.setFixedTime(new Date(E2E_NOW.getTime() + offset));
    await page.reload();
    await ready();
  };
  await page.goto('/');
  await ready();
  await expect(bar).toBeVisible();
  await closeAppBar(page);
  await expect(bar).toHaveCount(0);
  await reloadAt(0);
  await expect(bar).toHaveCount(0);
  await reloadAt(BAR_RETURNS_MS - MINUTE_MS);
  await expect(bar).toHaveCount(0);
  await reloadAt(BAR_RETURNS_MS + MINUTE_MS);
  await expect(bar).toBeVisible();
  await expectNoA11yViolations(page);
  await expectNoCspViolations(page, 'the landing page');
  await page.context().close();
});
