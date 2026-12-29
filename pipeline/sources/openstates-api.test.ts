import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Logger } from '@citizenrun/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import type { PipelineEnv } from '../env.ts';
import { makeFetcher, removeStateDirs, robotsAnswer } from '../lib/fetch/test-fakes.ts';
import type { Handler } from '../lib/fetch/test-fakes.ts';
import { repoRoot } from '../lib/paths.ts';
import { createRunContext } from '../lib/runner.ts';
import type { RunContext } from '../lib/runner.ts';
import { FIXTURE_ENV, quietLog } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { captureLogger } from '../testing/capture-log.ts';
import {
  OPENSTATES_ACCOUNT_DAILY_LIMIT,
  OPENSTATES_ACCOUNT_MINUTE_LIMIT,
  OPENSTATES_API_HOST,
  OPENSTATES_DAILY_BUDGET,
  OPENSTATES_DAILY_STATES_MAX,
  OPENSTATES_PARALLEL_STATES,
  OPENSTATES_RESERVED_REQUESTS,
  billsUrl,
  dailyStateBudget,
  openstatesApiKey,
  readUpdatedBills,
  updatedSinceParam,
} from './openstates-api.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__', 'openstates-api');
const KEY = 'fixture-openstates-key-0123456789';
const NOW = new Date('2026-12-09T11:41:00.000Z');
const JURISDICTION = 'ocd-jurisdiction/country:us/state:zz/government';
const SINCE = '2026-12-08T09:41:00.000Z';
const JSON_HEADERS = { 'content-type': 'application/json' };

afterEach(async () => {
  await removeStateDirs();
});

function context(
  fetcher: RunContext['fetcher'],
  bucket: RunContext['bucket'],
  opts: { key?: string | null; log?: Logger } = {},
): RunContext {
  const env: PipelineEnv =
    opts.key === null
      ? FIXTURE_ENV
      : Object.assign({}, FIXTURE_ENV, { OPENSTATES_API_KEY: opts.key ?? KEY });
  return createRunContext({ env, now: NOW, bucket, fetcher, log: opts.log ?? quietLog() });
}

async function fixturePage(): Promise<string> {
  return readFile(join(FIXTURES, 'zz-bills.json'), 'utf8');
}

/** A made-up page of `/bills` holding one bill per page, `maxPage` pages long. */
function syntheticPage(page: number, maxPage: number): string {
  const n = String(page).padStart(3, '0');
  return JSON.stringify({
    results: [
      {
        id: `ocd-bill/00000000-0000-4000-8000-000000000${n}`,
        session: '2026',
        jurisdiction: { id: JURISDICTION, name: 'Fixture State', classification: 'state' },
        from_organization: {
          id: 'ocd-organization/00000000-0000-4000-8000-0000000000c1',
          name: 'Fixture House',
          classification: 'lower',
        },
        identifier: `HB ${String(page)}`,
        title: 'Fixture Act',
        classification: ['bill'],
        subject: [],
        extras: {},
        created_at: '2026-12-01T10:00:00+00:00',
        updated_at: `2026-12-08T10:00:${String(page).padStart(2, '0')}.000000+00:00`,
        openstates_url: 'https://fixture.example.test/zz/bills/2026/HB1/',
        votes: [],
        sponsorships: [],
        abstracts: [],
        versions: [],
        sources: [],
      },
    ],
    pagination: { per_page: 20, page, max_page: maxPage, total_items: maxPage },
  });
}

function pagesHandler(maxPage: number): Handler {
  return (_req, url) => {
    if (url.pathname === '/robots.txt') return robotsAnswer(url);
    const page = Number(url.searchParams.get('page'));
    return { status: 200, headers: JSON_HEADERS, body: syntheticPage(page, maxPage) };
  };
}

describe('billsUrl', () => {
  it('asks for every include, oldest change first, 20 a page, and never carries a key', () => {
    const url = new URL(billsUrl({ jurisdiction: JURISDICTION, session: '2026', since: SINCE }, 2));
    expect(url.origin).toBe(`https://${OPENSTATES_API_HOST}`);
    expect(url.pathname).toBe('/bills');
    expect(url.searchParams.get('jurisdiction')).toBe(JURISDICTION);
    expect(url.searchParams.get('session')).toBe('2026');
    expect(url.searchParams.get('updated_since')).toBe('2026-12-08T09:41:00+00:00');
    expect(url.searchParams.getAll('include')).toEqual([
      'votes',
      'actions',
      'sponsorships',
      'abstracts',
      'versions',
      'sources',
    ]);
    expect(url.searchParams.get('sort')).toBe('updated_asc');
    expect(url.searchParams.get('per_page')).toBe('20');
    expect(url.searchParams.get('page')).toBe('2');
    expect(url.search.toLowerCase()).not.toContain('key');
  });

  it('leaves updated_since out when there is no cursor', () => {
    const url = new URL(billsUrl({ jurisdiction: JURISDICTION, session: '2026', since: null }, 1));
    expect(url.searchParams.has('updated_since')).toBe(false);
  });

  it('writes the cursor as whole seconds with the offset, never later than it', () => {
    expect(updatedSinceParam('2026-12-08T19:04:05.999Z')).toBe('2026-12-08T19:04:05+00:00');
    expect(updatedSinceParam('2026-12-08T14:04:05.123456-05:00')).toBe('2026-12-08T19:04:05+00:00');
    expect(() => updatedSinceParam('yesterday')).toThrow(RangeError);
  });
});

