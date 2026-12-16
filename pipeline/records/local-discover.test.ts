import { describe, expect, it } from 'vitest';
import { DISCOVERY_OPENER } from '../sources/legistar-discover.ts';
import { writeParsedListing } from '../sources/census-gus.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { localFiles } from './__fixtures__/local/zz-local.ts';
import {
  byPath,
  clientOf,
  discoverContext,
  fixtureActsPaths,
  json,
  legistarErrorAnswer,
  listingRow,
  seattlePaths,
  streamingFetcher,
} from './__fixtures__/local-discover/zz-local-discover.ts';
import type { Answer } from './__fixtures__/local-discover/zz-local-discover.ts';
import {
  DISCOVERY_PROGRESS_KEY,
  DiscoveryFindingsSchema,
  MonthlyProbesSchema,
  MonthlyProgressSchema,
  continueMonthlyDiscovery,
  discoverNames,
  discoveryFindingsKey,
  discoveryProbesKey,
  discoveryUniverse,
  districtWords,
  parseNamesFile,
  probeNames,
  registrableLabel,
} from './local-discover.ts';
import type { GusUnit, MonthlyDiscoveryOptions } from './local-discover.ts';

function unit(over: Partial<GusUnit>): GusUnit {
  return {
    pid6: '900001',
    name: 'FIXTUREVILLE CITY',
    kind: 'municipality',
    state: 'ZZ',
    population: 100_000,
    webAddress: null,
    ...over,
  };
}

describe('probe names', () => {
  it('Seattle gives its four municipal forms; its web label repeats the first', () => {
    expect(
      probeNames(
        unit({ name: 'SEATTLE CITY', state: 'WA', webAddress: 'https://www.seattle.gov/' }),
      ),
    ).toEqual(['seattle', 'cityofseattle', 'seattlewa', 'seattlegov']);
  });

  it('King County gives its three county forms', () => {
    expect(
      probeNames(
        unit({ name: 'KING COUNTY', kind: 'county', state: 'WA', webAddress: 'kingcounty.gov' }),
      ),
    ).toEqual(['kingcounty', 'king-county', 'kingco']);
  });

  it('Ann Arbor adds its web label a2gov', () => {
    expect(
      probeNames(unit({ name: 'ANN ARBOR CITY', state: 'MI', webAddress: 'a2gov.org' })),
    ).toEqual(['annarbor', 'cityofannarbor', 'annarbormi', 'annarborgov', 'a2gov']);
  });

  it('a name with an accent and & is folded', () => {
    expect(probeNames(unit({ name: 'Fíxture & Sons Village', kind: 'township' }))).toEqual([
      'fixtureandsons',
      'cityoffixtureandsons',
      'fixtureandsonszz',
      'fixtureandsonsgov',
    ]);
    expect(probeNames(unit({ name: 'Cañon & Fíxture County', kind: 'county' }))).toEqual([
      'canonandfixturecounty',
      'canon-and-fixture-county',
      'canonandfixtureco',
    ]);
  });

  it('a leading city of is dropped and an other kind gives nothing', () => {
    expect(probeNames(unit({ name: 'CITY OF FIXTUREVILLE' }))[0]).toBe('fixtureville');
    expect(probeNames(unit({ name: 'FIXTURE PARK DISTRICT', kind: 'other' }))).toEqual([]);
  });
});

describe('registrable labels', () => {
  it('reads the label of each host form', () => {
    expect(registrableLabel('https://www.seattle.gov/')).toBe('seattle');
    expect(registrableLabel('seattle.gov')).toBe('seattle');
    expect(registrableLabel('a2gov.org')).toBe('a2gov');
    expect(registrableLabel('kingcounty.gov')).toBe('kingcounty');
    expect(registrableLabel('fixtureville.zz.us')).toBe('fixtureville');
    expect(registrableLabel('co.price.wi.us')).toBe('price');
  });

  it('is null for a value that is no address', () => {
    expect(registrableLabel('')).toBeNull();
    expect(registrableLabel('not a web address')).toBeNull();
  });
});

/** The PID6 of each government the names come from, in their first order. */
function governments(names: readonly { pid6: string }[]): string[] {
  const out: string[] = [];
  for (const { pid6 } of names) if (!out.includes(pid6)) out.push(pid6);
  return out;
}

const SPECIAL = { tab: 'Special District' as const, unit_type: null, population: null };
const SCHOOL = { tab: 'School District' as const, unit_type: null, population: null };

