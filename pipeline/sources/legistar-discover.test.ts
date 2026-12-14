import { existsSync } from 'node:fs';
import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { s09Context, scriptFetcher } from '../__fixtures__/s09/zz-s09.ts';
import type { Answer } from '../__fixtures__/s09/zz-s09.ts';
import { loadLegistarDiscovery, renderLegistarDiscovery } from '../lib/data-files-local.ts';
import type { LegistarDiscovery, LegistarDiscoveryClient } from '../lib/data-files-local.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { ParsedListingRowSchema, writeParsedListing } from './census-gus.ts';
import {
  DISCOVERY_OPENER,
  DiscoveryOutError,
  discoveryNames,
  discoveryUniverse,
  gusUnit,
  mergeLegistarDiscovery,
  probeNames,
  readDiscoveryClients,
  readDiscoveryProbes,
  registrableLabel,
  runLegistarDiscover,
  runLegistarDiscoverWithResult,
} from './legistar-discover.ts';
import type { DiscoveryProgress, GusUnit } from './legistar-discover.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__', 'legistar-discover');
const ERRORS = join(import.meta.dirname, '__fixtures__', 'legistar', 'zz-errors.json');
const JSON_TYPE = 'application/json; charset=utf-8';

/** Every name of the made-up listing, pass A then pass B (hand-derived from zz-listing.json). */
const PASS_A = ['fixtureville', 'fixture', 'fixturecounty', 'lakefixture'];
const PASS_B = [
  'cityoffixtureville',
  'fixturevillezz',
  'fixturevillegov',
  'fixture-county',
  'fixtureco',
  'cityoflakefixture',
  'lakefixturezz',
  'lakefixturegov',
];

function unit(over: Partial<GusUnit>): GusUnit {
  return {
    pid6: '900100',
    name: 'FIXTUREVILLE',
    kind: 'municipality',
    state: 'ZZ',
    population: 100_000,
    webAddress: null,
    ...over,
  };
}

async function fixtureText(name: string): Promise<string> {
  return readFile(join(FIXTURES, name), 'utf8');
}

async function listingRows() {
  const json: unknown = JSON.parse(await fixtureText('zz-listing.json'));
  return ParsedListingRowSchema.array().parse(json);
}

let work: string;
let out: string;
let dataDir: string;

beforeEach(async () => {
  work = await mkdtemp(join(tmpdir(), 'legistar-discover-'));
  out = join(work, 'pass');
  dataDir = join(work, 'data');
  await writeList({
    progress: { pass: 'A', done: false, checked_through: '2026-11-01' },
    clients: [],
  });
});

afterEach(async () => {
  await rm(work, { recursive: true, force: true });
});

async function writeList(file: LegistarDiscovery): Promise<void> {
  await mkdir(dataDir, { recursive: true });
  await writeFile(join(dataDir, 'legistar-discovery.yaml'), renderLegistarDiscovery(file));
}

type Script = (client: string, url: URL) => Answer | undefined;

const NOT_A_CLIENT: Answer = { kind: 'error', status: 500, reason: 'http_status' };

/**
 * A run context over a memory bucket holding the made-up listing, whose fetcher answers each
 * Legistar request by `script` (a name it does not answer is no client: a 500, as the fetcher
 * reports Legistar's not-a-client answer).
 */
async function harness(script: Script = () => undefined, opts: { withListing?: boolean } = {}) {
  const bucket = createMemoryBucket();
  const fetcher = scriptFetcher(bucket, (req) => {
    const url = new URL(req.url);
    const client = url.pathname.split('/')[2] ?? '';
    return script(client, url) ?? NOT_A_CLIENT;
  });
  const ctx = s09Context(bucket, fetcher);
  if (opts.withListing ?? true) {
    await writeParsedListing(ctx, await listingRows());
  }
  return { ctx, fetcher };
}

function clients(fetcher: { requests: readonly { req: { url: string } }[] }): string[] {
  return fetcher.requests.map((recorded) => new URL(recorded.req.url).pathname.split('/')[2] ?? '');
}

async function progressOf(): Promise<DiscoveryProgress> {
  return JSON.parse(await readFile(join(out, 'progress.json'), 'utf8')) as DiscoveryProgress;
}

