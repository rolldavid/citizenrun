/// <reference lib="dom" />
import { brandVariant } from '@citizenrun/shared';
import { encodeQr } from '@citizenrun/shared/qr';
import { expect, test } from '@playwright/test';
import type {
  APIRequestContext,
  Browser,
  Locator,
  Page,
  Response,
  TestInfo,
} from '@playwright/test';

import { drawnRingShows } from '../drawn-ring.ts';
import { SELECTORS } from '../selectors.ts';
import { expectNoA11yViolations } from './helpers/a11y.ts';
import { closeAppBar } from './helpers/app-bar.ts';
import { E2E_NOW, freezeClock } from './helpers/clock.ts';
import { expectNoCspViolations, watchCsp } from './helpers/csp.ts';
import { memberFor } from './helpers/messages.ts';
import { anyNudge, boxOf, boxesIntersect, nudge, watchBeacons } from './helpers/nudges.ts';
import { postOfSeed02 } from './helpers/posts.ts';
import { readSeedFacts } from './helpers/seed-facts.ts';
import { shot } from './helpers/shot.ts';

// TEST-e2e-public: what a visitor with no session finds on the web, the start in Explore and the public
// pages with their footer, the announcement bar, the keyboard, and where "Open in app" leads; and
// that the inbox's nudge shows once a visit to a member. In all four projects.

const { appbar, explore, messages, office, person, profile, shell } = SELECTORS;
const publicIds = SELECTORS.public;

const CASE_TIMEOUT_MS = 180_000;
/** The address a visitor with no session sends (TC-26). */
const VISITOR_ADDRESS = '198.51.100.200';
const POSTER = 'seed_user_02';
const MEMBER = 'seed_user_01';
const NO_CANDIDACY = {
  type: 'owner-check',
  description:
    'the sample holds no candidacy (OI-local-fetches): seed step 080-candidates wrote no claim',
} as const;
const MINUTE_MS = 60_000;
/** The announcement bar comes back this long after it was closed. */
const BAR_RETURNS_MS = 14 * 24 * 60 * MINUTE_MS;
/** The most Tab presses a public page is walked with. */
const TAB_PRESSES_MAX = 200;
/** The focus ring's least width (DS-focus). */
const RING_MIN_PX = 2;
/** The user agents whose "Open in app" target is recorded; the desktop's is the project's own. */
const IPHONE_AGENT =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const ANDROID_AGENT =
  'Mozilla/5.0 (Linux; Android 14; Pixel 6a) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36';

/** A public page: its name, its path and the id of what the app draws last: its footer, or the page. */
type PublicPage = {
  name: 'office' | 'person' | 'user' | 'post';
  path: string;
  /** What is drawn once the app has the page. */
  ready: string;
  /** The id of its footer; null for an office and a profile, which read the same for everyone. */
  footer: string | null;
};

function isDesktop(testInfo: TestInfo): boolean {
  return testInfo.project.name.startsWith('desktop');
}

/**
 * The four public pages. While the sample holds no candidacy the person's page is left out and the
 * test says so in an annotation.
 */
async function publicPages(
  request: APIRequestContext,
  testInfo: TestInfo,
): Promise<readonly PublicPage[]> {
  const facts = readSeedFacts();
  const pages: PublicPage[] = [
    {
      name: 'office',
      path: `/office/${facts.officeWithDeadline}`,
      ready: office.actions,
      footer: null,
    },
  ];
  if (facts.claimedPerson === null) {
    testInfo.annotations.push(NO_CANDIDACY);
  } else {
    pages.push({
      name: 'person',
      path: `/c/${facts.claimedPerson}`,
      ready: person.screen,
      footer: null,
    });
  }
  pages.push(
    { name: 'user', path: `/u/${POSTER}`, ready: profile.content, footer: null },
    {
      name: 'post',
      path: `/p/${await postOfSeed02(request)}`,
      ready: publicIds.footer,
      footer: publicIds.footer,
    },
  );
  return pages;
}

/** Opens a public page and waits until the app has it: drawn, and the network quiet. */
async function openPublic(page: Page, target: PublicPage): Promise<Response> {
  const response = await page.goto(target.path);
  if (response === null) {
    throw new Error(`${target.path} has no answer`);
  }
  await publicReady(page, target.ready);
  return response;
}