describe('the universe (D-945)', () => {
  it('the universe orders classes and sizes as D-945 sets them', () => {
    const rows = [
      // Special districts: a transit district with a validated website is kept; an airport
      // district and a fire district with no validated website are not.
      listingRow({
        ...SPECIAL,
        pid6: '900801',
        unit_name: 'FIXTURE TRANSIT AUTHORITY',
        function_name: '94 - PUBLIC MASS TRANSIT UTILITY',
      }),
      listingRow({
        ...SPECIAL,
        pid6: '900802',
        unit_name: 'FIXTURE AIRPORT AUTHORITY',
        function_name: '01 - AIR TRANSPORTATION',
      }),
      listingRow({
        ...SPECIAL,
        pid6: '900803',
        unit_name: 'FIXTURE FIRE DISTRICT',
        function_name: '24 - LOCAL FIRE PROTECTION',
      }),
      listingRow({
        ...SPECIAL,
        pid6: '900804',
        unit_name: 'FIXTURE HOSPITAL DISTRICT',
        function_name: '40 - HOSPITALS',
        population: 2_000,
      }),
      // Independent school districts of 5,000 students or more; a dependent system never.
      listingRow({
        ...SCHOOL,
        pid6: '900701',
        unit_name: 'SMALL FIXTURE SCHOOL DISTRICT',
        school_enrollment: 4_999,
      }),
      listingRow({
        ...SCHOOL,
        pid6: '900702',
        unit_name: 'FIXTURE UNIFIED SCHOOL DISTRICT',
        school_enrollment: 5_000,
      }),
      listingRow({
        ...SCHOOL,
        pid6: '900703',
        unit_name: 'BIG FIXTURE ISD',
        school_enrollment: 60_000,
      }),
      listingRow({
        tab: 'DEP School Dist',
        unit_type: null,
        pid6: '900704',
        unit_name: 'FIXTURE CITY SCHOOLS',
        school_enrollment: 90_000,
      }),
      // Municipalities and townships of 5,000 people or more, together.
      listingRow({ pid6: '900601', unit_name: 'FIXTURE HAMLET VILLAGE', population: 4_999 }),
      listingRow({ pid6: '900602', unit_name: 'FIXTUREVALE CITY', population: 5_000 }),
      listingRow({
        pid6: '900603',
        unit_name: 'FIXTURE TOWNSHIP',
        unit_type: '3 - TOWNSHIP',
        population: 9_000,
      }),
      listingRow({ pid6: '900604', unit_name: 'FIXTUREPORT CITY', population: null }),
      // Counties of 25,000 people or more.
      listingRow({
        pid6: '900501',
        unit_name: 'SMALL FIXTURE COUNTY',
        unit_type: '1 - COUNTY',
        population: 24_999,
      }),
      listingRow({
        pid6: '900502',
        unit_name: 'FIXTURE COUNTY',
        unit_type: '1 - COUNTY',
        population: 25_000,
      }),
      listingRow({
        pid6: '900503',
        unit_name: 'GREAT FIXTURE COUNTY',
        unit_type: '1 - COUNTY',
        population: 900_000,
      }),
      // No state: never.
      listingRow({
        pid6: '900901',
        unit_name: 'STATELESS FIXTURE CITY',
        state: null,
        population: 90_000,
      }),
    ];
    const websites = new Map([
      ['900801', 'https://www.fixturetransit.example/'],
      ['900802', 'https://fixtureairport.example/'],
      ['900804', 'https://fixturehospital.example/'],
    ]);
    expect(governments(discoveryUniverse(rows, websites))).toEqual([
      '900503',
      '900502',
      '900603',
      '900602',
      '900703',
      '900702',
      '900804',
      '900801',
    ]);
  });

  it('a school district gives its four name forms and its website label', () => {
    const district = listingRow({
      ...SCHOOL,
      pid6: '900702',
      unit_name: 'Fíxtureville Unified School District',
      school_enrollment: 12_000,
      web_address: 'www.fvusd.zz.us',
    });
    expect(discoveryUniverse([district], new Map()).map((entry) => entry.name)).toEqual([
      'fixtureville',
      'fixturevilleschools',
      'fixturevilleusd',
      'fixturevilleisd',
      'fvusd',
    ]);
    // A validated website's label comes first, then the listing's.
    expect(
      discoveryUniverse([district], new Map([['900702', 'https://www.fvschools.example/']]))
        .map((entry) => entry.name)
        .slice(4),
    ).toEqual(['fvschools', 'fvusd']);
    expect(districtWords('CITY OF FIXTURE PUBLIC SCHOOLS')).toEqual(['fixture']);
    expect(districtWords('FIXTURE CITY INDEPENDENT SCHOOL DISTRICT')).toEqual(['fixture']);
    expect(districtWords('NORTH FIXTURE USD 250')).toEqual(['north', 'fixture', '250']);
  });

  it('a special district gives its name and its website label', () => {
    const transit = listingRow({
      ...SPECIAL,
      pid6: '900801',
      unit_name: 'Fixture Area Rapid Transit',
      function_name: '94 - PUBLIC MASS TRANSIT UTILITY',
    });
    expect(
      discoveryUniverse([transit], new Map([['900801', 'https://www.fart.example/']])).map(
        (entry) => entry.name,
      ),
    ).toEqual(['fixturearearapidtransit', 'fart']);
  });
});

