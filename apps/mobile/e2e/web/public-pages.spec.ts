/// <reference lib="dom" />
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { chromium, expect, test } from '@playwright/test';
import type { Browser, BrowserContext, Locator, Page, Request, TestInfo } from '@playwright/test';
import { z } from 'zod';

import { SELECTORS } from '../selectors.ts';
import { expectNoA11yViolations } from './helpers/a11y.ts';
import { operationPath } from './helpers/api.ts';
import { seedUser, signedInState } from './helpers/session.ts';

// TEST-public-pages, `record and funding may appear in snippets` (D-949): the Record and Funding
// blocks of a person's page, their entry rows and each funding and record pointer line of an
// office's page carry no `data-nosnippet`, on the element or around it. The seeded stack holds no
// money data yet, so the steps open the registered fixture routes, which draw the same screen views
// as the live pages (ENABLE_DEV_ROUTES on the end-to-end stack). Only the web build writes the
// attribute, so the case runs here, in all four projects. It takes no screenshot.

const { explore, funding, person, office, record } = SELECTORS;

/** The fixture routes of the person's page and the office's page. */
const ROUTES = {
  inline: '/dev/screens/c-slug/personFundingInline',
  entry: '/dev/screens/c-slug/personFundingEntry',
  off: '/dev/screens/c-slug/personSectionsOff',
  recordInline: '/dev/screens/c-slug/personSectionsInline',
  recordEntry: '/dev/screens/c-slug/personSectionsEntry',
  recordOnly: '/dev/screens/c-slug/personRecordOnly',
} as const;

/** True when the element or an element around it carries `data-nosnippet`. */
async function insideNoSnippet(element: Locator): Promise<boolean> {
  return element.evaluate((node) => node.closest('[data-nosnippet]') !== null);
}

/** Opens a section of a person's fixture by its row and waits until it is drawn. */
async function openSection(page: Page, part: 'votes' | 'money', section: Locator): Promise<void> {
  await page.getByTestId(person.part.id(part)).click();
  await expect(section.first()).toBeVisible();
}

/** Opens a fixture route and waits until the element the step reads is drawn. */
async function open(page: Page, path: string, ready: Locator): Promise<void> {
  await page.goto(path);
  await expect(ready.first()).toBeVisible();
}

test.describe('record and funding may appear in snippets', () => {
  test('the Funding section on a person page is quotable', async ({ page }) => {
    const section = page.getByTestId(funding.section);
    await open(page, ROUTES.inline, page.getByTestId(person.screen));
    await openSection(page, 'money', section);
    await expect(section).toHaveCount(1);
    expect(await insideNoSnippet(section)).toBe(false);
    await expectNoA11yViolations(page);
  });

  test('the link to Funding is quotable', async ({ page }) => {
    const entry = page.getByTestId(person.fundingEntry);
    await open(page, ROUTES.entry, entry);
    await expect(entry).toHaveCount(1);
    expect(await insideNoSnippet(entry)).toBe(false);
    await expect(page.getByTestId(funding.section)).toHaveCount(0);
    await expectNoA11yViolations(page);
  });

  test('a person page with the switch off has no Funding section', async ({ page }) => {
    await open(page, ROUTES.off, page.getByTestId(person.screen));
    await expect(page.getByTestId(funding.section)).toHaveCount(0);
    await expect(page.getByTestId(person.fundingEntry)).toHaveCount(0);
    await expectNoA11yViolations(page);
  });

  test('the record blocks are quotable', async ({ page }) => {
    // The votes behind their row, on a page with money behind the next.
    const section = page.getByTestId(record.section);
    await open(page, ROUTES.recordInline, page.getByTestId(person.screen));
    await openSection(page, 'votes', section);
    await expect(section).toHaveCount(1);
    expect(await insideNoSnippet(section)).toBe(false);
    await expectNoA11yViolations(page);

    // The link to it, where "I'll help" moves the section to its own screen.
    const entry = page.getByTestId(person.recordEntry);
    await open(page, ROUTES.recordEntry, entry);
    await expect(entry).toHaveCount(1);
    expect(await insideNoSnippet(entry)).toBe(false);
    await expectNoA11yViolations(page);

    // The Record alone, with Funding switched off.
    const alone = page.getByTestId(record.section);
    await open(page, ROUTES.recordOnly, page.getByTestId(person.screen));
    await openSection(page, 'votes', alone);
    await expect(alone).toHaveCount(1);
    expect(await insideNoSnippet(alone)).toBe(false);
    await expect(page.getByTestId(funding.section)).toHaveCount(0);
    await expectNoA11yViolations(page);
  });
});

// TEST-public-pages, the Playwright half: on the built stack, the server's hero and page data, the
// app's take-over of the three public pages, their layout shift, the actions of an office for a
// visitor and its sign-in links, `data-nosnippet` on user content, the document title, D-165's Lighthouse preset and the
// information links. Logged-out pages are opened in a new context with no session and one client
// address (TC-26); signed-in pages as seed user 01. No step takes a screenshot.

const { appbar, auth, profile, settings } = SELECTORS;

