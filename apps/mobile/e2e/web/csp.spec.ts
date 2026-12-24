import { PostViewPageSchema } from '@citizenrun/shared';
import { expect, test } from '@playwright/test';
import type { APIRequestContext, Page, Response, TestInfo } from '@playwright/test';

import { SELECTORS } from '../selectors.ts';
import { pathOf } from './helpers/api.ts';
import { expectNoCspViolations, watchCsp } from './helpers/csp.ts';
import { mapLocator, waitForMapReady } from './helpers/map.ts';
import { readSeedFacts } from './helpers/seed-facts.ts';
import { seedUser, signedInState } from './helpers/session.ts';

// TEST-csp: with the content security policy enforced (D-232), every page a visitor or a member
// can reach loads with zero `securitypolicyviolation` events and zero policy messages in the
// console, in all four projects. Logged out unless a case names a user. No case closes the
// announcement bar: it is part of every page loaded here.

const { auth, explore, feed, landing, messages, office, profile, settings, activity, post } =
  SELECTORS;

const CASE_TIMEOUT_MS = 120_000;
/** The address a visitor with no session sends (TC-26). */
const VISITOR_ADDRESS = '198.51.100.200';
/** The projects in their order; a project's index picks its form address. */
const PROJECTS = ['phone-light', 'phone-dark', 'desktop-light', 'desktop-dark'] as const;
/** The forms' addresses are 198.51.100.210 to .213, away from the other journeys' (L-public-forms). */
const FORM_ADDRESS_BASE = 210;
const POSTER = 'seed_user_02';
const MEMBER = seedUser('seed_user_01');
const NO_CANDIDACY = {
  type: 'owner-check',
  description:
    'the sample holds no candidacy (OI-local-fetches): seed step 080-candidates wrote no claim',
} as const;
/** The nine document pages, in the footer's order. */
const DOCUMENT_PAGES = [
  '/privacy',
  '/terms',
  '/content-policy',
  '/child-safety',
  '/delete-account',
  '/dmca',
  '/support',
  '/report-intimate-image',
  '/credits',
] as const;
/** The provider scripts the policy allows, absent while their identifiers are unset. */
const PROVIDER_SCRIPTS = ['appleid.cdn-apple.com', 'accounts.google.com/gsi/client'] as const;
const FIRST_CHUNK = /<script[^>]*\ssrc="(\/_expo\/static\/js\/web\/[^"]+)"/;

/** A page: its name, its path, and the marker drawn once it is ready. */
type PublicPage = { name: string; path: string; ready: string };
/** A signed-in screen; a marker that is hidden by design is only waited for in the page. */
type Screen = PublicPage & { hiddenMarker?: true };

/** The newest live post of seed account 02: the seed fact, else read from E-USR-02. */
async function postOfSeed02(request: APIRequestContext): Promise<string> {
  const fact = readSeedFacts().postOfSeed02;
  if (fact !== undefined) {
    return fact;
  }
  const answer = await request.get(pathOf('listUserPosts', POSTER), {
    headers: { 'X-OS-Client': 'web' },
  });
  expect(answer.status(), 'E-USR-02 lists the posts').toBe(200);
  const newest = PostViewPageSchema.parse(await answer.json()).items.find(
    (entry) => entry.status === 'live',
  );
  if (newest === undefined) {
    throw new Error(`${POSTER} has no live post`);
  }
  return newest.id;
}

/**
 * The landing page and the four public pages. While the sample holds no candidacy the person's
 * page is left out and the test says so in an annotation.
 */
async function publicPages(request: APIRequestContext, testInfo: TestInfo): Promise<PublicPage[]> {
  const facts = readSeedFacts();
  const pages: PublicPage[] = [
    { name: 'landing page', path: '/', ready: landing.signUp },
    {
      name: 'office page',
      path: `/office/${facts.officeWithDeadline}`,
      ready: office.publicFooter,
    },
  ];
  if (facts.claimedPerson === null) {
    testInfo.annotations.push(NO_CANDIDACY);
  } else {
    pages.push({
      name: 'person page',
      path: `/c/${facts.claimedPerson}`,
      ready: SELECTORS.person.screen,
    });
  }
  pages.push(
    { name: 'user page', path: `/u/${POSTER}`, ready: SELECTORS.profile.content },
    {
      name: 'post page',
      path: `/p/${await postOfSeed02(request)}`,
      ready: SELECTORS.public.footer,
    },
  );
  return pages;
}

/** Waits until a page has settled: its ready marker drawn and the network quiet. */
async function settled(page: Page, ready: string): Promise<void> {
  await expect(page.getByTestId(ready).first()).toBeVisible();
  await page.waitForLoadState('networkidle');
}

/** The navigation's answer; a navigation with none fails. */
function answerOf(response: Response | null, where: string): Response {
  expect(response, `${where} answers`).not.toBeNull();
  if (response === null) {
    throw new Error(`${where} has no answer`);
  }
  return response;
}

