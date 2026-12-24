/// <reference lib="dom" />
import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { HERO_FLOOR } from '../../src/ui/transition/floor.ts';
import { SELECTORS } from '../selectors.ts';
import { expectNoA11yViolations } from './helpers/a11y.ts';
import { signedInState } from './helpers/session.ts';
import {
  clearTransitionLog,
  feedScrollOffset,
  installTransitionProbe,
  namedElements,
  readTransitionLog,
  sampleEffectiveOpacity,
} from './helpers/transition.ts';
import type { TransitionLogEntry } from './helpers/transition.ts';

// TEST-e2e-transition: the one journey that runs with motion on. A feed office card grows into its
// office page (MO-card-to-page), and Back finds the feed where it was left (MO-tab-restore). It
// takes no screenshot: the movements run on the browser's own frames.

const viewer = {
  handle: 'seed_user_01',
  email: 'seed_user_01@example.test',
  address: '198.51.100.1',
};
const { feed, office, shell, transition } = SELECTORS;
const OFFICE_URL = /\/office\/[^/?#]+$/;
/** The most turns of the wheel that look for the feed's second office card. */
const SCROLLS_MAX = 10;
/** How far the feed may come back from where it was left: a rounding. */
const OFFSET_PX = 1;
/** How long the hero's opacity is sampled, from just before the press. */
const SAMPLE_MS = 1500;

test.use({
  reducedMotion: 'no-preference',
  extraHTTPHeaders: { 'x-real-ip': viewer.address },
  storageState: async ({ browser, baseURL }, use) => {
    await use(await signedInState(browser, baseURL, viewer));
  },
});

/** A journey opens the office page up to twice, and reads the feed's list and each page with axe. */
const JOURNEY_TIMEOUT_MS = 90_000;
test.describe.configure({ timeout: JOURNEY_TIMEOUT_MS });

/**
 * Presses the middle of the card. In a set of offices the box that grows stands under the page's
 * press target, not inside it, so whatever is drawn over that point takes the press, as it does a
 * finger's.
 */
async function press(card: Locator): Promise<void> {
  await card.click({ force: true });
}

async function expectOfficePage(page: Page): Promise<void> {
  await expect(page).toHaveURL(OFFICE_URL);
  await expect(page.getByTestId(office.hero)).toBeVisible();
}

/** The browser's Back returns to the feed at the offset it was left at. */
async function expectBackAt(page: Page, before: number): Promise<void> {
  await page.goBack();
  await expect(page.getByTestId(feed.list)).toBeVisible();
  await expect
    .poll(async () => Math.abs((await feedScrollOffset(page)) - before))
    .toBeLessThanOrEqual(OFFSET_PX);
  await expectNoA11yViolations(page);
}

type OpenedFeed = { card: Locator; before: number };

/**
 * Opens Home and scrolls to its second office card; answers the card and the feed's offset there.
 * The open that is watched is the first of the page load: the code of the office page is asked
 * for when the feed's first card is drawn, so its hero is there to share.
 */
async function openFeedAtSecondCard(page: Page): Promise<OpenedFeed> {
  await page.goto('/');
  const list = page.getByTestId(feed.list);
  await expect(list).toBeVisible();
  const cards = page.getByTestId(feed.itemHero);
  await expect(page.getByTestId(feed.item).first()).toBeVisible();
  await list.hover();
  for (let turn = 0; turn < SCROLLS_MAX && (await cards.count()) < 2; turn += 1) {
    const from = await feedScrollOffset(page);
    await page.mouse.wheel(0, 900);
    // The wheel scrolls after the call returns; the next page may still be on its way at the end.
    await expect.poll(() => feedScrollOffset(page)).toBeGreaterThan(from);
  }
  if ((await cards.count()) < 2) {
    throw new Error("the seed's first feed pages hold fewer than two office cards");
  }
  const card = cards.nth(1);
  await card.scrollIntoViewIfNeeded();
  await expectNoA11yViolations(page);
  const before = await feedScrollOffset(page);
  expect(before, 'the feed is scrolled down to the card').toBeGreaterThan(0);
  return { card, before };
}

/** One View Transition ran, and shared its name between the two elements given. */
async function expectSharedTransition(page: Page, from: string, to: string): Promise<void> {
  await expect
    .poll(async () => ofKind(await readTransitionLog(page), 'vt-updated'))
    .toEqual([{ kind: 'vt-updated', named: [to] }]);
  await expect.poll(() => namedElements(page)).toEqual([]);
  const log = await readTransitionLog(page);
  expect(ofKind(log, 'vt-call')).toEqual([{ kind: 'vt-call', named: [from] }]);
  expect(ofKind(log, 'vt-updated')).toHaveLength(1);
  expect(ofKind(log, 'overlay-added')).toEqual([]);
}

/** The feed is back where it was left. */
async function expectFeedAt(page: Page, before: number): Promise<void> {
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByTestId(feed.list)).toBeVisible();
  await expect
    .poll(async () => Math.abs((await feedScrollOffset(page)) - before))
    .toBeLessThanOrEqual(OFFSET_PX);
}

