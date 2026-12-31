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
/** Every form of the bar, from the narrowest phone. */
const BAR_SIZES = [
  [360, 740],
  [390, 844],
  [412, 915],
  [430, 932],
  [599, 900],
  [820, 1180],
  [1440, 900],
] as const;
/** The bar's name in the server's view, and in the app's. */
const NAMES = ['#os-hero .os-landing__name', '#root [role="img"]'] as const;
/** The least room a finger needs, in points. */
const FINGER = 44;
/** A script on a slow line comes this much later. */
const LATE_MS = 600;
/** The card may move this far between two frames, in points: its own slow lean, and no jump. */
const CARD_STEP = 6;
/** How long the card is watched: past the last thing that takes its place. */
const CARD_WATCH_MS = 4_000;
/** A finger is seen this often. */
const FRAME_MS = 16;
/** More flicks than the page has steps, with either form of it. */
const FLICKS = 12;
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

/** A text without its spaces, which may be of either kind. */
const plain = (text: string): string => text.replace(/\s+/gu, '');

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

/** A finger's flick up or down the page; the browser runs it out by itself. */
async function flickFinger(page: Page, way: 1 | -1): Promise<void> {
  const { width, height } = page.viewportSize() ?? { width: 0, height: 0 };
  const session = await page.context().newCDPSession(page);
  const x = width / 2;
  const from = height * (way > 0 ? 0.75 : 0.25);
  const begun = Date.now();
  const sent: Promise<unknown>[] = [];
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', y: number, at: number): void => {
    const touchPoints = type === 'touchEnd' ? [] : [{ x, y }];
    const timestamp = (begun + at) / 1000;
    sent.push(session.send('Input.dispatchTouchEvent', { type, touchPoints, timestamp }));
  };
  touch('touchStart', from, 0);
  for (let at = FRAME_MS; at <= 8 * FRAME_MS; at += FRAME_MS) {
    touch('touchMove', from - way * height * 0.5 * (at / (8 * FRAME_MS)), at);
  }
  touch('touchEnd', from, 8 * FRAME_MS + 4);
  await Promise.all(sent);
  await session.detach();
}

/** A trackpad's flick: 45 events in 0.75 seconds that fall off to nothing, over one window long. */
async function flickPad(page: Page, way: 1 | -1): Promise<void> {
  await page.getByTestId(landing.screen).evaluate(async (view, sign) => {
    const long = 750;
    const total = view.clientHeight * 1.2;
    /** How far the flick has gone after `time`. */
    const gone = (time: number): number => total * (1 - (1 - Math.min(1, time / long)) ** 3);
    const begun = performance.now();
    for (let last = 0; last < long;) {
      await new Promise((resolve) => setTimeout(resolve, 16));
      const now = performance.now() - begun;
      const deltaY = sign * (gone(now) - gone(last));
      view.dispatchEvent(new WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true }));
      last = now;
    }
  }, way);
}

/** Opens the landing and waits until its scene has taken the place of the still page. */
async function openScene(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.locator('#os-hero')).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.waitForLoadState('networkidle');
  let before = 0;
  await expect
    .poll(
      async () => {
        const now = await page.getByTestId(landing.screen).evaluate((view) => view.scrollHeight);
        const stands = now === before;
        before = now;
        return stands;
      },
      { intervals: [1000] },
    )
    .toBe(true);
}

/** Waits until the page stands, and answers where, in windows. */
async function placeOfRest(page: Page): Promise<number> {
  let before = Number.NaN;
  await expect
    .poll(
      async () => {
        const now = await placeOf(page);
        const stands = now === before;
        before = now;
        return stands;
      },
      { intervals: [250] },
    )
    .toBe(true);
  return before;
}

/** Where each link stands, and where it leads. */
function placesOf(links: Element[]): { href: string | null; box: number[] }[] {
  return links.map((link) => {
    const { x, y, width, height } = link.getBoundingClientRect();
    return { href: link.getAttribute('href'), box: [x, y, width, height] };
  });
}

/** The name beside the mark: all of it in its line, or out of sight, or else a part of it. */
function nameShown(box: Element): 'whole' | 'none' | 'cut' {
  const line = box.getBoundingClientRect();
  const name = [...box.querySelectorAll('svg')].at(-1)?.getBoundingClientRect();
  if (name === undefined || name.top >= line.bottom) return 'none';
  const isIn =
    name.left >= line.left &&
    name.right <= line.right + 0.5 &&
    name.top >= line.top &&
    name.bottom <= line.bottom;
  return isIn ? 'whole' : 'cut';
}

/** How high the part around a link's middle is that a press on opens the link. */
function pressHeight(link: Element): number {
  const { left, top, width, height } = link.getBoundingClientRect();
  const isLinks = (y: number): boolean =>
    link.contains(document.elementFromPoint(left + width / 2, y));
  let [from, to] = [top + height / 2, top + height / 2];
  while (isLinks(from - 1)) from -= 1;
  while (isLinks(to + 1)) to += 1;
  return to - from + 1;
}

