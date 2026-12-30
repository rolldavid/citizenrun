/// <reference lib="dom" />
import { landingSteps } from '@citizenrun/shared';
import type { LandingStepId } from '@citizenrun/shared';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { SELECTORS } from '../selectors.ts';
import { expectNoA11yViolations } from './helpers/a11y.ts';
import { t } from './helpers/catalog.ts';
import { expectNoCspViolations, watchCsp } from './helpers/csp.ts';
import { clientAddress, newRunId } from './helpers/run-id.ts';

// The landing: what a visitor finds at the start of the site, with and without its moving scene, and
// the ways from it into Explore and back.

const { explore, landing } = SELECTORS;
const JOURNEY_TIMEOUT_MS = 90_000;
/** Explore stands this soon after a press on a machine that runs other work. */
const OPENS_MS = 2_000;
const ZIP = '27514';
const titleOf = (step: LandingStepId): string => t(`landing:steps.${step}.title`);
const TITLES = landingSteps({ dms: true, rooms: true, activity: true }).map((step) =>
  t(`landing:steps.${step}.title`),
);
/** A window that is pulled, and a phone that is turned. */
const SIZES = [
  [1100, 700],
  [820, 1180],
  [390, 844],
  [844, 390],
  [1440, 900],
] as const;

/** The titles of the steps whose words are on the screen, whole and seen. */
function stepsRead(page: Page): Promise<string[]> {
  return page.evaluate((titles) => {
    const plain = (text: string | null): string => (text ?? '').replace(/\s+/gu, '');
    const seen = (element: Element): number => {
      let share = 1;
      for (let at: Element | null = element; at !== null; at = at.parentElement) {
        share *= Number(getComputedStyle(at).opacity);
      }
      return share;
    };
    const all = [...document.querySelectorAll('#root *')];
    return titles.filter((title) =>
      all.some((element) => {
        if (plain(element.textContent) !== plain(title)) return false;
        const { top, bottom, height } = element.getBoundingClientRect();
        return height > 0 && top >= 0 && bottom <= window.innerHeight && seen(element) > 0.5;
      }),
    );
  }, TITLES);
}

/** How far the page is scrolled, in windows. */
function placeOf(page: Page): Promise<number> {
  return page.getByTestId(landing.screen).evaluate((view) => view.scrollTop / view.clientHeight);
}

async function scrollTo(page: Page, windows: number): Promise<void> {
  await page.getByTestId(landing.screen).evaluate((view, at) => {
    view.scrollTop = at * view.clientHeight;
  }, windows);
}

/** Counts the questions for the visitor's place, and never answers one. */
async function watchPosition(page: Page): Promise<() => Promise<number>> {
  await page.addInitScript(() => {
    const asked = { count: 0 };
    Reflect.set(globalThis, 'positionAsked', asked);
    navigator.geolocation.getCurrentPosition = () => {
      asked.count += 1;
    };
  });
  return () =>
    page.evaluate(() => (Reflect.get(globalThis, 'positionAsked') as { count: number }).count);
}

test.beforeEach(async ({ context }) => {
  test.setTimeout(JOURNEY_TIMEOUT_MS);
  await context.setExtraHTTPHeaders({ 'x-real-ip': clientAddress(newRunId()) });
});

test('is whole and readable, asks for nothing, and keeps the policy', async ({ page }) => {
  await watchCsp(page);
  const questions = await watchPosition(page);
  const asked: string[] = [];
  page.on('request', (request) => {
    asked.push(new URL(request.url()).pathname);
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.locator('#os-hero')).toHaveCount(0);
  await page.waitForLoadState('networkidle');
  await expectNoA11yViolations(page);
  await expectNoCspViolations(page, 'the landing');
  expect(await questions()).toBe(0);
  // Nothing of Explore is asked for before a press on it is near.
  expect(asked.filter((path) => path.startsWith('/v1/explore'))).toEqual([]);
});

test('the server writes the words and the ways on', async ({ request }) => {
  const answer = await request.get('/');
  expect(answer.status()).toBe(200);
  const html = await answer.text();
  expect(html).toContain('id="os-hero"');
  expect(html).toContain('href="/explore"');
  expect(html).toContain('href="/sign-in"');
});

test('a step a visitor has scrolled to stays when the app comes', async ({ page }) => {
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/*.js', async (route) => {
    await held;
    await route.continue();
  });
  await page.goto('/', { waitUntil: 'commit' });
  await page.locator('#os-hero [data-part="campaigns"]').evaluate((part) => {
    const view = part.closest('#os-hero');
    if (view !== null) view.scrollTop += part.getBoundingClientRect().top;
  });
  release();
  await expect(page.locator('#os-hero')).toHaveCount(0);
  await expect.poll(() => stepsRead(page)).toContain(titleOf('campaigns'));
});

test('a press opens Explore at once and asks where, and Back leads to the same place', async ({
  page,
}) => {
  const questions = await watchPosition(page);
  await page.goto('/');
  await expect(page.locator('#os-hero')).toHaveCount(0);
  await page.waitForLoadState('networkidle');
  await page.getByTestId(landing.closeExplore).scrollIntoViewIfNeeded();
  const before = await placeOf(page);
  expect(before).toBeGreaterThan(1);
  await page.getByTestId(landing.closeExplore).click();
  await expect(page).toHaveURL((url) => url.pathname === '/explore', { timeout: OPENS_MS });
  await expect(page.getByTestId(explore.gridList)).toBeVisible();
  await expect.poll(questions).toBe(1);
  await page.goBack();
  await expect(page).toHaveURL((url) => url.pathname === '/');
  await expect(page.getByTestId(landing.closeExplore)).toBeVisible();
  expect(await placeOf(page)).toBeCloseTo(before, 1);
});

test('a ZIP code opens Explore and stays out of every address', async ({ page }) => {
  const questions = await watchPosition(page);
  const addresses: string[] = [];
  page.on('request', (request) => addresses.push(request.url()));
  await page.goto('/');
  const field = page.getByTestId(landing.zip);
  await field.fill(ZIP);
  await field.press('Enter');
  await expect(page).toHaveURL((url) => url.pathname === '/explore' && url.search === '');
  await expect(page.getByTestId(explore.gridList)).toBeVisible();
  await page.waitForLoadState('networkidle');
  expect(addresses.filter((address) => address.includes(ZIP))).toEqual([]);
  expect(await questions()).toBe(0);
});

test.describe('with its moving scene', () => {
  test.use({ contextOptions: { reducedMotion: 'no-preference' }, reducedMotion: 'no-preference' });

  test('keeps the step when a window is pulled or a phone is turned', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('#os-hero')).toHaveCount(0);
    await page.waitForLoadState('networkidle');
    // The place of a step differs with the form of the page: go down until one is read.
    for (let at = 2.5; at < 5; at += 0.25) {
      await scrollTo(page, at);
      await page.waitForTimeout(700);
      if ((await stepsRead(page)).length === 1) break;
    }
    const step = await stepsRead(page);
    expect(step).toHaveLength(1);
    for (const [width, height] of SIZES) {
      await page.setViewportSize({ width, height });
      await expect
        .poll(() => stepsRead(page), { message: `${String(width)}x${String(height)}` })
        .toEqual(step);
    }
  });
});