describe('the pass names', () => {
  it('lists the universe, then the listed clients, then the file, each name once', () => {
    const universe = discoveryUniverse(
      [listingRow({ unit_name: 'SEATTLE CITY', state: 'WA', pid6: '999001', population: 755_078 })],
      new Map(),
    );
    expect(
      discoverNames(
        universe,
        [
          { name: 'seattle', pid6: '999001' },
          { name: 'a2gov', pid6: '999002' },
        ],
        ['a2gov', 'emeryville'],
      ),
    ).toEqual([
      { name: 'seattle', pid6: '999001' },
      { name: 'cityofseattle', pid6: '999001' },
      { name: 'seattlewa', pid6: '999001' },
      { name: 'seattlegov', pid6: '999001' },
      { name: 'a2gov', pid6: '999002' },
      { name: 'emeryville', pid6: null },
    ]);
  });

  it('a names file line that is no client name is refused', () => {
    expect(parseNamesFile('emeryville\n\n  a2gov \n')).toEqual(['emeryville', 'a2gov']);
    expect(parseNamesFile('emeryville\nFixture_City\n')).toBeNull();
  });
});

// --- the monthly pass in the bucket ---

const NO_LISTED: MonthlyDiscoveryOptions['files'] = { bodies: [], legistarClients: [] };

/** Three made-up municipalities of ZZ, four names each. */
const TOWNS = [1, 2, 3].map((n) =>
  listingRow({
    pid6: `90010${String(n)}`,
    unit_name: `FIXTURE TOWN ${String(n)} CITY`,
    population: 10_000 * (4 - n),
  }),
);

/** A run context on `bucket` at `now` whose fetcher answers by `script`. */
function monthly(bucket: DataBucket, now: string, script: (url: URL) => Answer | undefined) {
  const fetcher = streamingFetcher(bucket, script);
  return { ctx: discoverContext(bucket, fetcher, now), fetcher };
}

async function progressOf(bucket: DataBucket) {
  const progress = await bucket.getJson(DISCOVERY_PROGRESS_KEY, MonthlyProgressSchema);
  if (progress === null) throw new Error('no progress');
  return progress;
}

function probedNames(fetcher: ReturnType<typeof streamingFetcher>): string[] {
  return fetcher.requests
    .map((recorded) => clientOf(new URL(recorded.url)))
    .filter((name) => name !== DISCOVERY_OPENER);
}

