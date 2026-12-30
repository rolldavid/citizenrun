import {
  insertBlock,
  insertCandidacy,
  insertDeclaration,
  insertElection,
  insertFilingTrack,
  insertFollow,
  insertJurisdiction,
  insertOffice,
  insertOfficeholder,
  insertOfficeShare,
  insertPerson,
  insertPost,
  insertPostMedia,
  insertPostTag,
  insertRepost,
  insertSuppression,
  insertUser,
  withFeedOpen,
} from '@citizenrun/db/testing';
import type { OfficeRow, PersonRow, UserRow } from '@citizenrun/db';
import {
  OFFICE_HERO_CSS,
  PAGE_HERO_CSS,
  PUBLIC_HERO_CSS,
  PublicPageDataSchema,
  brandVariant,
  formatDate,
} from '@citizenrun/shared';
import type { PublicPageData } from '@citizenrun/shared';
import { slideDesign } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadPersonDetail } from '../services/people/get-person.ts';
import { signIn } from '../testing/auth.ts';
import { createTestApp } from '../testing/app.ts';
import type { TestApp } from '../testing/app.ts';
import { escapeHtml, isSafeHref } from './escape.ts';
import { officeImageMeta, personPreviewStatus } from './og.ts';
import { pageContextOf } from './public-pages/context.ts';
import type * as Summary from './public-pages/summary.ts';

// What the app does with the feed open; feed-closed.int.test.ts holds what it does without.
withFeedOpen();

// The int:api half of TEST-public-pages (E-WEB-15 to E-WEB-18): every civic row is a factory row
// with a `Fixture` jurisdiction, every user a `test_` handle at example.test.

const ZONE = 'America/Chicago';
/** 09:00:05 in the fixtures' zone, five seconds into a minute. */
const START = '2026-11-16T15:00:05Z';
const DAY_MS = 24 * 60 * 60 * 1000;
const HOURLY = 'public, max-age=3600, s-maxage=3600';
const RENDER_TIMEOUT_MS = 120_000;
const COOKIE_NAME = '__Host-os_session';
const APP_NAME = brandVariant('development').displayName;
const ORIGIN = 'https://app.example.test';
const DATA_BLOCK = /<script type="application\/json" id="os-page-data">([\s\S]*?)<\/script>/;
const STRUCTURED = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g;
const SOURCE_URL = 'https://www.sos.example.test/calendar';
const NOINDEX_META = '<meta name="robots" content="noindex">';
const INDEX_META = '<meta name="robots" content="index">';
// The rows of this file's elections have no source for their day, so no next vote is said.
const FACT_TERMS = ['Who holds it now', 'Filing deadline', 'Candidates'];
// Owner values of a deployed environment, all fixtures (never real).
const DEPLOYED_FIXTURE_VALUES = {
  RESEND_API_KEY: 're_fixture_0000000000',
  EMAIL_FROM: 'Fixture <alerts@mail.example.test>',
  ADMIN_EMAILS: 'admin@example.test',
};

// The summary switch through its module seam: null reads it as committed. The cases read the pages
// with the summary on, as committed; `the summary is written by default` also reads them with it off.
const summary = vi.hoisted(() => ({ on: null as boolean | null }));

vi.mock('./public-pages/summary.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof Summary>();
  return {
    get PUBLIC_HERO_SUMMARY_ON(): boolean {
      return summary.on ?? actual.PUBLIC_HERO_SUMMARY_ON;
    },
  };
});

let testApp: TestApp;
let nextHost = 1;

beforeEach(async () => {
  summary.on = true;
  testApp = await createTestApp();
  testApp.fakes.clock.set(START);
});

/** Every request comes from its own address (TEST-NET-2), so no case meets the page limit. */
function freshIp(): string {
  const ip = `198.51.100.${String(nextHost % 250)}`;
  nextHost += 1;
  return ip;
}

type Page = { status: number; headers: Headers; html: string };

async function page(
  path: string,
  init: { cookie?: string; app?: TestApp; headers?: Record<string, string> } = {},
): Promise<Page> {
  const app = init.app ?? testApp;
  const url = new URL(path, app.deps.env.PUBLIC_URL).toString();
  const headers: Record<string, string> = { 'x-real-ip': freshIp(), ...init.headers };
  if (init.cookie !== undefined) {
    headers['Cookie'] = `${COOKIE_NAME}=${init.cookie}`;
  }
  const response = await app.app.request(url, { headers });
  return { status: response.status, headers: response.headers, html: await response.text() };
}

function dataOf(html: string): PublicPageData {
  const block = DATA_BLOCK.exec(html)?.[1];
  if (block === undefined) {
    throw new Error('The page holds no data block.');
  }
  return PublicPageDataSchema.parse(JSON.parse(block));
}

function rawData(html: string): Record<string, unknown> {
  const block = DATA_BLOCK.exec(html)?.[1];
  if (block === undefined) {
    throw new Error('The page holds no data block.');
  }
  return JSON.parse(block) as Record<string, unknown>;
}

/** A copy of a body without the named keys. */
function withoutKeys(
  body: Record<string, unknown>,
  keys: readonly string[],
): Record<string, unknown> {
  return Object.fromEntries(Object.entries(body).filter(([key]) => !keys.includes(key)));
}

/** The structured data of a page, all of it in the head: one block, or none. */
function structuredOf(html: string): unknown {
  const blocks = [...html.matchAll(STRUCTURED)];
  expect(blocks.length).toBeLessThanOrEqual(1);
  expect([...headOf(html).matchAll(STRUCTURED)]).toHaveLength(blocks.length);
  const text = blocks[0]?.[1];
  return text === undefined ? null : (JSON.parse(text) as unknown);
}

function headOf(html: string): string {
  return html.slice(0, html.indexOf('</head>'));
}

function heroOf(html: string): string {
  const start = html.indexOf('<div id="os-hero"');
  const end = html.indexOf('<script type="application/json" id="os-page-data">');
  if (start === -1 || end === -1) {
    throw new Error('The page holds no hero.');
  }
  return html.slice(start, end);
}

/** The summary of a person's page, which follows the first screen as the app draws it. */
function summaryOf(html: string): string {
  const hero = heroOf(html);
  const end = '</script></div>';
  // The announcement bar ends in the same way, and then the first screen does.
  expect(hero.split(end)).toHaveLength(3);
  return hero.slice(hero.lastIndexOf(end) + end.length);
}

function metaContent(html: string, attribute: 'name' | 'property', key: string): string | null {
  const pattern = new RegExp(`<meta ${attribute}="${key}" content="([^"]*)">`);
  return pattern.exec(headOf(html))?.[1] ?? null;
}

/** The value of an attribute as the page wrote it, with its entities read back. */
function unescapeAttribute(value: string): string {
  return value
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&');
}

function day(days: number): string {
  return new Date(testApp.deps.clock.now().getTime() + days * DAY_MS).toISOString().slice(0, 10);
}

function ctx(): { now: Date } {
  return { now: testApp.deps.clock.now() };
}

function appName(): string {
  return pageContextOf(testApp.deps.env).appName;
}

async function cookieOf(user: { id: string }): Promise<string> {
  return (await signIn(testApp.deps.db, user, 'cookie')).token;
}

/** An office titled as given in `Fixture County`, `ZZ`, in the Chicago zone. */
async function countyOffice(
  overrides: Parameters<typeof insertOffice>[1] = {},
): Promise<OfficeRow> {
  const db = testApp.deps.db;
  const jurisdiction = await insertJurisdiction(db, { name: 'Fixture County', timezone: ZONE });
  return insertOffice(db, { jurisdictionId: jurisdiction.id, title: 'County Clerk', ...overrides });
}

type LiveOffice = { office: OfficeRow; electionId: string; candidate: PersonRow };

/**
 * A live office with an election, a headline track closing in 20 days at 12:00 with a medium proof
 * and a source, two officeholders and one filed candidate.
 */
