import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { makeFetcher, removeStateDirs, robotsAnswer } from '../../lib/fetch/test-fakes.ts';
import { loadSources, sourceHostRules } from '../../lib/data-files.ts';
import { createRunContext } from '../../lib/runner.ts';
import {
  FIXTURE_ENV,
  fixtureContext,
  quietLog,
} from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import {
  affiliatedCommitteeNames,
  committeesUrl,
  filingsUrl,
  leadershipCommitteesUrl,
  leadershipSponsors,
  listF3xFilings,
} from './openfec.ts';

const DIR = join(import.meta.dirname, '__fixtures__');
const ENTITY_FIXTURES = join(import.meta.dirname, '..', '..', 'money', '__fixtures__', 'entities');
const KEY = 'fixture-openfec-key';
const NOW = new Date('2026-11-30T12:00:00.000Z');

afterEach(async () => {
  await removeStateDirs();
});

async function page(n: number): Promise<string> {
  return readFile(join(DIR, `zz-openfec-filings-page${String(n)}.json`), 'utf8');
}

describe('the OpenFEC filing list', () => {
  it('the key travels in X-Api-Key and never in the URL; two pages are read', async () => {
    const pages = [await page(1), await page(2)];
    const { log, lines } = captureLogger();
    const { fetcher, transport, bucket } = await makeFetcher({
      log,
      handler: (_req, url) => {
        if (url.pathname === '/robots.txt') return robotsAnswer(url);
        const n = Number(url.searchParams.get('page'));
        return {
          status: 200,
          headers: { 'content-type': 'application/json' },
          body: pages[n - 1] ?? '{}',
        };
      },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: NOW, log });
    const state = { rateLimited: false };
    const filings = await listF3xFilings(ctx, KEY, 'C00797670', 2026, state);
    expect(filings?.map((filing) => filing.fileNumber)).toEqual([2_032_495, 2_014_018, 2_009_101]);
    expect(filings?.[0]).toEqual({
      fileNumber: 2_032_495,
      formType: 'F3X',
      reportType: 'M10',
      coverageFrom: '2026-09-01',
      coverageThrough: '2026-09-30',
      amendmentIndicator: 'N',
      receiptDate: '2026-10-20',
    });
    const requests = transport.pages('api.open.fec.gov');
    expect(requests.map((req) => req.url)).toEqual([
      filingsUrl('C00797670', 2026, 1),
      filingsUrl('C00797670', 2026, 2),
    ]);
    for (const req of requests) {
      expect(req.url).not.toContain('api_key');
      expect(req.url).not.toContain(KEY);
      expect(req.headers['X-Api-Key']).toBe(KEY);
    }
    expect(state.rateLimited).toBe(false);
    expect(lines.map((line) => line.raw).join('\n')).not.toContain(KEY);
  });

  it('a 429 stops every later OpenFEC call in the run', async () => {
    const { fetcher, transport, bucket } = await makeFetcher({
      handler: (_req, url) =>
        url.pathname === '/robots.txt'
          ? robotsAnswer(url)
          : { status: 429, body: 'OVER_RATE_LIMIT' },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: NOW });
    const state = { rateLimited: false };
    expect(await listF3xFilings(ctx, KEY, 'C00797670', 2026, state)).toBeNull();
    expect(state.rateLimited).toBe(true);
    const sent = transport.pages('api.open.fec.gov').length;
    expect(sent).toBeGreaterThan(0);
    expect(await listF3xFilings(ctx, KEY, 'C00441949', 2026, state)).toBeNull();
    expect(transport.pages('api.open.fec.gov')).toHaveLength(sent);
  });

  it('a refusal by the crawl policy is a skipped lookup, not a rate limit', async () => {
    const { fetcher, transport, bucket } = await makeFetcher({
      handler: (_req, url) =>
        url.pathname === '/robots.txt' ? robotsAnswer(url) : { status: 200, body: '{}' },
    });
    // A host stopped for the run, as after a challenge.
    await fetcher.reportChallenge('api.open.fec.gov', 403, {
      url: 'https://api.open.fec.gov/v1/',
      class: 'api',
      state: null,
      purpose: 'cache',
    });
    const ctx = fixtureContext({ bucket, fetcher, now: NOW });
    const state = { rateLimited: false };
    expect(await listF3xFilings(ctx, KEY, 'C00797670', 2026, state)).toBeNull();
    expect(state.rateLimited).toBe(false);
    expect(transport.pages('api.open.fec.gov')).toEqual([]);
  });

  it('a robots.txt disallow does not skip the lookup (D-982)', async () => {
    const { fetcher, transport, bucket } = await makeFetcher({
      handler: (_req, url) =>
        url.pathname === '/robots.txt'
          ? {
              status: 200,
              headers: { 'content-type': 'text/plain' },
              body: 'User-agent: *\nDisallow: /v1/*\n',
            }
          : { status: 200, headers: { 'content-type': 'application/json' }, body: '{}' },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: NOW });
    const state = { rateLimited: false };
    await listF3xFilings(ctx, KEY, 'C00797670', 2026, state);
    expect(state.rateLimited).toBe(false);
    expect(transport.robots('api.open.fec.gov')).toHaveLength(1);
    expect(transport.pages('api.open.fec.gov').length).toBeGreaterThan(0);
  });

  it('with the register marking OpenFEC a keyed API, the keyed lookup reads past the robots disallow', async () => {
    const pages = [await page(1), await page(2)];
    const { log, lines } = captureLogger();
    const { fetcher, transport, bucket } = await makeFetcher({
      log,
      hostRules: sourceHostRules(await loadSources()),
      apiKeys: { FEC_API_KEY: KEY },
      handler: (_req, url) =>
        url.pathname === '/robots.txt'
          ? {
              status: 200,
              headers: { 'content-type': 'text/plain' },
              body: 'User-agent: *\nDisallow: /v1/*\n',
            }
          : {
              status: 200,
              headers: { 'content-type': 'application/json' },
              body: pages[Number(url.searchParams.get('page')) - 1] ?? '{}',
            },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: NOW, log });
    const state = { rateLimited: false };
    const filings = await listF3xFilings(ctx, KEY, 'C00797670', 2026, state);
    expect(filings).toHaveLength(3);
    expect(transport.robots('api.open.fec.gov')).toHaveLength(1);
    expect(transport.pages('api.open.fec.gov')).toHaveLength(2);
    const done = lines.filter((line) => line.parsed.event === 'fetch.done');
    expect(done.map((line) => line.parsed.robots)).toEqual(['disallowed_read', 'disallowed_read']);
    expect(lines.some((line) => line.parsed.event === 'openfec.skipped')).toBe(false);
    expect(lines.map((line) => line.raw).join('\n')).not.toContain(KEY);
  });
});

