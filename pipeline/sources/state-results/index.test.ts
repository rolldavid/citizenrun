// History mode of the state results exports (PIPE-results-state with amendment A1): every archived
// election since the year given is asked for and read, an archived row is certified only as A1
// says, and each year's counts are reported. The detail XMLs are made-up fixtures.
import { describe, expect, it } from 'vitest';
import type { ParseContext } from '../../filings/types.ts';
import type { PipelineEnv } from '../../env.ts';
import type { DataBucket } from '../../lib/bucket.ts';
import { ForbiddenHostError } from '../../lib/fetch/errors.ts';
import type { FetchRequest, Fetcher } from '../../lib/fetch/types.ts';
import { NO_FETCHER, createRunContext } from '../../lib/runner.ts';
import type { RunContext } from '../../lib/runner.ts';
import { storedZip } from '../../lib/zip.fixtures.ts';
import { foldUnitName } from '../../stages/contests/resolve.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { claritySource, currentVersionUrl } from './clarity.ts';
import type { ClarityElection } from './clarity.ts';
import type { InventoryResolveContext } from './contest.ts';
import {
  CLARITY_COUNTY_STATES,
  COUNTY_TABLE_STATES,
  ENHANCED_VOTING_STATES,
  RESULTS_STATES,
  STATE_RESULTS_SOURCES,
  certifiedOf,
  isArchivedDate,
  runStateResults,
  yearCounts,
} from './index.ts';
import type { ArchivedContest } from './index.ts';
import { fetchPage } from './read.ts';
import { downloadExport } from './store.ts';
import type { ResultsSourceId, StateResultsSource } from './types.ts';

const ENV: PipelineEnv = Object.freeze({
  DATA_BUCKET: 'fixture',
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'fixture',
  DATA_SECRET_ACCESS_KEY: 'fixture',
  S3_FORCE_PATH_STYLE: true,
  LOG_LEVEL: 'error',
  PIPELINE_RUN_ID: 'fixture-run',
  FEC_API_KEY: null,
  PIPELINE_SCRATCH_URL: null,
  ANTHROPIC_API_KEY: null,
  AI_BUDGET_USD: null,
  AI_LABELS_BUDGET_USD: null,
  isCi: false,
});

const NOW = '2026-12-14T17:00:00.000Z';
const PRIMARY_2018 = '2018-05-15';
const MUNICIPAL_2023 = '2023-11-07';
const SLUG = 'pa-fixtureville-city-mayor';
const UNIT = 'census:990001';

/** Two made-up county sites of a made-up Pennsylvania county, one per election. */
const SITES: Readonly<Record<string, string>> = {
  [PRIMARY_2018]: 'https://results.enr.clarityelections.com/PA/Fixture/900001/',
  [MUNICIPAL_2023]: 'https://results.enr.clarityelections.com/PA/Fixture/900002/',
};

function entry(date: string): ClarityElection {
  return {
    state: 'PA',
    county_fips: '42999',
    election_date: date,
    kind: null,
    site_url: SITES[date] ?? '',
    found_on: 'https://example.test/past-results',
    found_on_read: '2026-12-14',
  };
}

/** A made-up county detail XML with one mayor contest. */
function detailZip(electionName: string, votes: readonly [number, number]): Buffer {
  const xml =
    '<?xml version="1.0"?>\r\n<ElectionResult>\r\n' +
    `<ElectionName>${electionName}</ElectionName>\r\n<Region>Fixture</Region>\r\n` +
    '<Contest key="1" text="FIXTUREVILLE CITY MAYOR" voteFor="1">\r\n' +
    `<Choice key="1" text="Fixture Candidate A" totalVotes="${String(votes[0])}" />\r\n` +
    `<Choice key="2" text="Fixture Candidate B" totalVotes="${String(votes[1])}" />\r\n` +
    '</Contest>\r\n</ElectionResult>\r\n';
  return storedZip([{ name: 'detail.xml', data: Buffer.from(xml, 'utf8') }]);
}

const ZIPS: Readonly<Record<string, Buffer>> = {
  [PRIMARY_2018]: detailZip('2018 General Primary Election', [300, 200]),
  [MUNICIPAL_2023]: detailZip('2023 Municipal Election - Official Results', [410, 390]),
};