describe('the monthly pass (D-945)', () => {
  it('a monthly pass resumes from next and restarts on the first of a month', async () => {
    const bucket = createMemoryBucket();
    const notClient = await legistarErrorAnswer('not_client');
    const script = (url: URL) => (clientOf(url) === DISCOVERY_OPENER ? json([]) : notClient);
    const first = monthly(bucket, '2025-12-20T09:29:00.000Z', script);
    await writeParsedListing(first.ctx, TOWNS);
    const names = discoverNames(discoveryUniverse(TOWNS, new Map()), [], []).map((e) => e.name);
    expect(names).toHaveLength(12);

    // The first run of the month builds the list; the opener and four probes fill its budget of 5.
    const one = await continueMonthlyDiscovery(first.ctx, {
      files: NO_LISTED,
      budget: 5,
      openHost: true,
    });
    expect(one).toMatchObject({ stopped: 'budget', month: '2025-12', next: 4, total: 12 });
    expect(await progressOf(bucket)).toEqual({
      version: 1,
      month: '2025-12',
      names,
      next: 4,
      done: false,
    });
    expect(probedNames(first.fetcher)).toEqual(names.slice(0, 4));

    // The next day continues at next, with no opener once the run has asked the host.
    const second = monthly(bucket, '2025-12-21T09:29:00.000Z', script);
    const two = await continueMonthlyDiscovery(second.ctx, {
      files: NO_LISTED,
      budget: 5,
      openHost: false,
    });
    expect(two).toMatchObject({ stopped: 'budget', next: 9, requests: 5 });
    expect(probedNames(second.fetcher)).toEqual(names.slice(4, 9));
    const kept = await bucket.getJson(discoveryProbesKey('2025-12'), MonthlyProbesSchema);
    expect(kept?.answers.not_client).toBe(9);
    // An unlisted name that is not a client is counted, not kept.
    expect(kept?.probes).toEqual([]);

    // The first of the next month restarts the list; December's findings are written unfinished.
    const third = monthly(bucket, '2026-01-01T09:29:00.000Z', script);
    const restart = await continueMonthlyDiscovery(third.ctx, {
      files: NO_LISTED,
      budget: 5,
      openHost: false,
    });
    expect(restart).toMatchObject({ stopped: 'budget', month: '2026-01', next: 5 });
    expect(probedNames(third.fetcher)).toEqual(names.slice(0, 5));
    expect(await progressOf(bucket)).toMatchObject({ month: '2026-01', next: 5, done: false });
    const december = await bucket.getJson(discoveryFindingsKey('2025-12'), DiscoveryFindingsSchema);
    expect(december).toMatchObject({ month: '2025-12', complete: false, names: 12, probed: 9 });

    // A run with room finishes the month; a done month makes no request.
    const fourth = monthly(bucket, '2026-01-02T09:29:00.000Z', script);
    const done = await continueMonthlyDiscovery(fourth.ctx, {
      files: NO_LISTED,
      budget: 100,
      openHost: false,
    });
    expect(done).toMatchObject({ stopped: 'done', next: 12, requests: 7 });
    expect(await progressOf(bucket)).toMatchObject({ month: '2026-01', next: 12, done: true });
    const january = await bucket.getJson(discoveryFindingsKey('2026-01'), DiscoveryFindingsSchema);
    expect(january).toMatchObject({ complete: true, names: 12, probed: 12 });
    const fifth = monthly(bucket, '2026-01-03T09:29:00.000Z', script);
    const after = await continueMonthlyDiscovery(fifth.ctx, {
      files: NO_LISTED,
      budget: 100,
      openHost: true,
    });
    expect(after).toMatchObject({ stopped: 'done_before', requests: 0 });
    expect(fifth.fetcher.requests).toEqual([]);
  });

  it('a month with no pass and no census listing makes no request', async () => {
    const bucket = createMemoryBucket();
    const { ctx, fetcher } = monthly(bucket, '2025-12-20T09:29:00.000Z', () => json([]));
    const result = await continueMonthlyDiscovery(ctx, {
      files: NO_LISTED,
      budget: 100,
      openHost: true,
    });
    expect(result.stopped).toBe('census_gus_missing');
    expect(fetcher.requests).toEqual([]);
    expect(await bucket.getJson(DISCOVERY_PROGRESS_KEY, MonthlyProgressSchema)).toBeNull();
  });

  it('findings list new and departed clients', async () => {
    const bucket = createMemoryBucket();
    // seattle (listed) still answers with member votes; a2gov (listed) is no longer a client;
    // emeryville (listed) now needs a token; fixture-city (listed) has no event in a year;
    // fixture-acts (the label of a made-up city's website) is a new client.
    const replies = new Map([
      ...(await seattlePaths()),
      ...(await fixtureActsPaths()),
      ['/v1/fixture-city/Bodies', '[]'],
      ['/v1/fixture-city/Events', '[]'],
    ]);
    const notClient = await legistarErrorAnswer('not_client');
    const token = await legistarErrorAnswer('token_required');
    const answers = byPath(replies, notClient);
    const { ctx } = monthly(bucket, '2025-12-20T09:29:00.000Z', (url) =>
      clientOf(url) === 'emeryville' ? token : answers(url),
    );
    const acts = listingRow({
      pid6: '900301',
      unit_name: 'FIXTURE ACTS CITY',
      population: 10_000,
      web_address: 'fixture-acts.zz.us',
    });
    await writeParsedListing(ctx, [acts]);
    const result = await continueMonthlyDiscovery(ctx, {
      files: localFiles(),
      budget: 200,
      openHost: true,
    });
    expect(result).toMatchObject({ stopped: 'done', total: 9 });
    const findings = await bucket.getJson(discoveryFindingsKey('2025-12'), DiscoveryFindingsSchema);
    expect(findings).toMatchObject({
      month: '2025-12',
      complete: true,
      names: 9,
      probed: 9,
      answers: { ok: 3, not_client: 5, token_required: 1, events_not_public: 0, error: 0 },
      new_clients: [
        {
          client: 'fixture-acts',
          pid6: '900301',
          state: 'ZZ',
          main_body_id: '1',
          status: 'actions_only',
        },
      ],
      departed: [
        { client: 'a2gov', answer: 'not_client', status: null },
        { client: 'emeryville', answer: 'token_required', status: 'token_required' },
        { client: 'fixture-city', answer: 'ok', status: 'no_recent_events' },
      ],
      token_clients: ['emeryville'],
    });
    // Seattle still answers: neither new nor departed.
    expect(JSON.stringify(findings?.new_clients)).not.toContain('"seattle"');
    expect(findings?.departed.map((row) => row.client)).not.toContain('seattle');
  });
});