/** Fixtureville is a client: its probe, its bodies and its events answer. */
async function fixturevilleScript(): Promise<Script> {
  const bodies = await fixtureText('zz-fixtureville-bodies.json');
  const events = await fixtureText('zz-fixtureville-events.json');
  return (client, url) => {
    if (client !== 'fixtureville') {
      return undefined;
    }
    if (url.pathname.endsWith('/Bodies')) {
      return { body: bodies, contentType: JSON_TYPE };
    }
    if (url.pathname.endsWith('/Events')) {
      return { body: events, contentType: JSON_TYPE };
    }
    return undefined;
  };
}

describe('the probe names', () => {
  it('seattle.gov gives seattle, and the other host forms', () => {
    expect(registrableLabel('seattle.gov')).toBe('seattle');
    expect(registrableLabel('https://www.seattle.gov/council')).toBe('seattle');
    expect(registrableLabel('co.price.wi.us')).toBe('price');
    expect(registrableLabel('http://www.ci.fixtureville.zz.us')).toBe('fixtureville');
    expect(registrableLabel('fixtureville.zz.us')).toBe('fixtureville');
    expect(registrableLabel('a2gov.org')).toBe('a2gov');
    expect(registrableLabel('WWW.KINGCOUNTY.GOV')).toBe('kingcounty');
    expect(registrableLabel('')).toBeNull();
    expect(registrableLabel('not a web address')).toBeNull();
    expect(registrableLabel('localhost')).toBeNull();
    expect(registrableLabel('192.0.2.10')).toBeNull();
  });

  it('a county gives <joined>county, <words>-county and <joined>co', () => {
    expect(probeNames(unit({ name: 'FIXTURE LAKE COUNTY', kind: 'county' }))).toEqual([
      'fixturelakecounty',
      'fixture-lake-county',
      'fixturelakeco',
    ]);
    expect(
      probeNames(unit({ name: 'Fixture County', kind: 'county', webAddress: 'fixtureco.zz.us' })),
    ).toEqual(['fixturecounty', 'fixture-county', 'fixtureco']);
  });

  it('a municipality or township gives its four forms and its web label', () => {
    expect(probeNames(unit({ name: 'FIXTURE HEIGHTS CITY', webAddress: 'www.fhgov.org' }))).toEqual(
      ['fixtureheights', 'cityoffixtureheights', 'fixtureheightszz', 'fixtureheightsgov', 'fhgov'],
    );
    expect(probeNames(unit({ name: 'Fixture Township', kind: 'township' }))).toEqual([
      'fixture',
      'cityoffixture',
      'fixturezz',
      'fixturegov',
    ]);
  });

  it('a leading city of is dropped, and marks, & and punctuation are folded', () => {
    expect(probeNames(unit({ name: 'CITY OF FIXTUREVILLE' }))[0]).toBe('fixtureville');
    expect(probeNames(unit({ name: 'Town of Fixture Falls' }))[0]).toBe('fixturefalls');
    expect(probeNames(unit({ name: 'St. Fíxture & Sons Village' }))[0]).toBe('stfixtureandsons');
    // A name of only a kind word keeps it.
    expect(probeNames(unit({ name: 'CITY' }))[0]).toBe('city');
  });

  it('an invalid name is dropped, and repeats', () => {
    const long = `FIXTURE${'X'.repeat(70)}`;
    expect(probeNames(unit({ name: long, webAddress: '-fixture.gov' }))).toEqual([]);
    expect(probeNames(unit({ name: '***', kind: 'county' }))).toEqual([]);
    expect(probeNames(unit({ name: 'FIXTUREVILLE', webAddress: 'fixtureville.gov' }))).toEqual([
      'fixtureville',
      'cityoffixtureville',
      'fixturevillezz',
      'fixturevillegov',
    ]);
    expect(probeNames(unit({ name: 'FIXTURE PARK DISTRICT', kind: 'other' }))).toEqual([]);
  });

  it('the universe is the larger municipalities, townships and counties, largest first', async () => {
    const units = (await listingRows()).map(gusUnit).filter((u) => u !== null);
    expect(units.map((u) => [u.pid6, u.kind])).toEqual([
      ['900003', 'township'],
      ['900001', 'municipality'],
      ['900004', 'municipality'],
      ['900002', 'county'],
      ['900006', 'county'],
      ['900005', 'other'],
    ]);
    expect(discoveryUniverse(units).map((u) => u.pid6)).toEqual(['900001', '900002', '900003']);
    const tie = [unit({ pid6: '900200' }), unit({ pid6: '900199' })];
    expect(discoveryUniverse(tie).map((u) => u.pid6)).toEqual(['900199', '900200']);
    expect(discoveryUniverse([unit({ population: 49_999 }), unit({ population: null })])).toEqual(
      [],
    );
  });

  it('pass A gives each government its label then its joined form; pass B the rest', async () => {
    const universe = discoveryUniverse(
      (await listingRows()).map(gusUnit).filter((u) => u !== null),
    );
    expect(discoveryNames(universe, 'A', new Set())).toEqual([
      { name: 'fixtureville', pid6: '900001' },
      { name: 'fixture', pid6: '900002' },
      { name: 'fixturecounty', pid6: '900002' },
      { name: 'lakefixture', pid6: '900003' },
    ]);
    expect(discoveryNames(universe, 'B', new Set()).map((n) => n.name)).toEqual(PASS_B);
    expect(discoveryNames(universe, 'A', new Set(['fixture'])).map((n) => n.name)).toEqual([
      'fixtureville',
      'fixturecounty',
      'lakefixture',
    ]);
  });
});