async function publicReady(page: Page, ready: string): Promise<void> {
  await expect(page.getByTestId(ready)).toBeVisible();
  await page.waitForLoadState('networkidle');
}

/** What a page's Tab order reached: how many controls, and every one that is wrong. */
type TabWalk = { reached: number; missed: string[]; ringless: string[] };

/**
 * Presses Tab from the top of the page until focus is back on the document or the presses run out,
 * and answers which visible controls never had focus and which had it with no ring: neither the
 * browser's outline nor a whole one the control draws itself.
 */
async function walkByTab(page: Page): Promise<TabWalk> {
  await page.evaluate(() => {
    // A page may have put the focus on its heading: the walk starts at the document's own start.
    document.body.tabIndex = -1;
    document.body.focus();
    document.body.removeAttribute('tabindex');
    Reflect.set(window, '__e2eTabbed', new Set<Element>());
  });
  const ringless: string[] = [];
  for (let press = 0; press < TAB_PRESSES_MAX; press += 1) {
    await page.keyboard.press('Tab');
    const at = await page.evaluate(async (least) => {
      await new Promise((resolve) => {
        requestAnimationFrame(resolve);
      });
      const element = document.activeElement;
      if (element === null || element === document.body) {
        return null;
      }
      (Reflect.get(window, '__e2eTabbed') as Set<Element>).add(element);
      const style = getComputedStyle(element);
      const ring = style.outlineStyle !== 'none' && Number.parseFloat(style.outlineWidth) >= least;
      return { ring, html: element.outerHTML.slice(0, 160) };
    }, RING_MIN_PX);
    if (at === null) {
      break;
    }
    if (!at.ring && !(await drawnRingShows(page))) {
      ringless.push(at.html);
    }
  }
  const { reached, missed } = await page.evaluate(() => {
    const tabbed = Reflect.get(window, '__e2eTabbed') as Set<Element>;
    const controls = Array.from(
      document.querySelectorAll<HTMLElement>(
        'a[href], button, [role="button"], [role="link"], [tabindex="0"]',
      ),
    ).filter(
      (element) =>
        element.checkVisibility({ visibilityProperty: true }) &&
        element.getClientRects().length > 0 &&
        !element.matches(':disabled, [aria-disabled="true"]') &&
        element.closest('[aria-hidden="true"], [inert]') === null,
    );
    return {
      reached: tabbed.size,
      missed: controls
        .filter((element) => !tabbed.has(element))
        .map((element) => element.outerHTML.slice(0, 160)),
    };
  });
  return { reached, missed, ringless };
}

/** A run of dark modules in the drawn code's path: its first module, its row and its length. */
const QR_RUN = /M(\d+) (\d+)h(\d+)v1/g;

/**
 * The code a QR image draws, one string of 0 and 1 a row, read back from its path. The path moves
 * every module in by the quiet zone, which is what the drawing's side leaves beside `modules`.
 */
async function drawnCode(image: Locator, modules: number): Promise<string[]> {
  const viewBox = (await image.locator('svg').getAttribute('viewBox')) ?? '';
  const side = Number(viewBox.split(' ')[2]);
  const quiet = (side - modules) / 2;
  const rows = Array.from({ length: modules }, () => new Array<string>(modules).fill('0'));
  const path = (await image.locator('svg path').last().getAttribute('d')) ?? '';
  for (const [, x, y, length] of path.matchAll(QR_RUN)) {
    const start = Number(x) - quiet;
    rows[Number(y) - quiet]?.fill('1', start, start + Number(length));
  }
  return rows.map((row) => row.join(''));
}

/** A visitor's page in a context of its own, with a browser that says it is `userAgent`. */
async function visitorPage(browser: Browser, userAgent: string | null): Promise<Page> {
  const context = await browser.newContext({
    storageState: { cookies: [], origins: [] },
    extraHTTPHeaders: { 'x-real-ip': VISITOR_ADDRESS },
    ...(userAgent === null ? {} : { userAgent }),
  });
  return context.newPage();
}