const MOBILE_DIR = resolve(import.meta.dirname, '../..');
const REPO_ROOT = resolve(import.meta.dirname, '../../../..');
/** The seeded stack's facts (TC-33), written at each start of the stack. */
const SEED_FACTS_FILE = resolve(MOBILE_DIR, 'e2e/.stack/seed-facts.json');
/** The routes that need an account, each sent to the sign-in page with itself as `next`. */
const ACCOUNT_ROUTES = [
  '/campaigns',
  '/activity',
  '/profile',
  '/chats',
  '/chats/requests',
  '/chats/dm/01890000-0000-7000-8000-000000000001',
  '/office/zz-any-office/run',
  '/settings',
  '/settings/location',
] as const;
/** The steps of a new account, each sent to the welcome page. */
const ONBOARDING_ROUTES = [
  '/onboarding/photo',
  '/onboarding/handle',
  '/onboarding/issues',
  '/onboarding/location',
] as const;
/** The one client address of a visitor with no session. */
const VISITOR_ADDRESS = '198.51.100.200';
/** The seed's fixed synthetic accounts: a poster, and an account with a public declaration. */
const POSTER = 'seed_user_02';
const DECLARER = 'seed_user_04';
const SIGNED_IN = seedUser('seed_user_01');
/** BUD-public-cls: under 0.1. */
const LAYOUT_SHIFT_MAX = 0.1;
/** Long enough for a page to paint before an answer of the API. */
const LATE_ANSWER_MS = 400;
/** BUD-public-lcp: under 2.5 seconds. */
const LCP_MAX_MS = 2500;
/** D-165's simulated throttling, as the record must show it ran. */
const D165_THROTTLING = {
  rttMs: 150,
  throughputKbps: 1638.4,
  uploadThroughputKbps: 750,
  cpuSlowdownMultiplier: 4,
};
/** The runner's three attempts at a run, each stopped after 180 seconds, and its own start. */
const LIGHTHOUSE_SPAWN_TIMEOUT_MS = 3 * 180_000 + 30_000;
const LIGHTHOUSE_TEST_TIMEOUT_MS = LIGHTHOUSE_SPAWN_TIMEOUT_MS + 30_000;
/** How late the image of the hero comes in the test of what is painted first. */
const SLOW_IMAGE_MS = 600;
const NO_CANDIDACY = {
  type: 'owner-check',
  description:
    'the sample holds no candidacy (OI-local-fetches): seed step 080-candidates wrote no claim',
} as const;

const SeedFactsSchema = z
  .object({
    officeWithDeadline: z.string().min(1),
    claimedPerson: z.string().min(1).nullable(),
    districtHolder: z.object({ person: z.string().min(1) }).loose(),
  })
  .loose();
type SeedFacts = z.infer<typeof SeedFactsSchema>;

const ProfileRunningSchema = z
  .object({
    running: z.array(z.object({ office: z.object({ slug: z.string().min(1) }).loose() }).loose()),
  })
  .loose();

/** When a page painted the image of its hero and when it added the first script of the app, in ms. */
const HeroOrderSchema = z.object({ painted: z.number(), started: z.number() });

const LighthouseRecordSchema = z
  .object({
    settings: z.object({
      formFactor: z.string(),
      throttlingMethod: z.string(),
      throttling: z.object({
        rttMs: z.number(),
        throughputKbps: z.number(),
        uploadThroughputKbps: z.number(),
        cpuSlowdownMultiplier: z.number(),
      }),
    }),
    pages: z.array(
      z
        .object({
          path: z.string(),
          runs: z.array(
            z
              .object({
                lcpMs: z.number(),
                cls: z.number(),
                lcpElement: z
                  .object({ selector: z.string().nullable(), snippet: z.string().nullable() })
                  .nullable(),
                lcpPaint: z
                  .object({ nodeName: z.string().nullable(), imageUrl: z.string().nullable() })
                  .nullable(),
              })
              .loose(),
          ),
        })
        .loose(),
    ),
  })
  .loose();

/** Every failed attempt of each page of a record, read when the runner exits non-zero. */
const LighthouseFailuresSchema = z
  .object({
    pages: z.array(
      z
        .object({
          failedAttempts: z.array(
            z.object({ run: z.number(), attempt: z.number(), reason: z.string() }).loose(),
          ),
        })
        .loose(),
    ),
  })
  .loose();

type PageName = 'office' | 'person' | 'user';
/**
 * A public page: its path and the element drawn once the app has it. It reads the same for a visitor
 * and a member.
 */
type PublicPage = { name: PageName; path: string; ready: string };

/** The seed facts this journey reads; a missing file or key fails it. */
function seedFacts(): SeedFacts {
  return SeedFactsSchema.parse(JSON.parse(readFileSync(SEED_FACTS_FILE, 'utf8')));
}

/**
 * The three public pages. While the sample holds no candidacy the person's page is left out and the
 * test says so in an annotation.
 */
