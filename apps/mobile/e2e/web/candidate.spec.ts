/// <reference lib="dom" />
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { SOURCE_URL_MAX, parseSafeUrl } from '@citizenrun/shared';
import type { Page as ApiPage, HelpOfferView, PersonDetail } from '@citizenrun/shared';
import { expect, test } from '@playwright/test';
import type { Browser, BrowserContext, Page, TestInfo } from '@playwright/test';

import { SELECTORS } from '../selectors.ts';
import { expectNoA11yViolations } from './helpers/a11y.ts';
import { freezeClock } from './helpers/clock.ts';
import { seedUser, signedInState } from './helpers/session.ts';
import { shot } from './helpers/shot.ts';

// TEST-e2e-candidate: as seed user 16, who made no help offer in the seed, the claimed person's
// page shows the status tag, the website and, under Filings, the filing timeline; Donate and
// Volunteer each name the site they lead to, then open a new tab with no opener; "I'll help" records the offer and opens the thread. An unclaimed person
// created from filings says so. Every value comes from the seed facts and the API.

const { person, messages } = SELECTORS;

const JOURNEY_TIMEOUT_MS = 90_000;
const USER = seedUser('seed_user_16');
const MOBILE_DIR = resolve(import.meta.dirname, '../..');
/** The seeded stack's facts (TC-33), written at each start of the stack. */
const SEED_FACTS_FILE = resolve(MOBILE_DIR, 'e2e/.stack/seed-facts.json');
/** A thread's route: `/chats/dm/<conversation id>`. */
const THREAD_URL = /\/chats\/dm\/([0-9a-f-]{36})$/;

type CandidateFacts = { claimedPerson: string | null; unclaimedPerson: string | null };

/** The two facts of seed step 080-candidates; a missing key fails the journey. */
function readFacts(): CandidateFacts {
  const facts: unknown = JSON.parse(readFileSync(SEED_FACTS_FILE, 'utf8'));
  const record = typeof facts === 'object' && facts !== null ? facts : {};
  const fact = (key: keyof CandidateFacts): string | null => {
    if (!(key in record)) {
      throw new Error(`seed fact ${key} is missing (seed step 080-candidates)`);
    }
    const value: unknown = (record as Record<string, unknown>)[key];
    if (value !== null && (typeof value !== 'string' || value === '')) {
      throw new Error(`seed fact ${key} is not a slug (seed step 080-candidates)`);
    }
    return value;
  };
  return { claimedPerson: fact('claimedPerson'), unclaimedPerson: fact('unclaimedPerson') };
}

/** The unclaimed person's slug, which must be set while a claim is. */
function unclaimedOf(seedFacts: CandidateFacts): string {
  if (seedFacts.unclaimedPerson === null) {
    throw new Error('seed fact unclaimedPerson is missing (seed step 080-candidates)');
  }
  return seedFacts.unclaimedPerson;
}

/** A link's domain as the app shows it. */
function domainOf(url: string, what: string): string {
  const parsed = parseSafeUrl(url, SOURCE_URL_MAX);
  if (parsed === null) {
    throw new Error(`the claimed person's ${what} is not a safe link (seed step 080-candidates)`);
  }
  return parsed.domain;
}

/** A value seed step 080-candidates sets on the claimed person. */
function seeded<T>(value: T | null, what: string): T {
  expect(value, `the claimed person has a ${what} (seed step 080-candidates)`).not.toBeNull();
  if (value === null) {
    throw new Error(`the claimed person has no ${what} (seed step 080-candidates)`);
  }
  return value;
}

/**
 * The signed-in context of the seed user: its client address, outside links answered by a stub
 * page so nothing leaves the machine, and the browser clock fixed before the first navigation.
 */
async function openContext(
  browser: Browser,
  testInfo: TestInfo,
): Promise<{ context: BrowserContext; page: Page }> {
  const { baseURL } = testInfo.project.use;
  const storageState = await signedInState(browser, baseURL, USER);
  const context = await browser.newContext({
    storageState,
    extraHTTPHeaders: { 'x-real-ip': USER.address },
  });
  await context.route(
    (url) => url.protocol === 'https:',
    (route) =>
      route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: '<!doctype html><title>outside</title>',
      }),
  );
  const page = await context.newPage();
  await freezeClock(page);
  return { context, page };
}