async function liveOffice(overrides: Parameters<typeof insertOffice>[1] = {}): Promise<LiveOffice> {
  const db = testApp.deps.db;
  const office = await countyOffice(overrides);
  const election = await insertElection(
    db,
    { officeId: office.id, kind: 'general', electionDate: day(120) },
    ctx(),
  );
  await insertFilingTrack(
    db,
    {
      electionId: election.id,
      opensOn: day(-10),
      closesOn: day(20),
      closesTime: '12:00',
      confidence: 'medium',
      sourceUrl: SOURCE_URL,
    },
    ctx(),
  );
  for (let n = 0; n < 2; n += 1) {
    const holder = await insertPerson(db);
    await insertOfficeholder(db, { officeId: office.id, personId: holder.id, since: '2023-01-02' });
  }
  const candidate = await insertPerson(db);
  await insertCandidacy(db, { personId: candidate.id, electionId: election.id, status: 'filed' });
  return { office, electionId: election.id, candidate };
}

/** A person with one candidacy of the status for a `County Clerk` office of their own. */
async function candidateOf(
  status: 'committee_registered' | 'filed' | 'won',
  personOverrides: Parameters<typeof insertPerson>[1] = {},
  officeOverrides: Parameters<typeof insertOffice>[1] = {},
): Promise<{ person: PersonRow; office: OfficeRow }> {
  const db = testApp.deps.db;
  const office = await countyOffice(officeOverrides);
  const election = await insertElection(db, { officeId: office.id, electionDate: day(120) }, ctx());
  const person = await insertPerson(db, personOverrides);
  await insertCandidacy(db, { personId: person.id, electionId: election.id, status });
  return { person, office };
}

/** The entity tag the image route answers for a hash: a 304 names it without a render. */
async function servedTag(path: string, hash: string): Promise<string | null> {
  const response = await testApp.app.request(new URL(path, ORIGIN).toString(), {
    headers: { 'x-real-ip': freshIp(), 'If-None-Match': `"${hash}"` },
  });
  expect(response.status, path).toBe(304);
  return /^"([0-9a-f]{16})"$/.exec(response.headers.get('etag') ?? '')?.[1] ?? null;
}

function vOf(url: string): string {
  const v = new URL(url, ORIGIN).searchParams.get('v');
  if (v === null) {
    throw new Error(`no hash in ${url}`);
  }
  return v;
}

function expectNotFound(result: Page): void {
  expect(result.status).toBe(404);
  expect(result.html).toContain(
    `<title>${escapeHtml(`Page not found | ${appName()}`)}</title>${NOINDEX_META}`,
  );
  expect(result.html).not.toContain('os-hero');
  expect(result.html).not.toContain('os-page-data');
}

function expectRedirect(result: Page, status: 301 | 302, location: string): void {
  expect(result.status).toBe(status);
  expect(result.headers.get('location')).toBe(location);
  expect(result.headers.get('cache-control')).toBe('no-store');
  expect(result.html).toBe('');
}