/** Answers each site's current_ver.txt with `1` and its detail archive with its date's fixture. */
function fixtureFetcher(bucket: DataBucket): Fetcher & { requests: FetchRequest[] } {
  const requests: FetchRequest[] = [];
  return {
    requests,
    async fetch(req) {
      requests.push(req);
      const key = 'cache/raw/fixture-current-ver.txt';
      const written = await bucket.putBytes(key, Buffer.from('1\r\n'), 'text/plain');
      return {
        kind: 'ok',
        finalUrl: req.url,
        status: 200,
        contentType: 'text/plain',
        etag: null,
        lastModified: null,
        sha256: written.sha256,
        bytes: written.bytes,
        cacheKey: key,
      };
    },
    async download(req, key) {
      requests.push(req);
      const date = Object.keys(SITES).find((d) => req.url.startsWith(SITES[d] ?? '-'));
      const zip = date === undefined ? undefined : ZIPS[date];
      if (zip === undefined) return { kind: 'error', status: 404, reason: 'http_status' };
      const written = await bucket.putBytes(key, zip, 'application/zip');
      return {
        kind: 'ok',
        finalUrl: req.url,
        status: 200,
        contentType: 'application/zip',
        etag: null,
        lastModified: null,
        sha256: written.sha256,
        bytes: written.bytes,
        cacheKey: key,
      };
    },
    stream: () => Promise.reject(new Error('the source streams nothing')),
  };
}

function runOf(bucket: DataBucket, fetcher: Fetcher): { ctx: RunContext; raw: () => string } {
  const captured = captureLogger();
  const ctx = createRunContext({
    env: ENV,
    now: new Date(NOW),
    bucket,
    fetcher,
    log: captured.log,
  });
  return { ctx, raw: () => captured.lines.map((line) => line.raw).join('\n') };
}

/** The made-up city's mayor, with no election in the window: both results are archived. */
function parseContext(ctx: RunContext): ParseContext {
  return {
    state: 'PA',
    today: ctx.today,
    checkedAt: ctx.now.toISOString(),
    jurisdictions: [],
    districts: [],
    offices: [
      {
        slug: SLUG,
        title: 'Mayor',
        jurisdictionKey: UNIT,
        districtKey: 'tiger:place:4299001',
        officeTypeId: 'mayor',
        seats: 1,
        placeholder: false,
      },
    ],
    elections: [],
    tracks: [],
    officeholders: [],
  };
}

const INVENTORY: InventoryResolveContext = {
  rules: [
    {
      state: 'PA',
      source: 'clarity-enr',
      office_pattern: '^(?<unit>.+) CITY MAYOR$',
      office_type_id: 'mayor',
      unit_kind: 'city',
      unit_from: 'unit',
      strip_words: ['city'],
      district_from: 'none',
      title: 'Mayor',
    },
  ],
  units: [
    {
      key: UNIT,
      kind: 'city',
      name: 'Fixtureville city',
      folded: foldUnitName('Fixtureville city', []),
      countyGeoids: ['42999'],
      active: true,
    },
  ],
  offices: [
    {
      slug: SLUG,
      identity: `${UNIT}|mayor|tiger:place:4299001`,
      jurisdiction_key: UNIT,
      office_type_id: 'mayor',
      district_key: 'tiger:place:4299001',
      title: 'Mayor',
    },
  ],
};

function source() {
  return claritySource(
    'PA',
    'county',
    () => Promise.resolve([entry(PRIMARY_2018), entry(MUNICIPAL_2023)]),
    'Official Results',
  );
}

async function run(
  bucket: DataBucket,
  fetcher: Fetcher,
  opts: {
    history?: { fromYear: number };
    archivedCertification?: (contest: ArchivedContest) => string | null;
  },
) {
  const { ctx, raw } = runOf(bucket, fetcher);
  const outcome = await runStateResults(ctx, 'PA', {
    parseContext: parseContext(ctx),
    certificationByElectionKey: new Map(),
    inventory: INVENTORY,
    sources: [source()],
    ...opts,
  });
  return { outcome, raw };
}