test.use({
  extraHTTPHeaders: { 'x-real-ip': VISITOR_ADDRESS },
  storageState: { cookies: [], origins: [] },
});

test.beforeEach(async ({ page }) => {
  test.setTimeout(CASE_TIMEOUT_MS);
  await watchCsp(page);
  await freezeClock(page);
});

/** A visitor's "Sign in", in the bar of a phone or in the rail of a wide window. */
function waysIn(page: Page, testInfo: TestInfo): Locator {
  return page.getByTestId(isDesktop(testInfo) ? shell.railLogIn : shell.visitorLogIn);
}

test('the start', async ({ page }, testInfo) => {
  await page.goto('/');
  await expect(page).toHaveURL((url) => url.pathname === '/explore' && url.search === '');
  await expect(waysIn(page, testInfo)).toBeVisible();
  await expect(page.getByTestId(explore.gridList)).toBeVisible();
  await expect(page.getByTestId(explore.searchField)).toBeVisible();
  await expect(page.getByTestId(appbar.close)).toBeVisible();
  await page.waitForLoadState('networkidle');
  await expectNoA11yViolations(page);
  await shot(page, 'start');
});

/** The elements that draw a line outside themselves, as the frame of the focus does. */
async function outlined(page: Page): Promise<readonly string[]> {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll('body *'))
      .filter((element) => {
        const style = getComputedStyle(element);
        return style.outlineStyle !== 'none' && Number.parseFloat(style.outlineWidth) > 0;
      })
      .map((element) => element.outerHTML.slice(0, 160)),
  );
}

test('no frame round what was clicked', async ({ page }) => {
  await page.goto('/welcome');
  // A press that ends elsewhere leaves the button with the focus and sends nothing.
  const button = page.getByTestId('auth.email-continue');
  await button.hover();
  await page.mouse.down();
  await page.mouse.move(1, 1);
  await page.mouse.up();
  await expect(button).toBeFocused();
  await page.keyboard.press('Shift');
  expect(await outlined(page), 'after a press and a key').toEqual([]);
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(button).toBeFocused();
  expect(await outlined(page), 'after Tab').toHaveLength(1);
});

test('public pages', async ({ page }, testInfo) => {
  for (const target of await publicPages(page.request, testInfo)) {
    const response = await openPublic(page, target);
    expect(response.status(), target.name).toBe(200);
    if (target.footer === null) {
      await expect(page.getByTestId(publicIds.footer)).toHaveCount(0);
    } else {
      const footer = page.getByTestId(target.footer);
      await expect(footer.getByTestId(publicIds.openInApp)).toBeVisible();
      await expect(footer.getByTestId(publicIds.signUp)).toBeVisible();
    }
    if (target.name === 'office') {
      await expect(page.getByTestId(office.actions)).toBeVisible();
    }
    if (target.name === 'user' || target.name === 'post') {
      expect(response.headers()['x-robots-tag'] ?? '', `${target.name}: X-Robots-Tag`).toContain(
        'noindex',
      );
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
    }
    await expectNoA11yViolations(page);
    if (target.name === 'post') {
      await shot(page, 'public-post');
    }
  }
});

test('announcement bar', async ({ page }) => {
  const target: PublicPage = {
    name: 'office',
    path: `/office/${readSeedFacts().officeWithDeadline}`,
    ready: office.actions,
    footer: null,
  };
  const bar = page.getByTestId(appbar.close);
  const reloadAt = async (offset: number): Promise<void> => {
    await page.clock.setFixedTime(new Date(E2E_NOW.getTime() + offset));
    await page.reload();
    await publicReady(page, target.ready);
  };

  await openPublic(page, target);
  await expect(bar).toBeVisible();
  await bar.click();
  await expect(bar).toHaveCount(0);
  await expectNoA11yViolations(page);

  await reloadAt(0);
  await expect(bar).toHaveCount(0);
  await reloadAt(BAR_RETURNS_MS - MINUTE_MS);
  await expect(bar).toHaveCount(0);
  await reloadAt(BAR_RETURNS_MS + MINUTE_MS);
  await expect(bar).toBeVisible();
  await expectNoA11yViolations(page);
});