describe('the office page', () => {
  it('metadata is filled and escaped', async () => {
    const { office } = await liveOffice();
    const result = await page(`/office/${office.slug}`);
    expect(result.status).toBe(200);
    expect(result.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(result.headers.get('cache-control')).toBe('no-cache');
    expect(result.headers.get('vary')).toContain('Cookie');
    const head = headOf(result.html);
    const ordered = [
      '<title>',
      '<meta name="description" content="',
      `<link rel="canonical" href="${ORIGIN}/office/${office.slug}">`,
      INDEX_META,
      `<meta property="og:site_name" content="${escapeHtml(appName())}">`,
      '<meta property="og:type" content="website">',
      '<meta property="og:title" content="',
      '<meta property="og:description" content="',
      `<meta property="og:url" content="${ORIGIN}/office/${office.slug}">`,
      '<meta property="og:locale" content="en_US">',
      `<meta property="og:image" content="${ORIGIN}/og/office/${office.id}.png?v=`,
      '<meta property="og:image:width" content="1200">',
      '<meta property="og:image:height" content="630">',
      '<meta property="og:image:type" content="image/png">',
      '<meta property="og:image:alt" content="',
      '<meta name="twitter:image" content="',
      '<meta name="twitter:image:alt" content="',
      '<meta name="twitter:card" content="summary_large_image">',
      '<meta name="twitter:title" content="',
      '<meta name="twitter:description" content="',
    ];
    let previous = -1;
    for (const tag of ordered) {
      const at = head.indexOf(tag);
      expect(at, tag).toBeGreaterThan(previous);
      previous = at;
    }
    expect(metaContent(result.html, 'property', 'og:image')).toMatch(
      new RegExp(`^${ORIGIN}/og/office/${office.id}\\.png\\?v=[0-9a-f]{16}$`),
    );
    const image = await officeImageMeta(testApp.deps, {
      id: office.id,
      now: testApp.deps.clock.now(),
    });
    expect(image).not.toBeNull();
    expect(metaContent(result.html, 'property', 'og:image:alt')).toBe(escapeHtml(image?.alt ?? ''));
    expect(head).not.toContain('apple-itunes-app');
    // The card's picture stands in the summary alone, so nobody waits for it on the first screen.
    expect(head).not.toContain('rel="preload" as="image"');
    expect(head).toContain(`<style>${OFFICE_HERO_CSS}</style>`);
  });

  it(
    'the page images are the served images',
    async () => {
      const { office } = await liveOffice();
      const { html } = await page(`/office/${office.slug}`);
      const preview = vOf(metaContent(html, 'property', 'og:image') ?? '');
      const hero = heroOf(html);
      const light = unescapeAttribute(/<img src="([^"]*)"/.exec(hero)?.[1] ?? '');
      const dark = unescapeAttribute(/<source [^>]*srcset="([^"]*)"/.exec(hero)?.[1] ?? '');
      expect(await servedTag(`/og/office/${office.id}.png`, preview)).toBe(preview);
      expect(await servedTag(light, vOf(light))).toBe(vOf(light));
      expect(await servedTag(dark, vOf(dark))).toBe(vOf(dark));
      const served = await testApp.app.request(new URL(light, ORIGIN).toString(), {
        headers: { 'x-real-ip': freshIp() },
      });
      expect(served.status).toBe(200);
      expect(served.headers.get('cache-control')).toBe(HOURLY);
    },
    RENDER_TIMEOUT_MS,
  );

  it('the smart app banner carries the store id', async () => {
    const { office } = await countyOffice().then((row) => ({ office: row }));
    const withId = await createTestApp({
      env: { APP_STORE_URL: 'https://apps.apple.example.test/app/id1234567890' },
      clock: testApp.fakes.clock,
    });
    const banner = await page(`/office/${office.slug}`, { app: withId });
    expect(banner.status).toBe(200);
    expect(headOf(banner.html)).toContain(
      `<meta name="apple-itunes-app" content="app-id=1234567890, app-argument=${ORIGIN}/office/${office.slug}">`,
    );
    const withoutId = await createTestApp({
      env: { APP_STORE_URL: 'https://apps.apple.example.test/app/fixture' },
      clock: testApp.fakes.clock,
    });
    const none = await page(`/office/${office.slug}`, { app: withoutId });
    expect(none.status).toBe(200);
    expect(none.html).not.toContain('apple-itunes-app');
  });

  it('the hero states the facts, and nothing of where they were read', async () => {
    const { office } = await liveOffice();
    const { html } = await page(`/office/${office.slug}`);
    const hero = heroOf(html);
    const image = await officeImageMeta(testApp.deps, {
      id: office.id,
      now: testApp.deps.clock.now(),
    });
    if (image === null) {
      throw new Error('the office has image meta');
    }
    expect(hero.startsWith('<div id="os-hero" data-app-bar class="os-hero os-hero--office">')).toBe(
      true,
    );
    expect(hero).toContain('<h1 class="os-hero__title">County Clerk</h1>');
    expect(hero).toContain('<p class="os-hero__subtitle">Fixture County, ZZ</p>');
    expect(hero).toContain(
      `<picture class="os-hero__media os-hero__media--card">` +
        `<source type="image/webp" media="(prefers-color-scheme: dark)" srcset="/og/office/${office.id}.webp?format=share&amp;theme=dark&amp;v=${image.shareDarkHash}">` +
        `<source type="image/webp" srcset="/og/office/${office.id}.webp?format=share&amp;theme=light&amp;v=${image.shareLightHash}">` +
        `<source media="(prefers-color-scheme: dark)" srcset="/og/office/${office.id}.png?format=share&amp;theme=dark&amp;v=${image.shareDarkHash}">` +
        `<img src="/og/office/${office.id}.png?format=share&amp;theme=light&amp;v=${image.shareLightHash}"`,
    );
    expect(hero).toContain(
      `<img src="/og/office/${office.id}.png?format=share&amp;theme=light&amp;v=${image.shareLightHash}" width="1080" height="1350" alt="${escapeHtml(image.alt)}" loading="lazy" decoding="async">`,
    );
    expect([...hero.matchAll(/<dt>([^<]*)<\/dt>/g)].map((match) => match[1])).toEqual(FACT_TERMS);
    const deadline = /<dt>Filing deadline<\/dt><dd>([\s\S]*?)<\/dd>/.exec(hero)?.[1] ?? '';
    expect(deadline).toBe(`${formatDate(day(20), 'en', 'weekday')} at 12:00 noon Central`);
    // Neither where a fact was read nor how sure it is (D-1175).
    expect(hero).not.toMatch(
      /sos\.example\.test|os-hero__(?:source|confidence|lines)|confidence|not known|Confirm with/iu,
    );
    expect(hero).toContain('aria-label="Facts about this office"');
  });

  it('names every candidate without a script, and never anybody taken down', async () => {
    const db = testApp.deps.db;
    const { office, electionId, candidate } = await liveOffice();
    const names = Array.from(
      { length: 31 },
      (_each, index) => `Zed Runner ${String(index + 1).padStart(2, '0')}`,
    );
    for (const name of names) {
      const person = await insertPerson(db, { name });
      await insertCandidacy(db, { personId: person.id, electionId, status: 'filed' });
    }
    const gone = await insertPerson(db, { name: 'Gone Runner', sourceKey: 'fixture:gone-runner' });
    await insertCandidacy(db, { personId: gone.id, electionId, status: 'filed' });
    await insertSuppression(db, {
      targetTable: 'people',
      targetKey: 'fixture:gone-runner',
      field: '*',
    });
    const { html } = await page(`/office/${office.slug}`);
    const said = /<dt>Candidates<\/dt><dd>([\s\S]*?)<\/dd>/.exec(heroOf(html))?.[1] ?? '';
    const [shown = '', rest = ''] = said.split('<details');
    expect(shown.match(/<li>/gu)).toHaveLength(20);
    expect(rest).toContain('<summary>The other 12 of 32</summary>');
    const listed = [...said.matchAll(/<li>([^<]*), filed<\/li>/gu)].map((match) => match[1]);
    expect(listed).toEqual([candidate.name, ...names].map(escapeHtml).sort());
    expect(html).not.toContain('Gone Runner');
    // The app reads the same count from the page's data.
    const data = dataOf(html);
    expect(data.route === 'office' ? data.data.candidatesCount : null).toBe(32);
  });

  it('says that the closing day is not on file, and has no row for candidates nobody knows', async () => {
    const db = testApp.deps.db;
    const unknown = await countyOffice();
    await insertElection(db, { officeId: unknown.id, electionDate: day(120) }, ctx());
    const closed = await countyOffice();
    const election = await insertElection(
      db,
      { officeId: closed.id, electionDate: day(30) },
      ctx(),
    );
    await insertFilingTrack(
      db,
      { electionId: election.id, opensOn: day(-40), closesOn: day(-5) },
      ctx(),
    );
    const unknownHero = heroOf((await page(`/office/${unknown.slug}`)).html);
    expect(unknownHero).toContain('<dt>Filing deadline</dt><dd>Date unavailable</dd>');
    expect(unknownHero).not.toContain('<dt>Candidates</dt>');
    expect(unknownHero).toContain('<h1 class="os-hero__title">County Clerk</h1>');
    const closedHero = heroOf((await page(`/office/${closed.slug}`)).html);
    expect(/<dt>Filing deadline<\/dt><dd>([\s\S]*?)<\/dd>/.exec(closedHero)?.[1]).toBe(
      'Filing closed',
    );
  });

  it("no handles in an office page's summary", async () => {
    const db = testApp.deps.db;
    const { office } = await liveOffice();
    const marker = await insertUser(db, { handle: 'test_marker_handle', name: 'Marker Name' });
    const declared = await insertDeclaration(
      db,
      { userId: marker.id, officeId: office.id, public: true },
      ctx(),
    );
    const tagger = await insertUser(db);
    const post = await insertPost(db, { authorId: tagger.id }, ctx());
    await insertPostTag(db, { postId: post.id, targetType: 'office', targetId: office.id });
    const result = await page(`/office/${office.slug}`);
    expect(result.status).toBe(200);
    expect(result.html).not.toContain('test_marker_handle');
    expect(result.html).not.toContain('Marker Name');
    expect(result.html).not.toContain(tagger.handle ?? 'no handle');
    const data = rawData(result.html)['data'] as Record<string, unknown>;
    expect(data).not.toHaveProperty('declaredRunners');
    // How many say that they run, and nothing else of them (D-1201).
    expect(data['declaredRunnersCount']).toBe(1);
    expect(result.html).not.toContain(marker.id);
    expect(result.html).not.toContain(declared.id);
  });

  it('office data is the logged-out answer without user content', async () => {
    const db = testApp.deps.db;
    const { office } = await liveOffice();
    const marker = await insertUser(db, { handle: 'test_marker_handle', name: 'Marker Name' });
    await insertDeclaration(db, { userId: marker.id, officeId: office.id, public: true }, ctx());
    const result = await page(`/office/${office.slug}`);
    const data = dataOf(result.html);
    expect(data.route).toBe('office');
    expect(data.mode).toBe('placeholder');
    const read = await testApp.request.get(`/v1/offices/${office.slug}`);
    expect(read.status).toBe(200);
    const body = await read.json<Record<string, unknown>>();
    expect(body['declaredRunnersCount']).toBe(1);
    expect(rawData(result.html)['data']).toEqual(withoutKeys(body, ['declaredRunners']));
  });

  it('tells everybody the number a visitor is told, and says it nowhere else', async () => {
    const db = testApp.deps.db;
    const { office } = await liveOffice();
    const before = (await page(`/office/${office.slug}`)).html;
    const runners = await Promise.all([insertUser(db), insertUser(db), insertUser(db)]);
    for (const runner of runners) {
      await insertDeclaration(db, { userId: runner.id, officeId: office.id, public: true }, ctx());
    }
    const viewer = await insertUser(db, {}, ctx());
    await insertBlock(db, { blockerId: viewer.id, blockedId: runners[0].id });
    for (const cookie of [undefined, await cookieOf(viewer)]) {
      const { html, headers } = await page(
        `/office/${office.slug}`,
        cookie === undefined ? {} : { cookie },
      );
      expect((rawData(html)['data'] as Record<string, unknown>)['declaredRunnersCount']).toBe(3);
      // The title, the description and the structured data are the same as with nobody.
      for (const part of [/<title>.*?<\/title>/, /<meta name="description"[^>]*>/, STRUCTURED]) {
        expect(html.match(part)?.[0]).toBe(before.match(part)?.[0]);
      }
      expect(html).toContain(`content="${cookie === undefined ? 'visitor' : 'account'}"`);
      // No store between keeps the page of the one for the other.
      expect(headers.get('vary')).toContain('Cookie');
      expect(headers.get('cache-control')).toBe('no-cache');
    }
  });

  it('a hostile office title is escaped', async () => {
    const title = 'Fixture <script>alert(1)</script> "Clerk"';
    const office = await countyOffice({ title });
    const result = await page(`/office/${office.slug}`);
    expect(result.status).toBe(200);
    expect(result.html).not.toContain('<script>alert');
    expect(result.html).toContain(
      'Fixture &lt;script&gt;alert(1)&lt;/script&gt; &quot;Clerk&quot;',
    );
    const block = DATA_BLOCK.exec(result.html)?.[1] ?? '';
    expect(block).toContain('\\u003cscript');
    const data = dataOf(result.html);
    expect(data.route === 'office' ? data.data.title : null).toBe(title);
  });

  it('the head states the office and whoever holds it in their term, whatever they are called', async () => {
    const db = testApp.deps.db;
    const title = 'Fixture </script><script>alert(1)</script> Clerk $& $`';
    const office = await countyOffice({ title });
    const holder = await insertPerson(db, { name: 'Fixture <!-- Holder </script>' });
    const former = await insertPerson(db, { name: 'Fixture Former' });
    await insertOfficeholder(db, { officeId: office.id, personId: holder.id, since: '2023-01-02' });
    // Its last day is past and nothing says who holds the seat since.
    await insertOfficeholder(db, {
      officeId: office.id,
      personId: former.id,
      since: '2019-01-02',
      termEnd: '2023-01-01',
    });
    const result = await page(`/office/${office.slug}`);
    expect(result.html).not.toContain('<script>alert');
    expect(structuredOf(result.html)).toEqual({
      '@context': 'https://schema.org',
      '@type': 'WebPage',
      url: `${ORIGIN}/office/${office.slug}`,
      mainEntity: {
        '@type': 'GovernmentOrganization',
        name: 'Fixture County',
        areaServed: { '@type': 'AdministrativeArea', name: 'Fixture County, ZZ' },
        member: [
          {
            '@type': 'OrganizationRole',
            roleName: title,
            // The factory's row has no proof of the day, so the head states none.
            member: {
              '@type': 'Person',
              name: holder.name,
              url: `${ORIGIN}/c/${holder.slug}`,
            },
          },
        ],
      },
    });

    const mine = structuredOf((await page(`/c/${holder.slug}`)).html);
    expect(mine).toMatchObject({
      url: `${ORIGIN}/c/${holder.slug}`,
      mainEntity: { '@type': 'Person', name: holder.name, memberOf: [{ roleName: title }] },
    });
    const theirs = structuredOf((await page(`/c/${former.slug}`)).html);
    expect(theirs).toMatchObject({ mainEntity: { '@type': 'Person', name: 'Fixture Former' } });
    expect(JSON.stringify(theirs)).not.toContain('OrganizationRole');
    // The policy that every page carries names no new script.
    const policy = result.headers.get('content-security-policy');
    expect(policy).toBe((await page('/office/nope')).headers.get('content-security-policy'));
    expect(policy).not.toMatch(/script-src[^;]*'unsafe-inline'/u);
  });

  it('a retired office is noindex', async () => {
    const office = await countyOffice({ retiredAt: testApp.deps.clock.now() });
    const result = await page(`/office/${office.slug}`);
    expect(result.status).toBe(200);
    expect(structuredOf(result.html)).toBeNull();
    expect(headOf(result.html)).toContain(NOINDEX_META);
    expect(headOf(result.html)).not.toContain(INDEX_META);
  });

  it('office redirects', async () => {
    const office = await countyOffice({ slug: 'fixture-clerk' });
    expectRedirect(await page('/office/FIXTURE-CLERK'), 301, '/office/fixture-clerk');
    expectRedirect(await page(`/office/${office.id}`), 301, '/office/fixture-clerk');
    expectNotFound(await page('/office/nope'));
  });
});