function yearDetail(
  checks: readonly { name: string; detail: string }[] | undefined,
  year: string,
): unknown {
  const check = checks?.find((c) => c.name === `results_export:PA:${year}`);
  return check === undefined ? undefined : JSON.parse(check.detail);
}

describe('history mode', () => {
  it('stores an inventory-only export without using its tallies for votes, certification or margins', async () => {
    const bucket = createMemoryBucket();
    const { ctx } = runOf(bucket, fixtureFetcher(bucket));
    const outcome = await runStateResults(ctx, 'PA', {
      parseContext: parseContext(ctx),
      certificationByElectionKey: new Map(),
      inventory: INVENTORY,
      sources: [{ ...source(), inventoryOnly: true }],
      history: { fromYear: 2018 },
    });
    expect(outcome.rows).toEqual([]);
    expect(JSON.parse(outcome.check.detail)).toMatchObject({
      status: 'loaded',
      dates: 2,
      contests: 0,
    });
  });

  it('reads a 2018 primary and a 2023 municipal election from their archives', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fixtureFetcher(bucket);
    const { outcome, raw } = await run(bucket, fetcher, { history: { fromYear: 2018 } });
    // Each archived site: its version, then its detail archive.
    expect(fetcher.requests.map((r) => r.url)).toEqual([
      currentVersionUrl(SITES[PRIMARY_2018] ?? ''),
      `${SITES[PRIMARY_2018] ?? ''}1/reports/detailxml.zip`,
      currentVersionUrl(SITES[MUNICIPAL_2023] ?? ''),
      `${SITES[MUNICIPAL_2023] ?? ''}1/reports/detailxml.zip`,
    ]);
    expect(fetcher.requests.every((r) => r.class === 'adapter' && r.state === 'PA')).toBe(true);
    expect(outcome.rows.map((r) => [r.source_key, r.kind, r.winner_votes, r.margin_votes])).toEqual(
      [
        [`${SLUG}|${PRIMARY_2018}|primary|`, 'primary', 300, 100],
        [`${SLUG}|${MUNICIPAL_2023}|general|`, 'general', 410, 20],
      ],
    );
    expect(JSON.parse(outcome.check.detail)).toMatchObject({ status: 'loaded', dates: 2 });
    // Counts only reach the log: no contest or candidate name.
    expect(raw()).not.toContain('Fixture Candidate');
    expect(raw()).not.toContain('FIXTUREVILLE');
  });

  it('an archived election whose export carries the certified label is certified', async () => {
    const bucket = createMemoryBucket();
    const { outcome } = await run(bucket, fixtureFetcher(bucket), {
      history: { fromYear: 2018 },
      archivedCertification: () => null,
    });
    const municipal = outcome.rows.find((r) => r.election_date === MUNICIPAL_2023);
    expect(municipal?.certified).toBe(true);
    expect(municipal?.election_key).toBeNull();
    expect(yearDetail(outcome.yearChecks, '2023')).toEqual({
      contests: 1,
      placed: 1,
      unplaced: 0,
      skipped: 0,
      certified: 1,
      archived_uncertified: 0,
    });
  });

  it('one without a mark whose rules year is not served stays uncertified and is counted', async () => {
    const bucket = createMemoryBucket();
    const asked: ArchivedContest[] = [];
    const { outcome } = await run(bucket, fixtureFetcher(bucket), {
      history: { fromYear: 2018 },
      archivedCertification: (contest) => {
        asked.push(contest);
        return null;
      },
    });
    const primary = outcome.rows.find((r) => r.election_date === PRIMARY_2018);
    expect(primary?.certified).toBe(false);
    // The export carrying the label is never asked about; the one without it is.
    expect(asked).toEqual([{ officeSlug: SLUG, date: PRIMARY_2018, kind: 'primary', party: null }]);
    expect(yearDetail(outcome.yearChecks, '2018')).toEqual({
      contests: 1,
      placed: 1,
      unplaced: 0,
      skipped: 0,
      certified: 0,
      archived_uncertified: 1,
    });
  });

  it('one without a mark is certified once the served rules year has passed its date', async () => {
    const bucket = createMemoryBucket();
    const { outcome } = await run(bucket, fixtureFetcher(bucket), {
      history: { fromYear: 2018 },
      archivedCertification: () => '2018-06-04',
    });
    expect(outcome.rows.find((r) => r.election_date === PRIMARY_2018)?.certified).toBe(true);
    expect(yearDetail(outcome.yearChecks, '2018')).toMatchObject({
      certified: 1,
      archived_uncertified: 0,
    });
  });

  it('asks for nothing before the year given and still reads what is stored before it', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fixtureFetcher(bucket);
    await run(bucket, fetcher, { history: { fromYear: 2018 } });
    const later = fixtureFetcher(bucket);
    const { outcome } = await run(bucket, later, { history: { fromYear: 2020 } });
    // Both are stored already: nothing is asked again, and the 2018 primary, outside the window,
    // is still read.
    expect(later.requests).toEqual([]);
    expect(outcome.rows.map((r) => r.election_date)).toEqual([PRIMARY_2018, MUNICIPAL_2023]);
    expect(yearDetail(outcome.yearChecks, '2018')).toMatchObject({ contests: 1, placed: 1 });
  });

  it('a history run leaves the rows outside its window as a scheduled run gives them', async () => {
    const bucket = createMemoryBucket();
    // A 2018 history run stores both elections; a scheduled run then reads both.
    await run(bucket, fixtureFetcher(bucket), { history: { fromYear: 2018 } });
    const scheduled = await run(bucket, fixtureFetcher(bucket), {});
    expect(scheduled.outcome.rows.map((r) => r.election_date)).toEqual([
      PRIMARY_2018,
      MUNICIPAL_2023,
    ]);
    // A history run whose window starts after the 2018 primary keeps that row as it was, and
    // never gives fewer rows than the scheduled run.
    const narrow = await run(bucket, fixtureFetcher(bucket), { history: { fromYear: 2023 } });
    expect(narrow.outcome.rows).toEqual(scheduled.outcome.rows);
    expect(narrow.outcome.yearChecks).toEqual(scheduled.outcome.yearChecks);
  });

  it('without history mode only the due window is asked for, and every stored export is read', async () => {
    const bucket = createMemoryBucket();
    const quiet = fixtureFetcher(bucket);
    const first = await run(bucket, quiet, {});
    expect(quiet.requests).toEqual([]);
    expect(first.outcome.rows).toEqual([]);
    // Once a history run stored them, a scheduled run reads both without asking.
    await run(bucket, fixtureFetcher(bucket), { history: { fromYear: 2018 } });
    const scheduled = fixtureFetcher(bucket);
    const { outcome } = await run(bucket, scheduled, {});
    expect(scheduled.requests).toEqual([]);
    expect(outcome.rows.map((r) => r.election_date)).toEqual([PRIMARY_2018, MUNICIPAL_2023]);
  });
});

