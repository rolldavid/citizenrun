import { afterEach, describe, expect, it } from 'vitest';
import { TestClock, makeFetcher, removeStateDirs } from '../lib/fetch/test-fakes.ts';
import { encodeNdjsonGz } from '../lib/ndjson.ts';
import { fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import type { CrawlPage } from './change.ts';
import { runShard } from './daily.ts';
import { crawlSitesKey } from './inventory.ts';
import type { CrawlSite } from './inventory.ts';
import {
  CrawlReportSchema,
  crawlReportKey,
  emptyStateReport,
  siteRefusalOf,
  siteUnreachable,
} from './report.ts';
import { discoveryDue } from './watch.ts';

const NOW = '2026-12-02T05:00:00.000Z';
const DAY = '2026-12-02';
const LISTED = { source: 'fixture-list', page: 'https://www.zz-fixture-list.example.gov/' };

function keyNotDue(prefix: string): string {
  for (let i = 0; ; i += 1) {
    const key = `${prefix}-${String(i)}`;
    if (!discoveryDue(key, DAY, true)) return key;
  }
}

function site(key: string, host: string, category: CrawlSite['category']): CrawlSite {
  return {
    site_key: key,
    state: 'NC',
    category,
    name: 'Fixture site',
    site: `https://${host}/`,
    host,
    pages: [{ url: `https://${host}/`, page_kind: 'site' }],
    listed_by: LISTED,
    population: 100,
    also: [],
  };
}

function row(url: string, entry: CrawlSite, overrides: Partial<CrawlPage> = {}): CrawlPage {
  return {
    url,
    host: new URL(url).hostname,
    site_key: entry.site_key,
    state: 'NC',
    category: entry.category,
    page_kind: 'notice',
    etag: null,
    last_modified: null,
    change_sha256: null,
    text_sha256: null,
    checked_at: null,
    last_changed_at: null,
    consecutive_failures: 0,
    last_status: null,
    ...overrides,
  };
}

afterEach(async () => {
  await removeStateDirs();
});

describe('the crawl report', () => {
  it('counts only', async () => {
    const heldHost = 'www.zz-held-town.example.gov';
    const openHost = 'www.zz-open-board.example.gov';
    const held = site(keyNotDue('census:zz-held'), heldHost, 'unit');
    const open = site(keyNotDue('election_authority:zz-open'), openHost, 'election_authority');
    const clock = new TestClock(NOW);
    const { fetcher, bucket } = await makeFetcher({
      clock,
      handler: (_req, url) => {
        if (url.pathname === '/robots.txt') {
          return {
            status: 200,
            headers: { 'content-type': 'text/plain' },
            body: 'User-agent: *\nAllow: /\n',
          };
        }
        if (url.pathname === '/legal/terms') {
          return {
            status: 200,
            headers: { 'content-type': 'text/html' },
            body: '<html><body><p>You must not use a robot to copy this site.</p></body></html>',
          };
        }
        return {
          status: 200,
          headers: { 'content-type': 'text/html' },
          body: '<html><body><main><p>Candidate filing for the zz-secret-path seat.</p><a href="/legal/terms">Terms</a></main></body></html>',
        };
      },
    });
    await bucket.putBytes(crawlSitesKey('NC'), encodeNdjsonGz([held, open]), 'application/gzip');
    await bucket.putBytes(
      'pipeline-state/crawl/index/NC-0.ndjson.gz',
      encodeNdjsonGz([
        row(`https://${heldHost}/`, held, { page_kind: 'site' }),
        row(`https://${openHost}/`, open, { page_kind: 'site' }),
        row(`https://${openHost}/zz-secret-path/filing?id=zz-query-value`, open),
      ]),
      'application/gzip',
    );
    const ctx = fixtureContext({ bucket, fetcher, now: new Date(NOW) });
    const outcome = await runShard(ctx, 'NC-0', {
      clock,
      budgetMinutes: 105,
      termsDecisions: new Map([[heldHost, 'refuse']]),
    });
    expect(outcome?.report.held_hosts).toEqual([heldHost]);
    const text = Buffer.from((await bucket.getBytes(crawlReportKey(DAY, 'NC-0'))) ?? []).toString(
      'utf8',
    );
    const report = CrawlReportSchema.parse(JSON.parse(text));
    expect(report.held_hosts).toEqual([heldHost]);
    expect(report.states.NC?.pages_checked).toBe(2);
    expect(report.states.NC?.refused_sites.terms).toBe(1);
    // No path, query, page text or other host: the held host appears only in its list.
    for (const leak of [
      'zz-secret-path',
      'zz-query-value',
      '/legal/terms',
      'Candidate',
      openHost,
      'https://',
    ]) {
      expect(text).not.toContain(leak);
    }
    expect(text.split(heldHost)).toHaveLength(2);
  });

  it('refuses a held entry that is not a host name', () => {
    const base = {
      day: DAY,
      shard: 'NC-0',
      started_at: NOW,
      finished_at: NOW,
      elapsed_minutes: 0,
      budget_minutes: 105,
      requests: 0,
      pages_retried: 0,
      hosts: 0,
      states: { NC: emptyStateReport() },
    };
    expect(
      CrawlReportSchema.safeParse({ ...base, held_hosts: ['www.zz.example.gov'] }).success,
    ).toBe(true);
    expect(
      CrawlReportSchema.safeParse({ ...base, held_hosts: ['https://www.zz.example.gov/terms'] })
        .success,
    ).toBe(false);
  });

  it('maps page refusals to site refusals', () => {
    expect(siteRefusalOf('robots')).toBe('robots');
    expect(siteRefusalOf('challenge')).toBe('blocked');
    expect(siteRefusalOf('blocked_host')).toBe('blocked');
    expect(siteRefusalOf('terms')).toBe('terms');
    expect(siteRefusalOf('robots_unavailable')).toBe('robots_unavailable');
    expect(siteRefusalOf('daily_cap')).toBeNull();
  });

  it('a site is unreachable after seven days without an answer', () => {
    const entry = site('census:zz', 'www.zz.example.gov', 'unit');
    const failing = (checkedAt: string | null, failures: number) => [
      row('https://www.zz.example.gov/', entry, {
        checked_at: checkedAt,
        consecutive_failures: failures,
      }),
    ];
    expect(siteUnreachable(failing('2026-11-24T05:00:00.000Z', 3), DAY)).toBe(true);
    expect(siteUnreachable(failing('2026-11-26T05:00:00.000Z', 3), DAY)).toBe(false);
    expect(siteUnreachable(failing('2026-11-20T05:00:00.000Z', 0), DAY)).toBe(false);
    expect(siteUnreachable(failing(null, 6), DAY)).toBe(false);
    expect(siteUnreachable(failing(null, 7), DAY)).toBe(true);
  });
});