describe('the candidate page', () => {
  it('person descriptions follow the newest candidacy', async () => {
    const db = testApp.deps.db;
    const committee = await candidateOf('committee_registered');
    const filed = await candidateOf('filed');
    const won = await candidateOf('won');
    const holder = await insertPerson(db);
    const seat = await countyOffice();
    await insertOfficeholder(db, { officeId: seat.id, personId: holder.id, since: '2023-01-02' });
    const nobody = await insertPerson(db);
    const place = 'County Clerk, Fixture County, ZZ';
    const cases = [
      [committee.person, `${committee.person.name} registered a campaign committee for ${place}.`],
      [filed.person, `${filed.person.name} filed for ${place}.`],
      [won.person, `${won.person.name} won the election for ${place}.`],
      [holder, `${holder.name} holds the office of ${place}.`],
      [nobody, `${nobody.name} on ${APP_NAME}.`],
    ] as const;
    for (const [person, description] of cases) {
      const result = await page(`/c/${person.slug}`);
      expect(result.status, person.slug).toBe(200);
      const written = metaContent(result.html, 'name', 'description') ?? '';
      expect(written, person.slug).toBe(escapeHtml(description));
      for (const word of ['vote for', 'elect ', 'defeat', 'vote against']) {
        expect(written.toLowerCase(), word).not.toContain(word);
      }
    }
  });

  it('a holder whose old race still says filed is named by the seat, in head, hero and preview', async () => {
    const db = testApp.deps.db;
    const seat = await countyOffice({ title: 'County Treasurer' });
    const raceIn = async (days: number) => {
      const { person } = await candidateOf('filed');
      await db.execute(sql`update elections set election_date = ${day(days)}::date
        where id = (select election_id from candidacies where person_id = ${person.id}::uuid)`);
      await insertOfficeholder(db, { officeId: seat.id, personId: person.id, since: '2023-01-02' });
      return person;
    };
    const cases = [
      {
        person: await raceIn(-30),
        status: 'holds',
        office: 'County Treasurer',
        said: 'holds the office of',
      },
      { person: await raceIn(30), status: 'filed', office: 'County Clerk', said: 'filed for' },
    ] as const;
    for (const { person, status, office, said } of cases) {
      const { html } = await page(`/c/${person.slug}`);
      const place = `${office}, Fixture County, ZZ`;
      expect(metaContent(html, 'name', 'description'), status).toBe(
        escapeHtml(`${person.name} ${said} ${place}.`),
      );
      const hero = heroOf(html);
      expect(hero, status).toContain(`<p class="os-hero__subtitle">${place}</p>`);
      // The days of the old race are not said under the seat.
      expect(hero.includes('os-hero__timeline'), status).toBe(status === 'filed');
      const detail = await loadPersonDetail(testApp.deps, {
        idOrSlug: person.id,
        viewerId: null,
        now: testApp.deps.clock.now(),
        publicPage: true,
      });
      if (detail === null) throw new Error('the person has a page');
      expect(personPreviewStatus(detail, testApp.deps.clock.now())).toMatchObject({
        status,
        office: { title: office },
      });
    }
  });

  it('names the office somebody who holds a seat has won, until they sit in it', async () => {
    const db = testApp.deps.db;
    const won = await countyOffice();
    const voted = day(-10);
    /** The lines under the name of somebody who sits in an office since a day and has won it, or `other`. */
    const linesOf = async (since: string | null, other?: typeof won): Promise<string[]> => {
      const [person, held] = [await insertPerson(db), await countyOffice()];
      await insertOfficeholder(db, { officeId: held.id, personId: person.id, since });
      const election = await insertElection(
        db,
        { officeId: (other ?? held).id, electionDate: voted },
        ctx(),
      );
      await insertCandidacy(db, { personId: person.id, electionId: election.id, status: 'won' });
      const hero = heroOf((await page(`/c/${person.slug}`)).html);
      return [...hero.matchAll(/<p class="os-hero__subtitle">([^<]*)<\/p>/gu)].map(
        ([, line]) => line ?? '',
      );
    };
    const on = `Election on ${formatDate(voted, 'en', 'medium')}`;
    const lines = await linesOf('2023-01-02', won);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain(won.title);
    expect(lines[1]).toContain(`Elected to ${won.title}, `);
    expect(lines[1]).toContain(on);
    expect((await linesOf('2023-01-02'))[1]).toMatch(/^Elected again\b/u);
    // Not known since when they sit there: they can be the newcomer.
    expect((await linesOf(null))[1]).toContain(`Elected to ${won.title}, `);
    expect(await linesOf(day(-1))).toHaveLength(1);
  });

  it('the timeline says a day only where a source states it', async () => {
    const db = testApp.deps.db;
    const office = await countyOffice();
    const held = day(-50);
    const election = await insertElection(db, { officeId: office.id, electionDate: held }, ctx());
    const person = await insertPerson(db);
    await insertCandidacy(db, {
      personId: person.id,
      electionId: election.id,
      status: 'won',
      // The list was read after the vote and names no day for its candidates.
      statusHistory: [
        { status: 'qualified', on: day(-3), source_url: null },
        { status: 'won', on: held, source_url: null },
      ],
    });
    const hero = heroOf((await page(`/c/${person.slug}`)).html);
    expect(hero).toContain(
      `<ol class="os-hero__timeline"><li>Qualified</li><li>Won, ${formatDate(held, 'en', 'medium')}</li></ol>`,
    );
  });

  it('the day of a filing stands over the timeline where no status shows it, and never twice', async () => {
    const db = testApp.deps.db;
    const office = await countyOffice();
    const election = await insertElection(
      db,
      { officeId: office.id, electionDate: day(60) },
      ctx(),
    );
    const filed = day(-90);
    const words = formatDate(filed, 'en', 'medium');
    const heroWith = async (status: 'filed' | 'on_ballot'): Promise<string> => {
      const person = await insertPerson(db);
      await insertCandidacy(db, {
        personId: person.id,
        electionId: election.id,
        status,
        statusHistory: [{ status, on: filed, source_url: null }],
        filedOn: filed,
      });
      return summaryOf((await page(`/c/${person.slug}`)).html);
    };
    expect(await heroWith('on_ballot')).toContain(
      `<p class="os-hero__subtitle">Filed ${words}</p><ol class="os-hero__timeline"><li>On the ballot</li></ol>`,
    );
    const once = await heroWith('filed');
    expect(once).toContain(`<ol class="os-hero__timeline"><li>Filed, ${words}</li></ol>`);
    expect(once.split(words)).toHaveLength(2);
  });

  /** A page states the day of the election. */
  const DAY_STATED = {
    election_date: {
      source_url: 'https://example.test/calendar',
      quote: 'The county votes on this day.',
      confidence: 'high',
      checked_at: '2026-06-01T00:00:00.000Z',
    },
  };

  it('a page starts with the first screen the app draws, from what its office and its seat say', async () => {
    const db = testApp.deps.db;
    const office = await countyOffice();
    const election = await insertElection(
      db,
      { officeId: office.id, electionDate: day(60), fieldMeta: DAY_STATED },
      ctx(),
    );
    const person = await insertPerson(db);
    await insertOfficeholder(db, { personId: person.id, officeId: office.id });
    const { html } = await page(`/c/${person.slug}`);
    const view = heroOf(html).slice(0, -summaryOf(html).length);
    expect(view).toContain(`<h1 class="os-page__heading">${escapeHtml(person.name)}</h1>`);
    expect(view).toContain(`href="/office/${office.slug}"`);
    expect(view).toContain(formatDate(election.electionDate, 'en', 'weekdayMedium'));
    const data = dataOf(html);
    expect(data).toMatchObject({
      route: 'person',
      seat: {
        slug: office.slug,
        nextElection: { id: election.id },
        nextVote: { electionDate: election.electionDate, isTheirs: true },
      },
      place: { slug: office.slug },
    });
    // A person with a session gets the frame of one, and nothing about them.
    expect(view).toContain('os-frame__bar');
    const user = await insertUser(db, {}, ctx());
    const theirs = await page(`/c/${person.slug}`, { cookie: await cookieOf(user) });
    expect(heroOf(theirs.html)).not.toContain('os-frame__bar');
    expect(theirs.html).toContain('content="account"');
    expect(theirs.html).not.toContain(user.id);
    expect(theirs.html).not.toContain(user.handle ?? 'no handle');
  });

  it('dates the page of a holder by the next vote, as theirs only where their seat is in it', async () => {
    const db = testApp.deps.db;
    const office = await countyOffice({ seats: 5, bodySize: 5 });
    // People can file for the later election; the next one is voted on before.
    const soon = await insertElection(
      db,
      {
        officeId: office.id,
        electionDate: day(40),
        filingDeadline: day(-20),
        fieldMeta: DAY_STATED,
      },
      ctx(),
    );
    await insertElection(
      db,
      {
        officeId: office.id,
        electionDate: day(400),
        filingDeadline: day(300),
        fieldMeta: DAY_STATED,
      },
      ctx(),
    );
    const viewOf = async (seatUpNext: boolean | null) => {
      const person = await insertPerson(db);
      await insertOfficeholder(db, { personId: person.id, officeId: office.id, seatUpNext });
      const { html } = await page(`/c/${person.slug}`);
      expect(html).toContain('"nextElectionDetail"');
      return heroOf(html).slice(0, -summaryOf(html).length);
    };
    const date = formatDate(soon.electionDate, 'en', 'weekdayMedium');
    const theirs = await viewOf(true);
    expect(theirs).toContain('Next election');
    expect(theirs).toContain(date);
    const unknown = await viewOf(null);
    expect(unknown).toContain('Next vote for this office');
    expect(unknown).toContain(date);
    expect(unknown).not.toContain('Next election');
    expect(await viewOf(false)).not.toContain('os-page__date');
  });

  it('a credited photo shows in the hero, not the preview', async () => {
    const { person } = await candidateOf('filed', {
      photoKey: 'people/fixture-photo.jpg',
      photoWidth: 400,
      photoHeight: 500,
      photoLicense: 'CC-BY-4.0',
      photoCredit: 'Fixture Photographer',
    });
    const result = await page(`/c/${person.slug}`);
    expect(result.status).toBe(200);
    const hero = heroOf(result.html);
    expect(hero).toContain(
      `<figure class="os-hero__media os-hero__media--photo"><img src="/m/people/fixture-photo.jpg" width="400" height="500" alt="Photo of ${escapeHtml(person.name)}" fetchpriority="high" decoding="async">`,
    );
    expect(hero).toContain(
      '<figcaption class="os-hero__credit">Photo: Fixture Photographer, CC-BY-4.0</figcaption>',
    );
    expect(headOf(result.html)).toContain(
      '<link rel="preload" as="image" href="/m/people/fixture-photo.jpg" fetchpriority="high">',
    );
    expect(metaContent(result.html, 'property', 'og:image')).toMatch(
      new RegExp(`^${ORIGIN}/og/person/${person.id}\\.png\\?v=[0-9a-f]{16}$`),
    );
  });

  it('a photo in the public domain is credited in words, never by a code of the data', async () => {
    const { person } = await candidateOf('filed', {
      photoKey: 'people/fixture-photo.jpg',
      photoWidth: 400,
      photoHeight: 500,
      photoLicense: 'LicenseRef-PD',
      photoCredit: 'Fixture Photographer',
    });
    const hero = heroOf((await page(`/c/${person.slug}`)).html);
    expect(hero).toContain(
      '<figcaption class="os-hero__credit">Photo: Fixture Photographer, Public domain</figcaption>',
    );
  });

  it('person redirects', async () => {
    const db = testApp.deps.db;
    const survivor = await insertPerson(db);
    const merged = await insertPerson(db, { mergedInto: survivor.id });
    expectRedirect(await page(`/c/${merged.slug}`), 301, `/c/${survivor.slug}`);
    expectRedirect(await page(`/c/${survivor.slug.toUpperCase()}`), 301, `/c/${survivor.slug}`);
    expectRedirect(await page(`/c/${survivor.id}`), 301, `/c/${survivor.slug}`);
    const roster = await insertPerson(db, { rosterOnly: true });
    expectNotFound(await page(`/c/${roster.slug}`));
  });

  it('a person taken down has no page and is on no office page', async () => {
    const db = testApp.deps.db;
    const { office } = await liveOffice();
    const person = await insertPerson(db, { name: 'Quillon Fixture' });
    await insertOfficeholder(db, { officeId: office.id, personId: person.id });
    expect((await page(`/c/${person.slug}`)).status).toBe(200);
    expect((await page(`/office/${office.slug}`)).html).toContain('Quillon Fixture');
    await insertSuppression(db, {
      targetTable: 'people',
      targetKey: person.sourceKey,
      field: '*',
    });
    expectNotFound(await page(`/c/${person.slug}`));
    const { status, html } = await page(`/office/${office.slug}`);
    expect(status).toBe(200);
    expect(html).not.toContain('Quillon Fixture');
    expect(html).not.toContain(person.slug);
  });

  it('no claiming user in a candidate page', async () => {
    const db = testApp.deps.db;
    const marker = await insertUser(db, { handle: 'test_marker_handle', name: 'Marker Name' });
    const { person } = await candidateOf('filed', { claimedBy: marker.id });
    const result = await page(`/c/${person.slug}`);
    expect(result.status).toBe(200);
    expect(result.html).not.toContain('test_marker_handle');
    expect(result.html).not.toContain('Marker Name');
    expect(rawData(result.html)['data']).not.toHaveProperty('claimedBy');
  });

  it('person data is the logged-out answer without user content', async () => {
    const db = testApp.deps.db;
    const marker = await insertUser(db, { handle: 'test_marker_handle', name: 'Marker Name' });
    const { person } = await candidateOf('filed', { claimedBy: marker.id });
    const result = await page(`/c/${person.slug}`);
    expect(dataOf(result.html).mode).toBe('placeholder');
    const read = await testApp.request.get(`/v1/people/${person.slug}`);
    expect(read.status).toBe(200);
    const body = await read.json<Record<string, unknown>>();
    expect(rawData(result.html)['data']).toEqual(withoutKeys(body, ['claimedBy']));
  });

  it('a website that is not a safe link is left out', async () => {
    const safe = await candidateOf('filed', { website: 'https://x.example.test/a' });
    // The column holds https links only; one with credentials is still refused by isSafeHref.
    const unsafe = await candidateOf('filed', { website: 'https://someone@x.example.test/a' });
    expect(heroOf((await page(`/c/${safe.person.slug}`)).html)).toContain(
      '<p class="os-hero__link"><a href="https://x.example.test/a" rel="nofollow noopener noreferrer">x.example.test</a></p>',
    );
    // As in the app: who the person is and their links, then the timeline.
    const hero = heroOf((await page(`/c/${safe.person.slug}`)).html);
    expect(hero.indexOf('os-hero__subtitle')).toBeLessThan(hero.indexOf('os-hero__link'));
    expect(hero.indexOf('os-hero__link')).toBeLessThan(hero.indexOf('os-hero__timeline'));
    const unsafePage = await page(`/c/${unsafe.person.slug}`);
    expect(heroOf(unsafePage.html)).not.toContain('os-hero__link');
    expect(heroOf(unsafePage.html)).not.toContain('someone@');
  });

  it('the candidate hero names the party only in a partisan race', async () => {
    const db = testApp.deps.db;
    const cases = [
      {
        party: 'democratic',
        partisan: true,
        subtitle: 'County Clerk, Fixture County, ZZ, Democratic',
      },
      { party: 'democratic', partisan: false, subtitle: 'County Clerk, Fixture County, ZZ' },
      { party: 'democratic', partisan: null, subtitle: 'County Clerk, Fixture County, ZZ' },
      { party: null, partisan: true, subtitle: 'County Clerk, Fixture County, ZZ' },
      {
        party: 'working_families',
        partisan: true,
        subtitle: 'County Clerk, Fixture County, ZZ, Working families',
      },
    ] as const;
    const pages: { slug: string; subtitle: string }[] = [];
    for (const each of cases) {
      const { person } = await candidateOf(
        'filed',
        { party: each.party },
        { partisan: each.partisan },
      );
      pages.push({ slug: person.slug, subtitle: each.subtitle });
    }
    const treasurer = await countyOffice({ title: 'County Treasurer', partisan: true });
    const holder = await insertPerson(db, { party: 'democratic' });
    await insertOfficeholder(db, {
      officeId: treasurer.id,
      personId: holder.id,
      since: '2023-01-02',
    });
    pages.push({ slug: holder.slug, subtitle: 'County Treasurer, Fixture County, ZZ, Democratic' });
    for (const each of pages) {
      const { html } = await page(`/c/${each.slug}`);
      const subtitle = /<p class="os-hero__subtitle">([^<]*)<\/p>/.exec(heroOf(html))?.[1];
      expect(subtitle, each.slug).toBe(escapeHtml(each.subtitle));
      const description = metaContent(html, 'name', 'description') ?? '';
      for (const word of ['Democratic', 'Working families']) {
        expect(description, each.slug).not.toContain(word);
      }
    }
  });
});