/** The answer carries the enforced policy and no report-only header. */
function expectEnforced(response: Response, where: string): void {
  const headers = response.headers();
  const policy = headers['content-security-policy'] ?? '';
  expect(policy, `${where}: default-src`).toContain("default-src 'self'");
  expect(policy, `${where}: frame-ancestors`).toContain("frame-ancestors 'none'");
  expect(policy, `${where}: base-uri`).toContain("base-uri 'none'");
  expect(headers['content-security-policy-report-only'], `${where}: report-only`).toBeUndefined();
}

/** Loads a page, waits until it settles and checks its policy and its violations. */
async function loadClean(page: Page, target: PublicPage): Promise<void> {
  const response = answerOf(await page.goto(target.path), target.name);
  expectEnforced(response, target.name);
  await settled(page, target.ready);
  await expectNoCspViolations(page, target.name);
}

test.describe('logged out', () => {
  test.use({ extraHTTPHeaders: { 'x-real-ip': VISITOR_ADDRESS } });

  test('public pages carry the enforced policy and raise no violation', async ({
    page,
  }, testInfo) => {
    test.setTimeout(CASE_TIMEOUT_MS);
    await watchCsp(page);
    for (const target of await publicPages(page.request, testInfo)) {
      await loadClean(page, target);
    }
  });

  test('document pages raise no violation', async ({ page }) => {
    test.setTimeout(CASE_TIMEOUT_MS);
    await watchCsp(page);
    for (const path of DOCUMENT_PAGES) {
      const response = answerOf(await page.goto(path), path);
      expect(response.status(), path).toBe(200);
      expectEnforced(response, path);
      await expect(page.locator('main h1')).toBeVisible();
      await page.waitForLoadState('networkidle');
      await expectNoCspViolations(page, path);
    }
  });

  test('both public forms render and answer without a violation', async ({
    page,
    baseURL,
  }, testInfo) => {
    test.setTimeout(CASE_TIMEOUT_MS);
    const index = PROJECTS.findIndex((name) => name === testInfo.project.name);
    expect(index, 'the project is one of the four').toBeGreaterThanOrEqual(0);
    await page.setExtraHTTPHeaders({
      'x-real-ip': `198.51.100.${String(FORM_ADDRESS_BASE + index)}`,
    });
    const contact = `e2e_csp_${testInfo.project.name}@example.test`;
    const facts = readSeedFacts();
    await watchCsp(page);

    // Each form is filled and sent at once: its token is under 3 seconds old, so the server
    // refuses it and stores nothing. The honeypot stays empty.
    const support = answerOf(await page.goto('/support'), '/support');
    expectEnforced(support, '/support');
    await page.locator('input[name="kind"]').first().check();
    await page.locator('input[name="fullName"]').fill('Fixture Requester');
    await page.locator('input[name="contact"]').fill(contact);
    await page.locator('textarea[name="description"]').fill('A fixture request.');
    await expect(page.locator('input[name="website"]')).toHaveValue('');
    await expectNoCspViolations(page, 'the support form');
    const [supportAnswer] = await Promise.all([
      page.waitForResponse(
        (response) =>
          response.request().method() === 'POST' && new URL(response.url()).pathname === '/support',
      ),
      page.locator('form[action="/support"] button[type="submit"]').click(),
    ]);
    expectEnforced(supportAnswer, 'the support answer');
    await expect(page.locator('[role="status"], [role="alert"]').first()).toBeVisible();
    await page.waitForLoadState('networkidle');
    await expectNoCspViolations(page, 'the support answer');

    const intimate = answerOf(await page.goto('/report-intimate-image'), '/report-intimate-image');
    expectEnforced(intimate, '/report-intimate-image');
    await page.locator('input[name="fullName"]').fill('Fixture Requester');
    await page.locator('input[name="contact"]').fill(contact);
    // An office page, which a removal request never hides.
    await page
      .locator('input[name="url"]')
      .fill(new URL(`/office/${facts.officeWithDeadline}`, baseURL).href);
    await page.locator('input[name="affirm"]').check();
    await expect(page.locator('input[name="website"]')).toHaveValue('');
    await expectNoCspViolations(page, 'the intimate image form');
    const [intimateAnswer] = await Promise.all([
      page.waitForResponse(
        (response) =>
          response.request().method() === 'POST' &&
          new URL(response.url()).pathname === '/report-intimate-image',
      ),
      page.locator('form[action="/report-intimate-image"] button[type="submit"]').click(),
    ]);
    expectEnforced(intimateAnswer, 'the intimate image answer');
    await expect(page.locator('[role="status"], [role="alert"]').first()).toBeVisible();
    await page.waitForLoadState('networkidle');
    await expectNoCspViolations(page, 'the intimate image answer');
  });

  test('the unsubscribe page and its button raise no violation', async ({ page }) => {
    await watchCsp(page);
    // The token is a bearer link: it stays out of every message and attachment.
    const path = `/unsubscribe?token=${encodeURIComponent(readSeedFacts().unsubscribeToken)}`;
    const response = answerOf(await page.goto(path), 'the unsubscribe page');
    expectEnforced(response, 'the unsubscribe page');
    const button = page.locator('#os-unsub button');
    await expect(button).toBeVisible();
    await page.waitForLoadState('networkidle');
    await expectNoCspViolations(page, 'the unsubscribe page');
    await button.click();
    // Shown only by the page's script, so the script ran under its hash.
    await expect(page.locator('#os-unsub-done')).toBeVisible();
    await expectNoCspViolations(page, 'the unsubscribe answer');
  });

  test('sign-in renders without provider scripts and raises no violation', async ({ page }) => {
    await watchCsp(page);
    const response = answerOf(await page.goto('/sign-in'), '/sign-in');
    expectEnforced(response, '/sign-in');
    await expect(page.getByTestId(auth.emailOption)).toBeVisible();
    await expect(page.getByTestId(auth.appleButton)).toHaveCount(0);
    await expect(page.getByTestId(auth.googleButton)).toHaveCount(0);
    await page.getByTestId(auth.emailOption).click();
    await expect(page.getByTestId(auth.emailField)).toBeVisible();
    await page.waitForLoadState('networkidle');
    for (const host of PROVIDER_SCRIPTS) {
      await expect(page.locator(`script[src*="${host}"]`), host).toHaveCount(0);
    }
    await expectNoCspViolations(page, '/sign-in');
  });

  test('the API keeps its own policy and static files carry none', async ({ request }) => {
    const openapi = await request.get('/v1/openapi.json');
    expect(openapi.status()).toBe(200);
    expect(openapi.headers()['content-security-policy']).toBe(
      "default-src 'none'; frame-ancestors 'none'",
    );
    const landingPage = await request.get('/');
    expect(landingPage.status()).toBe(200);
    const chunk = FIRST_CHUNK.exec(await landingPage.text())?.[1];
    expect(chunk, 'the landing page loads a script chunk').toBeDefined();
    const script = await request.get(chunk ?? '/');
    expect(script.status()).toBe(200);
    expect(script.headers()['content-security-policy']).toBeUndefined();
    expect(script.headers()['content-security-policy-report-only']).toBeUndefined();
  });

  test('only our own scripts load', async ({ page, baseURL }, testInfo) => {
    test.setTimeout(CASE_TIMEOUT_MS);
    const origin = new URL(baseURL ?? '/').origin;
    const scripts: string[] = [];
    page.on('request', (request) => {
      if (request.resourceType() === 'script') {
        scripts.push(request.url());
      }
    });
    await watchCsp(page);
    for (const target of await publicPages(page.request, testInfo)) {
      await page.goto(target.path);
      await settled(page, target.ready);
    }
    expect(scripts.length, 'the pages load scripts').toBeGreaterThan(0);
    const foreign = scripts.filter((url) => new URL(url).origin !== origin);
    expect(foreign, 'scripts from another origin').toEqual([]);
  });
});