function ofKind<K extends TransitionLogEntry['kind']>(
  log: readonly TransitionLogEntry[],
  kind: K,
): Extract<TransitionLogEntry, { kind: K }>[] {
  return log.filter(
    (entry): entry is Extract<TransitionLogEntry, { kind: K }> => entry.kind === kind,
  );
}

/**
 * Holds the office's own answer until the returned function is called. Drawing it takes a slow
 * machine longer than the page's fade, and an answer that lands inside the fade hides it.
 */
async function holdOffice(page: Page): Promise<() => Promise<void>> {
  let open = (): void => {};
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  await page.route('**/v1/offices/*', async (route) => {
    await opened;
    await route.continue();
  });
  return async () => {
    const answered = page.waitForResponse((response) =>
      /\/v1\/offices\/[^/?]+$/.test(response.url()),
    );
    open();
    await answered;
  };
}

/** The page faded in: the hero was seen part of the way, and ends drawn whole. */
async function expectCrossfade(page: Page): Promise<void> {
  const values = async (): Promise<number[]> =>
    ofKind(await readTransitionLog(page), 'opacity').map((entry) => entry.value);
  await expect.poll(async () => (await values()).at(-1)).toBe(1);
  expect((await values()).some((value) => value > 0 && value < 1)).toBe(true);
}

test('a feed card grows into its office page through View Transitions', async ({ page }) => {
  await installTransitionProbe(page, { removeViewTransitions: false });
  const { card, before } = await openFeedAtSecondCard(page);
  expect(await page.evaluate(() => typeof document.startViewTransition)).toBe('function');
  // The first open of the page load.
  await clearTransitionLog(page);
  await press(card);
  await expectOfficePage(page);
  await expectSharedTransition(page, feed.itemHero, office.hero);
  await expectNoA11yViolations(page);

  // The page's own Back shrinks the hero home into its card, in the feed scrolled as it was left.
  await clearTransitionLog(page);
  await page.getByTestId(shell.appBarBack).last().click();
  await expectFeedAt(page, before);
  await expectSharedTransition(page, office.hero, feed.itemHero);

  // The browser's Back goes the same way home.
  await clearTransitionLog(page);
  await press(card);
  await expectOfficePage(page);
  await expectSharedTransition(page, feed.itemHero, office.hero);
  await clearTransitionLog(page);
  await page.goBack();
  await expectFeedAt(page, before);
  await expectSharedTransition(page, office.hero, feed.itemHero);
  await expectNoA11yViolations(page);
});

test('without View Transitions the overlay carries the card', async ({ page }) => {
  await installTransitionProbe(page, { removeViewTransitions: true });
  const { card, before } = await openFeedAtSecondCard(page);
  expect(await page.evaluate(() => typeof document.startViewTransition)).toBe('undefined');
  await clearTransitionLog(page);
  await sampleEffectiveOpacity(page, office.hero, SAMPLE_MS);
  await press(card);
  await expectOfficePage(page);
  await expect(page.getByTestId(transition.overlay)).toHaveCount(0);
  if (HERO_FLOOR) await expectCrossfade(page);
  const log = await readTransitionLog(page);
  expect(ofKind(log, 'vt-call')).toEqual([]);
  if (HERO_FLOOR) expect(ofKind(log, 'overlay-added')).toEqual([]);
  else expect(ofKind(log, 'overlay-added').length).toBeGreaterThan(0);
  await expectNoA11yViolations(page);
  await expectBackAt(page, before);
});

test.describe('with less motion asked for', () => {
  test.use({ reducedMotion: 'reduce' });

  test('with reduced motion the navigation is a crossfade only', async ({ page }) => {
    await installTransitionProbe(page, { removeViewTransitions: false });
    const { card, before } = await openFeedAtSecondCard(page);
    await clearTransitionLog(page);
    const letOfficeIn = await holdOffice(page);
    await sampleEffectiveOpacity(page, office.hero, SAMPLE_MS);
    await press(card);
    await expectOfficePage(page);
    await expectCrossfade(page);
    await letOfficeIn();
    const log = await readTransitionLog(page);
    expect(ofKind(log, 'vt-call')).toEqual([]);
    expect(ofKind(log, 'overlay-added')).toEqual([]);
    await expectNoA11yViolations(page);
    await expectBackAt(page, before);
  });
});