describe('the user page', () => {
  async function activeUser(overrides: Parameters<typeof insertUser>[1] = {}): Promise<UserRow> {
    return insertUser(testApp.deps.db, overrides, ctx());
  }

  it('user pages are noindex but unfurl', async () => {
    const avatarKey = 'avatars/fixture-avatar/320.jpg';
    const user = await activeUser({ bio: 'Fixture bio marker', avatarKey });
    const result = await page(`/u/${user.handle ?? ''}`);
    expect(result.status).toBe(200);
    expect(headOf(result.html)).toContain(NOINDEX_META);
    expect(result.headers.get('x-robots-tag')).toBe('noindex');
    expect(metaContent(result.html, 'property', 'og:image')).toMatch(
      new RegExp(`^${ORIGIN}/og/user/${user.id}\\.png\\?v=[0-9a-f]{16}$`),
    );
    const hero = heroOf(result.html);
    expect(
      hero.startsWith(
        '<div id="os-hero" data-app-bar class="os-hero os-hero--user" data-nosnippet>',
      ),
    ).toBe(true);
    expect(hero).toContain(
      `<img class="os-hero__avatar" src="/m/${avatarKey}" width="320" height="320" alt="Profile photo of @${user.handle ?? ''}" fetchpriority="high" decoding="async">`,
    );
    expect(headOf(result.html)).not.toContain('Fixture bio marker');
  });

  it('user data is the read for the same viewer', async () => {
    const db = testApp.deps.db;
    const target = await activeUser();
    const handle = target.handle ?? '';
    const loggedOut = await page(`/u/${handle}`);
    expect(dataOf(loggedOut.html).mode).toBe('initial');
    const read = await testApp.request.get(`/v1/users/${handle}`);
    expect(rawData(loggedOut.html)['data']).toEqual(await read.json());

    const viewer = await activeUser();
    await insertFollow(db, { followerId: viewer.id, targetType: 'user', targetId: target.id });
    const token = await cookieOf(viewer);
    const signedIn = await page(`/u/${handle}`, { cookie: token });
    const viewerRead = await testApp.request.get(`/v1/users/${handle}`, {
      auth: { kind: 'cookie', token },
    });
    const body = await viewerRead.json<{ viewer: { following: boolean } }>();
    expect(body.viewer.following).toBe(true);
    expect(rawData(signedIn.html)['data']).toEqual(body);
  });

  it('user redirects and refusals', async () => {
    const db = testApp.deps.db;
    const user = await activeUser();
    const handle = user.handle ?? '';
    expectRedirect(await page(`/u/${handle.toUpperCase()}`), 301, `/u/${handle}`);

    const claimer = await activeUser();
    const claimed = await insertPerson(db, { claimedBy: claimer.id });
    expectRedirect(await page(`/u/${claimer.handle ?? ''}`), 302, `/c/${claimed.slug}`);

    const suspended = await activeUser({
      status: 'suspended',
      suspendedAt: testApp.deps.clock.now(),
    });
    expectNotFound(await page(`/u/${suspended.handle ?? ''}`));

    const blocker = await activeUser();
    await insertBlock(db, { blockerId: blocker.id, blockedId: user.id });
    expectNotFound(await page(`/u/${handle}`, { cookie: await cookieOf(blocker) }));
    expectNotFound(await page(`/u/${blocker.handle ?? ''}`, { cookie: await cookieOf(user) }));
    expect((await page(`/u/${handle}`)).status).toBe(200);
  });
});