test('nudges', async ({ page, browser }, testInfo) => {
  // A visitor sees none: an inline nudge follows what only a member can do, and the footer of a
  // public page is not one.
  for (const target of await publicPages(page.request, testInfo)) {
    await openPublic(page, target);
    await closeAppBar(page);
    await expect(anyNudge(page), target.name).toHaveCount(0);
    await expectNoA11yViolations(page);
  }

  const member = await memberFor(browser, MEMBER);
  try {
    const inbox = member.page;
    await watchCsp(inbox);
    await freezeClock(inbox);
    // What a screen kept under another one still holds is hidden, and is not on screen.
    const prompt = nudge(inbox, 'messages_inbox').filter({ visible: true });
    const firstRow = inbox.getByTestId(messages.row).filter({ visible: true }).first();

    await inbox.goto('/chats');
    await expect(firstRow).toBeVisible();
    await expect(inbox.getByTestId(appbar.close)).toBeVisible();
    await closeAppBar(inbox);
    await expect(prompt).toHaveCount(1);
    await expect(prompt).toBeVisible();
    expect(boxesIntersect(await boxOf(prompt), await boxOf(firstRow))).toBe(false);
    await expectNoA11yViolations(inbox);

    // Away and back without loading the page again: the same visit. The menu stands
    // beside or under the inbox.
    const menu = isDesktop(testInfo) ? shell.rail : shell.tab;
    await inbox.getByTestId(menu.id('activity')).filter({ visible: true }).click();
    await expect.poll(() => new URL(inbox.url()).pathname).toBe('/activity');
    await inbox.getByTestId(menu.id('chats')).filter({ visible: true }).click();
    await expect.poll(() => new URL(inbox.url()).pathname).toBe('/chats');
    await expect(firstRow).toBeVisible();
    await inbox.waitForLoadState('networkidle');
    await expect(prompt).toHaveCount(0);
    await expectNoA11yViolations(inbox);

    // A page load starts a new visit.
    await inbox.reload();
    await expect(firstRow).toBeVisible();
    await expect(prompt).toBeVisible();
    await expectNoA11yViolations(inbox);
    await expectNoCspViolations(inbox, 'the inbox');
  } finally {
    await member.context.close();
  }
});

test('content security policy', async ({ page }, testInfo) => {
  await page.goto('/');
  await expect(waysIn(page, testInfo)).toBeVisible();
  await page.waitForLoadState('networkidle');
  await expectNoCspViolations(page, 'the start');
  for (const target of await publicPages(page.request, testInfo)) {
    await openPublic(page, target);
    await closeAppBar(page);
    await expectNoCspViolations(page, `the ${target.name} page`);
  }
});

test('keyboard', async ({ page }, testInfo) => {
  for (const target of await publicPages(page.request, testInfo)) {
    await openPublic(page, target);
    await closeAppBar(page);
    // Loaded again with the bar gone, so the first Tab starts at the page's top.
    await openPublic(page, target);
    const walk = await walkByTab(page);
    expect(walk.reached, `${target.name}: Tab reaches controls`).toBeGreaterThan(0);
    expect(walk.ringless, `${target.name}: controls focused with no ring`).toEqual([]);
    expect(walk.missed, `${target.name}: controls Tab never reaches`).toEqual([]);
    // The footer that offers the app stands under a post.
    if (isDesktop(testInfo) && target.footer !== null) {
      const opener = page.getByTestId(publicIds.openInApp);
      await opener.focus();
      await page.keyboard.press('Enter');
      await expect(page.getByTestId(publicIds.qr)).toBeVisible();
      await expectNoA11yViolations(page);
      await page.keyboard.press('Escape');
      await expect(page.getByTestId(publicIds.qr)).toHaveCount(0);
      await expect(opener).toBeFocused();
    }
    await expectNoA11yViolations(page);
    await expectNoCspViolations(page, `the ${target.name} page`);
  }
});