describe('a refused host', () => {
  const REFUSED = 'refused.example.test';

  /** The fixture fetcher, refusing every request to REFUSED as the fetcher refuses a forbidden host. */
  function refusingFetcher(bucket: DataBucket): Fetcher & { requests: FetchRequest[] } {
    const inner = fixtureFetcher(bucket);
    const refuse = (url: string): void => {
      const host = new URL(url).hostname;
      if (host === REFUSED) throw new ForbiddenHostError(host);
    };
    return {
      requests: inner.requests,
      async fetch(req) {
        await Promise.resolve();
        refuse(req.url);
        return inner.fetch(req);
      },
      async download(req, key) {
        await Promise.resolve();
        refuse(req.url);
        return inner.download(req, key);
      },
      stream: (req, consume) => inner.stream(req, consume),
    };
  }

  /** A made-up export source of the state on the refused host, counting its calls. */
  function refusedSource(id: string, listsDates: boolean) {
    const calls = { listDates: 0, fetchDate: 0 };
    const made: StateResultsSource = {
      id: id as ResultsSourceId,
      state: 'PA',
      status: 'export',
      resolver: 'inventory',
      certifiedLabel: null,
      parserVersion: 1,
      async listDates(ctx) {
        calls.listDates += 1;
        if (!listsDates) return [PRIMARY_2018, MUNICIPAL_2023];
        await fetchPage(ctx, made, `https://${REFUSED}/elections`);
        return null;
      },
      fetchDate(ctx, date, previous) {
        calls.fetchDate += 1;
        return downloadExport(ctx, made, {
          date,
          url: `https://${REFUSED}/results/${date}.csv`,
          fileName: 'results.csv',
          previous,
        });
      },
      parse: () => Promise.resolve([]),
    };
    return { source: made, calls };
  }

  it("is the source's refusal: no further request to it, and the state's other sources still run", async () => {
    const bucket = createMemoryBucket();
    const fetcher = refusingFetcher(bucket);
    const listing = refusedSource('zz-refused-listing', true);
    const download = refusedSource('zz-refused-download', false);
    const { ctx, raw } = runOf(bucket, fetcher);
    const outcome = await runStateResults(ctx, 'PA', {
      parseContext: parseContext(ctx),
      certificationByElectionKey: new Map(),
      inventory: INVENTORY,
      history: { fromYear: 2018 },
      sources: [listing.source, download.source, source()],
    });
    // A refused listing asks for no date; a refused download asks for no second date.
    expect(listing.calls).toEqual({ listDates: 1, fetchDate: 0 });
    expect(download.calls).toEqual({ listDates: 1, fetchDate: 1 });
    expect(fetcher.requests.some((r) => new URL(r.url).hostname === REFUSED)).toBe(false);
    // The Clarity source after them reads both elections.
    expect(outcome.rows.map((r) => r.election_date)).toEqual([PRIMARY_2018, MUNICIPAL_2023]);
    const checks = new Map((outcome.checks ?? []).map((c) => [c.name, c] as const));
    for (const id of ['zz-refused-listing', 'zz-refused-download']) {
      const check = checks.get(`results_export:PA:${id}`);
      expect(check?.passed).toBe(true);
      expect(JSON.parse(check?.detail ?? '{}')).toMatchObject({ status: 'robots', dates: 0 });
    }
    expect(raw().match(/results_export\.refused/g)).toHaveLength(2);
  });
});