test.describe('signed in', () => {
  test.use({
    extraHTTPHeaders: { 'x-real-ip': MEMBER.address },
    storageState: async ({ browser, baseURL }, use) => {
      await use(await signedInState(browser, baseURL, MEMBER));
    },
  });

  test('the explore map draws without a violation', async ({ page }) => {
    await watchCsp(page);
    const response = answerOf(await page.goto('/explore?view=map'), '/explore');
    expectEnforced(response, '/explore');
    await waitForMapReady(page);
    await expect(mapLocator(page)).toHaveAttribute('data-map-style-errors', '0');
    await page.waitForLoadState('networkidle');
    await expect(page.getByTestId(explore.map)).toBeVisible();
    await expectNoCspViolations(page, 'the explore map');
  });

  test('signed-in screens raise no violation', async ({ page }) => {
    test.setTimeout(CASE_TIMEOUT_MS);
    await watchCsp(page);
    const facts = readSeedFacts();
    const screens: Screen[] = [
      { name: 'home', path: '/', ready: feed.home },
      { name: 'office page', path: `/office/${facts.officeWithDeadline}`, ready: office.screen },
      { name: 'messages', path: '/messages', ready: messages.inbox },
      { name: 'activity', path: '/activity', ready: activity.screen },
      // The file input is hidden by design; the composer's chunk loads after the first paint.
      { name: 'create', path: '/create', ready: post.fileInput, hiddenMarker: true },
      { name: 'settings', path: '/settings', ready: settings.rowProfile },
      { name: 'profile', path: '/profile', ready: profile.screen },
    ];
    for (const screen of screens) {
      const response = answerOf(await page.goto(screen.path), screen.name);
      expectEnforced(response, screen.name);
      if (screen.hiddenMarker === true) {
        await expect(page.getByTestId(screen.ready).first()).toBeAttached();
        await page.waitForLoadState('networkidle');
      } else {
        await settled(page, screen.ready);
      }
      await expectNoCspViolations(page, screen.name);
    }
    await page.goto('/');
    await settled(page, feed.home);
    await page.keyboard.press('?');
    await expect(page.getByTestId(SELECTORS.shortcuts.dialog)).toBeVisible();
    await expectNoCspViolations(page, 'the shortcut list');
  });
});