/**
 * The `x-os-client` header of the first API request the page itself sends, so the journey reuses
 * the app's own value and never invents a version. Armed before the navigation it follows.
 */
async function clientHeaderOf(page: Page): Promise<string> {
  const request = await page.waitForRequest((each) =>
    new URL(each.url()).pathname.startsWith('/v1/'),
  );
  const value = await request.headerValue('x-os-client');
  if (value === null) {
    throw new Error('the app sent an API request with no client header');
  }
  return value;
}

/** A read through the signed-in context. */
async function apiGet<T>(page: Page, path: string, client: string): Promise<T> {
  const response = await page.request.get(path, { headers: { 'x-os-client': client } });
  expect(response.status(), `GET ${path} answers`).toBe(200);
  return (await response.json()) as T;
}

/** A delete through the signed-in context: a cookie write sends the page's origin. */
async function apiDelete(page: Page, path: string, client: string): Promise<void> {
  const response = await page.request.delete(path, {
    headers: { 'x-os-client': client, origin: new URL(page.url()).origin },
  });
  expect(response.status(), `DELETE ${path} answers`).toBe(200);
}

/** Opens the window that says where Donate or Volunteer leads, and checks the site it names. */
async function expectLeaves(
  page: Page,
  ids: { open: string; domain: string },
  domain: string,
): Promise<void> {
  await page.getByTestId(ids.open).click();
  await expect(page.getByTestId(ids.domain)).toHaveText(domain);
}

/** Presses a link that opens a new tab and checks the tab: the link's address and no opener. */
async function expectOpensTab(page: Page, testID: string, url: string): Promise<void> {
  const before = page.url();
  const next = page.context().waitForEvent('page');
  await page.getByTestId(testID).click();
  const tab = await next;
  await tab.waitForLoadState();
  expect(new URL(tab.url()).href, `${testID} opens its link`).toBe(new URL(url).href);
  expect(await tab.evaluate(() => window.opener), `${testID} opens with no opener`).toBeNull();
  expect(page.url(), 'the profile stays where it was').toBe(before);
  await tab.close();
}

