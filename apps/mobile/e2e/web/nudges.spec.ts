/// <reference lib="dom" />
import { expect, test } from '@playwright/test';
import type { Browser, Page, TestInfo } from '@playwright/test';

import { SELECTORS } from '../selectors.ts';
import { expectNoA11yViolations } from './helpers/a11y.ts';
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
import { readSeedFacts } from './helpers/seed-facts.ts';
import { seedUser, signedInState } from './helpers/session.ts';
import { shot } from './helpers/shot.ts';

// TEST-nudges, the web half: each inline nudge in its screen's one place after the action that asks
// for it, once a visit, held while the announcement bar shows (D-552), quiet for 30 days once
// dismissed, over nothing, and measured with nothing about the person. In all four projects, which
// share one seeded database: every test first leaves the office not followed and not run for.

const { activity, appbar, auth, explore, messages, office, run, share, shell } = SELECTORS;

const CASE_TIMEOUT_MS = 180_000;
/** The member who follows and runs here; no other journey reads what it does. */
const ACTOR = seedUser('seed_user_06');
/** The member whose inbox holds conversations. */
const READER = seedUser('seed_user_01');
/** The address a visitor with no session sends (TC-26). */
const VISITOR_ADDRESS = '198.51.100.200';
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
  await page.goto('/chats');
  await inboxReady(page);
  await expect(page.getByTestId(appbar.close)).toBeVisible();
}

async function inboxReady(page: Page): Promise<void> {
  await expect(page.getByTestId(messages.row).first()).toBeVisible();
  await page.waitForLoadState('networkidle');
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

  test('after a follow the page asks nothing, and the next office offers its seat', async ({
    page,
  }, testInfo) => {
    const { officeWithDeadline } = readSeedFacts();
    await freezeClock(page);
    await openOffice(page, officeWithDeadline);
    const now = page.getByTestId(office.now);
    const seat = page.getByTestId(share.seatLine).filter({ visible: true });
    // Measured once the bar has gone: the page moves up when the bar leaves, not at the follow.
    const before = await boxOf(now);
    await follow(page);
    await page.waitForLoadState('networkidle');
    await expect(seat).toHaveCount(0);
    await expect(anyNudge(page)).toHaveCount(0);
    const after = await boxOf(now);
    for (const side of ['x', 'y', 'width', 'height'] as const) {
      expect(
        Math.abs(after[side] - before[side]),
        `${side} of who holds the office`,
      ).toBeLessThanOrEqual(STILL_PX);
    }

    // Another office in the same visit, opened from Explore. An office has no tabs on a phone.
    const toExplore = isDesktop(testInfo) ? shell.rail.id('explore') : shell.appBarBack;
    await page.getByTestId(toExplore).filter({ visible: true }).click();
    const others = page
      .getByTestId(explore.gridList)
      .locator(`a[href^="/office/"]:not([href="/office/${officeWithDeadline}"])`);
    await others.first().click();
    await expect(page).toHaveURL((url) => url.pathname.startsWith('/office/'));
    await expect(seat).toBeVisible();
    await expect(anyNudge(page)).toHaveCount(0);
    const place = await boxOf(seat);
    const actions = page.getByTestId(office.actions).filter({ visible: true });
    const card = await boxOf(actions);
    if (isDesktop(testInfo)) {
      // Under the action card, in the card's column.
      expect(place.y).toBeGreaterThanOrEqual(card.y + card.height);
      expect(place.x).toBeLessThan(card.x + card.width);
      expect(card.x).toBeLessThan(place.x + place.width);
    } else {
      expect(await precedes(seat, actions)).toBe(true);
      expect(place.y + place.height).toBeLessThanOrEqual(card.y);
    }
    expect(await isUncovered(seat)).toBe(true);
    await expectNoCspViolations(page, 'the office page');
    await shot(page, 'nudges-after-follow-office');
    // Whichever office Explore shows first: it may have nobody running.
    await expectNoA11yViolations(page);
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
    await page.waitForLoadState('networkidle');
    await expect(page.getByTestId(share.seatLine)).toHaveCount(0);
    await expect(anyNudge(page)).toHaveCount(0);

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
    await visitor.goto(`/office/${readSeedFacts().officeWithDeadline}`);
    await expect(visitor.getByTestId(office.actions)).toBeVisible();
    await visitor.getByTestId(appbar.getApp).click();
    await expect(visitor.getByTestId(appbar.qr)).toBeVisible();
    await expect
      .poll(() => beacons.beacons)
      .toEqual([{ path: '/r/public_page', body: JSON.stringify({ target: 'desktop' }) }]);
    await expect.poll(() => beacons.statuses).toEqual([204]);
    await visitor.waitForLoadState('networkidle');
    expect(events.events).toEqual([]);
    await expectNoA11yViolations(visitor);
    await expectNoCspViolations(visitor, 'the office page');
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
    await expect(page.getByTestId(explore.searchField)).toBeVisible();
    await page.waitForLoadState('networkidle');
  };
  const reloadAt = async (offset: number): Promise<void> => {
    await page.clock.setFixedTime(new Date(E2E_NOW.getTime() + offset));
    await page.reload();
    await ready();
  };
  await page.goto('/explore');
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
  await expectNoCspViolations(page, 'Explore');
  await page.context().close();
});