type CardFrame = {
  at: number;
  opacity: number;
  box: [number, number, number] | null;
  /** How many shapes the drawing has: another number is another picture. */
  shapes: number;
};

/**
 * Notes in every frame whether the hero's card is on the screen, and where: the server's, the copy of
 * it that the app keeps, or the app's own.
 */
async function watchCard(page: Page): Promise<() => Promise<CardFrame[]>> {
  await page.addInitScript(() => {
    const frames: CardFrame[] = [];
    Reflect.set(globalThis, 'cardFrames', frames);
    const seen = (element: Element): number => {
      if (getComputedStyle(element).visibility === 'hidden') return 0;
      let share = 1;
      for (let at: Element | null = element; at !== null; at = at.parentElement) {
        share *= Number(getComputedStyle(at).opacity);
      }
      return share;
    };
    const note = (): void => {
      let opacity = 0;
      let box: CardFrame['box'] = null;
      let shapes = 0;
      for (const card of document.querySelectorAll(
        '.os-landing__card svg[viewBox="0 0 1080 1350"], #root svg[viewBox="0 0 1080 1350"]',
      )) {
        const { x, y, width, bottom } = card.getBoundingClientRect();
        const share = width > 0 && bottom > 0 && y < window.innerHeight ? seen(card) : 0;
        if (share > opacity) {
          opacity = share;
          box = [x, y, width];
          shapes = card.querySelectorAll('path, rect, circle').length;
        }
      }
      frames.push({ at: performance.now(), opacity, box, shapes });
      requestAnimationFrame(note);
    };
    requestAnimationFrame(note);
  });
  return () => page.evaluate(() => Reflect.get(globalThis, 'cardFrames') as CardFrame[]);
}

/** Holds back every script that the page itself does not name: the pictures of the scene are such. */
async function holdLateScripts(page: Page): Promise<void> {
  const named = new Set<string>();
  await page.route('**/*', async (route) => {
    const request = route.request();
    if (request.resourceType() === 'document') {
      const answer = await route.fetch();
      const html = await answer.text();
      for (const [, src] of html.matchAll(/<script[^>]* src="([^"]+)"/gu)) {
        named.add(new URL(src ?? '', request.url()).pathname);
      }
      await route.fulfill({ response: answer });
      return;
    }
    const { pathname } = new URL(request.url());
    if (pathname.endsWith('.js') && !named.has(pathname)) {
      await new Promise((resolve) => setTimeout(resolve, LATE_MS));
    }
    await route.continue();
  });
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

test('the ways on stand in the same place in the view of the server and in the app', async ({
  page,
}) => {
  let release: () => void = () => undefined;
  for (const [width, height] of BAR_SIZES) {
    await page.setViewportSize({ width, height });
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route('**/*.js', async (route) => {
      await held;
      await route.continue();
    });
    await page.goto('/', { waitUntil: 'commit' });
    await page.evaluate(() => document.fonts.ready);
    const at = `${String(width)}x${String(height)}`;
    const links = page.locator(
      '#os-hero .os-landing__first :is(.os-landing__nav a, .os-landing__go)',
    );
    await expect(links, at).toHaveCount(4);
    const written = await links.evaluateAll(placesOf);
    const name = await page.locator(NAMES[0]).evaluate(nameShown);
    // Whole where there is room, away where there is none, never cut.
    expect(name, at).not.toBe('cut');
    if (width <= 360) expect(name, at).toBe('none');
    if (width >= 430) expect(name, at).toBe('whole');
    release();
    await expect(page.locator('#os-hero')).toHaveCount(0);
    await page.unroute('**/*.js');
    const drawn = page.locator(
      [landing.signIn, landing.signUp, landing.navExplore, landing.explore]
        .map((id) => `[data-testid="${id}"]`)
        .join(','),
    );
    const now = await drawn.evaluateAll(placesOf);
    expect(await page.locator(NAMES[1]).first().evaluate(nameShown), at).toBe(name);
    for (const id of [landing.signIn, landing.signUp, landing.navExplore]) {
      const high = await page.getByTestId(id).evaluate(pressHeight);
      expect(high, `${at} ${id}`).toBeGreaterThanOrEqual(FINGER - 1);
    }
    expect(now.map(({ href }) => href)).toEqual(written.map(({ href }) => href));
    now.forEach(({ href, box }, index) => {
      box.forEach((value, side) => {
        const was = written[index]?.box[side] ?? Number.NaN;
        expect(Math.abs(value - was), `${at} ${String(href)} ${String(side)}`).toBeLessThan(1.5);
      });
      // Whole inside the window, on one line.
      expect((box[0] ?? 0) + (box[2] ?? 0), at).toBeLessThanOrEqual(width);
    });
    expect(new Set(now.slice(0, 3).map(({ box }) => Math.round(box[1] ?? 0))).size, at).toBe(1);
  }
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
  // "Explore the map" says the map, so that is what opens, on every width.
  await expect(page).toHaveURL((url) => url.pathname === '/explore' && url.search === '?view=map', {
    timeout: OPENS_MS,
  });
  await expect(page.getByTestId(explore.map)).toBeVisible();
  await expect.poll(questions).toBe(1);
  await page.goBack();
  await expect(page).toHaveURL((url) => url.pathname === '/');
  await expect(page.getByTestId(landing.closeExplore)).toBeVisible();
  expect(await placeOf(page)).toBeCloseTo(before, 1);
});