describe('year counts', () => {
  it('counts contests, placed, unplaced, skipped, certified and archived uncertified rows', () => {
    const row = (date: string, certified: boolean) =>
      ({ election_date: date, certified }) as Parameters<typeof yearCounts>[1][number];
    const counts = yearCounts(
      [
        { years: new Map([['2018', { contests: 5, skipped: 1 }]]) },
        { years: new Map([['2026', { contests: 2, skipped: 0 }]]) },
      ],
      [row('2018-05-15', true), row('2018-11-06', false), row('2026-11-03', false)],
      '2026-12-14',
    );
    expect(Object.fromEntries(counts)).toEqual({
      '2018': {
        contests: 5,
        placed: 2,
        unplaced: 2,
        skipped: 1,
        certified: 1,
        archived_uncertified: 1,
      },
      // A row in the window that is not certified yet is not archived.
      '2026': {
        contests: 2,
        placed: 1,
        unplaced: 1,
        skipped: 0,
        certified: 0,
        archived_uncertified: 0,
      },
    });
  });

  it('an election older than 400 days is archived', () => {
    expect(isArchivedDate('2025-11-08', '2026-12-14')).toBe(true);
    expect(isArchivedDate('2025-11-09', '2026-12-14')).toBe(false);
  });
});

describe('the registered sources', () => {
  it('statewide sources first, then county adapters, county Clarity and Enhanced Voting sites', () => {
    expect(STATE_RESULTS_SOURCES.CA?.map((s) => s.id)).toEqual([
      'ca-sos-results',
      'ca-ceda-city-results',
      'ca-ceda-school-results',
      'ca-county-results',
      'enhanced-voting',
    ]);
    expect(STATE_RESULTS_SOURCES.IL?.map((s) => s.id)).toEqual([
      'il-sbe-results',
      'clarity-enr',
      'enhanced-voting',
    ]);
    expect(STATE_RESULTS_SOURCES.MD?.map((s) => s.id)).toEqual([
      'md-sbe-results',
      'md-sbe-results-dem',
      'md-sbe-results-rep',
      'md-sbe-results-np',
    ]);
    expect(STATE_RESULTS_SOURCES.PA?.map((s) => s.id)).toEqual(['pa-dos-results', 'clarity-enr']);
    for (const state of COUNTY_TABLE_STATES) {
      expect(STATE_RESULTS_SOURCES[state]?.some((s) => s.id.endsWith('-county-results'))).toBe(
        true,
      );
    }
    for (const state of [...CLARITY_COUNTY_STATES, ...ENHANCED_VOTING_STATES]) {
      expect(RESULTS_STATES).toContain(state);
    }
    expect(STATE_RESULTS_SOURCES.NY?.map((s) => s.id)).toEqual([
      'ny-sboe-results',
      'ny-nyc-boe-results',
      'enhanced-voting',
    ]);
    // County sources, KY county recaps, city recaps, Montana category pages, and Wisconsin LTSB slices store several exports per date.
    for (const list of Object.values(STATE_RESULTS_SOURCES)) {
      for (const s of list) {
        const multiple =
          s.id === 'ky-sbe-results' ||
          s.id === 'mt-results' ||
          s.id === 'nj-dos-results' ||
          s.id === 'ny-nyc-boe-results' ||
          s.id === 'tx-sos-results' ||
          s.id === 'wi-wec-results' ||
          s.id === 'clarity-enr' ||
          s.id === 'enhanced-voting' ||
          s.id.endsWith('-county-results');
        expect(s.severalPerDate === true, s.id).toBe(multiple);
      }
    }
  });

  it('a listing that needs a request reads nothing in a run with no fetcher', async () => {
    const bucket = createMemoryBucket();
    const ctx = createRunContext({
      env: ENV,
      now: new Date(NOW),
      bucket,
      fetcher: NO_FETCHER,
      log: captureLogger().log,
    });
    // Alaska's listing is its results page; Connecticut's its archive's search page.
    for (const state of ['AK', 'CT'] as const) {
      const [first] = STATE_RESULTS_SOURCES[state] ?? [];
      expect(await first?.listDates(ctx)).toBeNull();
    }
  });
});

