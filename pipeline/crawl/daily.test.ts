import { gunzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { extractHtmlText } from '../crawlers/text-html.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { TestClock, makeFetcher, removeStateDirs } from '../lib/fetch/test-fakes.ts';
import type { Handler } from '../lib/fetch/test-fakes.ts';
import type { Fetcher } from '../lib/fetch/types.ts';
import { encodeNdjsonGz, readNdjsonGz } from '../lib/ndjson.ts';
import type { RunContext } from '../lib/runner.ts';
import { fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { changeHash } from './change.ts';
import type { CrawlPage } from './change.ts';
import { readChangeEvents } from './change-events.ts';
import type { ChangeEvent } from './change-events.ts';
import {
  HostStateFileSchema,
  crawlHostStateKey,
  crawlIndexKey,
  mainText,
  makeDayPlan,
  readStateIndex,
  runShard,
} from './daily.ts';
import { DiscoveredPageSchema, crawlDiscoveryKey } from './discovery.ts';
import type { DiscoveredPage } from './discovery.ts';
import { crawlSitesKey } from './inventory.ts';
import type { CrawlSite } from './inventory.ts';
import { crawlReportKey } from './report.ts';
import { CrawlReportSchema } from './report.ts';
import { discoveryDue } from './watch.ts';

const NOW = '2026-12-02T05:00:00.000Z';
const DAY = '2026-12-02';
const HOST = 'www.zz-fixture-board.example.gov';
const BASE = `https://${HOST}`;
const LISTED = { source: 'fixture-list', page: 'https://www.zz-fixture-list.example.gov/' };
const ROBOTS_OPEN = 'User-agent: *\nAllow: /\n';

/** A key whose weekly discovery is not today, so a site with a watch list is only checked. */
function keyNotDue(prefix: string): string {
  for (let i = 0; ; i += 1) {
    const key = `${prefix}-${String(i)}`;
    if (!discoveryDue(key, DAY, true)) return key;
  }
}

const SITE_KEY = keyNotDue('election_authority:zz-fixture-board');
const UNIT_KEY = keyNotDue('census:zz-unit');

function page(main: string, extra = ''): string {
  return `<!doctype html><html><head><title>Fixture board</title></head><body>
<nav><a href="/">Home</a></nav><main><h1>Notices</h1><p>${main}</p>${extra}</main>
<footer>Fixture board of elections</footer></body></html>`;
}

function hashOf(html: string): string {
  return changeHash(extractHtmlText(html), new Set());
}

function site(overrides: Partial<CrawlSite> = {}): CrawlSite {
  return {
    site_key: SITE_KEY,
    state: 'NC',
    category: 'election_authority',
    name: 'Fixture board',
    site: `${BASE}/`,
    host: HOST,
    pages: [{ url: `${BASE}/`, page_kind: 'site' }],
    listed_by: LISTED,
    population: null,
    also: [],
    ...overrides,
  };
}

function row(url: string, overrides: Partial<CrawlPage> = {}): CrawlPage {
  return {
    url,
    host: new URL(url).hostname,
    site_key: SITE_KEY,
    state: 'NC',
    category: 'election_authority',
    page_kind: url.endsWith('/') ? 'site' : 'notice',
    etag: '"v1"',
    last_modified: null,
    change_sha256: hashOf(page('Filing closes on March 6.')),
    text_sha256: null,
    checked_at: '2026-12-01T05:00:00.000Z',
    last_changed_at: '2026-11-01T05:00:00.000Z',
    consecutive_failures: 0,
    last_status: 200,
    ...overrides,
  };
}

/** Answers 304 to a request that names the stored ETag, else `body` with ETag "v2". */
function conditional(body: (path: string) => string): Handler {
  return (req, url) =>
    req.headers['If-None-Match'] === '"v1"'
      ? { status: 304 }
      : {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8', etag: '"v2"' },
          body: body(url.pathname),
        };
}

type Harness = {
  ctx: RunContext;
  bucket: DataBucket;
  clock: TestClock;
  transport: Awaited<ReturnType<typeof makeFetcher>>['transport'];
  calls: Map<string, number>;
};

async function harness(opts: {
  handler: Handler;
  robots?: string;
  sites: readonly CrawlSite[];
  rows?: readonly CrawlPage[];
}): Promise<Harness> {
  const clock = new TestClock(NOW);
  const robots = opts.robots ?? ROBOTS_OPEN;
  const made = await makeFetcher({
    clock,
    handler: (req, url) =>
      url.pathname === '/robots.txt'
        ? { status: 200, headers: { 'content-type': 'text/plain' }, body: robots }
        : opts.handler(req, url),
  });
  const { bucket } = made;
  // Every page request the crawl makes, by URL.
  const calls = new Map<string, number>();
  const counted: Fetcher = {
    fetch: (req) => {
      calls.set(req.url, (calls.get(req.url) ?? 0) + 1);
      return made.fetcher.fetch(req);
    },
    download: (req, key) => made.fetcher.download(req, key),
    stream: (req, consume) => {
      calls.set(req.url, (calls.get(req.url) ?? 0) + 1);
      return made.fetcher.stream(req, consume);
    },
  };
  const byState = new Map<string, CrawlSite[]>();
  for (const entry of opts.sites) {
    byState.set(entry.state, [...(byState.get(entry.state) ?? []), entry]);
  }
  for (const [state, sites] of byState) {
    await bucket.putBytes(crawlSitesKey(state), encodeNdjsonGz(sites), 'application/gzip');
  }
  if (opts.rows !== undefined) {
    await bucket.putBytes(crawlIndexKey('NC-0'), encodeNdjsonGz(opts.rows), 'application/gzip');
  }
  const ctx = fixtureContext({ bucket, fetcher: counted, now: new Date(NOW) });
  return { ctx, bucket, clock, transport: made.transport, calls };
}

async function run(h: Harness, decisions = new Map<string, 'allow' | 'refuse'>()) {
  const outcome = await runShard(h.ctx, 'NC-0', {
    clock: h.clock,
    budgetMinutes: 105,
    termsDecisions: decisions,
    domainsInFlight: 1,
  });
  if (outcome === null) throw new Error('no shard NC-0');
  return outcome;
}

async function events(ctx: RunContext): Promise<ChangeEvent[]> {
  const out: ChangeEvent[] = [];
  for await (const event of readChangeEvents(ctx, 'NC', DAY)) out.push(event);
  return out;
}

async function rowsByUrl(bucket: DataBucket): Promise<Map<string, CrawlPage>> {
  return new Map((await readStateIndex(bucket, 'NC')).map((entry) => [entry.url, entry]));
}

afterEach(async () => {
  await removeStateDirs();
});

describe('runShard', () => {
  it('unchanged page writes no event', async () => {
    const h = await harness({
      handler: conditional(() => page('Filing closes on March 6.')),
      sites: [site({ pages: [{ url: `${BASE}/`, page_kind: 'site' }] })],
      rows: [row(`${BASE}/`), row(`${BASE}/notices`)],
    });
    const outcome = await run(h);
    expect(await events(h.ctx)).toEqual([]);
    expect(outcome.events).toBe(0);
    const rows = await rowsByUrl(h.bucket);
    expect(rows.get(`${BASE}/notices`)?.checked_at).toBe(NOW);
    expect(rows.get(`${BASE}/notices`)?.last_status).toBe(304);
    expect(rows.get(`${BASE}/notices`)?.last_changed_at).toBe('2026-11-01T05:00:00.000Z');
    expect(outcome.report.states.NC?.not_modified).toBe(2);
    expect(outcome.report.states.NC?.results.unchanged).toBe(2);
    // The stored ETag went out as If-None-Match on both pages.
    expect(h.transport.pages(HOST).map((req) => req.headers['If-None-Match'])).toEqual([
      '"v1"',
      '"v1"',
    ]);
  });

  it('changed page writes text and an event', async () => {
    const before = row(`${BASE}/notices`, { etag: '"v0"' });
    const h = await harness({
      handler: conditional((path) =>
        path === '/notices'
          ? page('Filing closes on March 13.')
          : page('Filing closes on March 6.'),
      ),
      sites: [site()],
      rows: [row(`${BASE}/`), before],
    });
    const outcome = await run(h);
    const found = await events(h.ctx);
    expect(found).toHaveLength(1);
    const event = found[0] as ChangeEvent;
    expect(event).toMatchObject({
      url: `${BASE}/notices`,
      host: HOST,
      state: 'NC',
      site_key: SITE_KEY,
      category: 'election_authority',
      page_kind: 'notice',
      kind: 'changed',
      previous_change_sha256: before.change_sha256,
      change_sha256: hashOf(page('Filing closes on March 13.')),
      previous_text_sha256: before.text_sha256,
      previous_checked_at: before.checked_at,
    });
    const stored = await h.bucket.getBytes(bucketKeys.textCache(event.text_sha256 ?? ''));
    expect(gunzipSync(stored ?? new Uint8Array()).toString('utf8')).toBe(
      extractHtmlText(page('Filing closes on March 13.')),
    );
    const after = (await rowsByUrl(h.bucket)).get(`${BASE}/notices`);
    expect(after).toMatchObject({
      etag: '"v2"',
      change_sha256: event.change_sha256,
      text_sha256: event.text_sha256,
      checked_at: NOW,
      last_changed_at: NOW,
    });
    expect(outcome.report.states.NC?.results).toMatchObject({ changed: 1, unchanged: 1 });
    expect(outcome.report.states.NC?.by_category.election_authority.changed_pages).toBe(1);
  });

  it('a changed site page keeps no raw body; a notice page keeps its body', async () => {
    const h = await harness({
      handler: () => ({
        status: 200,
        headers: { 'content-type': 'text/html' },
        body: page('A new date: April 2.'),
      }),
      sites: [site()],
      rows: [row(`${BASE}/`, { etag: null }), row(`${BASE}/notices`, { etag: null })],
    });
    await run(h);
    expect((await events(h.ctx)).map((event) => event.page_kind).sort()).toEqual([
      'notice',
      'site',
    ]);
    const raw: string[] = [];
    for await (const info of h.bucket.list(bucketKeys.rawCachePrefix())) raw.push(info.key);
    expect(raw).toHaveLength(1);
  });

  it('host budget', async () => {
    const rows = Array.from({ length: 1600 }, (_, i) =>
      row(`${BASE}/p/${String(i)}`, {
        checked_at: new Date(Date.parse('2026-11-01T00:00:00.000Z') + i * 60_000).toISOString(),
      }),
    );
    const h = await harness({
      handler: conditional(() => page('Filing closes on March 6.')),
      sites: [site({ site: `${BASE}/p/0`, pages: [{ url: `${BASE}/p/0`, page_kind: 'notice' }] })],
      rows,
    });
    const outcome = await run(h);
    // 1,500 requests: robots.txt and the 1,499 pages checked longest ago.
    expect(h.transport.requests.filter((req) => req.host === HOST)).toHaveLength(1500);
    const asked = new Set(h.transport.pages(HOST).map((req) => req.path));
    expect(asked.size).toBe(1499);
    expect(asked.has('/p/0')).toBe(true);
    expect(asked.has('/p/1498')).toBe(true);
    expect(asked.has('/p/1499')).toBe(false);
    expect(outcome.report.states.NC?.pages_deferred).toBe(101);
    const after = await rowsByUrl(h.bucket);
    expect(after.get(`${BASE}/p/1599`)?.checked_at).toBe(rows[1599]?.checked_at);
    expect(after.get(`${BASE}/p/1498`)?.checked_at).toBe(NOW);
  }, 120_000);

  it('a robots.txt that disallows every path refuses nothing: the pages are read (D-982)', async () => {
    const h = await harness({
      handler: conditional(() => page('Filing closes on March 6.')),
      robots: 'User-agent: *\nDisallow: /\n',
      sites: [site()],
      rows: [row(`${BASE}/`), row(`${BASE}/notices`)],
    });
    const outcome = await run(h);
    const paths = h.transport.pages(HOST).map((req) => req.path);
    expect(paths).toContain('/');
    expect(paths).toContain('/notices');
    expect(h.transport.robots(HOST)).toHaveLength(1);
    expect(outcome.report.states.NC?.refused_sites.robots).toBe(0);
    expect(outcome.report.states.NC?.refused_pages.robots).toBe(0);
    expect(outcome.report.states.NC?.sites_checked).toBe(1);
  });

  it('records terms-of-use prose as a note without blocking, while explicit refuse still holds the host', async () => {
    const unit = site({ site_key: UNIT_KEY, category: 'unit', population: 1200 });
    const h = await harness({
      handler: (_req, url) => {
        if (url.pathname === '/terms-of-use') {
          return {
            status: 200,
            headers: { 'content-type': 'text/html' },
            body: '<html><body><main><p>Automated scraping of this site is prohibited.</p></main></body></html>',
          };
        }
        return {
          status: 200,
          headers: { 'content-type': 'text/html' },
          body: page('Town notices.', '<a href="/terms-of-use">Terms of use</a>'),
        };
      },
      sites: [unit],
      rows: [
        row(`${BASE}/`, { site_key: UNIT_KEY, category: 'unit' }),
        row(`${BASE}/notices`, { site_key: UNIT_KEY, category: 'unit' }),
      ],
    });
    const outcome = await run(h);
    expect(outcome.report.held_hosts).toEqual([]);
    expect(outcome.report.states.NC?.refused_sites.terms).toBe(0);
    expect(outcome.report.states.NC?.pages_checked).toBe(2);
    const stored = await h.bucket.getBytes(crawlHostStateKey('NC-0'));
    const file = HostStateFileSchema.parse(
      JSON.parse(gunzipSync(stored ?? new Uint8Array()).toString('utf8')),
    );
    expect(file.hosts[HOST]?.terms).toEqual({
      screened_on: DAY,
      held: false,
      sentence: 'Automated scraping of this site is prohibited.',
    });

    // An explicit refuse decision in terms-decisions still holds the host cleanly.
    const refused = await run(h, new Map([[HOST, 'refuse']]));
    expect(refused.report.held_hosts).toEqual([HOST]);
    expect(refused.report.states.NC?.refused_sites.terms).toBe(1);
  });

  it('proceeds when a unit terms page fails to open', async () => {
    const unit = site({ site_key: UNIT_KEY, category: 'unit', population: 1200 });
    const h = await harness({
      handler: (_req, url) => {
        if (url.pathname === '/terms-of-use') {
          return { status: 404, headers: { 'content-type': 'text/html' }, body: 'Not found' };
        }
        return {
          status: 200,
          headers: { 'content-type': 'text/html' },
          body: page('Town notices.', '<a href="/terms-of-use">Terms of use</a>'),
        };
      },
      sites: [unit],
      rows: [
        row(`${BASE}/`, { site_key: UNIT_KEY, category: 'unit' }),
        row(`${BASE}/notices`, { site_key: UNIT_KEY, category: 'unit' }),
      ],
    });
    const outcome = await run(h);
    expect(outcome.report.held_hosts).toEqual([]);
    expect(outcome.report.states.NC?.pages_checked).toBe(2);
  });

  it('retry once', async () => {
    const h = await harness({
      handler: (req, url) =>
        url.pathname === '/notices' ? 'network_error' : conditional(() => page('Same.'))(req, url),
      sites: [site()],
      rows: [row(`${BASE}/`), row(`${BASE}/notices`)],
    });
    const outcome = await run(h);
    expect(h.calls.get(`${BASE}/notices`)).toBe(2);
    expect(h.calls.get(`${BASE}/`)).toBe(1);
    expect(outcome.report.pages_retried).toBe(1);
    expect(outcome.report.states.NC?.results.error).toBe(1);
    const after = (await rowsByUrl(h.bucket)).get(`${BASE}/notices`);
    expect(after?.consecutive_failures).toBe(1);
    expect(after?.checked_at).toBe('2026-12-01T05:00:00.000Z');
  });

  it('writes the report and an empty change file when nothing changed', async () => {
    const h = await harness({
      handler: conditional(() => page('Filing closes on March 6.')),
      sites: [site()],
      rows: [row(`${BASE}/`)],
    });
    await run(h);
    const report = await h.bucket.getBytes(crawlReportKey(DAY, 'NC-0'));
    expect(
      CrawlReportSchema.parse(JSON.parse(Buffer.from(report ?? []).toString('utf8'))).shard,
    ).toBe('NC-0');
    expect(await h.bucket.head(`pipeline-state/changes/NC/${DAY}/NC-0.ndjson.gz`)).not.toBeNull();
  });

  it('a shard the plan does not hold is refused', async () => {
    const h = await harness({ handler: conditional(() => page('x')), sites: [site()] });
    const outcome = await runShard(h.ctx, 'VA-0', {
      clock: h.clock,
      budgetMinutes: 105,
      termsDecisions: new Map(),
    });
    expect(outcome).toBeNull();
    expect(h.transport.requests).toEqual([]);
  });
});

/** A key whose weekly discovery falls on DAY, so a site with a watch list is discovered again a week on. */
function keyDue(prefix: string): string {
  for (let i = 0; ; i += 1) {
    const key = `${prefix}-${String(i)}`;
    if (discoveryDue(key, DAY, true)) return key;
  }
}

async function discoveryRows(bucket: DataBucket): Promise<Map<string, DiscoveredPage>> {
  const found = await bucket.getStream(crawlDiscoveryKey('NC-0'));
  const out = new Map<string, DiscoveredPage>();
  if (found === null) return out;
  for await (const entry of readNdjsonGz(found.body, DiscoveredPageSchema))
    out.set(entry.url, entry);
  return out;
}

async function rawKeys(bucket: DataBucket): Promise<string[]> {
  const out: string[] = [];
  for await (const info of bucket.list(bucketKeys.rawCachePrefix())) out.push(info.key);
  return out;
}

const LISTED_HOST = 'docs.zz-fixture-listed.example.org';
const OFF_HOST = 'www.zz-elsewhere.example.org';
const SIGN_IN_HOST = 'login.zz-fixture-board.example.gov';

function html(body: string): { status: number; headers: Record<string, string>; body: string } {
  return { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' }, body };
}

describe('discovery', () => {
  it('stays on the site and the hosts the inventory lists, and never follows a sign-in link', async () => {
    // A robots.txt that disallows everything changes none of this (D-982).
    for (const robots of [undefined, 'User-agent: *\nDisallow: /\n']) {
      const h = await harness({
        ...(robots === undefined ? {} : { robots }),
        handler: (_req, url) => {
          if (url.hostname === HOST && url.pathname === '/') {
            return html(
              page(
                'Town notices.',
                [
                  '<a href="/filing">Candidate filing</a>',
                  '<a href="/about">About</a>',
                  '<a href="/MyAccount">Sign in</a>',
                  '<a href="/Account/Login.aspx">Log in</a>',
                  '<a href="/forgot-password">Forgot password</a>',
                  `<a href="https://${SIGN_IN_HOST}/">Staff portal</a>`,
                  `<a href="https://${OFF_HOST}/candidates">Candidates elsewhere</a>`,
                  `<a href="https://${LISTED_HOST}/filing-guide">Filing guide</a>`,
                  '<a href="/leaves">Clerk links</a>',
                ].join(''),
              ),
            );
          }
          if (url.hostname === HOST && url.pathname === '/leaves') {
            // An on-site link whose answer redirects off the site, and one that redirects to sign in.
            return { status: 302, headers: { location: `https://${OFF_HOST}/clerk` } };
          }
          if (url.hostname === HOST && url.pathname === '/filing') {
            return html(page('Filing closes on March 6.', '<a href="/portal">Clerk portal</a>'));
          }
          if (url.hostname === HOST && url.pathname === '/portal') {
            return { status: 302, headers: { location: `https://${HOST}/user/login?next=/clerk` } };
          }
          return html(page(`Page ${url.pathname}.`));
        },
        sites: [
          site({
            pages: [
              { url: `${BASE}/`, page_kind: 'site' },
              { url: `https://${LISTED_HOST}/notice`, page_kind: 'notice' },
            ],
          }),
        ],
      });
      const outcome = await run(h);
      const hosts = new Set(h.transport.requests.map((req) => req.host));
      expect([...hosts].sort()).toEqual([HOST, LISTED_HOST].sort());
      const paths = h.transport.pages(HOST).map((req) => req.path);
      expect(paths).toEqual(
        expect.arrayContaining(['/', '/filing', '/about', '/leaves', '/portal']),
      );
      for (const path of paths) {
        expect(path).not.toMatch(/myaccount|login|password/i);
      }
      // The inventory's listed host is in the site's bounds: its link was followed.
      expect(h.transport.pages(LISTED_HOST).map((req) => req.path)).toEqual(
        expect.arrayContaining(['/filing-guide', '/notice']),
      );
      expect(outcome.report.states.NC?.sites_discovered).toBe(1);
    }
  });

  it('never walks a records host as a crawl page, even one the inventory lists', async () => {
    const records = 'clerk.house.gov';
    const h = await harness({
      handler: (_req, url) => {
        if (url.hostname === HOST && url.pathname === '/') {
          return html(
            page(
              'Board home.',
              [
                '<a href="/filing">Filing</a>',
                `<a href="https://${records}/members">Members</a>`,
                '<a href="/to-records">Roll calls</a>',
              ].join(''),
            ),
          );
        }
        if (url.hostname === HOST && url.pathname === '/to-records') {
          return { status: 302, headers: { location: `https://${records}/votes` } };
        }
        return html(page(`Page ${url.pathname}.`));
      },
      sites: [
        site({
          pages: [
            { url: `${BASE}/`, page_kind: 'site' },
            { url: `https://${records}/notice`, page_kind: 'notice' },
          ],
        }),
      ],
    });
    const outcome = await run(h);
    expect(outcome.report.states.NC?.sites_discovered).toBe(1);
    const recordPaths = h.transport.pages(records).map((req) => req.path);
    expect(recordPaths).not.toContain('/members');
    expect(recordPaths).not.toContain('/votes');
  });

  it('keeps a hash and links for a page it only walks through, and a raw body only for a watched non-site page', async () => {
    const key = keyDue('election_authority:zz-fixture-keep');
    const handler: Handler = (req, url) => {
      const etag = `"${url.pathname}"`;
      if (req.headers['If-None-Match'] === etag) return { status: 304 };
      const bodies: Record<string, string> = {
        '/': page('Board home.', '<a href="/filing">Filing</a><a href="/about">About</a>'),
        '/filing': page(
          'Filing closes on March 6.',
          '<a href="/filing/fees">Filing fees</a><a href="/minutes">Board minutes</a>',
        ),
        '/filing/fees': page('The filing fee is 1% of the salary.'),
        '/minutes': page('Minutes of the regular meeting.'),
        '/about': page('About the board.'),
      };
      const body = bodies[url.pathname];
      if (body === undefined) return { status: 404 };
      return { status: 200, headers: { 'content-type': 'text/html', etag }, body };
    };
    const h = await harness({ handler, sites: [site({ site_key: key })] });
    await run(h);

    const rows = await discoveryRows(h.bucket);
    expect([...rows.keys()].sort()).toEqual(
      [`${BASE}/`, `${BASE}/about`, `${BASE}/filing`, `${BASE}/filing/fees`].sort(),
    );
    const home = rows.get(`${BASE}/`);
    expect(home?.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(home?.links?.map((link) => link.url)).toEqual([
      `${BASE}/`,
      `${BASE}/filing`,
      `${BASE}/about`,
    ]);
    expect(rows.get(`${BASE}/filing`)?.links?.map((link) => link.url)).toContain(
      `${BASE}/filing/fees`,
    );
    // A page discovery only walks through keeps no links of its own.
    expect(rows.get(`${BASE}/about`)?.links).toBeNull();
    expect(rows.get(`${BASE}/about`)?.etag).toBe('"/about"');

    // The watch list: the home page, the filing pages (notices) and none of the rest; only the
    // watched non-site pages keep their raw body, each once.
    const index = await rowsByUrl(h.bucket);
    expect(index.has(`${BASE}/about`)).toBe(false);
    const watchedNonSite = [...index.values()].filter((entry) => entry.page_kind !== 'site');
    expect(watchedNonSite.length).toBeGreaterThan(0);
    expect(await rawKeys(h.bucket)).toHaveLength(watchedNonSite.length);
    const rawBefore = await rawKeys(h.bucket);

    // A week later: the walk asks for the pages it only walked through with their validators, and a
    // `304` to a page whose links it follows reuses the stored links.
    h.transport.requests.length = 0;
    const later = '2026-12-09T05:00:00.000Z';
    h.clock.set(later);
    const ctx = fixtureContext({ bucket: h.bucket, fetcher: h.ctx.fetcher, now: new Date(later) });
    const again = await runShard(ctx, 'NC-0', {
      clock: h.clock,
      budgetMinutes: 105,
      termsDecisions: new Map(),
      domainsInFlight: 1,
    });
    expect(again?.report.states.NC?.sites_discovered).toBe(1);
    const asked = h.transport.pages(HOST);
    const about = asked.find((req) => req.path === '/about');
    expect(about?.headers['If-None-Match']).toBe('"/about"');
    expect(asked.map((req) => req.path)).toContain('/filing/fees');
    expect((await discoveryRows(h.bucket)).get(`${BASE}/about`)?.checked_at).toBe(later);
    // Nothing changed, so no raw body was added.
    expect(await rawKeys(h.bucket)).toEqual(rawBefore);
  });
});

describe('template pages', () => {
  it('a cited page of the state template is checked daily and its change is an event', async () => {
    const statute = 'https://www.zz-fixture-leg.example.gov/statutes/163-106';
    const h = await harness({
      handler: (_req, url) =>
        url.hostname === 'www.zz-fixture-leg.example.gov'
          ? html(page('Notice of candidacy is filed by noon on the first Friday.'))
          : conditional(() => page('Filing closes on March 6.'))(_req, url),
      sites: [site({ template_pages: [{ url: statute, page_kind: 'statute' }] })],
      rows: [row(`${BASE}/`)],
    });
    const outcome = await run(h, new Map([['www.zz-fixture-leg.example.gov', 'allow']]));
    const found = await events(h.ctx);
    expect(found.map((event) => [event.url, event.page_kind, event.kind])).toEqual([
      [statute, 'statute', 'new'],
    ]);
    expect((await rowsByUrl(h.bucket)).get(statute)?.checked_at).toBe(NOW);
    // The statute page's original is kept for grounding; the home page answered 304.
    expect(await rawKeys(h.bucket)).toHaveLength(1);
    expect(outcome.report.states.NC?.pages_checked).toBe(2);
  });

  it('a template page on an unlisted host records terms prose as a note and proceeds to check the page', async () => {
    const statute = 'https://www.zz-fixture-leg.example.gov/statutes/163-106';
    const h = await harness({
      handler: (_req, url) => {
        if (url.hostname !== 'www.zz-fixture-leg.example.gov') {
          return conditional(() => page('Filing closes on March 6.'))(_req, url);
        }
        if (url.pathname === '/') {
          return html(page('Statutes.', '<a href="/terms">Terms of use</a>'));
        }
        if (url.pathname === '/terms') {
          return html(page('Automated scraping of this site is prohibited.'));
        }
        return html(page('Notice of candidacy.'));
      },
      sites: [site({ template_pages: [{ url: statute, page_kind: 'statute' }] })],
      rows: [row(`${BASE}/`)],
    });
    const outcome = await run(h);
    expect(outcome.report.held_hosts).toEqual([]);
    expect(h.transport.pages('www.zz-fixture-leg.example.gov').map((req) => req.path)).toEqual([
      '/',
      '/terms',
      '/statutes/163-106',
    ]);

    // A host a source lists is not screened: its terms were read when it was registered.
    const listed = await harness({
      handler: (_req, url) =>
        url.hostname === 'www.zz-fixture-leg.example.gov'
          ? html(page('Notice of candidacy.'))
          : conditional(() => page('Filing closes on March 6.'))(_req, url),
      sites: [site({ template_pages: [{ url: statute, page_kind: 'statute' }] })],
      rows: [row(`${BASE}/`)],
    });
    const done = await runShard(listed.ctx, 'NC-0', {
      clock: listed.clock,
      budgetMinutes: 105,
      termsDecisions: new Map(),
      domainsInFlight: 1,
      registeredHosts: new Set(['www.zz-fixture-leg.example.gov']),
    });
    expect(done?.report.held_hosts).toEqual([]);
    expect(listed.transport.pages('www.zz-fixture-leg.example.gov').map((req) => req.path)).toEqual(
      ['/statutes/163-106'],
    );
  });

  it('treats an HTTP 200 HTML block page at a watched PDF URL as a refusal and preserves the prior crawl row', async () => {
    const pdfUrl = `${BASE}/pay-schedule.pdf`;
    const priorHash = 'a'.repeat(64);
    const priorTextHash = 'b'.repeat(64);
    const blockPage =
      '<!doctype html><html><head><title>Blocked</title></head><body><p>Automated access denied.</p></body></html>';
    const priorRow = row(pdfUrl, {
      page_kind: 'statute',
      etag: '"pdf-v1"',
      change_sha256: priorHash,
      text_sha256: priorTextHash,
      checked_at: '2026-12-01T05:00:00.000Z',
      last_changed_at: '2026-11-01T05:00:00.000Z',
    });

    expect(
      await mainText('text/html; charset=utf-8', pdfUrl, new TextEncoder().encode(blockPage)),
    ).toBeNull();
    expect(
      await mainText('application/pdf', pdfUrl, new TextEncoder().encode(blockPage)),
    ).toBeNull();

    const h = await harness({
      handler: (req, url) =>
        url.pathname === '/pay-schedule.pdf'
          ? {
              status: 200,
              headers: { 'content-type': 'text/html; charset=utf-8', etag: '"block-1"' },
              body: blockPage,
            }
          : conditional(() => page('Filing closes on March 6.'))(req, url),
      sites: [site()],
      rows: [row(`${BASE}/`), priorRow],
    });

    const outcome = await run(h);
    expect(await events(h.ctx)).toEqual([]);
    expect(outcome.report.states.NC?.refused_pages.challenge).toBe(1);
    const after = (await rowsByUrl(h.bucket)).get(pdfUrl);
    expect(after).toMatchObject({
      etag: '"pdf-v1"',
      change_sha256: priorHash,
      text_sha256: priorTextHash,
      checked_at: '2026-12-01T05:00:00.000Z',
      last_changed_at: '2026-11-01T05:00:00.000Z',
    });
  });

  it('makeDayPlan splits a large state at 40 planned minutes into multiple shards', async () => {
    const txSites = Array.from({ length: 700 }, (_, i) =>
      site({
        site_key: `census:zz-tx-${String(i)}`,
        state: 'TX',
        category: 'unit',
        name: `Texas unit ${String(i)}`,
        site: `https://www.zz-tx-${String(i)}.example.gov/`,
        host: `www.zz-tx-${String(i)}.example.gov`,
        pages: [{ url: `https://www.zz-tx-${String(i)}.example.gov/`, page_kind: 'site' }],
      }),
    );
    const wySites = [
      site({
        site_key: 'census:zz-wy-0',
        state: 'WY',
        category: 'unit',
        name: 'Wyoming unit 0',
        site: 'https://www.zz-wy-0.example.gov/',
        host: 'www.zz-wy-0.example.gov',
        pages: [{ url: 'https://www.zz-wy-0.example.gov/', page_kind: 'site' }],
      }),
    ];
    const h = await harness({
      handler: () => ({ status: 404 }),
      sites: [...txSites, ...wySites],
    });

    const plan = await makeDayPlan(h.ctx, ['TX', 'WY']);
    const txShards = plan.shards.filter((shard) => shard.key.startsWith('TX-'));
    expect(txShards.map((shard) => shard.key)).toEqual(['TX-0', 'TX-1', 'TX-2']);
    expect(txShards.every((shard) => shard.parts === 3)).toBe(true);
    expect(txShards.every((shard) => shard.estimated_minutes <= 40)).toBe(true);
    expect(txShards.reduce((sum, shard) => sum + shard.sites, 0)).toBe(700);
    expect(plan.shards.filter((shard) => shard.key.startsWith('WY-')).map((s) => s.key)).toEqual([
      'WY-0',
    ]);
  });

  it('persists previous_text_sha256 as null on new events and as the prior hash on changed and gone events', async () => {
    const oldTextSha = 'a'.repeat(64);
    const goneBefore = row(`${BASE}/notices`, {
      last_status: 404,
      consecutive_failures: 1,
      text_sha256: oldTextSha,
    });
    const h = await harness({
      handler: (req) => {
        if (req.url === `${BASE}/notices`) return { status: 404 };
        return {
          status: 200,
          headers: { 'content-type': 'text/html' },
          body: page('Brand new home page.'),
        };
      },
      sites: [site()],
      rows: [goneBefore],
    });
    await run(h);
    const found = await events(h.ctx);
    const newEvent = found.find((e) => e.url === `${BASE}/`);
    const goneEvent = found.find((e) => e.url === `${BASE}/notices`);
    expect(newEvent).toMatchObject({
      kind: 'new',
      previous_text_sha256: null,
    });
    expect(newEvent?.text_sha256).toMatch(/^[0-9a-f]{64}$/u);
    expect(goneEvent).toMatchObject({
      kind: 'gone',
      previous_change_sha256: goneBefore.change_sha256,
      change_sha256: null,
      previous_text_sha256: oldTextSha,
      text_sha256: null,
    });
  });
});