function publicPages(testInfo: TestInfo): PublicPage[] {
  const facts = seedFacts();
  const pages: PublicPage[] = [
    {
      name: 'office',
      path: `/office/${facts.officeWithDeadline}`,
      ready: office.now,
    },
  ];
  if (facts.claimedPerson === null) {
    testInfo.annotations.push(NO_CANDIDACY);
  } else {
    pages.push({
      name: 'person',
      path: `/c/${facts.claimedPerson}`,
      ready: person.screen,
    });
  }
  pages.push({ name: 'user', path: `/u/${POSTER}`, ready: profile.content });
  return pages;
}

function baseUrlOf(testInfo: TestInfo): string {
  const base = testInfo.project.use.baseURL;
  if (base === undefined) {
    throw new Error('The project has no base URL');
  }
  return base;
}

/** A new context with no session, sending the visitor's one client address. */
function visitorContext(browser: Browser): Promise<BrowserContext> {
  return browser.newContext({
    storageState: { cookies: [], origins: [] },
    extraHTTPHeaders: { 'x-real-ip': VISITOR_ADDRESS },
  });
}

/** A new context signed in as seed user 01, sending its one client address. */
async function signedInContext(browser: Browser, testInfo: TestInfo): Promise<BrowserContext> {
  return browser.newContext({
    storageState: await signedInState(browser, baseUrlOf(testInfo), SIGNED_IN),
    extraHTTPHeaders: { 'x-real-ip': SIGNED_IN.address },
  });
}

/** The paths of the images the server's #os-hero offers on a page, for either color scheme. */
async function heroImages(browser: Browser, path: string): Promise<string[]> {
  const context = await visitorContext(browser);
  try {
    const answer = await context.request.get(path);
    expect(answer.status(), path).toBe(200);
    const page = await context.newPage();
    const sources = await page.evaluate(
      (html) =>
        [
          ...new DOMParser()
            .parseFromString(html, 'text/html')
            .querySelectorAll('#os-hero img, #os-hero source'),
        ].map((each) => each.getAttribute('src') ?? each.getAttribute('srcset') ?? ''),
      await answer.text(),
    );
    return sources.map((source) => new URL(source, answer.url()).pathname);
  } finally {
    await context.close();
  }
}

/** Sums every layout shift without recent input into a test-only global the page never reads. */
async function observeLayoutShift(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __layoutShift: number }; // a test-only global the page never reads
    w.__layoutShift = 0;
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as unknown as {
        value: number;
        hadRecentInput: boolean;
      }[]) {
        // layout-shift entries
        if (!e.hadRecentInput) w.__layoutShift += e.value;
      }
    }).observe({ type: 'layout-shift', buffered: true });
  });
}

function layoutShift(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __layoutShift: number }).__layoutShift);
}

/** Keeps the app's scripts back until `release`, so the server's view is painted before them. */
async function holdScripts(page: Page): Promise<{ release: () => void }> {
  let release = (): void => undefined;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/_expo/static/js/**', async (route) => {
    await released;
    await route.continue();
  });
  return {
    release: () => {
      release();
    },
  };
}

/**
 * Notes who drew each new largest paint. The page shows itself once its fonts are there: a text in
 * the stand-in face is as wide as this machine's own Arial makes it.
 */
async function largestPaints(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const drawn: string[] = [];
    Reflect.set(window, 'largestPaints', drawn);
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const element: unknown = Reflect.get(entry, 'element');
        const inView = element instanceof Element && element.closest('#os-hero') !== null;
        const drawnByApp = Reflect.get(entry, 'url') === '' ? 'app' : 'app picture';
        drawn.push(inView ? 'view' : drawnByApp);
      }
    }).observe({ type: 'largest-contentful-paint', buffered: true });
    document.addEventListener('readystatechange', () => {
      if (document.readyState !== 'interactive') return;
      document.body.style.visibility = 'hidden';
      void Promise.all([...document.fonts].map((face) => face.load().catch(() => null))).then(
        () => {
          document.body.style.visibility = '';
        },
      );
    });
  });
}

function paintedBy(page: Page): Promise<unknown> {
  return page.evaluate(() => Reflect.get(window, 'largestPaints'));
}

/** Waits for the take-over: the server's hero is gone, and the page is drawn. */
async function takenOver(page: Page, target: PublicPage): Promise<void> {
  await expect(page.getByTestId(target.ready).first()).toBeVisible();
  await expect(page.locator('#os-hero')).toHaveCount(0);
}

/** The path and the `next` parameter of a URL or link, read against the base URL. */
function signInTarget(href: string, base: string): { path: string; next: string | null } {
  const url = new URL(href, base);
  return { path: url.pathname, next: url.searchParams.get('next') };
}