test('Explore is a link: a press with a key held opens it in a new tab', async ({
  page,
  context,
}) => {
  await page.goto('/');
  await expect(page.locator('#os-hero')).toHaveCount(0);
  const [tab] = await Promise.all([
    context.waitForEvent('page'),
    page.getByTestId(landing.navExplore).click({ modifiers: ['ControlOrMeta'] }),
  ]);
  await tab.waitForURL('**/explore');
  expect(new URL(page.url()).pathname).toBe('/');
  await page.getByTestId(landing.navExplore).click();
  await expect(page).toHaveURL((url) => url.pathname === '/explore' && url.search === '');
  await expect(page.getByTestId(explore.gridList)).toBeVisible();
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

/** The card of the first screen stands from its first frame on, whole and in its place. */
async function expectOneCard(page: Page, slower: number): Promise<void> {
  const frames = await watchCard(page);
  await holdLateScripts(page);
  if (slower > 1) {
    const session = await page.context().newCDPSession(page);
    await session.send('Emulation.setCPUThrottlingRate', { rate: slower });
  }
  await page.goto('/');
  await expect(page.locator('#os-hero')).toHaveCount(0);
  await page.waitForTimeout(CARD_WATCH_MS);
  const all = await frames();
  const stood = all.slice(all.findIndex(({ opacity }) => opacity > 0));
  expect(stood.length).toBeGreaterThan(10);
  const without = stood.filter(({ opacity }) => opacity < 0.99).map(({ at }) => Math.round(at));
  expect(without).toEqual([]);
  expect([...new Set(stood.map(({ shapes }) => shapes))]).toHaveLength(1);
  const jumps = stood.flatMap(({ at, box }, index) => {
    const before = stood[index - 1]?.box ?? box;
    if (box === null || before === null) return [];
    const far = Math.max(...box.map((value, side) => Math.abs(value - (before[side] ?? value))));
    return far > CARD_STEP ? [{ at, before, box }] : [];
  });
  expect(jumps).toEqual([]);
}

test('the card of the first screen stands from the first frame on', async ({ page }) => {
  await expectOneCard(page, 1);
});

test.describe('with its moving scene', () => {
  test.use({ contextOptions: { reducedMotion: 'no-preference' }, reducedMotion: 'no-preference' });

  for (const slower of [1, 4]) {
    test(`the card stands from the first frame on, ${String(slower)} times slower`, async ({
      page,
    }) => {
      await expectOneCard(page, slower);
    });
  }

  test('one flick leads to the next step and rests there, down and up', async ({
    page,
    isMobile,
  }) => {
    const flick = isMobile ? flickFinger : flickPad;
    await openScene(page);
    /** The words read after each flick, until one moves the page no further. */
    const readOn = async (way: 1 | -1): Promise<string[]> => {
      const read: string[] = [];
      let at = await placeOfRest(page);
      for (let count = 0; count < FLICKS; count += 1) {
        await flick(page, way);
        const now = await placeOfRest(page);
        if (Math.abs(now - at) < 0.15) return read;
        expect((now - at) * way).toBeGreaterThan(0);
        at = now;
        await expect.poll(async () => (await stepsRead(page)).length).toBeLessThanOrEqual(1);
        const [step] = await stepsRead(page);
        // The upright page tells of an office in two places.
        if (step !== undefined && read.at(-1) !== step) read.push(step);
      }
      throw new Error('the page has no end');
    };
    const shown = await page.getByRole('heading', { level: 2 }).allTextContents();
    const open = TITLES.filter((title) => shown.some((text) => plain(text) === plain(title)));
    expect(open.length).toBeGreaterThanOrEqual(3);
    expect(await readOn(1)).toEqual(open);
    expect(await readOn(-1)).toEqual([...open].reverse());
    expect(await placeOf(page)).toBe(0);
  });

  test.describe('and a mouse', () => {
    test.use({ viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false });

    test('every turn of a wheel leads on, and none back', async ({ page }) => {
      await openScene(page);
      await page.mouse.move(400, 400);
      let at = 0;
      for (let turn = 1; turn <= 3; turn += 1) {
        await page.mouse.wheel(0, 100);
        await expect.poll(() => placeOf(page)).toBeGreaterThan(at);
        const now = await placeOfRest(page);
        expect(now - at, `turn ${String(turn)}`).toBeGreaterThan(0.15);
        at = now;
        await expect.poll(async () => (await stepsRead(page)).length).toBe(1);
      }
    });
  });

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