test("a claimed profile shows the candidate's tools", async ({ browser }, testInfo) => {
  test.setTimeout(JOURNEY_TIMEOUT_MS);
  const seedFacts = readFacts();
  if (seedFacts.claimedPerson === null) {
    expect(
      seedFacts.unclaimedPerson,
      'seed fact unclaimedPerson must be null when claimedPerson is null (seed step 080-candidates)',
    ).toBeNull();
    test.info().annotations.push({
      type: 'owner-check',
      description:
        'the sample holds no candidacy (OI-local-fetches): seed step 080-candidates wrote no claim',
    });
    return;
  }
  const claimed = seedFacts.claimedPerson;
  unclaimedOf(seedFacts);
  const profilePath = `/c/${claimed}`;
  const { context, page } = await openContext(browser, testInfo);
  try {
    let client = '';
    let loaded: PersonDetail | null = null;
    let owner = '';

    await test.step('the claimed person has their links and no offer from the user', async () => {
      const header = clientHeaderOf(page);
      await page.goto(profilePath);
      client = await header;
      const read = await apiGet<PersonDetail>(page, `/v1/people/${claimed}`, client);
      owner = seeded(read.claimedBy, 'claiming owner').id;
      seeded(read.website, 'website');
      seeded(read.donateUrl, 'donate link');
      seeded(read.volunteerUrl, 'volunteer link');
      loaded = read;
      // The four projects share one database: an offer an earlier project made is withdrawn.
      if (read.help?.offered === true) {
        await apiDelete(page, `/v1/users/${owner}/help`, client);
        await page.reload();
      }
      await expect(page.getByTestId(person.screen)).toBeVisible();
      await expectNoA11yViolations(page);
    });
    const detail = seeded<PersonDetail>(loaded, 'page');
    const website = seeded(detail.website, 'website');
    const donateUrl = seeded(detail.donateUrl, 'donate link');
    const volunteerUrl = seeded(detail.volunteerUrl, 'volunteer link');

    await test.step('the header and the candidate tools', async () => {
      await expect(page.getByTestId(person.follow)).toBeVisible();
      // A small link of one word; its name and its address say where it leads.
      const site = page.getByTestId(person.website);
      await expect(site).toHaveAccessibleName(
        new RegExp(domainOf(website, 'website').replaceAll('.', '\\.')),
      );
      await expect(site).toHaveAttribute('href', website);
      await expect(page.getByTestId(person.donateOpen)).toBeVisible();
      await expect(page.getByTestId(person.volunteerOpen)).toBeVisible();
      // Nothing leaves the app until the window that names the site is open.
      await expect(page.getByTestId(person.donate)).toHaveCount(0);
      await expect(page.getByTestId(person.volunteer)).toHaveCount(0);
      await expect(page.getByTestId(person.helpButton)).toBeVisible();
      await expectNoA11yViolations(page);
      await shot(page, 'candidate-claimed');
    });

    await test.step('Filings holds the timeline', async () => {
      // The one section of a page that asks for help: Record and Funding are links there. Each part
      // of another person's page starts closed.
      const filings = page.getByTestId(person.part.id('filings'));
      await expect(filings).toHaveAttribute('aria-expanded', 'false');
      await filings.click();
      await expect(page.getByTestId(person.timeline).first()).toBeVisible();
      await expectNoA11yViolations(page);
    });

    await test.step('Donate and Volunteer open new tabs with no opener', async () => {
      await expectLeaves(
        page,
        { open: person.donateOpen, domain: person.donateDomain },
        domainOf(donateUrl, 'donate link'),
      );
      await expectNoA11yViolations(page);
      await expectOpensTab(page, person.donate, donateUrl);
      await expectLeaves(
        page,
        { open: person.volunteerOpen, domain: person.volunteerDomain },
        domainOf(volunteerUrl, 'volunteer link'),
      );
      await expectOpensTab(page, person.volunteer, volunteerUrl);
      await expectNoA11yViolations(page);
    });

    await test.step('"I\'ll help" records the offer and opens the thread', async () => {
      await page.getByTestId(person.helpButton).click();
      await page.waitForURL(THREAD_URL);
      await expect(page.getByTestId(messages.thread)).toBeVisible();
      await expectNoA11yViolations(page);
      const conversationId = THREAD_URL.exec(new URL(page.url()).pathname)?.[1];
      const made = await apiGet<ApiPage<HelpOfferView>>(
        page,
        '/v1/me/help-offers?direction=made',
        client,
      );
      expect(
        made.items.some((item) => item.user.id === owner && item.conversationId === conversationId),
        'the offer is recorded with the thread it opened',
      ).toBe(true);
    });

    await test.step('back on the profile, the offer stands', async () => {
      await page.goBack();
      await page.waitForURL((url) => url.pathname === profilePath);
      await expect(page.getByTestId(person.screen)).toBeVisible();
      const after = await apiGet<PersonDetail>(page, `/v1/people/${claimed}`, client);
      expect(after.help?.offered, 'the person shows the offer as made').toBe(true);
      await expectNoA11yViolations(page);
    });
  } finally {
    await context.close();
  }
});

test('an unclaimed profile says it came from public filings', async ({ browser }, testInfo) => {
  test.setTimeout(JOURNEY_TIMEOUT_MS);
  const seedFacts = readFacts();
  if (seedFacts.claimedPerson === null) {
    expect(
      seedFacts.unclaimedPerson,
      'seed fact unclaimedPerson must be null when claimedPerson is null (seed step 080-candidates)',
    ).toBeNull();
    test.info().annotations.push({
      type: 'owner-check',
      description:
        'the sample holds no candidacy (OI-local-fetches): seed step 080-candidates wrote no claim',
    });
    return;
  }
  const unclaimed = unclaimedOf(seedFacts);
  const { context, page } = await openContext(browser, testInfo);
  try {
    await page.goto(`/c/${unclaimed}`);
    await expect(page.getByTestId(person.follow)).toBeVisible();
    await expect(page.getByTestId(person.claim)).toBeVisible();
    await expect(page.getByTestId(person.donateOpen)).toHaveCount(0);
    await expect(page.getByTestId(person.volunteerOpen)).toHaveCount(0);
    await expect(page.getByTestId(person.helpButton)).toHaveCount(0);
    await expectNoA11yViolations(page);
    await shot(page, 'candidate-unclaimed');
  } finally {
    await context.close();
  }
});