test.describe('the public pages are taken over from the server', () => {
  test('the server sends the hero and the page data', async ({ browser }, testInfo) => {
    const context = await visitorContext(browser);
    try {
      for (const target of publicPages(testInfo)) {
        const answer = await context.request.get(target.path);
        expect(answer.status(), target.path).toBe(200);
        const body = await answer.text();
        expect(body.split('id="os-hero"').length - 1, `${target.name}: one hero`).toBe(1);
        expect(
          body.split('<script type="application/json" id="os-page-data">').length - 1,
          `${target.name}: one page-data block`,
        ).toBe(1);
      }
    } finally {
      await context.close();
    }
  });

  test('the office page renders from the page data before the API answers', async ({ browser }) => {
    const context = await visitorContext(browser);
    const page = await context.newPage();
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolveGate) => {
      release = resolveGate;
    });
    const continued: Promise<void>[] = [];
    let held = 0;
    try {
      await page.route('**/v1/offices/**', async (route) => {
        held += 1;
        const done = gate.then(() => route.continue());
        continued.push(done);
        await done;
      });
      const { officeWithDeadline } = seedFacts();
      const path = `/office/${officeWithDeadline}`;
      await page.goto(path);
      await expect(page.getByTestId(office.now)).toBeVisible();
      await expect(page.locator('#os-hero')).toHaveCount(0);
      await expect(page.locator('#os-page-data')).toHaveCount(0);
      await expect
        .poll(() => held, { message: 'a request to the office is held' })
        .toBeGreaterThan(0);
      release();
      await Promise.all(continued);
      await page.waitForLoadState('networkidle');
      expect(new URL(page.url()).pathname).toBe(path);
      await expect(page.getByTestId(office.now)).toBeVisible();
      await expectNoA11yViolations(page);
    } finally {
      release();
      await context.close();
    }
  });

  test('the page of an account makes no read on mount', async ({ browser }, testInfo) => {
    const context = await visitorContext(browser);
    const page = await context.newPage();
    try {
      const targets = publicPages(testInfo).filter((target) => target.name === 'user');
      for (const target of targets) {
        const readPath = `/v1/users/${POSTER}`;
        const reads: string[] = [];
        const onRequest = (request: Request): void => {
          if (new URL(request.url()).pathname === readPath) {
            reads.push(request.method());
          }
        };
        page.on('request', onRequest);
        await page.goto(target.path);
        await expect(page.getByTestId(target.ready).first()).toBeVisible();
        await page.waitForLoadState('networkidle');
        page.off('request', onRequest);
        expect(reads, `${target.name}: no read on mount`).toEqual([]);
        await expectNoA11yViolations(page);
      }
    } finally {
      await context.close();
    }
  });

  test('layout shift stays under 0.1 during the take-over', async ({ browser }, testInfo) => {
    const context = await visitorContext(browser);
    try {
      for (const target of publicPages(testInfo)) {
        const page = await context.newPage();
        await observeLayoutShift(page);
        await page.goto(target.path);
        await takenOver(page, target);
        await page.waitForLoadState('networkidle');
        expect(await layoutShift(page), `${target.name}: layout shift`).toBeLessThan(
          LAYOUT_SHIFT_MAX,
        );
        await expectNoA11yViolations(page);
        await page.close();
      }
    } finally {
      await context.close();
    }
  });

  test('the app paints nothing larger than the server did', async ({ browser }, testInfo) => {
    // Five pages at two sizes.
    test.setTimeout(120_000);
    const facts = seedFacts();
    const paths = [
      '/',
      '/explore',
      '/sign-in',
      `/office/${facts.officeWithDeadline}`,
      ...(facts.claimedPerson === null ? [] : [`/c/${facts.claimedPerson}`]),
    ];
    if (facts.claimedPerson === null) testInfo.annotations.push(NO_CANDIDACY);
    const context = await visitorContext(browser);
    try {
      for (const [width, height] of [
        [390, 844],
        [1440, 900],
      ] as const) {
        for (const path of paths) {
          const page = await context.newPage();
          await page.setViewportSize({ width, height });
          const app = await holdScripts(page);
          await largestPaints(page);
          await page.goto(path, { waitUntil: 'commit' });
          await expect(page.locator('#os-hero')).toBeVisible();
          await expect.poll(() => paintedBy(page), `${path} at ${String(width)}`).toContain('view');
          app.release();
          await expect(page.locator('#os-hero')).toHaveCount(0);
          await page.waitForLoadState('networkidle');
          const painted = await paintedBy(page);
          expect(painted, `${path} at ${String(width)}`).not.toContain('app');
          // The server leaves out the photo a claimed page may have from its owner, so it is new there.
          if (!path.startsWith('/c/')) expect(painted, path).not.toContain('app picture');
          await page.close();
        }
      }
    } finally {
      await context.close();
    }
  });

  test('what stands beside a wide page is there in the frame the server leaves in', async ({
    browser,
  }, testInfo) => {
    const context = await visitorContext(browser);
    try {
      const target = publicPages(testInfo).find(({ name }) => name === 'person');
      if (target === undefined) return;
      const page = await context.newPage();
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.addInitScript((follow) => {
        let seen = false;
        const look = (): void => {
          const hero = document.querySelector('#os-hero');
          seen ||= hero !== null;
          if (!seen || hero !== null) {
            requestAnimationFrame(look);
            return;
          }
          const box = document.querySelector(`#root [data-testid="${follow}"]`);
          Reflect.set(window, 'besideAtOnce', (box?.getBoundingClientRect().width ?? 0) > 0);
        };
        requestAnimationFrame(look);
      }, person.follow);
      await page.goto(target.path);
      await takenOver(page, target);
      await expect(page.getByTestId(person.follow)).toBeVisible();
      expect(await page.evaluate(() => Reflect.get(window, 'besideAtOnce'))).toBe(true);
    } finally {
      await context.close();
    }
  });

  test("a visitor's Explore is taken over with the list it came with", async ({ browser }) => {
    const context = await visitorContext(browser);
    const page = await context.newPage();
    try {
      const asked: string[] = [];
      page.on('request', (request) => {
        asked.push(new URL(request.url()).pathname);
      });
      await observeLayoutShift(page);
      await page.goto('/explore');
      await expect(page.locator('#os-hero')).toHaveCount(0);
      await expect(page.getByTestId(explore.gridList).first()).toBeVisible();
      await page.waitForLoadState('networkidle');
      expect(await layoutShift(page), 'layout shift').toBeLessThan(LAYOUT_SHIFT_MAX);
      expect(asked, 'the list is there and not asked for').not.toContain(
        operationPath('listExplore'),
      );
    } finally {
      await context.close();
    }
  });

  test('layout shift stays under 0.1 with the bar closed', async ({ browser }) => {
    const context = await visitorContext(browser);
    const page = await context.newPage();
    try {
      const target: PublicPage = {
        name: 'office',
        path: `/office/${seedFacts().officeWithDeadline}`,
        ready: office.now,
      };
      await page.goto(target.path);
      await takenOver(page, target);
      const close = page.getByTestId(appbar.close);
      await close.click();
      await expect(close).toHaveCount(0);
      // A new page load with the bar closed, so the reserved slot applies.
      await observeLayoutShift(page);
      await page.goto(target.path);
      await takenOver(page, target);
      await page.waitForLoadState('networkidle');
      expect(await layoutShift(page)).toBeLessThan(LAYOUT_SHIFT_MAX);
      await expect(page.getByTestId(appbar.close)).toHaveCount(0);
      await expectNoA11yViolations(page);
    } finally {
      await context.close();
    }
  });

  test('a bar closed before the app is there is gone at once and stays away', async ({
    browser,
  }) => {
    for (const path of ['/explore', `/office/${seedFacts().officeWithDeadline}`]) {
      // Each with a browser of its own, which has closed nothing yet.
      const context = await visitorContext(browser);
      try {
        const page = await context.newPage();
        const app = await holdScripts(page);
        await observeLayoutShift(page);
        await page.goto(path, { waitUntil: 'commit' });
        const bar = page.locator('#os-hero [data-os-bar]');
        const close = bar.getByRole('button', { name: 'Close' });
        await expect(close).toBeVisible();
        await close.click();
        await expect(bar).toBeHidden();
        app.release();
        await expect(page.locator('#os-hero')).toHaveCount(0);
        await page.waitForLoadState('networkidle');
        await expect(page.getByTestId(appbar.close)).toHaveCount(0);
        expect(await layoutShift(page), path).toBeLessThan(LAYOUT_SHIFT_MAX);
        await page.close();

        // Loaded again, with the app still on its way and then there.
        const again = await context.newPage();
        const held = await holdScripts(again);
        await again.goto(path, { waitUntil: 'commit' });
        await expect(again.locator('#os-hero h1').first()).toBeAttached();
        await expect(again.locator('#os-hero [data-os-bar]')).toBeHidden();
        held.release();
        await expect(again.locator('#os-hero')).toHaveCount(0);
        await again.waitForLoadState('networkidle');
        await expect(again.getByTestId(appbar.close)).toHaveCount(0);
        await expectNoA11yViolations(again);
      } finally {
        await context.close();
      }
    }
  });

  test("a signed-in visitor's page is taken over too", async ({ browser }, testInfo) => {
    const context = await signedInContext(browser, testInfo);
    const page = await context.newPage();
    try {
      await observeLayoutShift(page);
      // Late answers: the frame is painted before anybody has said who is here.
      await page.route('**/v1/**', async (route) => {
        await new Promise((done) => setTimeout(done, LATE_ANSWER_MS));
        await route.continue();
      });
      const targets = [
        { path: '/explore', ready: explore.gridList },
        { path: `/office/${seedFacts().officeWithDeadline}`, ready: office.now },
        { path: `/u/${POSTER}`, ready: profile.content },
      ];
      for (const target of targets) {
        const me = page.waitForResponse(
          (response) =>
            response.request().method() === 'GET' &&
            new URL(response.url()).pathname === operationPath('getMe'),
        );
        await page.goto(target.path);
        expect((await me).status(), 'E-ME-01 answers the session').toBe(200);
        await expect(page.getByTestId(target.ready)).toBeVisible();
        await expect(page.locator('#os-hero')).toHaveCount(0);
        await page.waitForLoadState('networkidle');
        await expect(page.locator('#os-hero')).toHaveCount(0);
        expect(await layoutShift(page), `${target.path}: layout shift`).toBeLessThan(
          LAYOUT_SHIFT_MAX,
        );
        await expectNoA11yViolations(page);
      }
    } finally {
      await context.close();
    }
  });

  test('an office draws its three actions for a visitor', async ({ browser }) => {
    const context = await visitorContext(browser);
    const page = await context.newPage();
    try {
      await page.goto(`/office/${seedFacts().officeWithDeadline}`);
      await expect(page.getByTestId(office.now).first()).toBeVisible();
      for (const action of [office.runButton, office.followButton, office.bookmarkButton]) {
        await expect(page.getByTestId(action).filter({ visible: true })).toHaveCount(1);
      }
      await expectNoA11yViolations(page);
    } finally {
      await context.close();
    }
  });

  test('actions lead to sign-in when logged out', async ({ browser }, testInfo) => {
    const base = baseUrlOf(testInfo);
    const context = await visitorContext(browser);
    const page = await context.newPage();
    // The prompt and sign-in each ask for the nonce their providers' buttons need, which is no write of
    // the visitor's. Any other write fails the case: a follow, a bookmark, a run.
    const nonce = operationPath('createAuthNonce');
    const writes: string[] = [];
    // A browser opens its window for a passkey only right after a press, so the open sign-in page asks
    // for the challenge ahead: once, saying nothing of who is there. No other page does.
    const challenge = operationPath('startPasskey');
    const challenges: unknown[] = [];
    const ofSignIn = { page: '/sign-in', body: { purpose: 'sign_in' }, isNamed: false };
    page.on('request', (request) => {
      const { pathname } = new URL(request.url());
      if (request.method() === 'POST' && pathname === challenge) {
        challenges.push({
          page: new URL(request.frame().url()).pathname,
          body: request.postDataJSON() as unknown,
          isNamed: request.headers()['authorization'] !== undefined,
        });
        return;
      }
      if (request.method() !== 'GET' && pathname.startsWith('/v1/') && pathname !== nonce) {
        writes.push(`${request.method()} ${pathname}`);
      }
    });
    try {
      const facts = seedFacts();
      let path: string;
      let ready: string;
      let action: string;
      if (facts.claimedPerson === null) {
        testInfo.annotations.push(NO_CANDIDACY);
        path = `/u/${POSTER}`;
        ready = profile.content;
        action = profile.follow;
      } else {
        path = `/c/${facts.claimedPerson}`;
        ready = person.screen;
        action = person.follow;
      }
      await page.goto(path);
      await expect(page.getByTestId(ready).first()).toBeVisible();
      await expect(page.locator('#os-hero')).toHaveCount(0);
      await page.getByTestId(action).filter({ visible: true }).click();
      const asked = page.getByTestId(SELECTORS.signUp.prompt);
      await expect(asked).toBeVisible();
      await expect(page).toHaveURL((url) => url.pathname === path);
      await expectNoA11yViolations(page);
      expect(challenges, 'the prompt asks for no passkey').toEqual([]);
      await asked.getByTestId(SELECTORS.signUp.promptPart.id('email')).click();
      await expect(page).toHaveURL((url) => url.pathname === '/sign-in');
      expect(signInTarget(page.url(), base)).toEqual({ path: '/sign-in', next: path });
      expect(writes, 'no write was sent').toEqual([]);
      await expectNoA11yViolations(page);
      await expect.poll(() => challenges).toEqual([ofSignIn]);

      // The office page asks in place: the page stays under the prompt, which names the office and
      // leads on with the way back to it.
      const officePath = `/office/${facts.officeWithDeadline}`;
      await page.goto(officePath);
      await expect(page.getByTestId(office.now)).toBeVisible();
      await expect(page.locator('#os-hero')).toHaveCount(0);
      const title = await page.getByTestId(office.hero).getByRole('heading').innerText();
      const prompt = page.getByTestId(SELECTORS.signUp.prompt);
      for (const pressed of [office.followButton, office.bookmarkButton, office.runButton]) {
        await page.getByTestId(pressed).filter({ visible: true }).click();
        await expect(prompt).toBeVisible();
        await expect(prompt).toContainText(title);
        expect(new URL(page.url()).pathname).toBe(officePath);
        await expectNoA11yViolations(page);
        await page.getByTestId(SELECTORS.signUp.promptPart.id('close')).click();
        await expect(prompt).toHaveCount(0);
      }
      expect(challenges, 'the office asks for no passkey').toEqual([ofSignIn]);
      await page.getByTestId(office.followButton).filter({ visible: true }).click();
      await page.getByTestId(SELECTORS.signUp.promptPart.id('log-in')).click();
      await expect(page).toHaveURL((url) => url.pathname === '/sign-in');
      expect(signInTarget(page.url(), base)).toEqual({ path: '/sign-in', next: officePath });
      await expect.poll(() => challenges).toEqual([ofSignIn, ofSignIn]);
      expect(writes, 'no write was sent').toEqual([]);
    } finally {
      await context.close();
    }
  });

  // D-1088: the public pages, Explore, the record pages, welcome and sign-in stay open.
  test('Explore and the other open routes stay where they are', async ({ browser }, testInfo) => {
    const context = await visitorContext(browser);
    const page = await context.newPage();
    try {
      await page.goto('/explore');
      const cells = page.locator(`[data-testid^="${explore.gridList}-"]`);
      await expect(cells.first()).toBeVisible();
      await expect(page.getByTestId(explore.searchField)).toBeVisible();
      await expect(page).toHaveURL((url) => url.pathname === '/explore' && url.search === '');
      await expectNoA11yViolations(page);

      const { claimedPerson } = seedFacts();
      const open = [
        '/explore',
        '/create',
        ...publicPages(testInfo).map((target) => target.path),
        ...(claimedPerson === null
          ? []
          : [`/c/${claimedPerson}/funding`, `/c/${claimedPerson}/record`]),
        '/how-we-count',
        '/corrections',
        '/welcome',
        '/sign-in',
      ];
      // A record page whose switch is off answers 404; none of them asks for an account.
      for (const path of open) {
        const answer = await context.request.get(path, { maxRedirects: 0 });
        expect([200, 404], path).toContain(answer.status());
      }
    } finally {
      await context.close();
    }
  });

  test('every other route goes to the sign-in page', async ({ browser }) => {
    const context = await visitorContext(browser);
    const page = await context.newPage();
    try {
      for (const path of ACCOUNT_ROUTES) {
        await page.goto(path);
        await expect(page, path).toHaveURL(
          (url) =>
            url.pathname === '/sign-in' && url.search === `?next=${encodeURIComponent(path)}`,
        );
        await expect(page.getByTestId(auth.signIn), path).toBeVisible();
      }
      await expectNoA11yViolations(page);
      for (const path of ONBOARDING_ROUTES) {
        await page.goto(path);
        await expect(page, path).toHaveURL((url) => url.pathname === '/welcome');
      }
    } finally {
      await context.close();
    }
  });

  test('user content carries data-nosnippet', async ({ browser }, testInfo) => {
    const context = await visitorContext(browser);
    const page = await context.newPage();
    try {
      const answer = await context.request.get(`/v1/users/${DECLARER}`, {
        headers: { 'X-OS-Client': 'web' },
      });
      expect(answer.status(), 'E-USR-01 answers the profile').toBe(200);
      const declared = ProfileRunningSchema.parse(await answer.json()).running[0]?.office.slug;
      if (declared === undefined) {
        throw new Error(`${DECLARER} has no public declaration (seed step 040-declarations)`);
      }
      await page.goto(`/office/${declared}`);
      await expect(page.getByTestId(office.declaredRunners)).toBeVisible();
      await expect(page.getByTestId(office.declaredRunners)).toHaveAttribute('data-nosnippet');
      await expectNoA11yViolations(page);

      const ids: Partial<Record<PageName, string>> = {
        user: profile.content,
      };
      for (const target of publicPages(testInfo)) {
        const id = ids[target.name];
        if (id === undefined) {
          continue;
        }
        await page.goto(target.path);
        await takenOver(page, target);
        await expect(page.getByTestId(id), `${target.name}: ${id}`).toHaveAttribute(
          'data-nosnippet',
        );
        await expectNoA11yViolations(page);
      }
    } finally {
      await context.close();
    }
  });

  test("the document title is the server's title", async ({ browser }, testInfo) => {
    const context = await visitorContext(browser);
    const page = await context.newPage();
    try {
      for (const target of publicPages(testInfo)) {
        const answer = await context.request.get(target.path);
        expect(answer.status(), target.path).toBe(200);
        const html = await answer.text();
        await page.goto(target.path);
        // The server's title, decoded as a browser decodes it.
        const serverTitle = await page.evaluate(
          (text) => new DOMParser().parseFromString(text, 'text/html').title,
          html,
        );
        expect(serverTitle, `${target.name}: the server sends a title`).not.toBe('');
        await takenOver(page, target);
        await expect(page).toHaveTitle(serverTitle);
        await expectNoA11yViolations(page);
      }
    } finally {
      await context.close();
    }
  });

  test('the app starts once the image of the hero is painted', async ({ browser }) => {
    const context = await visitorContext(browser);
    const page = await context.newPage();
    const path = `/u/${POSTER}`;
    try {
      // The image comes late, so an app that ran as soon as its scripts arrive would run before it.
      await page.route('**/m/**', async (route) => {
        await new Promise((resolveWait) => setTimeout(resolveWait, SLOW_IMAGE_MS));
        await route.continue();
      });
      await page.addInitScript(() => {
        const seen = { painted: 0, started: 0 };
        Object.assign(window, { heroOrder: seen });
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            if (seen.painted === 0 && 'url' in entry && String(entry.url).includes('/m/')) {
              seen.painted = entry.startTime;
            }
          }
        }).observe({ type: 'largest-contentful-paint', buffered: true });
        new MutationObserver(() => {
          if (
            seen.started === 0 &&
            document.querySelector('script[src*="/_expo/static/"]') !== null
          ) {
            seen.started = performance.now();
          }
        }).observe(document, { childList: true, subtree: true });
      });
      await page.goto(path);
      await expect(page.locator('#os-hero')).toHaveCount(0);
      await expect(page.getByTestId(profile.content).first()).toBeVisible();
      const order = HeroOrderSchema.parse(
        await page.evaluate(() => Reflect.get(window, 'heroOrder')),
      );
      expect(order.painted, 'the image of the hero is painted').toBeGreaterThan(SLOW_IMAGE_MS);
      expect(order.started, 'the app starts after that paint').toBeGreaterThan(order.painted);
      await expectNoA11yViolations(page);

      // A hero whose image never comes does not hold the app back.
      await page.unroute('**/m/**');
      await page.route('**/m/**', (route) => route.abort());
      await page.goto(path);
      await expect(page.locator('#os-hero')).toHaveCount(0);
      await expect(page.getByTestId(profile.content).first()).toBeVisible();
    } finally {
      await context.close();
    }
  });

  // The first screen of the person's page too is the server's, and the app removes it as well.
  for (const { name, pathOf } of [
    { name: 'office', pathOf: (facts: SeedFacts) => `/office/${facts.officeWithDeadline}` },
    { name: "person's", pathOf: (facts: SeedFacts) => `/c/${facts.districtHolder.person}` },
  ]) {
    test(`the ${name} page passes D-165's Lighthouse preset`, async ({
      browser,
      baseURL,
    }, testInfo) => {
      test.setTimeout(LIGHTHOUSE_TEST_TIMEOUT_MS);
      if (baseURL === undefined) {
        throw new Error('The project has no base URL');
      }
      const path = pathOf(seedFacts());
      const out = testInfo.outputPath('lighthouse.json');
      const code = await new Promise<number | null>((resolveRun, rejectRun) => {
        const child = spawn(
          'pnpm',
          [
            'perf:lighthouse',
            '--base-url',
            new URL(baseURL).origin,
            '--paths',
            path,
            '--runs',
            '1',
            '--environment',
            'ci',
            '--out',
            out,
          ],
          {
            cwd: REPO_ROOT,
            env: { ...process.env, CHROME_PATH: chromium.executablePath() },
            stdio: ['ignore', 'ignore', 'pipe'],
            timeout: LIGHTHOUSE_SPAWN_TIMEOUT_MS,
            killSignal: 'SIGKILL',
          },
        );
        child.stderr.resume();
        child.on('error', rejectRun);
        child.on('close', (exitCode) => {
          resolveRun(exitCode);
        });
      });
      // A failed attempt's reason (the end of Lighthouse's error output) names why it gave no result.
      const failed = existsSync(out)
        ? JSON.stringify(
            LighthouseFailuresSchema.parse(JSON.parse(readFileSync(out, 'utf8'))).pages.map(
              (each) => each.failedAttempts,
            ),
          )
        : 'no record';
      expect(code, `perf:lighthouse exits 0; failed attempts: ${failed}`).toBe(0);
      await testInfo.attach('lighthouse.json', { path: out, contentType: 'application/json' });
      const record = LighthouseRecordSchema.parse(JSON.parse(readFileSync(out, 'utf8')));
      expect(record.settings).toEqual({
        formFactor: 'mobile',
        throttlingMethod: 'simulate',
        throttling: D165_THROTTLING,
      });
      expect(record.pages).toHaveLength(1);
      const runs = record.pages[0]?.runs ?? [];
      expect(runs).toHaveLength(1);
      const [run] = runs;
      expect(run?.lcpMs, 'largest paint').toBeLessThan(LCP_MAX_MS);
      expect(run?.cls, 'layout shift').toBeLessThan(LAYOUT_SHIFT_MAX);
      // The largest paint is the injected hero. The app removes the hero when it takes over, and once
      // the browser has also freed it Lighthouse cannot look it up; the trace, written at the paint,
      // still gives the element's name, or its image, which only the hero draws.
      const found = `${run?.lcpElement?.selector ?? ''} ${run?.lcpElement?.snippet ?? ''}`.trim();
      const image = run?.lcpPaint?.imageUrl ?? null;
      if (image !== null) {
        expect(
          await heroImages(browser, path),
          'the largest paint is an image of the hero',
        ).toContain(new URL(image).pathname);
      }
      if (found !== '') {
        expect(found, 'the largest paint is in the hero').toMatch(/os-hero|os-page__/u);
      } else if (image === null) {
        // The trace has the element's name and class alone, and every element of the app has a class.
        const name = run?.lcpPaint?.nodeName ?? '';
        expect(name, 'the largest paint has a name').not.toBe('');
        expect(name, 'the largest paint is not of the app').not.toContain('css-');
      }
    });
  }

  test('information links open the server pages', async ({ browser }, testInfo) => {
    const base = baseUrlOf(testInfo);
    const context = await signedInContext(browser, testInfo);
    const page = await context.newPage();
    try {
      const steps = [{ from: '/settings/about', row: settings.aboutSupport }];
      for (const step of steps) {
        await page.goto(step.from);
        await page.getByTestId(step.row).click();
        await expect(page).toHaveURL((url) => url.pathname === '/support');
        expect(context.pages(), 'the same tab').toHaveLength(1);
        const actions = await page
          .locator('form')
          .evaluateAll((forms) => forms.map((form) => form.getAttribute('action')));
        expect(
          actions.some(
            (action) => action !== null && new URL(action, base).pathname === '/support',
          ),
          `${step.row}: the support form`,
        ).toBe(true);
        await expectNoA11yViolations(page);
      }
    } finally {
      await context.close();
    }
  });
});