describe('the post page', () => {
  async function livePost(
    caption: string | null = null,
  ): Promise<{ post: { id: string }; author: UserRow }> {
    const db = testApp.deps.db;
    const author = await insertUser(db, {}, ctx());
    const post = await insertPost(db, { authorId: author.id, caption }, ctx());
    return { post, author };
  }

  it('a post link still unfurls', async () => {
    const caption = 'Fixture words '.repeat(15).slice(0, 200);
    expect(caption).toHaveLength(200);
    const { post, author } = await livePost(caption);
    const media = await insertPostMedia(testApp.deps.db, { postId: post.id });
    const result = await page(`/p/${post.id}`);
    expect(result.status).toBe(200);
    expect(headOf(result.html)).toContain(NOINDEX_META);
    expect(result.headers.get('x-robots-tag')).toBe('noindex');
    expect(metaContent(result.html, 'property', 'og:image')).toMatch(
      new RegExp(`^${ORIGIN}/og/post/${post.id}\\.png\\?v=[0-9a-f]{16}$`),
    );
    const description = unescapeAttribute(metaContent(result.html, 'name', 'description') ?? '');
    expect(description.length).toBeLessThanOrEqual(160);
    expect(description.endsWith('\u2026')).toBe(true);
    const hero = heroOf(result.html);
    expect(hero).toContain(
      `<img class="os-hero__media" src="/m/posts/${post.id}/${media.id}/1080.jpg" width="1080" height="1350" alt="Photo posted by @${author.handle ?? ''}" fetchpriority="high" decoding="async">`,
    );
    const shown = /<p class="os-hero__caption">([^<]*)<\/p>/.exec(hero)?.[1] ?? '';
    expect(unescapeAttribute(shown).length).toBeLessThanOrEqual(300);
    expect(unescapeAttribute(shown)).toBe(caption.trim());
    expect(hero).toContain(
      `<p class="os-hero__author">${escapeHtml(`${author.name ?? ''} · @${author.handle ?? ''}`)}</p>`,
    );
  });

  it('a slide says its words in the image and the description', async () => {
    const { post } = await livePost();
    const slide = slideDesign('Vote "yes"\non <Tuesday>');
    await insertPostMedia(testApp.deps.db, { postId: post.id, slide });
    const { html } = await page(`/p/${post.id}`);
    expect(heroOf(html)).toContain('alt="Vote &quot;yes&quot;\non &lt;Tuesday&gt;"');
    expect(unescapeAttribute(metaContent(html, 'name', 'description') ?? '')).toBe(
      'Vote "yes" on <Tuesday>',
    );
  });

  it('a video post shows its poster', async () => {
    const { post, author } = await livePost();
    const media = await insertPostMedia(testApp.deps.db, { postId: post.id, kind: 'video' });
    const hero = heroOf((await page(`/p/${post.id}`)).html);
    expect(hero).toContain(`src="/m/posts/${post.id}/${media.id}/poster.jpg"`);
    expect(hero).toContain(`alt="Video posted by @${author.handle ?? ''}"`);
  });

  it("a held post is the author's alone", async () => {
    const db = testApp.deps.db;
    const author = await insertUser(db, {}, ctx());
    const post = await insertPost(db, { authorId: author.id, status: 'held' }, ctx());
    await insertPostMedia(db, { postId: post.id });
    expectNotFound(await page(`/p/${post.id}`));
    const other = await insertUser(db, {}, ctx());
    expectNotFound(await page(`/p/${post.id}`, { cookie: await cookieOf(other) }));
    const own = await page(`/p/${post.id}`, { cookie: await cookieOf(author) });
    expect(own.status).toBe(200);
    expect(own.html).not.toContain('og:image');
    expect(metaContent(own.html, 'name', 'description')).toBe(
      escapeHtml(`A post by @${author.handle ?? ''} on ${appName()}.`),
    );
    expect(heroOf(own.html)).not.toContain('<img');
    expect(heroOf(own.html)).not.toContain('os-hero__caption');
  });

  it('post redirects and refusals', async () => {
    const db = testApp.deps.db;
    const { post } = await livePost();
    const repost = await insertRepost(db, { original: post.id }, ctx());
    expectRedirect(await page(`/p/${repost.id}`), 301, `/p/${post.id}`);
    const removed = await insertPost(db, { status: 'removed' }, ctx());
    expectNotFound(await page(`/p/${removed.id}`));
    expectNotFound(await page('/p/not-a-uuid'));
  });

  it('an office share is a page that says what is shared and leads to it', async () => {
    const office = await countyOffice();
    const share = await insertOfficeShare(
      testApp.deps.db,
      { officeId: office.id, caption: 'A fixture note.' },
      ctx(),
    );
    const { html } = await page(`/p/${share.id}`);
    const hero = heroOf(html);
    expect(hero).toContain('A fixture note.');
    expect(hero).toContain(`<a href="/office/${office.slug}">`);
    // The preview's text is the statement, never the author's words.
    const description = /<meta name="description" content="([^"]*)"/u.exec(html)?.[1] ?? '';
    expect(description).toContain(escapeHtml(office.title));
    expect(description).not.toContain('A fixture note.');
    expect(html).toContain(`/og/post/${share.id}.png`);
  });

  it('post data is the read for the same viewer', async () => {
    const { post } = await livePost('A fixture caption.');
    const loggedOut = await page(`/p/${post.id}`);
    expect(dataOf(loggedOut.html).mode).toBe('initial');
    expect(rawData(loggedOut.html)['data']).toEqual(
      await (await testApp.request.get(`/v1/posts/${post.id}`)).json(),
    );
    const viewer = await insertUser(testApp.deps.db, {}, ctx());
    const token = await cookieOf(viewer);
    const signedIn = await page(`/p/${post.id}`, { cookie: token });
    expect(rawData(signedIn.html)['data']).toEqual(
      await (
        await testApp.request.get(`/v1/posts/${post.id}`, { auth: { kind: 'cookie', token } })
      ).json(),
    );
  });

  it('a caption cannot leave the data block', async () => {
    const caption = '</script><script>alert(1)</script>\u2028end';
    const { post } = await livePost(caption);
    const result = await page(`/p/${post.id}`);
    expect(result.status).toBe(200);
    const block = DATA_BLOCK.exec(result.html)?.[1] ?? '';
    const data = dataOf(result.html);
    expect(data.route === 'post' ? data.data.caption : null).toBe(caption);
    expect(block).toContain('\\u003c/script');
    expect(block).toContain('\\u2028');
    expect(result.html).not.toContain('<script>alert');
  });
});