describe('runLegistarDiscover', () => {
  it('pass A comes before pass B', async () => {
    const { ctx, fetcher } = await harness();
    const result = await runLegistarDiscoverWithResult(
      ctx,
      { out, budget: 100, resume: false },
      dataDir,
    );
    expect(result).toEqual({
      exitCode: 0,
      stopped: 'done',
      pass: 'B',
      next: PASS_B.length,
      total: PASS_B.length,
      probed: 12,
      clients: 0,
      requests: 13,
    });
    // The opener first, then every name once (D-984).
    expect(clients(fetcher)).toEqual([DISCOVERY_OPENER, ...PASS_A, ...PASS_B]);
    const probes = await readDiscoveryProbes(out);
    expect(probes.map((p) => [p.name, p.pass, p.answer, p.status])).toEqual([
      ...PASS_A.map((name) => [name, 'A', 'error', 500]),
      ...PASS_B.map((name) => [name, 'B', 'error', 500]),
    ]);
    expect(probes.every((p) => p.checked_on === '2026-11-26')).toBe(true);
    expect(await progressOf()).toEqual({
      started_at: '2026-11-26T15:00:00.000Z',
      pass: 'B',
      names: expect.any(Array) as unknown,
      next: PASS_B.length,
      done: true,
    });
    expect(existsSync(join(out, 'clients.ndjson'))).toBe(false);
    // Each probe is one Bodies row through the fetcher, as an api-class request.
    expect(fetcher.requests.every((r) => r.req.class === 'api')).toBe(true);
    expect(new URL(fetcher.requests[0]?.req.url ?? '').search).toBe('?$top=1');
  });

  it('a listed name is not probed again', async () => {
    await writeList({
      progress: { pass: 'A', done: false, checked_through: '2026-11-01' },
      clients: [
        {
          client: 'fixture',
          pid6: '900002',
          jurisdiction: 'census:900002',
          state: 'ZZ',
          answer: 'ok',
          events_365: 4,
          last_event_on: '2026-10-01',
          checked_on: '2026-11-01',
        },
        {
          client: 'fixturevillegov',
          pid6: '900001',
          jurisdiction: 'census:900001',
          state: 'ZZ',
          answer: 'token_required',
          events_365: null,
          last_event_on: null,
          checked_on: '2026-11-01',
        },
      ],
    });
    const { ctx, fetcher } = await harness();
    expect(await runLegistarDiscover(ctx, { out, budget: 100, resume: false }, dataDir)).toBe(0);
    const [opener, ...probed] = clients(fetcher);
    expect(opener).toBe(DISCOVERY_OPENER);
    expect(probed).not.toContain('fixture');
    expect(probed).not.toContain('fixturevillegov');
    expect(probed).toHaveLength(10);
    expect(new Set(probed).size).toBe(10);
  });

  it('a run stops at its budget and resumes at next', async () => {
    const first = await harness();
    const one = await runLegistarDiscoverWithResult(
      first.ctx,
      { out, budget: 4, resume: false },
      dataDir,
    );
    // The opener spends one request of the budget.
    expect(one).toMatchObject({ exitCode: 0, stopped: 'budget', pass: 'A', next: 3, requests: 4 });
    expect(clients(first.fetcher)).toEqual([DISCOVERY_OPENER, ...PASS_A.slice(0, 3)]);
    // The same folder without --resume is refused, and nothing is asked.
    const again = await harness();
    expect(
      await runLegistarDiscoverWithResult(again.ctx, { out, budget: 3, resume: false }, dataDir),
    ).toMatchObject({ exitCode: 2, stopped: 'out_in_use' });
    expect(again.fetcher.requests).toEqual([]);

    const second = await harness();
    const two = await runLegistarDiscoverWithResult(
      second.ctx,
      { out, budget: 4, resume: true },
      dataDir,
    );
    expect(two).toMatchObject({ exitCode: 0, stopped: 'budget', pass: 'B', next: 2, requests: 4 });
    expect(clients(second.fetcher)).toEqual([DISCOVERY_OPENER, PASS_A[3], PASS_B[0], PASS_B[1]]);
    expect((await readDiscoveryProbes(out)).map((p) => p.name)).toEqual([
      ...PASS_A,
      ...PASS_B.slice(0, 2),
    ]);
    // A new folder cannot be resumed.
    const fresh = await harness();
    expect(
      await runLegistarDiscoverWithResult(
        fresh.ctx,
        { out: join(work, 'other'), budget: 3, resume: true },
        dataDir,
      ),
    ).toMatchObject({ exitCode: 2, stopped: 'nothing_to_resume' });
  });

  it('an ok client is checked with two requests', async () => {
    const { ctx, fetcher } = await harness(await fixturevilleScript());
    expect(await runLegistarDiscover(ctx, { out, budget: 100, resume: false }, dataDir)).toBe(0);
    const urls = fetcher.requests
      .map((r) => new URL(r.req.url))
      .filter((url) => url.pathname.startsWith('/v1/fixtureville/'));
    expect(urls.map((url) => url.pathname)).toEqual([
      '/v1/fixtureville/Bodies',
      '/v1/fixtureville/Bodies',
      '/v1/fixtureville/Events',
    ]);
    expect(urls[1]?.searchParams.get('$skip')).toBe('0');
    expect(urls[2]?.searchParams.get('$filter')).toBe(
      "EventDate ge datetime'2025-11-26' and EventDate lt datetime'2026-11-27'",
    );
    expect(fetcher.requests).toHaveLength(15);
    // The event of 2026-12-03 is after the run's day: not counted, and not the last one.
    expect(await readDiscoveryClients(out)).toEqual([
      {
        client: 'fixtureville',
        pid6: '900001',
        jurisdiction: 'census:900001',
        state: 'ZZ',
        answer: 'ok',
        events_365: 3,
        last_event_on: '2026-11-17',
        checked_on: '2026-11-26',
      },
    ]);
  });

  it('a token client is recorded and never read further', async () => {
    const errors = JSON.parse(await readFile(ERRORS, 'utf8')) as Record<
      string,
      { status: number; body: string }
    >;
    const token = errors['token_required'];
    if (token === undefined) throw new Error('the errors fixture has a token answer');
    const { ctx, fetcher } = await harness((client) =>
      client === 'fixturecounty'
        ? { body: token.body, contentType: JSON_TYPE, status: token.status }
        : undefined,
    );
    expect(await runLegistarDiscover(ctx, { out, budget: 100, resume: false }, dataDir)).toBe(0);
    expect(clients(fetcher).filter((c) => c === 'fixturecounty')).toHaveLength(1);
    expect(await readDiscoveryClients(out)).toEqual([
      expect.objectContaining({
        client: 'fixturecounty',
        answer: 'token_required',
        events_365: null,
      }),
    ]);
  });

  it("the day's count stops the run with next kept, and exits 0", async () => {
    const { ctx } = await harness((client) =>
      client === 'fixture' ? { kind: 'disallowed', reason: 'daily_cap' } : undefined,
    );
    const result = await runLegistarDiscoverWithResult(
      ctx,
      { out, budget: 100, resume: false },
      dataDir,
    );
    expect(result).toMatchObject({ exitCode: 0, stopped: 'budget', pass: 'A', next: 1 });
    expect((await readDiscoveryProbes(out)).map((p) => p.name)).toEqual(['fixtureville']);
  });

  it("the browser path's host cap stops the run like the day's count", async () => {
    const { ctx } = await harness((client) =>
      client === 'fixture' ? { kind: 'disallowed', reason: 'host_cap' } : undefined,
    );
    const result = await runLegistarDiscoverWithResult(
      ctx,
      { out, budget: 100, resume: false },
      dataDir,
    );
    expect(result).toMatchObject({ exitCode: 0, stopped: 'budget', pass: 'A', next: 1 });
  });

  it.each(['needs_browser', 'local_only'] as const)(
    'a %s host stops the run like a blocked one',
    async (reason) => {
      const { ctx } = await harness((client) =>
        client === DISCOVERY_OPENER ? { kind: 'disallowed', reason } : undefined,
      );
      const result = await runLegistarDiscoverWithResult(
        ctx,
        { out, budget: 100, resume: false },
        dataDir,
      );
      expect(result).toMatchObject({ exitCode: 1, stopped: 'blocked_host', next: 0, probed: 0 });
    },
  );

  it('a challenge is recorded refused and a blocked host stops the run', async () => {
    let blocked = false;
    const { ctx } = await harness((client) => {
      if (blocked) return { kind: 'disallowed', reason: 'blocked_host' };
      if (client === 'fixture') {
        blocked = true;
        return { kind: 'challenge', status: 403 };
      }
      return undefined;
    });
    const result = await runLegistarDiscoverWithResult(
      ctx,
      { out, budget: 100, resume: false },
      dataDir,
    );
    expect(result).toMatchObject({ exitCode: 1, stopped: 'blocked_host', next: 2 });
    expect(await readDiscoveryClients(out)).toEqual([
      expect.objectContaining({ client: 'fixture', answer: 'refused', events_365: null }),
    ]);
  });

  it('a process asks a known client first, and a host stopped there ends it (D-984)', async () => {
    const { ctx, fetcher } = await harness((client) =>
      client === DISCOVERY_OPENER ? { kind: 'disallowed', reason: 'blocked_host' } : undefined,
    );
    const result = await runLegistarDiscoverWithResult(
      ctx,
      { out, budget: 100, resume: false },
      dataDir,
    );
    expect(result).toMatchObject({ exitCode: 1, stopped: 'blocked_host', next: 0, probed: 0 });
    expect(clients(fetcher)).toEqual([DISCOVERY_OPENER]);
    expect(await readDiscoveryProbes(out)).toEqual([]);
  });

  it('a missing Census listing exits 1 and asks nothing', async () => {
    const { ctx, fetcher } = await harness(undefined, { withListing: false });
    expect(
      await runLegistarDiscoverWithResult(ctx, { out, budget: 100, resume: false }, dataDir),
    ).toMatchObject({ exitCode: 1, stopped: 'census_gus_missing' });
    expect(fetcher.requests).toEqual([]);
    expect(existsSync(join(out, 'progress.json'))).toBe(false);
  });

  it('a budget outside 1 to 1,200 is refused', async () => {
    const { ctx } = await harness();
    for (const budget of [0, 1201, 2.5]) {
      expect(await runLegistarDiscover(ctx, { out, budget, resume: false }, dataDir)).toBe(2);
    }
  });
});

