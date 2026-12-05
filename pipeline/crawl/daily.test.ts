import { gunzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { extractHtmlText } from '../crawlers/text-html.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { TestClock, makeFetcher, removeStateDirs } from '../lib/fetch/test-fakes.ts';
import type { Handler } from '../lib/fetch/test-fakes.ts';
import type { Fetcher } from '../lib/fetch/types.ts';
import { encodeNdjsonGz } from '../lib/ndjson.ts';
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
  readStateIndex,
  runShard,
} from './daily.ts';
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

  it('robots refusal is reported', async () => {
    const h = await harness({
      handler: conditional(() => page('Filing closes on March 6.')),
      robots: 'User-agent: *\nDisallow: /\n',
      sites: [site()],
      rows: [row(`${BASE}/`), row(`${BASE}/notices`)],
    });
    const outcome = await run(h);
    expect(h.transport.pages(HOST)).toEqual([]);
    expect(outcome.report.states.NC?.refused_sites.robots).toBe(1);
    expect(outcome.report.states.NC?.refused_pages.robots).toBe(2);
    expect(outcome.report.states.NC?.sites_checked).toBe(0);
    expect(await events(h.ctx)).toEqual([]);
  });

  it('held terms host is skipped', async () => {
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
    expect(outcome.report.held_hosts).toEqual([HOST]);
    // The screen read the home page and the terms page; no watched page was requested.
    expect(h.transport.pages(HOST).map((req) => req.path)).toEqual(['/', '/terms-of-use']);
    expect(outcome.report.states.NC?.refused_sites.terms).toBe(1);
    expect((await rowsByUrl(h.bucket)).get(`${BASE}/notices`)?.checked_at).toBe(
      '2026-12-01T05:00:00.000Z',
    );
    const stored = await h.bucket.getBytes(crawlHostStateKey('NC-0'));
    const file = HostStateFileSchema.parse(
      JSON.parse(gunzipSync(stored ?? new Uint8Array()).toString('utf8')),
    );
    expect(file.hosts[HOST]?.terms).toEqual({
      screened_on: DAY,
      held: true,
      sentence: 'Automated scraping of this site is prohibited.',
    });

    // A recorded allow lets the host be crawled on a later run.
    const allowed = await run(h, new Map([[HOST, 'allow']]));
    expect(allowed.report.held_hosts).toEqual([]);
    expect(allowed.report.states.NC?.pages_checked).toBe(2);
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