describe('every page', () => {
  it('the summary is written by default', async () => {
    const committed = await vi.importActual<typeof Summary>('./public-pages/summary.ts');
    expect(committed.PUBLIC_HERO_SUMMARY_ON).toBe(true);
    summary.on = false;
    const db = testApp.deps.db;
    const { office } = await liveOffice();
    const { person } = await candidateOf('filed', {
      photoKey: 'people/fixture-photo.jpg',
      photoWidth: 400,
      photoHeight: 500,
    });
    const author = await insertUser(db, { avatarKey: 'avatars/fixture-avatar/320.jpg' }, ctx());
    const post = await insertPost(db, { authorId: author.id }, ctx());
    await insertPostMedia(db, { postId: post.id });
    const paths: [string, PublicPageData['route']][] = [
      [`/office/${office.slug}`, 'office'],
      [`/c/${person.slug}`, 'person'],
      [`/u/${author.handle ?? ''}`, 'user'],
      [`/p/${post.id}`, 'post'],
    ];
    for (const [path, route] of paths) {
      const held = await page(path);
      expect(held.status, path).toBe(200);
      const head = headOf(held.html);
      expect(head, path).toMatch(/<title>[^<]+<\/title>/);
      expect(metaContent(held.html, 'name', 'description'), path).not.toBeNull();
      expect(head, path).toContain(`<link rel="canonical" href="${ORIGIN}${path}">`);
      expect(metaContent(held.html, 'property', 'og:title'), path).not.toBeNull();
      expect(metaContent(held.html, 'property', 'og:url'), path).toBe(`${ORIGIN}${path}`);
      expect(metaContent(held.html, 'name', 'twitter:card'), path).not.toBeNull();
      expect(dataOf(held.html).route, path).toBe(route);
      expect(held.html, path).not.toContain('os-hero');
      expect(held.html, path).not.toContain(PUBLIC_HERO_CSS);
      expect(held.html, path).not.toContain(PAGE_HERO_CSS);
      expect(head, path).not.toContain('<link rel="preload" as="image"');
    }
    expect(
      metaContent((await page(`/office/${office.slug}`)).html, 'property', 'og:image'),
    ).toMatch(new RegExp(`^${ORIGIN}/og/office/${office.id}\\.png\\?v=[0-9a-f]{16}$`));

    summary.on = null;
    for (const [path, route] of paths) {
      const shown = await page(path);
      expect(shown.status, path).toBe(200);
      expect(heroOf(shown.html), path).toMatch(
        /^<div id="os-hero" data-app-bar class="os-hero os-hero--/,
      );
      const css =
        route === 'person' ? PAGE_HERO_CSS : route === 'office' ? OFFICE_HERO_CSS : PUBLIC_HERO_CSS;
      expect(headOf(shown.html), path).toContain(`<style>${css}</style>`);
      // An office's first screen stands before the picture of its summary.
      expect(headOf(shown.html).includes('<link rel="preload" as="image"'), path).toBe(
        route !== 'office',
      );
      expect(dataOf(shown.html).route, path).toBe(route);
    }
  });

  it('every written url is safe', async () => {
    const db = testApp.deps.db;
    const { office } = await liveOffice();
    const { person } = await candidateOf('filed', {
      photoKey: 'people/fixture-photo.jpg',
      photoWidth: 400,
      photoHeight: 500,
      photoLicense: 'CC-BY-4.0',
      photoCredit: 'Fixture Photographer',
      website: 'https://x.example.test/a',
    });
    const author = await insertUser(db, {}, ctx());
    const post = await insertPost(db, { authorId: author.id }, ctx());
    await insertPostMedia(db, { postId: post.id });
    const paths = [
      `/office/${office.slug}`,
      `/c/${person.slug}`,
      `/u/${author.handle ?? ''}`,
      `/p/${post.id}`,
    ];
    let checked = 0;
    for (const path of paths) {
      const { html } = await page(path);
      const urls = [
        ...[...heroOf(html).matchAll(/(?:href|src|srcset)="([^"]*)"/g)].map((match) => match[1]),
        metaContent(html, 'property', 'og:image'),
        metaContent(html, 'name', 'twitter:image'),
        /<link rel="preload" as="image" href="([^"]*)"/.exec(headOf(html))?.[1],
      ];
      for (const written of urls) {
        if (written === undefined || written === null) {
          continue;
        }
        const url = unescapeAttribute(written);
        expect(url.startsWith('https://') || /^\/[^/\\]/.test(url), url).toBe(true);
        expect(isSafeHref(url), url).toBe(true);
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(10);
  });

  it("the announcement bar's height is kept only where the page offers the app", async () => {
    const db = testApp.deps.db;
    const { office } = await liveOffice();
    const { person } = await candidateOf('filed');
    const author = await insertUser(db, {}, ctx());
    const post = await insertPost(db, { authorId: author.id }, ctx());
    const paths = [
      '/explore',
      `/office/${office.slug}`,
      `/c/${person.slug}`,
      `/u/${author.handle ?? ''}`,
      `/p/${post.id}`,
      '/sign-in',
    ];
    const deployed = (stores: Record<string, string>): Promise<TestApp> =>
      createTestApp({
        env: { APP_ENV: 'production', ...DEPLOYED_FIXTURE_VALUES, ...stores },
        clock: testApp.fakes.clock,
      });
    const agents = { ios: 'iPhone', android: 'Android', desktop: 'Macintosh' };
    const kept = async (app: TestApp, path: string): Promise<boolean[]> => {
      const answers: boolean[] = [];
      for (const agent of Object.values(agents)) {
        const { status, html } = await page(path, { app, headers: { 'User-Agent': agent } });
        expect(status, path).toBe(200);
        expect(html, path).toMatch(/<div id="os-hero" (?:data-app-bar )?class="/);
        const hasPlace = html.includes('<div id="os-hero" data-app-bar ');
        // The bar itself stands where its place is kept, and is the same for every visitor.
        expect(html.includes('<div class="os-app-bar" data-os-bar>'), path).toBe(hasPlace);
        answers.push(hasPlace);
      }
      return answers;
    };
    const none = await deployed({});
    const apple = await deployed({
      APP_STORE_URL: 'https://apps.apple.example.test/app/id1234567890',
    });
    for (const path of paths) {
      expect(await kept(none, path), path).toEqual([false, false, false]);
      expect(await kept(apple, path), path).toEqual([true, false, true]);
      // The local stack, which has no domain, offers it to everyone.
      expect(await kept(testApp, path), path).toEqual([true, true, true]);
    }
    // The landing says it itself and starts at the top of the window: the app shows no bar over it.
    for (const app of [none, apple, testApp]) {
      expect(await kept(app, '/'), '/').toEqual([false, false, false]);
    }
  });

  it('indexing', async () => {
    const db = testApp.deps.db;
    const production = await createTestApp({
      env: { APP_ENV: 'production', ...DEPLOYED_FIXTURE_VALUES },
      clock: testApp.fakes.clock,
    });
    const { office } = await liveOffice();
    const { person } = await candidateOf('filed');
    const author = await insertUser(db, {}, ctx());
    const post = await insertPost(db, { authorId: author.id }, ctx());
    for (const path of [`/office/${office.slug}`, `/c/${person.slug}`]) {
      const result = await page(path, { app: production });
      expect(result.status, path).toBe(200);
      expect(headOf(result.html), path).toContain(INDEX_META);
      expect(result.headers.get('x-robots-tag'), path).toBeNull();
    }
    for (const path of [`/u/${author.handle ?? ''}`, `/p/${post.id}`]) {
      const result = await page(path, { app: production });
      expect(result.status, path).toBe(200);
      expect(headOf(result.html), path).toContain(NOINDEX_META);
      expect(result.headers.get('x-robots-tag'), path).toBe('noindex');
    }
  });

  it('robots', async () => {
    const production = await createTestApp({
      env: { APP_ENV: 'production', ...DEPLOYED_FIXTURE_VALUES },
      clock: testApp.fakes.clock,
    });
    const deployed = await page('/robots.txt', { app: production });
    expect(deployed.status).toBe(200);
    const lines = deployed.html.split('\n');
    for (const line of [
      'Disallow: /v1/',
      'Disallow: /m/',
      'Disallow: /tiles/',
      'Disallow: /map/',
    ]) {
      expect(lines, line).toContain(line);
    }
    expect(lines).not.toContain('Disallow: /u/');
    expect(lines).not.toContain('Disallow: /p/');
    const ci = await page('/robots.txt');
    expect(ci.html).toBe('User-agent: *\nDisallow: /\n');
  });
});