test('open in app targets', async ({ browser, baseURL, request }, testInfo) => {
  if (baseURL === undefined) {
    throw new Error('The project has no base URL');
  }
  const { host } = new URL(baseURL);
  // The footer that offers the app stands under a post.
  const path = `/p/${await postOfSeed02(request)}`;
  const target: PublicPage = {
    name: 'post',
    path,
    ready: publicIds.footer,
    footer: publicIds.footer,
  };
  const universal = `https://${host}${path}`;
  // The web export's variant, as the app's configuration reads it: development when none is named.
  const variant = process.env.APP_VARIANT;
  const { androidPackage } = brandVariant(
    variant === 'staging' || variant === 'production' ? variant : 'development',
  );
  const intent =
    `intent://${host}${path}#Intent;scheme=https;package=${androidPackage}` +
    `;S.browser_fallback_url=${encodeURIComponent(universal)};end`;

  /** Opens the post page as this browser, closes the bar and answers the page and its beacons. */
  const visit = async (userAgent: string | null) => {
    const page = await visitorPage(browser, userAgent);
    await watchCsp(page);
    await freezeClock(page);
    const log = await watchBeacons(page);
    await openPublic(page, target);
    await closeAppBar(page);
    return { page, log };
  };
  const expectBeacon = async (
    log: Awaited<ReturnType<typeof watchBeacons>>,
    device: string,
  ): Promise<void> => {
    await expect
      .poll(() => log.beacons.map(({ path: to, body }) => [to, JSON.parse(body) as unknown]))
      .toEqual([['/r/public_page', { target: device }]]);
    // 204, and so no redirect.
    await expect.poll(() => log.statuses).toEqual([204]);
  };

  // An iPhone asks for the universal link. The answer waits for the beacon: its body is read, and
  // its answer heard, in the page the navigation leaves.
  const iphone = await visit(IPHONE_AGENT);
  const asked: string[] = [];
  await iphone.page.route(`https://${host}/**`, async (route) => {
    asked.push(route.request().url());
    await expect
      .poll(() => [iphone.log.beacons.length, iphone.log.statuses.length])
      .toEqual([1, 1]);
    await route.fulfill({ status: 200, contentType: 'text/html', body: '' });
  });
  await iphone.page.getByTestId(publicIds.openInApp).click();
  await expect.poll(() => asked).toEqual([universal]);
  await expectBeacon(iphone.log, 'ios');
  await iphone.page.context().close();

  // An Android browser asks for an intent: link, which never becomes a request of the page.
  const android = await visit(ANDROID_AGENT);
  const devtools = await android.page.context().newCDPSession(android.page);
  const requested: string[] = [];
  devtools.on('Page.frameRequestedNavigation', ({ url }) => {
    requested.push(url);
  });
  await devtools.send('Page.enable');
  await android.page.getByTestId(publicIds.openInApp).click();
  await expect.poll(() => requested).toEqual([intent]);
  await expectBeacon(android.log, 'android');
  await android.page.context().close();

  // A desktop browser shows the code, with no badge while no store has the app.
  const desktop = await visit(null);
  await desktop.page.getByTestId(publicIds.openInApp).click();
  const popover = desktop.page.getByTestId(publicIds.qr);
  await expect(popover).toBeVisible();
  const code = popover.getByRole('img');
  await expect(code).toBeVisible();
  // The code on screen is the page's universal link: every module as the encoder places it.
  const expected = encodeQr(universal).map((row) => row.map((dark) => (dark ? '1' : '0')).join(''));
  expect(await drawnCode(code, expected.length)).toEqual(expected);
  await expect(desktop.page.getByTestId(`${publicIds.qr}-apple`)).toHaveCount(0);
  await expect(desktop.page.getByTestId(`${publicIds.qr}-google`)).toHaveCount(0);
  await expectBeacon(desktop.log, 'desktop');
  await expectNoA11yViolations(desktop.page);
  await expectNoCspViolations(desktop.page, 'the user page with the code open');
  await desktop.page.context().close();

  await testInfo.attach('open-in-app-targets', {
    contentType: 'application/json',
    body: JSON.stringify(
      {
        ios: { href: asked[0] },
        android: { href: requested[0] },
        desktop: { qrValue: universal, appStoreUrl: null, playStoreUrl: null },
      },
      null,
      2,
    ),
  });
});