describe('openstatesApiKey', () => {
  it('reads the key from the run env and treats an empty one as unset', () => {
    expect(openstatesApiKey(FIXTURE_ENV)).toBeNull();
    expect(openstatesApiKey({ OPENSTATES_API_KEY: '' })).toBeNull();
    expect(openstatesApiKey({ OPENSTATES_API_KEY: KEY })).toBe(KEY);
  });
});

describe('readUpdatedBills', () => {
  it('without the key returns no_key and sends no request at all', async () => {
    const { fetcher, transport, bucket } = await makeFetcher({ handler: pagesHandler(1) });
    const ctx = context(fetcher, bucket, { key: null });
    const read = await readUpdatedBills(ctx, {
      jurisdiction: JURISDICTION,
      session: '2026',
      since: SINCE,
    });
    expect(read).toEqual({ skipped: 'no_key' });
    expect(transport.requests).toEqual([]);
  });

  it('sends the key in the X-API-KEY header only, never in a URL or a log line', async () => {
    const body = await fixturePage();
    const { log, lines } = captureLogger();
    const { fetcher, transport, bucket } = await makeFetcher({
      log,
      handler: (_req, url) =>
        url.pathname === '/robots.txt'
          ? robotsAnswer(url)
          : { status: 200, headers: JSON_HEADERS, body },
    });
    const ctx = context(fetcher, bucket, { log });
    const read = await readUpdatedBills(ctx, {
      jurisdiction: JURISDICTION,
      session: '2026',
      since: SINCE,
    });
    if (read.skipped !== null) throw new Error('read skipped');
    expect(read.complete).toBe(true);
    expect(read.stop).toBeNull();
    expect(read.requests).toBe(1);
    expect(read.bills.map((bill) => bill.id)).toEqual([
      'ocd-bill/00000000-0000-4000-8000-00000000b001',
    ]);
    expect(read.bills[0]?.votes?.[0]?.id).toBe('ocd-vote/00000000-0000-4000-8000-00000000e001');
    expect(read.lastUpdatedAt).toBe('2026-12-08T19:04:05.123456+00:00');

    const pages = transport.pages(OPENSTATES_API_HOST);
    expect(pages.map((req) => req.url)).toEqual([
      billsUrl({ jurisdiction: JURISDICTION, session: '2026', since: SINCE }, 1),
    ]);
    for (const req of [...transport.requests]) {
      expect(req.url).not.toContain(KEY);
    }
    expect(pages[0]?.headers['X-API-KEY']).toBe(KEY);
    // robots.txt never carries the key.
    for (const req of transport.robots()) {
      expect(Object.values(req.headers)).not.toContain(KEY);
    }
    const logged = lines.map((line) => line.raw).join('\n');
    expect(logged).toContain('fetch.done');
    expect(logged).not.toContain(KEY);
    // The stored body is the API's answer alone, with no header in it.
    let stored = 0;
    for await (const info of bucket.list('cache/raw/')) {
      stored += 1;
      const bytes = await bucket.getBytes(info.key);
      expect(Buffer.from(bytes ?? new Uint8Array()).toString('utf8')).not.toContain(KEY);
    }
    expect(stored).toBeGreaterThan(0);
  });

  it('pages until the last page', async () => {
    const { fetcher, transport, bucket } = await makeFetcher({ handler: pagesHandler(3) });
    const ctx = context(fetcher, bucket);
    // A budget above the three pages, so the last page ends the read and not the budget.
    const read = await readUpdatedBills(ctx, {
      jurisdiction: JURISDICTION,
      session: '2026',
      since: SINCE,
      budget: 10,
    });
    if (read.skipped !== null) throw new Error('read skipped');
    expect(read.complete).toBe(true);
    expect(read.requests).toBe(3);
    expect(read.bills).toHaveLength(3);
    expect(
      transport.pages(OPENSTATES_API_HOST).map((req) => new URL(req.url).searchParams.get('page')),
    ).toEqual(['1', '2', '3']);
  });

  it('stops paging at the budget and reports where it stopped', async () => {
    const { fetcher, transport, bucket } = await makeFetcher({ handler: pagesHandler(50) });
    const ctx = context(fetcher, bucket);
    const read = await readUpdatedBills(ctx, {
      jurisdiction: JURISDICTION,
      session: '2026',
      since: SINCE,
      budget: 3,
    });
    if (read.skipped !== null) throw new Error('read skipped');
    expect(read.complete).toBe(false);
    expect(read.stop).toBe('budget');
    expect(read.requests).toBe(3);
    expect(transport.pages(OPENSTATES_API_HOST)).toHaveLength(3);
    expect(read.lastUpdatedAt).toBe('2026-12-08T10:00:03.000000+00:00');
  });

  it('keeps to the default budget when none is given', async () => {
    const { fetcher, transport, bucket } = await makeFetcher({
      handler: pagesHandler(OPENSTATES_DAILY_BUDGET + 5),
    });
    const ctx = context(fetcher, bucket);
    const read = await readUpdatedBills(ctx, {
      jurisdiction: JURISDICTION,
      session: '2026',
      since: SINCE,
    });
    if (read.skipped !== null) throw new Error('read skipped');
    expect(read.stop).toBe('budget');
    expect(transport.pages(OPENSTATES_API_HOST)).toHaveLength(OPENSTATES_DAILY_BUDGET);
  });

  it('a budget of nothing sends nothing', async () => {
    const { fetcher, transport, bucket } = await makeFetcher({ handler: pagesHandler(2) });
    const ctx = context(fetcher, bucket);
    const read = await readUpdatedBills(ctx, {
      jurisdiction: JURISDICTION,
      session: '2026',
      since: SINCE,
      budget: 0,
    });
    if (read.skipped !== null) throw new Error('read skipped');
    expect(read.stop).toBe('budget');
    expect(transport.requests).toEqual([]);
  });

  it('a 429 stops the read: no later page is asked for', async () => {
    const { fetcher, transport, bucket } = await makeFetcher({
      handler: (_req, url) => {
        if (url.pathname === '/robots.txt') return robotsAnswer(url);
        const page = Number(url.searchParams.get('page'));
        return page === 1
          ? { status: 200, headers: JSON_HEADERS, body: syntheticPage(1, 5) }
          : { status: 429, body: 'Too Many Requests' };
      },
    });
    const ctx = context(fetcher, bucket);
    const read = await readUpdatedBills(ctx, {
      jurisdiction: JURISDICTION,
      session: '2026',
      since: SINCE,
    });
    if (read.skipped !== null) throw new Error('read skipped');
    expect(read.stop).toBe('rate_limited');
    expect(read.status).toBe(429);
    expect(read.complete).toBe(false);
    expect(read.bills).toHaveLength(1);
    expect(read.requests).toBe(2);
    const asked = transport
      .pages(OPENSTATES_API_HOST)
      .map((req) => new URL(req.url).searchParams.get('page'));
    expect(asked).not.toContain('3');
    expect(new Set(asked)).toEqual(new Set(['1', '2']));
  });

  it('a page that is not the documented shape stops the read as invalid', async () => {
    const { fetcher, bucket } = await makeFetcher({
      handler: (_req, url) =>
        url.pathname === '/robots.txt'
          ? robotsAnswer(url)
          : { status: 200, headers: JSON_HEADERS, body: '{"results": "none"}' },
    });
    const ctx = context(fetcher, bucket);
    const read = await readUpdatedBills(ctx, {
      jurisdiction: JURISDICTION,
      session: '2026',
      since: SINCE,
    });
    if (read.skipped !== null) throw new Error('read skipped');
    expect(read.stop).toBe('invalid');
    expect(read.bills).toEqual([]);
  });

  it('any other failed answer stops the read as failed', async () => {
    const { fetcher, bucket } = await makeFetcher({
      handler: (_req, url) =>
        url.pathname === '/robots.txt' ? robotsAnswer(url) : { status: 400, body: '{}' },
    });
    const ctx = context(fetcher, bucket);
    const read = await readUpdatedBills(ctx, {
      jurisdiction: JURISDICTION,
      session: '2026',
      since: SINCE,
    });
    if (read.skipped !== null) throw new Error('read skipped');
    expect(read.stop).toBe('failed');
    expect(read.status).toBe(400);
  });
});