describe('mergeLegistarDiscovery', () => {
  const listed = (over: Partial<LegistarDiscoveryClient>): LegistarDiscoveryClient => ({
    client: 'fixtureville',
    pid6: '900001',
    jurisdiction: 'census:900001',
    state: 'ZZ',
    answer: 'ok',
    events_365: 1,
    last_event_on: '2026-01-05',
    checked_on: '2026-11-01',
    ...over,
  });

  it('merge keeps existing entries and sorts', async () => {
    await writeList({
      progress: { pass: 'A', done: false, checked_through: '2026-11-01' },
      clients: [
        listed({}),
        listed({
          client: 'zfixture',
          pid6: '900300',
          jurisdiction: 'census:900300',
          state: 'ZA',
          answer: 'events_not_public',
          events_365: null,
          last_event_on: null,
        }),
      ],
    });
    // A run finds Fixture County a token client; Fixtureville is listed, so it is not probed.
    const errors = JSON.parse(await readFile(ERRORS, 'utf8')) as Record<
      string,
      { status: number; body: string }
    >;
    const token = errors['token_required'];
    if (token === undefined) throw new Error('the errors fixture has a token answer');
    const { ctx } = await harness((client) =>
      client === 'fixturecounty'
        ? { body: token.body, contentType: JSON_TYPE, status: token.status }
        : undefined,
    );
    expect(await runLegistarDiscover(ctx, { out, budget: 100, resume: false }, dataDir)).toBe(0);
    // A later check of Fixtureville, as a continuation would write it.
    await appendFile(
      join(out, 'clients.ndjson'),
      `${JSON.stringify(listed({ pid6: '900999', events_365: 3, last_event_on: '2026-11-17', checked_on: '2026-11-26' }))}\n`,
    );

    const result = await mergeLegistarDiscovery({ out, dir: dataDir });
    expect(result).toEqual({
      added: 1,
      updated: 1,
      total: 3,
      progress: { pass: 'B', done: true, checked_through: '2026-11-26' },
    });
    const merged = await loadLegistarDiscovery(dataDir);
    expect(merged.clients).toEqual([
      listed({
        client: 'zfixture',
        pid6: '900300',
        jurisdiction: 'census:900300',
        state: 'ZA',
        answer: 'events_not_public',
        events_365: null,
        last_event_on: null,
      }),
      listed({
        client: 'fixturecounty',
        pid6: '900002',
        jurisdiction: 'census:900002',
        answer: 'token_required',
        events_365: null,
        last_event_on: null,
        checked_on: '2026-11-26',
      }),
      // The check's answer, counts and date are taken; the listed unit is kept.
      listed({ events_365: 3, last_event_on: '2026-11-17', checked_on: '2026-11-26' }),
    ]);
    // The file is written as renderLegistarDiscovery writes it.
    expect(await readFile(join(dataDir, 'legistar-discovery.yaml'), 'utf8')).toBe(
      renderLegistarDiscovery(merged),
    );
  });

  it('an older check does not replace a newer entry', async () => {
    await writeList({
      progress: { pass: 'A', done: false, checked_through: '2026-11-30' },
      clients: [listed({ checked_on: '2026-11-30', events_365: 9 })],
    });
    await mkdir(out, { recursive: true });
    const progress: DiscoveryProgress = {
      started_at: '2026-11-20T10:00:00.000Z',
      pass: 'A',
      names: [{ name: 'fixtureville', pid6: '900001' }],
      next: 1,
      done: false,
    };
    await writeFile(join(out, 'progress.json'), JSON.stringify(progress));
    await writeFile(
      join(out, 'clients.ndjson'),
      `${JSON.stringify(listed({ checked_on: '2026-11-20' }))}\n`,
    );
    const result = await mergeLegistarDiscovery({ out, dir: dataDir });
    expect(result).toMatchObject({ added: 0, updated: 0, total: 1 });
    // No probe in the folder: the date it was checked through is kept.
    expect(result.progress).toEqual({ pass: 'A', done: false, checked_through: '2026-11-30' });
    expect((await loadLegistarDiscovery(dataDir)).clients[0]?.events_365).toBe(9);
  });

  it('a folder with no progress is refused and the list is unchanged', async () => {
    const before = await readFile(join(dataDir, 'legistar-discovery.yaml'), 'utf8');
    const failure = await mergeLegistarDiscovery({ out, dir: dataDir }).then(
      () => null,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(DiscoveryOutError);
    expect((failure as DiscoveryOutError).reason).toBe('no_progress');
    expect(await readFile(join(dataDir, 'legistar-discovery.yaml'), 'utf8')).toBe(before);
  });
});