describe('certifiedOf', () => {
  const contest = {
    officeSlug: 'zz-mayor',
    kind: 'general' as const,
    party: null,
    electionKey: 'zz-mayor|2026-11-03|general|',
  };

  it('requires fetchedAt strictly after certifiedOn when a statutory date exists', () => {
    const certification = new Map([[contest.electionKey, '2026-11-17']]);
    expect(
      certifiedOf({
        today: '2026-11-20',
        contest,
        date: '2026-11-03',
        fetchedAt: '2026-11-04T04:00:00.000Z',
        certifiedStated: true,
        certification,
        archivedCertification: null,
      }),
    ).toBe(false);
    expect(
      certifiedOf({
        today: '2026-11-20',
        contest,
        date: '2026-11-03',
        fetchedAt: '2026-11-17T23:00:00.000Z',
        certifiedStated: false,
        certification,
        archivedCertification: null,
      }),
    ).toBe(false);
    expect(
      certifiedOf({
        today: '2026-11-20',
        contest,
        date: '2026-11-03',
        fetchedAt: '2026-11-18T08:00:00.000Z',
        certifiedStated: false,
        certification,
        archivedCertification: null,
      }),
    ).toBe(true);
  });

  it('accepts recent certifiedStated exports without a statutory date only when fetched more than 2 days after election day', () => {
    expect(
      certifiedOf({
        today: '2026-11-20',
        contest,
        date: '2026-11-03',
        fetchedAt: '2026-11-05T12:00:00.000Z',
        certifiedStated: true,
        certification: new Map(),
        archivedCertification: null,
      }),
    ).toBe(false);
    expect(
      certifiedOf({
        today: '2026-11-20',
        contest,
        date: '2026-11-03',
        fetchedAt: '2026-11-06T08:00:00.000Z',
        certifiedStated: true,
        certification: new Map(),
        archivedCertification: null,
      }),
    ).toBe(true);
    expect(
      certifiedOf({
        today: '2026-11-20',
        contest,
        date: '2026-11-03',
        fetchedAt: '2026-11-18T08:00:00.000Z',
        certifiedStated: false,
        certification: new Map(),
        archivedCertification: null,
      }),
    ).toBe(false);
  });
});