describe('the daily budget', () => {
  const DEFAULT_TIER = { daily: 250, minute: 10, reserved: 50, states: 51, parallel: 5 };

  it("is calibrated to the account's limits, on the default tier until another is recorded", () => {
    expect(OPENSTATES_ACCOUNT_DAILY_LIMIT).toBe(250);
    expect(OPENSTATES_ACCOUNT_MINUTE_LIMIT).toBe(10);
    expect(OPENSTATES_DAILY_BUDGET).toBe(
      dailyStateBudget({
        daily: OPENSTATES_ACCOUNT_DAILY_LIMIT,
        minute: OPENSTATES_ACCOUNT_MINUTE_LIMIT,
        reserved: OPENSTATES_RESERVED_REQUESTS,
        states: OPENSTATES_DAILY_STATES_MAX,
        parallel: OPENSTATES_PARALLEL_STATES,
      }),
    );
    expect(dailyStateBudget(DEFAULT_TIER)).toBe(2);
    expect(OPENSTATES_DAILY_BUDGET).toBeGreaterThan(0);
  });

  it('every state spending its whole budget stays under the day, less the reserve', () => {
    expect(
      OPENSTATES_DAILY_STATES_MAX * OPENSTATES_DAILY_BUDGET + OPENSTATES_RESERVED_REQUESTS,
    ).toBeLessThanOrEqual(OPENSTATES_ACCOUNT_DAILY_LIMIT);
    expect(OPENSTATES_RESERVED_REQUESTS).toBeGreaterThan(0);
  });

  it('the state jobs running at once, each spending its whole budget, stay under the minute', () => {
    expect(OPENSTATES_PARALLEL_STATES * OPENSTATES_DAILY_BUDGET).toBeLessThanOrEqual(
      OPENSTATES_ACCOUNT_MINUTE_LIMIT,
    );
  });

  it('takes the tighter of the two limits', () => {
    // The day binds: (1000 - 50) / 51 = 18, the minute 400 / 5 = 80.
    expect(dailyStateBudget({ ...DEFAULT_TIER, daily: 1000, minute: 400 })).toBe(18);
    // The minute binds: 40 / 5 = 8 against the day's 18.
    expect(dailyStateBudget({ ...DEFAULT_TIER, daily: 1000, minute: 40 })).toBe(8);
    // Fewer states share the day: (250 - 50) / 10 = 20, the minute still 2.
    expect(dailyStateBudget({ ...DEFAULT_TIER, states: 10 })).toBe(2);
    expect(dailyStateBudget({ ...DEFAULT_TIER, states: 10, minute: 1000 })).toBe(20);
  });

  it('never goes below zero, and nothing to share among sends nothing', () => {
    expect(dailyStateBudget({ ...DEFAULT_TIER, reserved: 300 })).toBe(0);
    expect(dailyStateBudget({ ...DEFAULT_TIER, daily: 40 })).toBe(0);
    expect(dailyStateBudget({ ...DEFAULT_TIER, minute: 4 })).toBe(0);
    expect(dailyStateBudget({ ...DEFAULT_TIER, states: 0 })).toBe(0);
    expect(dailyStateBudget({ ...DEFAULT_TIER, parallel: 0 })).toBe(0);
    expect(dailyStateBudget({ ...DEFAULT_TIER, daily: Number.NaN })).toBe(0);
    expect(dailyStateBudget({ ...DEFAULT_TIER, states: Number.POSITIVE_INFINITY })).toBe(0);
    // A negative reserve keeps nothing back and never adds to the day: 250 / 51 = 4.
    expect(dailyStateBudget({ ...DEFAULT_TIER, reserved: -500, minute: 1000 })).toBe(4);
  });

  it("assumes as many state jobs at once as the daily states matrix's max-parallel", () => {
    const flow = parse(
      readFileSync(join(repoRoot(), '.github', 'workflows', 'pipeline-records-daily.yml'), 'utf8'),
    ) as { jobs: Record<string, { strategy?: { 'max-parallel'?: unknown } }> }; // the workflow file's jobs map
    expect(flow.jobs['states']?.strategy?.['max-parallel']).toBe(OPENSTATES_PARALLEL_STATES);
  });

  it('a state read with no budget given sends no more than the calibrated budget', async () => {
    const { fetcher, transport, bucket } = await makeFetcher({ handler: pagesHandler(10) });
    const ctx = context(fetcher, bucket);
    const read = await readUpdatedBills(ctx, {
      jurisdiction: JURISDICTION,
      session: '2026',
      since: SINCE,
    });
    if (read.skipped !== null) throw new Error('read skipped');
    expect(read.stop).toBe('budget');
    expect(read.requests).toBe(OPENSTATES_DAILY_BUDGET);
    expect(read.bills).toHaveLength(OPENSTATES_DAILY_BUDGET);
    expect(transport.pages(OPENSTATES_API_HOST)).toHaveLength(OPENSTATES_DAILY_BUDGET);
  });
});