describe('affiliatedCommitteeNames', () => {
  const ids = (n: number) =>
    Array.from({ length: n }, (_, i) => `C99${String(i + 1).padStart(6, '0')}`);

  function keyedContext(
    fetcher: Parameters<typeof fixtureContext>[0]['fetcher'],
    bucket: Parameters<typeof fixtureContext>[0]['bucket'],
    log = quietLog(),
  ) {
    return createRunContext({
      env: { ...FIXTURE_ENV, FEC_API_KEY: KEY },
      now: NOW,
      bucket,
      fetcher,
      log,
    });
  }

  it('with no key, makes no request and says no_key', async () => {
    const { fetcher, transport, bucket } = await makeFetcher({
      handler: () => ({ status: 200, body: '{}' }),
    });
    const ctx = fixtureContext({ bucket, fetcher, now: NOW });
    expect(await affiliatedCommitteeNames(ctx, ids(3))).toEqual({ skipped: 'no_key' });
    expect(transport.requests).toEqual([]);
  });

  it('the key travels in X-Api-Key and never in the URL; NONE and blank read as null', async () => {
    const body = await readFile(join(ENTITY_FIXTURES, 'zz-openfec-affiliated.json'), 'utf8');
    expect(body).not.toContain(KEY);
    const { log, lines } = captureLogger();
    const { fetcher, transport, bucket } = await makeFetcher({
      log,
      handler: (_req, url) =>
        url.pathname === '/robots.txt'
          ? robotsAnswer(url)
          : { status: 200, headers: { 'content-type': 'application/json' }, body },
    });
    const ctx = keyedContext(fetcher, bucket, log);
    const names = await affiliatedCommitteeNames(ctx, ['C99000002', 'C99000001', 'C99000003']);
    expect(names).toEqual(
      new Map([
        ['C99000001', 'FIXTURE MEMBERSHIP ORGANISATION'],
        ['C99000002', null],
        ['C99000003', null],
      ]),
    );
    const requests = transport.pages('api.open.fec.gov');
    expect(requests.map((req) => req.url)).toEqual([
      committeesUrl(['C99000001', 'C99000002', 'C99000003']),
    ]);
    expect(requests[0]?.url).toBe(
      'https://api.open.fec.gov/v1/committees/?committee_id=C99000001&committee_id=C99000002&committee_id=C99000003&per_page=100',
    );
    for (const req of requests) {
      expect(req.url).not.toContain('api_key');
      expect(req.url).not.toContain(KEY);
      expect(req.headers['X-Api-Key']).toBe(KEY);
    }
    expect(lines.map((line) => line.raw).join('\n')).not.toContain(KEY);
  });

  it('120 ids make two calls, of 100 and 20 ids', async () => {
    const { fetcher, transport, bucket } = await makeFetcher({
      handler: (_req, url) =>
        url.pathname === '/robots.txt'
          ? robotsAnswer(url)
          : {
              status: 200,
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({
                results: url.searchParams
                  .getAll('committee_id')
                  .map((id) => ({ committee_id: id, affiliated_committee_name: 'NONE' })),
              }),
            },
    });
    const names = await affiliatedCommitteeNames(keyedContext(fetcher, bucket), ids(120));
    const requests = transport.pages('api.open.fec.gov');
    expect(
      requests.map((req) => new URL(req.url).searchParams.getAll('committee_id').length),
    ).toEqual([100, 20]);
    expect(names instanceof Map ? names.size : null).toBe(120);
  });

  it('a 429 stops the later calls of the run', async () => {
    const { fetcher, transport, bucket } = await makeFetcher({
      handler: (_req, url) =>
        url.pathname === '/robots.txt'
          ? robotsAnswer(url)
          : { status: 429, body: 'OVER_RATE_LIMIT' },
    });
    const ctx = keyedContext(fetcher, bucket);
    expect(await affiliatedCommitteeNames(ctx, ids(250))).toEqual({ skipped: 'rate_limited' });
    const sent = transport.pages('api.open.fec.gov');
    expect(sent.length).toBeGreaterThan(0);
    // Only the first call's ids were asked for: the 429 stopped the second and third calls.
    expect(
      sent.every((req) =>
        new URL(req.url).searchParams.getAll('committee_id').includes('C99000001'),
      ),
    ).toBe(true);
    expect(await affiliatedCommitteeNames(ctx, ids(3))).toEqual({ skipped: 'rate_limited' });
    expect(transport.pages('api.open.fec.gov')).toHaveLength(sent.length);
  });
});

