import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DataBucket } from '../lib/bucket.ts';
import { TestClock, makeFetcher, removeStateDirs } from '../lib/fetch/test-fakes.ts';
import { encodeNdjsonGz } from '../lib/ndjson.ts';
import { fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { getTestBucket, resetStorage, testRunId } from '../testing/setup.ts';
import { readChangeEvents } from './change-events.ts';
import type { ChangeEvent } from './change-events.ts';
import { readDayPlan, readStateIndex, runShard } from './daily.ts';
import { crawlSitesKey } from './inventory.ts';
import type { CrawlSite } from './inventory.ts';
import { discoveryDue } from './watch.ts';

const DAY1 = '2026-12-02T05:00:00.000Z';
const DAY2 = '2026-12-03T05:00:00.000Z';
const HOST = 'www.zz-two-day-board.example.gov';
const BASE = `https://${HOST}`;

/** A key whose weekly discovery is not on day 2: day 1 discovers (no watch list), day 2 checks. */
function keyNotDueOnDay2(): string {
  for (let i = 0; ; i += 1) {
    const key = `election_authority:zz-two-day-${String(i)}`;
    if (!discoveryDue(key, '2026-12-03', true)) return key;
  }
}
const SITE_KEY = keyNotDueOnDay2();

const NAV = `<nav><a href="/">Home</a> <a href="/candidate-filing">Candidate filing</a>
<a href="/clerk">Town clerk</a> <a href="/minutes">Board minutes</a>
<a href="/agendas">Meeting agendas</a> <a href="/about">About us</a></nav>`;

const MAIN: Readonly<Record<string, string>> = {
  '/': 'Welcome to the fixture board of elections.',
  '/candidate-filing': 'Candidate filing opens on February 9 and closes on February 27.',
  '/clerk': 'The town clerk keeps the filing records.',
  '/minutes': 'Minutes of the meeting of November 18.',
  '/agendas': 'Agenda for the meeting of December 16.',
  '/about': 'About the board.',
};

/** Each page with the shared navigation and a footer that prints the day it was served. */
function body(path: string, servedOn: string, changed: boolean): string {
  const main =
    changed && path === '/candidate-filing'
      ? 'Candidate filing opens on February 9 and closes on March 6.'
      : (MAIN[path] ?? 'Not found.');
  return `<!doctype html><html><head><title>Fixture board ${path}</title></head><body>${NAV}
<main><h1>Fixture board</h1><p>${main}</p></main>
<footer><p>Page served on ${servedOn}.</p></footer></body></html>`;
}

async function runDay(bucket: DataBucket, now: string, servedOn: string, changed: boolean) {
  const clock = new TestClock(now);
  const { fetcher, transport } = await makeFetcher({
    clock,
    bucket,
    handler: (_req, url) =>
      url.pathname === '/robots.txt'
        ? {
            status: 200,
            headers: { 'content-type': 'text/plain' },
            body: 'User-agent: *\nAllow: /\n',
          }
        : {
            status: 200,
            headers: { 'content-type': 'text/html; charset=utf-8' },
            body: body(url.pathname, servedOn, changed),
          },
  });
  const ctx = fixtureContext({ bucket, fetcher, now: new Date(now), runId: testRunId() });
  const outcome = await runShard(ctx, 'NC-0', {
    clock,
    budgetMinutes: 105,
    termsDecisions: new Map(),
  });
  if (outcome === null) throw new Error('no shard NC-0');
  return { ctx, outcome, transport };
}

async function eventsOf(
  ctx: Parameters<typeof readChangeEvents>[0],
  since: string,
): Promise<ChangeEvent[]> {
  const out: ChangeEvent[] = [];
  for await (const event of readChangeEvents(ctx, 'NC', since)) out.push(event);
  return out;
}

beforeEach(async () => {
  await resetStorage();
});

afterEach(async () => {
  await removeStateDirs();
});

describe('the daily crawl in the store', () => {
  it('a two-day run', async () => {
    const { bucket } = await getTestBucket('data');
    const site: CrawlSite = {
      site_key: SITE_KEY,
      state: 'NC',
      category: 'election_authority',
      name: 'Fixture board of elections',
      site: `${BASE}/`,
      host: HOST,
      pages: [{ url: `${BASE}/`, page_kind: 'site' }],
      listed_by: { source: 'fixture-list', page: 'https://www.zz-fixture-list.example.gov/' },
      population: null,
      also: [],
    };
    await bucket.putBytes(crawlSitesKey('NC'), encodeNdjsonGz([site]), 'application/gzip');

    // Day 1: the site has no watch list, so it is discovered and every watched page is new.
    const day1 = await runDay(bucket, DAY1, 'December 2, 2026', false);
    const rows1 = await readStateIndex(bucket, 'NC');
    expect(rows1.map((row) => row.url).sort()).toEqual(
      ['/', '/agendas', '/candidate-filing', '/clerk', '/minutes'].map((path) => `${BASE}${path}`),
    );
    const first = await eventsOf(day1.ctx, '2026-12-02');
    expect(first).toHaveLength(rows1.length);
    expect(first.every((event) => event.kind === 'new')).toBe(true);
    expect(day1.outcome.report.states.NC?.sites_discovered).toBe(1);
    // Discovery fetched each page once; the watched pages were not fetched again.
    const paths = day1.transport.pages(HOST).map((req) => req.path);
    expect(paths.length).toBe(new Set(paths).size);
    expect(await readDayPlan(bucket, '2026-12-02')).toBeNull();

    // Day 2: every footer prints a new date; only the filing page's main text changed.
    const day2 = await runDay(bucket, DAY2, 'December 3, 2026', true);
    const second = await eventsOf(day2.ctx, '2026-12-03');
    expect(second).toHaveLength(1);
    expect(second[0]).toMatchObject({
      url: `${BASE}/candidate-filing`,
      kind: 'changed',
      page_kind: 'notice',
      previous_checked_at: DAY1,
    });
    expect(day2.outcome.report.states.NC?.results).toMatchObject({ changed: 1, unchanged: 4 });
    expect(day2.outcome.report.states.NC?.sites_discovered).toBe(0);
    expect((await eventsOf(day2.ctx, '2026-12-02')).map((event) => event.kind)).toEqual([
      ...first.map(() => 'new'),
      'changed',
    ]);
    const rows2 = await readStateIndex(bucket, 'NC');
    expect(rows2.every((row) => row.checked_at === DAY2)).toBe(true);
  });
});