describe('leadershipSponsors', () => {
  async function leadershipPage(n: number): Promise<string> {
    return readFile(join(DIR, `zz-openfec-leadership-p${String(n)}.json`), 'utf8');
  }

  function keyed(
    fetcher: Parameters<typeof fixtureContext>[0]['fetcher'],
    bucket: Parameters<typeof fixtureContext>[0]['bucket'],
    log = quietLog(),
  ) {
    return createRunContext({
      env: { ...FIXTURE_ENV, FEC_API_KEY: KEY },
      now: NOW,
      bucket,
      fetcher,
      log,
    });
  }

  it('with no key leadershipSponsors makes no request and returns no_key', async () => {
    const { fetcher, transport, bucket } = await makeFetcher({
      handler: () => ({ status: 200, body: '{}' }),
    });
    const ctx = fixtureContext({ bucket, fetcher, now: NOW });
    expect(await leadershipSponsors(ctx, 2026)).toEqual({ skipped: 'no_key' });
    expect(transport.requests).toEqual([]);
  });

  it('two pages are read and sponsor_candidate_ids are returned per committee', async () => {
    const pages = [await leadershipPage(1), await leadershipPage(2)];
    const { fetcher, transport, bucket } = await makeFetcher({
      handler: (_req, url) =>
        url.pathname === '/robots.txt'
          ? robotsAnswer(url)
          : {
              status: 200,
              headers: { 'content-type': 'application/json' },
              body: pages[Number(url.searchParams.get('page')) - 1] ?? '{}',
            },
    });
    const sponsors = await leadershipSponsors(keyed(fetcher, bucket), 2026);
    expect(sponsors).toEqual(
      new Map([
        ['C99999102', ['S6ZZ00002']],
        // An empty list is kept as empty: it is no evidence.
        ['C99999104', []],
        // A value that is not a candidate id is dropped.
        ['C99999109', ['H6ZZ00099']],
        ['C99999103', []],
        ['C99999107', ['S6ZZ00002']],
      ]),
    );
    expect(transport.pages('api.open.fec.gov').map((req) => req.url)).toEqual([
      leadershipCommitteesUrl(2026, 1),
      leadershipCommitteesUrl(2026, 2),
    ]);
    expect(leadershipCommitteesUrl(2026, 1)).toBe(
      'https://api.open.fec.gov/v1/committees/?designation=D&cycle=2026&per_page=100&page=1',
    );
  });

  it('the key travels in X-Api-Key and never in the URL', async () => {
    const body = await leadershipPage(2);
    expect(body).not.toContain(KEY);
    const { log, lines } = captureLogger();
    const { fetcher, transport, bucket } = await makeFetcher({
      log,
      handler: (_req, url) =>
        url.pathname === '/robots.txt'
          ? robotsAnswer(url)
          : { status: 200, headers: { 'content-type': 'application/json' }, body },
    });
    await leadershipSponsors(keyed(fetcher, bucket, log), 2022);
    const requests = transport.pages('api.open.fec.gov');
    expect(requests.length).toBe(2);
    for (const req of requests) {
      expect(req.url).not.toContain('api_key');
      expect(req.url).not.toContain(KEY);
      expect(req.headers['X-Api-Key']).toBe(KEY);
    }
    expect(lines.map((line) => line.raw).join('\n')).not.toContain(KEY);
  });

  it('a 429 returns rate_limited and later calls are not made', async () => {
    const { fetcher, transport, bucket } = await makeFetcher({
      handler: (_req, url) =>
        url.pathname === '/robots.txt'
          ? robotsAnswer(url)
          : { status: 429, body: 'OVER_RATE_LIMIT' },
    });
    const ctx = keyed(fetcher, bucket);
    expect(await leadershipSponsors(ctx, 2026)).toEqual({ skipped: 'rate_limited' });
    const sent = transport.pages('api.open.fec.gov').length;
    expect(sent).toBeGreaterThan(0);
    expect(await leadershipSponsors(ctx, 2024)).toEqual({ skipped: 'rate_limited' });
    // The run's other OpenFEC lookups stop too.
    expect(await affiliatedCommitteeNames(ctx, ['C99999102'])).toEqual({ skipped: 'rate_limited' });
    expect(transport.pages('api.open.fec.gov')).toHaveLength(sent);
  });
});
