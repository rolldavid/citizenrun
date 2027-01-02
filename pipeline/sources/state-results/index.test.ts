import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { mtCountyResults, mtCountyUrl } from './mt.ts';
// History mode of the state results exports (PIPE-results-state with amendment A1): every archived
// election since the year given is asked for and read, an archived row is certified only as A1
// says, and each year's counts are reported. The detail XMLs are made-up fixtures.
import { describe, expect, it, vi } from 'vitest';
import { office } from '../../bundle/testing/rows.ts';
import type { ParseContext } from '../../filings/types.ts';
import { encodeNdjsonGz } from '../../lib/ndjson.ts';
import { StageMetaSchema } from '../../lib/runner.ts';
import { deriveHolders } from '../../stages/derive/holders.ts';
import type { PipelineEnv } from '../../env.ts';
import { bucketKeys } from '../../lib/bucket.ts';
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
  dueUntilCertified,
  isArchivedDate,
  latestArchivedBallotCertificationDate,
  runStateResults,
  stillUncertified,
  yearCounts,
} from './index.ts';
import type { ArchivedContest } from './index.ts';
import { fetchPage } from './read.ts';
import { SOURCE as mnSosResults } from './mn.ts';
import { ndEnrResults } from './nd-enr.ts';
import { ndResults } from './nd.ts';
import { ExportSidecarSchema, downloadExport, exportKey } from './store.ts';
import type { ResultsSourceId, StateResultsSource } from './types.ts';
import * as verifiedSaves from './verified-saves.ts';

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

function runOf(
  bucket: DataBucket,
  fetcher: Fetcher,
  now: string = NOW,
): { ctx: RunContext; raw: () => string } {
  const captured = captureLogger();
  const ctx = createRunContext({
    env: ENV,
    now: new Date(now),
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
    sources?: readonly StateResultsSource[];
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
    const noBackfill = { sources: [{ ...source(), backfillListedDates: false }] };
    const first = await run(bucket, quiet, noBackfill);
    expect(quiet.requests).toEqual([]);
    expect(first.outcome.rows).toEqual([]);
    // Once a history run stored them, a scheduled run reads both without asking.
    await run(bucket, fixtureFetcher(bucket), { ...noBackfill, history: { fromYear: 2018 } });
    const scheduled = fixtureFetcher(bucket);
    const { outcome } = await run(bucket, scheduled, noBackfill);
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
    expect(STATE_RESULTS_SOURCES.AK?.map((s) => s.id)).toEqual([
      'ak-doe-results',
      'ak-county-results',
    ]);
    expect(STATE_RESULTS_SOURCES.CA?.map((s) => s.id)).toEqual([
      'ca-sos-results',
      'ca-ceda-city-results',
      'ca-ceda-school-results',
      'ca-county-results',
      'enhanced-voting',
      'civera-archives',
      'ca-county-files',
      'county-archive-official',
    ]);
    // California county sources backfill listed past dates (such as the June 2026 primary) during scheduled runs.
    for (const id of ['ca-county-results', 'enhanced-voting'] as const) {
      expect(STATE_RESULTS_SOURCES.CA?.find((s) => s.id === id)?.backfillListedDates, id).toBe(
        true,
      );
    }
    expect(STATE_RESULTS_SOURCES.IL?.map((s) => s.id)).toEqual([
      'il-sbe-results',
      'il-regional-enr',
      'il-electionstats-results',
      'il-liberty-txt',
      'il-county-results',
      'il-platinum-results',
      'il-kane-results',
      'county-local-vote-papers',
      'clarity-enr',
      'enhanced-voting',
    ]);
    expect(STATE_RESULTS_SOURCES.MD?.map((s) => s.id)).toEqual([
      'md-sbe-results',
      'md-sbe-results-dem',
      'md-sbe-results-rep',
      'md-sbe-results-np',
      'md-municipal-results',
    ]);
    expect(STATE_RESULTS_SOURCES.NE?.map((s) => s.id)).toEqual([
      'ne-sos-results',
      'ne-canvass-book',
      'ne-county-results',
      'county-archive-official',
    ]);
    expect(STATE_RESULTS_SOURCES.WY?.map((s) => s.id)).toEqual([
      'wy-sos-results',
      'wy-county-results',
      'wy-november-canvass',
    ]);
    expect(STATE_RESULTS_SOURCES.PA?.map((s) => s.id)).toEqual([
      'pa-dos-results',
      'pa-county-results',
      'clarity-enr',
    ]);
    for (const state of COUNTY_TABLE_STATES) {
      expect(STATE_RESULTS_SOURCES[state]?.some((s) => s.id.endsWith('-county-results'))).toBe(
        true,
      );
    }
    for (const state of [...CLARITY_COUNTY_STATES, ...ENHANCED_VOTING_STATES]) {
      expect(RESULTS_STATES).toContain(state);
    }
    expect(STATE_RESULTS_SOURCES.KS?.map((s) => s.id)).toEqual([
      'ks-sos-results',
      'ks-local-results',
      'openelections-county-officers',
      'county-archive-official',
    ]);
    expect(STATE_RESULTS_SOURCES.NY?.map((s) => s.id)).toEqual([
      'ny-sboe-results',
      'ny-nyc-boe-results',
      'ny-otsego-results',
      'ny-greene-results',
      'ny-oswego-results',
      'ny-schoharie-results',
      'ny-seneca-results',
      'ny-dutchess-results',
      'ny-westchester-canvass',
      'ny-monroe-villages',
      'county-local-vote-papers',
      'enhanced-voting',
      'county-archive-official',
    ]);
    // County sources, American Samoa multi-PDF exports, KY county recaps, city recaps, Montana category pages, and Wisconsin LTSB slices store several exports per date.
    for (const list of Object.values(STATE_RESULTS_SOURCES)) {
      for (const s of list) {
        const multiple =
          s.id === 'as-eo' ||
          s.id === 'il-regional-enr' ||
          s.id === 'co-sos-results' ||
          s.id === 'il-electionstats-results' ||
          s.id === 'il-liberty-txt' ||
          s.id === 'il-platinum-results' ||
          s.id === 'ks-local-results' ||
          s.id === 'ky-sbe-results' ||
          s.id === 'ma-town-results' ||
          s.id === 'me-sos-results' ||
          s.id === 'mn-sos-results' ||
          s.id === 'mt-results' ||
          s.id === 'nh-sos-results' ||
          s.id === 'nj-dos-results' ||
          s.id === 'nj-gloucester-civera' ||
          s.id === 'ny-nyc-boe-results' ||
          s.id === 'sc-results' ||
          s.id === 'tx-may-2026-districts' ||
          s.id === 'tx-sos-results' ||
          s.id === 'wi-wec-results' ||
          s.id === 'wv-sos-results' ||
          s.id === 'clarity-enr' ||
          s.id === 'enhanced-voting' ||
          s.id === 'county-archive-official' ||
          s.id === 'county-local-vote-papers' ||
          s.id === 'mi-county-pdfs' ||
          s.id === 'wi-county-canvass' ||
          s.id === 'oh-county-canvass' ||
          s.id === 'md-municipal-results' ||
          s.id === 'wy-november-canvass' ||
          s.id === 'civera-archives' ||
          s.id === 'ca-county-files' ||
          s.id === 'tn-county-canvass' ||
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

  it('accepts verifiedAt strictly after certifiedOn when a stored copy was verified unchanged on 304', () => {
    const certification = new Map([[contest.electionKey, '2026-12-28']]);
    expect(
      certifiedOf({
        today: '2026-12-29',
        contest,
        date: '2026-12-12',
        fetchedAt: '2026-12-28T18:00:00.000Z',
        verifiedAt: null,
        certifiedStated: false,
        certification,
        archivedCertification: null,
      }),
    ).toBe(false);
    expect(
      certifiedOf({
        today: '2026-12-29',
        contest,
        date: '2026-12-12',
        fetchedAt: '2026-12-28T18:00:00.000Z',
        verifiedAt: '2026-12-29T13:00:00.000Z',
        certifiedStated: false,
        certification,
        archivedCertification: null,
      }),
    ).toBe(true);
  });

  it('consults state rules immediately for a 2026-11-03 NC county contest without a stage-4 election row', () => {
    const ncContest = {
      officeSlug: 'nc-cumberland-county-clerk-of-superior-court',
      kind: 'general' as const,
      party: null,
      electionKey: null,
    };
    const ncCountyCanvass = () => '2026-11-13';
    // Before canvass day: not certified.
    expect(
      certifiedOf({
        today: '2026-11-13',
        contest: ncContest,
        date: '2026-11-03',
        fetchedAt: '2026-11-13T18:00:00.000Z',
        certifiedStated: false,
        certification: new Map(),
        archivedCertification: ncCountyCanvass,
        state: 'NC',
      }),
    ).toBe(false);
    // Export fetched before canvass day: still not certified even once today > canvass day.
    expect(
      certifiedOf({
        today: '2026-12-29',
        contest: ncContest,
        date: '2026-11-03',
        fetchedAt: '2026-11-04T06:00:00.000Z',
        certifiedStated: false,
        certification: new Map(),
        archivedCertification: ncCountyCanvass,
        state: 'NC',
      }),
    ).toBe(false);
    // Export fetched after canvass day: certified immediately without waiting 400 days.
    expect(
      certifiedOf({
        today: '2026-12-29',
        contest: ncContest,
        date: '2026-11-03',
        fetchedAt: '2026-11-25T12:00:00.000Z',
        certifiedStated: false,
        certification: new Map(),
        archivedCertification: ncCountyCanvass,
        state: 'NC',
      }),
    ).toBe(true);
  });

  it('falls back to the latest statutory certification date of the same ballot except in AK, AR, CO, CT, and ID', () => {
    const ballotCertification = new Map([
      ['nc-wake-county-sheriff|2026-11-03|general|', '2026-11-13'],
      ['nc-governor|2026-11-03|general|', '2026-11-24'],
      ['nc-other-date|2026-03-03|primary|', '2026-03-13'],
    ]);
    const ncUnruled = {
      officeSlug: 'nc-unscheduled-board',
      kind: 'general' as const,
      party: null,
      electionKey: null,
    };
    // Before the latest same-ballot statutory date (2026-11-24): not certified.
    expect(
      certifiedOf({
        today: '2026-12-29',
        contest: ncUnruled,
        date: '2026-11-03',
        fetchedAt: '2026-11-15T12:00:00.000Z',
        certifiedStated: false,
        certification: ballotCertification,
        archivedCertification: () => null,
        state: 'NC',
      }),
    ).toBe(false);
    // After the latest same-ballot statutory date (2026-11-24): certified.
    expect(
      certifiedOf({
        today: '2026-12-29',
        contest: ncUnruled,
        date: '2026-11-03',
        fetchedAt: '2026-11-25T12:00:00.000Z',
        certifiedStated: false,
        certification: ballotCertification,
        archivedCertification: () => null,
        state: 'NC',
      }),
    ).toBe(true);
    // Never borrows another contest's certification day in AK, AR, CO, CT, or ID.
    for (const excluded of ['AK', 'AR', 'CO', 'CT', 'ID']) {
      const slug = `${excluded.toLowerCase()}-unruled-office`;
      const stateCerts = new Map([
        [`${excluded.toLowerCase()}-other|2026-11-03|general|`, '2026-11-13'],
      ]);
      expect(
        certifiedOf({
          today: '2026-12-29',
          contest: { officeSlug: slug, kind: 'general', party: null, electionKey: null },
          date: '2026-11-03',
          fetchedAt: '2026-12-01T12:00:00.000Z',
          certifiedStated: false,
          certification: stateCerts,
          archivedCertification: () => null,
          state: excluded,
        }),
        excluded,
      ).toBe(false);
    }
    // Colorado 7 April 2026 municipal winners certify via Colorado's own municipal rule (2026-04-22)
    // both with and without a stage-4 election row, without borrowing another contest's day.
    const coTown = {
      officeSlug: 'co-silverthorne-town-council',
      kind: 'general' as const,
      party: null,
      electionKey: null,
    };
    expect(
      certifiedOf({
        today: '2026-12-29',
        contest: coTown,
        date: '2026-04-07',
        fetchedAt: '2026-08-31T12:00:00.000Z',
        certifiedStated: false,
        certification: new Map(),
        archivedCertification: () => '2026-04-22',
        state: 'CO',
      }),
    ).toBe(true);
  });

  it('borrows archivedCertification from other same-ballot offices of the same kind for schedule-less offices, excluding primaries and no-borrow states', () => {
    const mayorContest = {
      officeSlug: 'nc-sample-town-mayor',
      kind: 'general' as const,
      party: null,
      electionKey: null,
    };
    const councilContest = {
      officeSlug: 'nc-sample-town-council',
      kind: 'general' as const,
      party: null,
      electionKey: null,
    };
    const boardContest = {
      officeSlug: 'nc-sample-county-board',
      kind: 'general' as const,
      party: null,
      electionKey: null,
    };
    const archivedCert = (c: { readonly officeSlug: string; readonly kind: string }) => {
      if (c.kind !== 'general') return null;
      if (c.officeSlug === councilContest.officeSlug) return '2025-11-14';
      if (c.officeSlug === boardContest.officeSlug) return '2025-11-18';
      return null;
    };
    const ballot = [mayorContest, councilContest, boardContest];
    expect(
      latestArchivedBallotCertificationDate('2025-11-04', 'general', ballot, archivedCert),
    ).toBe('2025-11-18');
    expect(
      latestArchivedBallotCertificationDate('2025-11-04', 'general_runoff', ballot, archivedCert),
    ).toBeNull();
    expect(
      latestArchivedBallotCertificationDate('2025-11-04', 'primary', ballot, archivedCert),
    ).toBeNull();

    // Before the latest archived same-ballot certification day (2025-11-18): NOT certified.
    expect(
      certifiedOf({
        today: '2027-01-01',
        contest: mayorContest,
        date: '2025-11-04',
        fetchedAt: '2025-11-15T12:00:00.000Z',
        certifiedStated: false,
        certification: new Map(),
        archivedCertification: archivedCert,
        state: 'NC',
        sameBallotContests: ballot,
      }),
    ).toBe(false);

    // After the latest archived same-ballot certification day (2025-11-18): certified even with an
    // empty stage-4 certification map (> 400 days old).
    expect(
      certifiedOf({
        today: '2027-01-01',
        contest: mayorContest,
        date: '2025-11-04',
        fetchedAt: '2025-12-01T12:00:00.000Z',
        certifiedStated: false,
        certification: new Map(),
        archivedCertification: archivedCert,
        state: 'NC',
        sameBallotContests: ballot,
      }),
    ).toBe(true);

    // Primaries stay out of same-ballot borrowing even if another contest on the date has a date.
    expect(
      certifiedOf({
        today: '2027-01-01',
        contest: {
          officeSlug: 'nc-sample-town-mayor',
          kind: 'primary',
          party: 'Democratic',
          electionKey: null,
        },
        date: '2025-11-04',
        fetchedAt: '2025-12-01T12:00:00.000Z',
        certifiedStated: false,
        certification: new Map([['nc-sample-town-council|2025-11-04|general|', '2025-11-14']]),
        archivedCertification: archivedCert,
        state: 'NC',
        sameBallotContests: ballot,
      }),
    ).toBe(false);

    // The five no-borrow states stay uncertified without a direct statutory certification date.
    for (const excluded of ['AK', 'AR', 'CO', 'CT', 'ID']) {
      expect(
        certifiedOf({
          today: '2027-01-01',
          contest: {
            officeSlug: `${excluded.toLowerCase()}-unscheduled-mayor`,
            kind: 'general',
            party: null,
            electionKey: null,
          },
          date: '2025-11-04',
          fetchedAt: '2025-12-01T12:00:00.000Z',
          certifiedStated: false,
          certification: new Map(),
          archivedCertification: (c) =>
            c.officeSlug === `${excluded.toLowerCase()}-scheduled-council` ? '2025-11-14' : null,
          state: excluded,
          sameBallotContests: [
            {
              officeSlug: `${excluded.toLowerCase()}-scheduled-council`,
              kind: 'general',
              party: null,
            },
          ],
        }),
        excluded,
      ).toBe(false);
    }
  });

  it('certifies unscheduled NC mayors on an archived 2025-11-04 export via same-ballot scheduled councils while keeping uncertified copies unseated', async () => {
    const unitKey = 'census:110034';
    const districtKey = 'tiger:place:3730260';
    const mayorSlug = 'nc-sample-town-mayor';
    const councilSlug = 'nc-sample-town-council';

    const ncInventory: InventoryResolveContext = {
      rules: [
        {
          state: 'NC',
          source: 'nc-enrs',
          office_pattern: '^(?<unit>.+) TOWN MAYOR$',
          office_type_id: 'mayor',
          unit_kind: 'city',
          unit_from: 'unit',
          strip_words: ['town'],
          district_from: 'none',
          title: 'Mayor',
        },
        {
          state: 'NC',
          source: 'nc-enrs',
          office_pattern: '^(?<unit>.+) TOWN COUNCIL$',
          office_type_id: 'city-council',
          unit_kind: 'city',
          unit_from: 'unit',
          strip_words: ['town'],
          district_from: 'none',
          title: 'Town Council',
        },
      ],
      units: [
        {
          key: unitKey,
          kind: 'city',
          name: 'Sample town',
          folded: foldUnitName('Sample town', []),
          countyGeoids: ['37001'],
          active: true,
        },
      ],
      offices: [
        {
          slug: mayorSlug,
          identity: `${unitKey}|mayor|${districtKey}`,
          jurisdiction_key: unitKey,
          office_type_id: 'mayor',
          district_key: districtKey,
          title: 'Mayor',
        },
        {
          slug: councilSlug,
          identity: `${unitKey}|city-council|${districtKey}`,
          jurisdiction_key: unitKey,
          office_type_id: 'city-council',
          district_key: districtKey,
          title: 'Town Council',
        },
      ],
    };

    const runWith = async (unofficial: boolean, fetchedAt = '2025-12-01T12:00:00.000Z') => {
      const bucket = createMemoryBucket();
      const ctx = createRunContext({
        env: ENV,
        now: new Date('2027-01-01T12:00:00.000Z'),
        bucket,
        fetcher: NO_FETCHER,
        log: captureLogger().log,
      });
      const objectKey = exportKey(
        { id: 'nc-enrs', state: 'NC' },
        '2025-11-04',
        fetchedAt.slice(0, 10),
        'results.csv',
      );
      const payload = Buffer.from('placeholder', 'utf8');
      const written = await bucket.putBytes(objectKey, payload, 'text/csv');
      await bucket.putJson(
        `${objectKey}.json`,
        {
          url: 'https://example.test/nc/2025-11-04.csv',
          fetched_at: fetchedAt,
          sha256: written.sha256,
          etag: null,
          last_modified: null,
          bytes: written.bytes,
        },
        ExportSidecarSchema,
      );

      const sourceItem: StateResultsSource = {
        id: 'nc-enrs',
        state: 'NC',
        status: 'export',
        resolver: 'inventory',
        parserVersion: 1,
        ...(unofficial ? { unofficial: true } : {}),
        listDates: () => Promise.resolve(['2025-11-04']),
        fetchDate: () => Promise.resolve(null),
        parse: () =>
          Promise.resolve([
            {
              contestName: 'SAMPLE TOWN MAYOR',
              jurisdictionText: 'Sample',
              districtText: null,
              partyText: null,
              electionLabel: '2025 Municipal General',
              magnitude: 1,
              writeInTotal: 0,
              candidates: [
                { name: 'ALEX SAMPLE', partyText: null, votes: 420, writeIn: false },
                { name: 'JORDAN EXAMPLE', partyText: null, votes: 310, writeIn: false },
              ],
            },
            {
              contestName: 'SAMPLE TOWN COUNCIL',
              jurisdictionText: 'Sample',
              districtText: null,
              partyText: null,
              electionLabel: '2025 Municipal General',
              magnitude: 1,
              writeInTotal: 0,
              candidates: [
                { name: 'MORGAN FICTION', partyText: null, votes: 410, writeIn: false },
                { name: 'CASEY PLACEHOLDER', partyText: null, votes: 295, writeIn: false },
              ],
            },
          ]),
      };

      return runStateResults(ctx, 'NC', {
        parseContext: {
          state: 'NC',
          today: ctx.today,
          checkedAt: ctx.now.toISOString(),
          jurisdictions: [],
          districts: [],
          offices: [
            {
              slug: mayorSlug,
              title: 'Mayor',
              jurisdictionKey: unitKey,
              districtKey,
              officeTypeId: 'mayor',
              seats: 1,
              placeholder: false,
            },
            {
              slug: councilSlug,
              title: 'Town Council',
              jurisdictionKey: unitKey,
              districtKey,
              officeTypeId: 'city-council',
              seats: 1,
              placeholder: false,
            },
          ],
          elections: [],
          tracks: [],
          officeholders: [],
        },
        certificationByElectionKey: new Map(),
        inventory: ncInventory,
        sources: [sourceItem],
        history: { fromYear: 2025 },
        archivedCertification: (c) => (c.officeSlug === councilSlug ? '2025-11-14' : null),
      });
    };

    const certifiedRun = await runWith(false);
    const byOffice = new Map(certifiedRun.rows.map((r) => [r.office_key, r]));
    expect(byOffice.get(councilSlug)?.certified).toBe(true);
    expect(byOffice.get(mayorSlug)?.certified).toBe(true);
    expect(byOffice.get(mayorSlug)?.candidates?.find((c) => c.winner)?.name).toBe('ALEX SAMPLE');

    // Pre-canvass fetch stays uncertified even when today > canvass day.
    const preCanvass = await runWith(false, '2025-11-10T12:00:00.000Z');
    expect(preCanvass.rows.find((r) => r.office_key === mayorSlug)?.certified).toBe(false);

    // Unofficial source never certifies.
    const unofficial = await runWith(true);
    expect(unofficial.rows.find((r) => r.office_key === mayorSlug)?.certified).toBe(false);
  });
});

describe('post-certification polling and verification', () => {
  const RUNOFF_DATE = '2026-12-12';
  const CERT_DAY = '2026-12-28';
  const ELECTION_KEY = `${SLUG}|${RUNOFF_DATE}|general|`;

  function runoffParse(today: string): ParseContext {
    const base = parseContext(
      createRunContext({
        env: ENV,
        now: new Date(`${today}T16:00:00.000Z`),
        bucket: createMemoryBucket(),
        fetcher: NO_FETCHER,
        log: captureLogger().log,
      }),
    );
    return {
      ...base,
      elections: [
        {
          key: ELECTION_KEY,
          officeSlug: SLUG,
          date: RUNOFF_DATE,
          kind: 'general',
          party: null,
        },
      ],
    };
  }

  it('keeps polling past certification day until a post-certification copy is fetched or verified on 304, then stops', async () => {
    const bucket = createMemoryBucket();
    const certification = new Map([[ELECTION_KEY, CERT_DAY]]);
    const url = 'https://results.example.test/2026-12-12.txt';
    const exportBody = Buffer.from('Alice Mercer:420\nDavid Ortiz:310\n', 'utf8');

    const pollSource: StateResultsSource = {
      id: 'pa-dos-results',
      state: 'PA',
      status: 'export',
      resolver: 'inventory',
      certifiedLabel: null,
      parserVersion: 1,
      listDates: () => Promise.resolve([RUNOFF_DATE]),
      fetchDate: (ctx, date, previous) =>
        downloadExport(ctx, pollSource, {
          date,
          url,
          fileName: 'results.txt',
          previous,
        }),
      parse: () =>
        Promise.resolve([
          {
            contestName: 'FIXTUREVILLE CITY MAYOR',
            jurisdictionText: null,
            districtText: null,
            partyText: null,
            electionLabel: null,
            magnitude: 1,
            candidates: [
              { name: 'Alice Mercer', partyText: null, votes: 420, writeIn: false },
              { name: 'David Ortiz', partyText: null, votes: 310, writeIn: false },
            ],
            writeInTotal: 0,
          },
        ]),
    };

    // Day of certification (2026-12-28): initial fetch stores copy dated 2026-12-28 -> uncertified.
    const day0Requests: FetchRequest[] = [];
    const day0Fetcher: Fetcher = {
      fetch: () => Promise.reject(new Error('unused')),
      async download(req, key) {
        day0Requests.push(req);
        const written = await bucket.putBytes(key, exportBody, 'text/plain');
        return {
          kind: 'ok',
          finalUrl: req.url,
          status: 200,
          contentType: 'text/plain',
          etag: '"v-cert"',
          lastModified: null,
          sha256: written.sha256,
          bytes: written.bytes,
          cacheKey: key,
        };
      },
      stream: () => Promise.reject(new Error('unused')),
    };
    const pollInventory: InventoryResolveContext = {
      ...INVENTORY,
      rules: INVENTORY.rules.map((r) => ({ ...r, source: 'pa-dos-results' })),
    };

    const day0Ctx = createRunContext({
      env: ENV,
      now: new Date('2026-12-28T18:00:00.000Z'),
      bucket,
      fetcher: day0Fetcher,
      log: captureLogger().log,
    });
    const out0 = await runStateResults(day0Ctx, 'PA', {
      parseContext: runoffParse('2026-12-28'),
      certificationByElectionKey: certification,
      inventory: pollInventory,
      sources: [pollSource],
    });
    expect(day0Requests).toHaveLength(1);
    expect(out0.rows[0]?.certified).toBe(false);

    // Day after certification (2026-12-29): still polls! Host answers 304 Not Modified ->
    // verification date is recorded, row certifies immediately without re-downloading.
    const day1Requests: FetchRequest[] = [];
    const day1Fetcher: Fetcher = {
      fetch: () => Promise.reject(new Error('unused')),
      download(req) {
        day1Requests.push(req);
        return Promise.resolve({ kind: 'not_modified', finalUrl: req.url });
      },
      stream: () => Promise.reject(new Error('unused')),
    };
    const day1Ctx = createRunContext({
      env: ENV,
      now: new Date('2026-12-29T18:00:00.000Z'),
      bucket,
      fetcher: day1Fetcher,
      log: captureLogger().log,
    });
    const out1 = await runStateResults(day1Ctx, 'PA', {
      parseContext: runoffParse('2026-12-29'),
      certificationByElectionKey: certification,
      inventory: pollInventory,
      sources: [pollSource],
    });
    expect(day1Requests).toHaveLength(1);
    expect(day1Requests[0]?.conditional).toEqual({ etag: '"v-cert"', lastModified: null });
    expect(out1.rows[0]?.certified).toBe(true);

    // Two days after certification (2026-12-30): verified copy exists after certification -> stops polling!
    const day2Requests: FetchRequest[] = [];
    const day2Fetcher: Fetcher = {
      fetch: () => Promise.reject(new Error('unused')),
      download(req) {
        day2Requests.push(req);
        return Promise.resolve({ kind: 'not_modified', finalUrl: req.url });
      },
      stream: () => Promise.reject(new Error('unused')),
    };
    const day2Ctx = createRunContext({
      env: ENV,
      now: new Date('2026-12-30T18:00:00.000Z'),
      bucket,
      fetcher: day2Fetcher,
      log: captureLogger().log,
    });
    const out2 = await runStateResults(day2Ctx, 'PA', {
      parseContext: runoffParse('2026-12-30'),
      certificationByElectionKey: certification,
      inventory: pollInventory,
      sources: [pollSource],
    });
    expect(day2Requests).toHaveLength(0);
    expect(out2.rows[0]?.certified).toBe(true);
  });

  it('stillUncertified and dueUntilCertified stay true until a stored copy is dated after certification', () => {
    const parse = runoffParse('2026-12-29');
    const certification = new Map([[ELECTION_KEY, CERT_DAY]]);
    expect(
      stillUncertified(RUNOFF_DATE, '2026-12-29', parse, certification, {
        fetchedAt: '2026-12-28T23:00:00.000Z',
      }),
    ).toBe(true);
    expect(
      stillUncertified(RUNOFF_DATE, '2026-12-29', parse, certification, {
        fetchedAt: '2026-12-28T23:00:00.000Z',
        verifiedAt: '2026-12-29T08:00:00.000Z',
      }),
    ).toBe(false);

    const oldDate = '2026-10-01';
    const oldCert = '2026-12-05';
    const oldParse = {
      elections: [{ key: `${SLUG}|${oldDate}|general|`, date: oldDate }],
    } as unknown as Pick<ParseContext, 'elections'>;
    const oldCertMap = new Map([[`${SLUG}|${oldDate}|general|`, oldCert]]);
    // Past 60 days and past certification day, but stored copy is pre-certification -> still due.
    expect(
      dueUntilCertified({
        electionDates: [oldDate],
        localToday: '2026-12-06',
        parse: oldParse,
        certification: oldCertMap,
        storedByDate: new Map([[oldDate, { fetchedAt: '2026-12-05T12:00:00.000Z' }]]),
      }),
    ).toEqual([oldDate]);
    // Once verified after certification day -> no longer due.
    expect(
      dueUntilCertified({
        electionDates: [oldDate],
        localToday: '2026-12-06',
        parse: oldParse,
        certification: oldCertMap,
        storedByDate: new Map([
          [
            oldDate,
            { fetchedAt: '2026-12-05T12:00:00.000Z', verifiedAt: '2026-12-06T09:00:00.000Z' },
          ],
        ]),
      }),
    ).toEqual([]);
  });
});

describe('results stage winner guard and shared-district guard', () => {
  const NOV_2026 = '2026-11-03';

  it('refuses rows whose winners contain digits, #, precinct, or win three unrelated offices in one file', async () => {
    const bucket = createMemoryBucket();
    const key = exportKey({ id: 'pa-dos-results', state: 'PA' }, NOV_2026, '2026-12-10', 'raw.txt');
    const written = await bucket.putBytes(key, Buffer.from('ok', 'utf8'), 'text/plain');
    await bucket.putJson(
      `${key}.json`,
      {
        url: 'https://example.test/raw.txt',
        fetched_at: '2026-12-10T12:00:00.000Z',
        sha256: written.sha256,
        etag: null,
        last_modified: null,
        bytes: written.bytes,
      },
      ExportSidecarSchema,
    );

    const slugs = [
      'pa-fixtureville-city-mayor',
      'pa-fixtureville-city-clerk',
      'pa-fixtureville-city-treasurer',
      'pa-fixtureville-city-auditor',
      'pa-fixtureville-city-controller',
      'pa-fixtureville-city-assessor',
    ] as const;
    const titles = [
      'FIXTUREVILLE CITY MAYOR',
      'FIXTUREVILLE CITY CLERK',
      'FIXTUREVILLE CITY TREASURER',
      'FIXTUREVILLE CITY AUDITOR',
      'FIXTUREVILLE CITY CONTROLLER',
      'FIXTUREVILLE CITY ASSESSOR',
    ] as const;

    const offices = slugs.map((slug, idx) => ({
      slug,
      title: titles[idx] ?? 'Office',
      jurisdictionKey: UNIT,
      districtKey: 'tiger:place:4299001',
      officeTypeId: 'mayor',
      seats: 1,
      placeholder: false,
    }));
    const inv: InventoryResolveContext = {
      rules: titles.map((t, idx) => ({
        state: 'PA',
        source: 'pa-dos-results',
        office_pattern: `^(?<unit>.+) CITY ${t.split(' ').at(-1) ?? ''}$`,
        office_type_id: 'mayor',
        unit_kind: 'city',
        unit_from: 'unit',
        strip_words: ['city'],
        district_from: 'none',
        title: titles[idx] ?? 'Office',
      })),
      units: INVENTORY.units,
      offices: offices.map((o) => ({
        slug: o.slug,
        identity: `${UNIT}|${o.slug}|tiger:place:4299001`,
        jurisdiction_key: UNIT,
        office_type_id: 'mayor',
        district_key: 'tiger:place:4299001',
        title: o.title,
      })),
    };

    const guardSource: StateResultsSource = {
      id: 'pa-dos-results',
      state: 'PA',
      status: 'export',
      resolver: 'inventory',
      certifiedLabel: null,
      parserVersion: 1,
      listDates: () => Promise.resolve([]),
      fetchDate: () => Promise.resolve(null),
      parse: () =>
        Promise.resolve([
          // Digit winner -> refused
          {
            contestName: titles[0],
            jurisdictionText: null,
            districtText: null,
            partyText: null,
            electionLabel: null,
            magnitude: 1,
            candidates: [{ name: 'Ward 4', partyText: null, votes: 300, writeIn: false }],
            writeInTotal: 0,
          },
          // Hash + precinct winner -> refused
          {
            contestName: titles[1],
            jurisdictionText: null,
            districtText: null,
            partyText: null,
            electionLabel: null,
            magnitude: 1,
            candidates: [{ name: 'Precinct #2', partyText: null, votes: 250, writeIn: false }],
            writeInTotal: 0,
          },
          // Same plain-word name winning 3 unrelated offices in one file -> all 3 refused
          ...[titles[2], titles[3], titles[4]].map((contestName) => ({
            contestName,
            jurisdictionText: null,
            districtText: null,
            partyText: null,
            electionLabel: null,
            magnitude: 1,
            candidates: [{ name: 'Ashmore', partyText: null, votes: 200, writeIn: false }],
            writeInTotal: 0,
          })),
          // Clean winner -> kept
          {
            contestName: titles[5],
            jurisdictionText: null,
            districtText: null,
            partyText: null,
            electionLabel: null,
            magnitude: 1,
            candidates: [{ name: 'Clara Vance', partyText: null, votes: 500, writeIn: false }],
            writeInTotal: 0,
          },
        ]),
    };

    const { ctx } = runOf(bucket, NO_FETCHER);
    const outcome = await runStateResults(ctx, 'PA', {
      parseContext: {
        ...parseContext(ctx),
        offices,
        elections: slugs.map((slug) => ({
          key: `${slug}|${NOV_2026}|general|`,
          officeSlug: slug,
          date: NOV_2026,
          kind: 'general',
          party: null,
        })),
      },
      certificationByElectionKey: new Map(
        slugs.map((slug) => [`${slug}|${NOV_2026}|general|`, '2026-12-01']),
      ),
      inventory: inv,
      sources: [guardSource],
    });
    expect(outcome.rows.map((r) => r.office_key)).toEqual(['pa-fixtureville-city-assessor']);
    expect(outcome.rows[0]?.certified).toBe(true);
  });

  it('withholds single-county partial tallies for multi-county districts and sums votes once all counties report', async () => {
    const bucket = createMemoryBucket();
    const sharedUnit = 'census:990555';
    const sharedSlug = 'pa-valley-school-board';
    const sharedElectionKey = `${sharedSlug}|${NOV_2026}|general|`;
    const sharedOffice = {
      slug: sharedSlug,
      title: 'School Board',
      jurisdictionKey: sharedUnit,
      districtKey: 'tiger:unsd:4299555',
      officeTypeId: 'school-board',
      seats: 1,
      placeholder: false,
    };
    const sharedInventory: InventoryResolveContext = {
      rules: [
        {
          state: 'PA',
          source: 'clarity-enr',
          office_pattern: '^(?<unit>.+) SCHOOL BOARD$',
          office_type_id: 'school-board',
          unit_kind: 'school_district',
          unit_from: 'unit',
          strip_words: [],
          district_from: 'none',
          title: 'School Board',
        },
      ],
      units: [
        {
          key: sharedUnit,
          kind: 'school_district',
          name: 'Valley School District',
          folded: foldUnitName('Valley School District', []),
          countyGeoids: ['42001', '42003'],
          active: true,
        },
      ],
      offices: [
        {
          slug: sharedSlug,
          identity: `${sharedUnit}|school-board|tiger:unsd:4299555`,
          jurisdiction_key: sharedUnit,
          office_type_id: 'school-board',
          district_key: 'tiger:unsd:4299555',
          title: 'School Board',
        },
      ],
    };

    const countySource: StateResultsSource = {
      id: 'clarity-enr',
      state: 'PA',
      status: 'export',
      resolver: 'inventory',
      severalPerDate: true,
      certifiedLabel: null,
      parserVersion: 1,
      listDates: () => Promise.resolve([]),
      fetchDate: () => Promise.resolve(null),
      parse: (raw) => {
        const parsed = JSON.parse(Buffer.from(raw).toString('utf8')) as {
          readonly a: number;
          readonly b: number;
        };
        return Promise.resolve([
          {
            contestName: 'VALLEY SCHOOL DISTRICT SCHOOL BOARD',
            jurisdictionText: null,
            districtText: null,
            partyText: null,
            electionLabel: null,
            magnitude: 1,
            candidates: [
              { name: 'Jordan Lee', partyText: null, votes: parsed.a, writeIn: false },
              { name: 'Taylor Kim', partyText: null, votes: parsed.b, writeIn: false },
            ],
            writeInTotal: 0,
          },
        ]);
      },
    };

    const storeCounty = async (fips: string, downloadedOn: string, a: number, b: number) => {
      const k = exportKey(countySource, NOV_2026, downloadedOn, `${fips}-results.json`);
      const written = await bucket.putBytes(
        k,
        Buffer.from(JSON.stringify({ a, b }), 'utf8'),
        'application/json',
      );
      await bucket.putJson(
        `${k}.json`,
        {
          url: `https://results.enr.clarityelections.com/PA/${fips}/results.json`,
          fetched_at: `${downloadedOn}T12:00:00.000Z`,
          sha256: written.sha256,
          etag: null,
          last_modified: null,
          bytes: written.bytes,
        },
        ExportSidecarSchema,
      );
    };

    const parse = (ctx: RunContext): ParseContext => ({
      ...parseContext(ctx),
      offices: [sharedOffice],
      elections: [
        {
          key: sharedElectionKey,
          officeSlug: sharedSlug,
          date: NOV_2026,
          kind: 'general',
          party: null,
        },
      ],
    });
    const certMap = new Map([[sharedElectionKey, '2026-12-01']]);

    // Only County 42001 reported (Jordan leads 600-400) -> MUST NOT publish or certify!
    await storeCounty('42001', '2026-12-10', 600, 400);
    const { ctx: ctx1 } = runOf(bucket, NO_FETCHER);
    const partial = await runStateResults(ctx1, 'PA', {
      parseContext: parse(ctx1),
      certificationByElectionKey: certMap,
      inventory: sharedInventory,
      sources: [countySource],
    });
    expect(partial.rows).toEqual([]);

    // Now County 42003 also reports (Taylor leads 500-100 -> Taylor wins 900-700 overall!),
    // but County 42003 was fetched BEFORE certification (2026-11-10) -> combined row stays uncertified.
    await storeCounty('42003', '2026-11-10', 100, 500);
    const { ctx: ctx2 } = runOf(bucket, NO_FETCHER);
    const mixedCert = await runStateResults(ctx2, 'PA', {
      parseContext: parse(ctx2),
      certificationByElectionKey: certMap,
      inventory: sharedInventory,
      sources: [countySource],
    });
    expect(mixedCert.rows).toHaveLength(1);
    expect(mixedCert.rows[0]?.winner_votes).toBe(900);
    expect(mixedCert.rows[0]?.margin_votes).toBe(200);
    expect(mixedCert.rows[0]?.candidates?.find((c) => c.winner)?.name).toBe('Taylor Kim');
    expect(mixedCert.rows[0]?.certified).toBe(false);

    // Once County 42003 has a post-certification export (2026-12-10), the combined row certifies!
    await storeCounty('42003', '2026-12-10', 100, 500);
    const { ctx: ctx3 } = runOf(bucket, NO_FETCHER);
    const fullCert = await runStateResults(ctx3, 'PA', {
      parseContext: parse(ctx3),
      certificationByElectionKey: certMap,
      inventory: sharedInventory,
      sources: [countySource],
    });
    expect(fullCert.rows).toHaveLength(1);
    expect(fullCert.rows[0]?.certified).toBe(true);
    expect(fullCert.rows[0]?.candidates?.find((c) => c.winner)?.name).toBe('Taylor Kim');
  });

  it('counts guard-refused rows separately and logs refused reasons and labels', async () => {
    const bucket = createMemoryBucket();
    const badZip = storedZip([
      {
        name: 'detail.xml',
        data: Buffer.from(
          '<?xml version="1.0"?>\r\n<ElectionResult>\r\n' +
            '<ElectionName>2023 Municipal Election - Official Results</ElectionName>\r\n' +
            '<Region>Fixture</Region>\r\n' +
            '<Contest key="1" text="FIXTUREVILLE CITY MAYOR" voteFor="1">\r\n' +
            '<Choice key="1" text="Precinct Total 1" totalVotes="500" />\r\n' +
            '<Choice key="2" text="Fixture Candidate B" totalVotes="200" />\r\n' +
            '</Contest>\r\n</ElectionResult>\r\n',
          'utf8',
        ),
      },
    ]);
    const siteUrl = SITES[MUNICIPAL_2023] ?? '';
    const source = claritySource('PA', 'county', () => Promise.resolve([entry(MUNICIPAL_2023)]));
    const fakeFetcher: Fetcher = {
      async fetch(req) {
        const key = 'cache/raw/fixture-ver.txt';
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
        const written = await bucket.putBytes(key, badZip, 'application/zip');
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
      stream: () => Promise.reject(new Error('unexpected stream')),
    };
    const { log, lines } = captureLogger();
    const ctx = createRunContext({
      env: ENV,
      now: new Date(NOW),
      bucket,
      fetcher: fakeFetcher,
      log,
    });
    await downloadExport(ctx, source, {
      date: MUNICIPAL_2023,
      url: `${siteUrl}1/reports/detailxml.zip`,
      fileName: '42999-detailxml.zip',
      previous: null,
    });
    const outcome = await runStateResults(ctx, 'PA', {
      parseContext: parseContext(ctx),
      certificationByElectionKey: new Map(),
      inventory: INVENTORY,
      sources: [source],
    });
    expect(outcome.rows).toEqual([]);
    expect(outcome.refusedByGuard).toBe(1);
    expect(outcome.refusedByGuardKeys).toEqual(['pa-fixtureville-city-mayor|2023-11-07|general|']);
    const warn = lines.find((line) => line.parsed['event'] === 'results_export.suspicious_winner');
    expect(warn?.parsed).toMatchObject({
      event: 'results_export.suspicious_winner',
      state: 'PA',
      refused: 1,
      reasons: [expect.objectContaining({ label: 'Precinct Total 1', count: 1 })],
    });
  });

  it('converts Yes/No judicial retention tallies into retention rows with the judge name and refuses unlabelled Yes/No winners', async () => {
    const bucket = createMemoryBucket();
    const { log } = captureLogger();
    const ctx = createRunContext({
      env: ENV,
      now: new Date(NOW),
      bucket,
      fetcher: NO_FETCHER,
      log,
    });
    const judgeSlug = 'ks-lincoln-county-district-magistrate-judge';
    const customSource: StateResultsSource = {
      id: 'ks-sos-results',
      state: 'KS',
      status: 'export',
      resolver: 'inventory',
      certifiedLabel: 'Official Vote Totals',
      parserVersion: 3,
      listDates: () => Promise.resolve(null),
      fetchDate: () => Promise.resolve(null),
      parse: () =>
        Promise.resolve([
          {
            contestName: 'District Magistrate Judge 12-2',
            jurisdictionText: null,
            districtText: null,
            partyText: null,
            electionLabel: '2026 General Election',
            magnitude: 1,
            candidates: [
              { name: 'YES', partyText: null, votes: 1_250, writeIn: false },
              { name: 'NO', partyText: null, votes: 310, writeIn: false },
            ],
            writeInTotal: 0,
            retentionCandidate: 'Norbert C. Marek',
          },
          {
            contestName: 'District Magistrate Judge 12-3',
            jurisdictionText: null,
            districtText: null,
            partyText: null,
            electionLabel: '2026 General Election',
            magnitude: 1,
            candidates: [
              { name: 'YES', partyText: null, votes: 900, writeIn: false },
              { name: 'NO', partyText: null, votes: 200, writeIn: false },
            ],
            writeInTotal: 0,
          },
        ]),
    };
    const key = 'datasets/ks-sos-results-20261103/2026-12-01/totals.pdf';
    const payload = new TextEncoder().encode('Official Vote Totals');
    const stored = await bucket.putBytes(key, payload, 'application/pdf');
    await bucket.putJson(
      `${key}.json`,
      {
        url: 'https://sos.ks.gov/elections/26elec/2026-General-Election-Official-Vote-Totals.pdf',
        fetched_at: '2026-12-01T12:00:00.000Z',
        sha256: stored.sha256,
        etag: null,
        last_modified: null,
        bytes: stored.bytes,
      },
      ExportSidecarSchema,
    );
    const ksParse: ParseContext = {
      state: 'KS',
      today: '2026-12-05',
      checkedAt: NOW,
      jurisdictions: [],
      districts: [],
      offices: [
        {
          slug: judgeSlug,
          title: 'Lincoln County District Magistrate Judge',
          jurisdictionKey: 'census:104500',
          districtKey: 'tiger:county:20105',
          officeTypeId: 'trial-judge',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ks-mitchell-county-district-magistrate-judge',
          title: 'Mitchell County District Magistrate Judge',
          jurisdictionKey: 'census:104501',
          districtKey: 'tiger:county:20123',
          officeTypeId: 'trial-judge',
          seats: 1,
          placeholder: false,
        },
      ],
      elections: [],
      tracks: [],
      officeholders: [],
    };
    const ksInventory: InventoryResolveContext = {
      rules: [
        {
          state: 'KS',
          source: 'ks-sos-results',
          office_pattern: '^District Magistrate Judge 12-2$',
          office_type_id: 'trial-judge',
          unit_kind: 'county',
          unit_from: 'fixed',
          unit_key: 'census:104500',
          strip_words: [],
          district_from: 'none',
          title: 'District Magistrate Judge',
        },
        {
          state: 'KS',
          source: 'ks-sos-results',
          office_pattern: '^District Magistrate Judge 12-3$',
          office_type_id: 'trial-judge',
          unit_kind: 'county',
          unit_from: 'fixed',
          unit_key: 'census:104501',
          strip_words: [],
          district_from: 'none',
          title: 'District Magistrate Judge',
        },
      ],
      units: [
        {
          key: 'census:104500',
          kind: 'county',
          name: 'Lincoln County',
          folded: 'lincoln county',
          countyGeoids: ['20105'],
          active: true,
        },
        {
          key: 'census:104501',
          kind: 'county',
          name: 'Mitchell County',
          folded: 'mitchell county',
          countyGeoids: ['20123'],
          active: true,
        },
      ],
      offices: [
        {
          slug: judgeSlug,
          identity: 'census:104500|magistrate|tiger:county:20105',
          jurisdiction_key: 'census:104500',
          office_type_id: 'trial-judge',
          district_key: 'tiger:county:20105',
        },
        {
          slug: 'ks-mitchell-county-district-magistrate-judge',
          identity: 'census:104501|magistrate|tiger:county:20123',
          jurisdiction_key: 'census:104501',
          office_type_id: 'trial-judge',
          district_key: 'tiger:county:20123',
        },
      ],
    };
    const outcome = await runStateResults(ctx, 'KS', {
      parseContext: ksParse,
      certificationByElectionKey: new Map(),
      inventory: ksInventory,
      sources: [customSource],
    });
    // The named retention contest produces a retention row (never seating "YES");
    // the unlabelled Yes/No contest is refused rather than seating "YES".
    expect(outcome.rows).toHaveLength(1);
    expect(outcome.rows[0]).toMatchObject({
      source_key: `${judgeSlug}|2026-11-03|retention|`,
      office_key: judgeSlug,
      kind: 'retention',
      party: null,
      total_votes: 1_560,
      winner_votes: null,
      margin_votes: null,
      contested: null,
      yes_votes: 1_250,
      no_votes: 310,
      retained: true,
      candidates: [{ name: 'Norbert C. Marek', party: null, votes: 1_250, winner: false }],
    });
  });

  it('fetches missing local.txt and SDRace.txt for mn-sos-results even when a hand-saved allracesbycounty.txt exists for 2026-11-03', async () => {
    const bucket = createMemoryBucket();
    const allRacesText = [
      'MN;27;;0410;County Sheriff;;1001;Nadia Al-Mansoor;;;NP;410;410;320000;61.54;520000',
      'MN;27;;0410;County Sheriff;;2001;Trevor Bakke;;;NP;410;410;200000;38.46;520000',
    ].join('\n');
    const localText = [
      'MN;69;;5011;Mayor (City of Duluth);17000;1001;Elena Navarro;;;NP;35;35;14200;59.17;24000',
      'MN;69;;5011;Mayor (City of Duluth);17000;2001;Owen Halvorsen;;;NP;35;35;9800;40.83;24000',
    ].join('\n');
    const sdText = [
      'MN;19;;6003;School Board Member (ISD #196);0196;1001;Miriam Kovacs;;;NP;40;40;28000;56.00;50000',
      'MN;19;;6003;School Board Member (ISD #196);0196;2001;Devon Alvarez;;;NP;40;40;22000;44.00;50000',
    ].join('\n');

    const ownerKey = bucketKeys.ownerSave('mn', 'u-00000000-0000-4000-8000-000000000001', 'txt');
    const writtenOwner = await bucket.putBytes(
      ownerKey,
      Buffer.from(allRacesText, 'utf8'),
      'text/plain',
    );
    const ownerExport = {
      date: NOV_2026,
      objectKey: ownerKey,
      url: 'https://electionresultsfiles.sos.mn.gov/20261103/allracesbycounty.txt',
      sha256: writtenOwner.sha256,
      etag: null,
      lastModified: null,
      fetchedAt: '2026-12-10T12:00:00.000Z',
    };

    const requestedUrls: string[] = [];
    const responses = new Map<string, Buffer>([
      [
        'https://electionresultsfiles.sos.mn.gov/20261103/local.txt',
        Buffer.from(localText, 'utf8'),
      ],
      ['https://electionresultsfiles.sos.mn.gov/20261103/SDRace.txt', Buffer.from(sdText, 'utf8')],
    ]);
    const mnFetcher: Fetcher = {
      fetch: () => Promise.reject(new Error('unexpected fetch')),
      async download(req, key) {
        requestedUrls.push(req.url);
        const body = responses.get(req.url);
        if (body === undefined) {
          return { kind: 'error', status: 404, reason: 'http_status' };
        }
        const written = await bucket.putBytes(key, body, 'text/plain');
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
      stream: () => Promise.reject(new Error('unexpected stream')),
    };

    const mnParse: ParseContext = {
      state: 'MN',
      today: '2026-12-14',
      checkedAt: NOW,
      jurisdictions: [],
      districts: [],
      offices: [
        {
          slug: 'mn-hennepin-county-sheriff',
          title: 'County Sheriff',
          jurisdictionKey: 'census:27053',
          districtKey: 'tiger:county:27053',
          officeTypeId: 'county-sheriff',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'mn-duluth-city-mayor',
          title: 'Mayor',
          jurisdictionKey: 'census:2717000',
          districtKey: 'tiger:place:2717000',
          officeTypeId: 'mayor',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'mn-isd-196-school-board',
          title: 'School Board Member',
          jurisdictionKey: 'census:2700196',
          districtKey: 'tiger:unsd:2700196',
          officeTypeId: 'school-board',
          seats: 1,
          placeholder: false,
        },
      ],
      elections: [],
      tracks: [],
      officeholders: [],
    };
    const mnInventory: InventoryResolveContext = {
      rules: [
        {
          state: 'MN',
          source: 'mn-sos-results',
          office_pattern: '^County Sheriff$',
          office_type_id: 'county-sheriff',
          unit_kind: 'county',
          unit_from: 'jurisdiction_name',
          strip_words: [],
          district_from: 'none',
          title: 'County Sheriff',
        },
        {
          state: 'MN',
          source: 'mn-sos-results',
          office_pattern: '^Mayor \\(City of (?<unit>.+)\\)$',
          office_type_id: 'mayor',
          unit_kind: 'city',
          unit_from: 'unit',
          strip_words: ['city'],
          district_from: 'none',
          title: 'Mayor',
        },
        {
          state: 'MN',
          source: 'mn-sos-results',
          office_pattern: '^School Board Member \\(ISD #196\\)$',
          office_type_id: 'school-board',
          unit_kind: 'school_district',
          unit_from: 'fixed',
          unit_key: 'census:2700196',
          strip_words: [],
          district_from: 'none',
          title: 'School Board Member',
        },
      ],
      units: [
        {
          key: 'census:27053',
          kind: 'county',
          name: 'Hennepin County',
          folded: foldUnitName('Hennepin County', []),
          countyGeoids: ['27053'],
          active: true,
        },
        {
          key: 'census:2717000',
          kind: 'city',
          name: 'Duluth city',
          folded: foldUnitName('Duluth city', []),
          countyGeoids: ['27137'],
          active: true,
        },
        {
          key: 'census:2700196',
          kind: 'school_district',
          name: 'Rosemount-Apple Valley-Eagan ISD 196',
          folded: foldUnitName('Rosemount-Apple Valley-Eagan ISD 196', []),
          countyGeoids: ['27037'],
          active: true,
        },
      ],
      offices: [
        {
          slug: 'mn-hennepin-county-sheriff',
          identity: 'census:27053|county-sheriff|tiger:county:27053',
          jurisdiction_key: 'census:27053',
          office_type_id: 'county-sheriff',
          district_key: 'tiger:county:27053',
          title: 'County Sheriff',
        },
        {
          slug: 'mn-duluth-city-mayor',
          identity: 'census:2717000|mayor|tiger:place:2717000',
          jurisdiction_key: 'census:2717000',
          office_type_id: 'mayor',
          district_key: 'tiger:place:2717000',
          title: 'Mayor',
        },
        {
          slug: 'mn-isd-196-school-board',
          identity: 'census:2700196|school-board|tiger:unsd:2700196',
          jurisdiction_key: 'census:2700196',
          office_type_id: 'school-board',
          district_key: 'tiger:unsd:2700196',
          title: 'School Board Member',
        },
      ],
    };

    try {
      vi.spyOn(verifiedSaves, 'withVerifiedSaves').mockImplementation((_ctx, _source, native) => {
        const covered = native.some(
          (entry) => entry.date === ownerExport.date && entry.url === ownerExport.url,
        );
        return Promise.resolve(covered ? native : [...native, ownerExport]);
      });
      vi.spyOn(verifiedSaves, 'reviewedFor').mockImplementation(
        (_source, date, stored) => date === NOV_2026 && stored.objectKey === ownerKey,
      );

      const { ctx } = runOf(bucket, mnFetcher);
      const outcome = await runStateResults(ctx, 'MN', {
        parseContext: mnParse,
        certificationByElectionKey: new Map(),
        inventory: mnInventory,
        sources: [{ ...mnSosResults, listDates: () => Promise.resolve([NOV_2026]) }],
      });

      expect(requestedUrls).toContain('https://electionresultsfiles.sos.mn.gov/20261103/local.txt');
      expect(requestedUrls).toContain(
        'https://electionresultsfiles.sos.mn.gov/20261103/SDRace.txt',
      );
      expect(outcome.rows.map((r) => r.office_key)).toEqual([
        'mn-duluth-city-mayor',
        'mn-hennepin-county-sheriff',
        'mn-isd-196-school-board',
      ]);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('skips cntyRaces.txt in rowsOfDate when allracesbycounty.txt is stored for the same MN date', async () => {
    const bucket = createMemoryBucket();
    const countyRow = [
      'MN;27;;0410;County Sheriff;;1001;Nadia Al-Mansoor;;;NP;410;410;320000;61.54;520000',
      'MN;27;;0410;County Sheriff;;2001;Trevor Bakke;;;NP;410;410;200000;38.46;520000',
    ].join('\n');
    const localRow = [
      'MN;69;;5011;Mayor (City of Duluth);17000;1001;Elena Navarro;;;NP;35;35;14200;59.17;24000',
      'MN;69;;5011;Mayor (City of Duluth);17000;2001;Owen Halvorsen;;;NP;35;35;9800;40.83;24000',
    ].join('\n');

    const putMnExport = async (date: string, fileName: string, body: string) => {
      const folder = date.replaceAll('-', '');
      const k = exportKey(mnSosResults, date, '2026-12-10', fileName);
      const written = await bucket.putBytes(k, Buffer.from(body, 'utf8'), 'text/plain');
      await bucket.putJson(
        `${k}.json`,
        {
          url: `https://electionresultsfiles.sos.mn.gov/${folder}/${fileName}`,
          fetched_at: '2026-12-10T12:00:00.000Z',
          sha256: written.sha256,
          etag: null,
          last_modified: null,
          bytes: written.bytes,
        },
        ExportSidecarSchema,
      );
    };

    // Both allracesbycounty.txt and cntyRaces.txt stored for 2026-11-03 with the same county contest.
    await putMnExport(NOV_2026, 'allracesbycounty.txt', countyRow);
    await putMnExport(NOV_2026, 'cntyRaces.txt', countyRow);
    await putMnExport(NOV_2026, 'local.txt', localRow);
    // Odd-year date with only cntyRaces.txt stored must still read cntyRaces.txt.
    await putMnExport('2025-11-04', 'cntyRaces.txt', countyRow);

    const mnParse: ParseContext = {
      state: 'MN',
      today: '2026-12-14',
      checkedAt: NOW,
      jurisdictions: [],
      districts: [],
      offices: [
        {
          slug: 'mn-hennepin-county-sheriff',
          title: 'County Sheriff',
          jurisdictionKey: 'census:27053',
          districtKey: 'tiger:county:27053',
          officeTypeId: 'county-sheriff',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'mn-duluth-city-mayor',
          title: 'Mayor',
          jurisdictionKey: 'census:2717000',
          districtKey: 'tiger:place:2717000',
          officeTypeId: 'mayor',
          seats: 1,
          placeholder: false,
        },
      ],
      elections: [],
      tracks: [],
      officeholders: [],
    };
    const mnInventory: InventoryResolveContext = {
      rules: [
        {
          state: 'MN',
          source: 'mn-sos-results',
          office_pattern: '^County Sheriff$',
          office_type_id: 'county-sheriff',
          unit_kind: 'county',
          unit_from: 'jurisdiction_name',
          strip_words: [],
          district_from: 'none',
          title: 'County Sheriff',
        },
        {
          state: 'MN',
          source: 'mn-sos-results',
          office_pattern: '^Mayor \\(City of (?<unit>.+)\\)$',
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
          key: 'census:27053',
          kind: 'county',
          name: 'Hennepin County',
          folded: foldUnitName('Hennepin County', []),
          countyGeoids: ['27053'],
          active: true,
        },
        {
          key: 'census:2717000',
          kind: 'city',
          name: 'Duluth city',
          folded: foldUnitName('Duluth city', []),
          countyGeoids: ['27137'],
          active: true,
        },
      ],
      offices: [
        {
          slug: 'mn-hennepin-county-sheriff',
          identity: 'census:27053|county-sheriff|tiger:county:27053',
          jurisdiction_key: 'census:27053',
          office_type_id: 'county-sheriff',
          district_key: 'tiger:county:27053',
          title: 'County Sheriff',
        },
        {
          slug: 'mn-duluth-city-mayor',
          identity: 'census:2717000|mayor|tiger:place:2717000',
          jurisdiction_key: 'census:2717000',
          office_type_id: 'mayor',
          district_key: 'tiger:place:2717000',
          title: 'Mayor',
        },
      ],
    };

    const { ctx } = runOf(bucket, NO_FETCHER);
    const outcome = await runStateResults(ctx, 'MN', {
      parseContext: mnParse,
      certificationByElectionKey: new Map(),
      inventory: mnInventory,
      sources: [
        {
          ...mnSosResults,
          listDates: () => Promise.resolve([]),
          fetchDate: () => Promise.resolve(null),
        },
      ],
    });

    expect(outcome.rows.map((r) => [r.source_key, r.winner_votes, r.margin_votes])).toEqual([
      ['mn-duluth-city-mayor|2026-11-03|general|', 14200, 4400],
      ['mn-hennepin-county-sheriff|2025-11-04|general|', 320000, 120000],
      ['mn-hennepin-county-sheriff|2026-11-03|general|', 320000, 120000],
    ]);
  });

  it('holds November El Paso plurality leaders and seats the December 12 runoff winners', async () => {
    const bucket = createMemoryBucket();
    const elPasoUnit = 'census:4824000';
    const districts = [1, 6, 8] as const;
    const slugFor = (d: number) => `tx-el-paso-city-representative-district-${String(d)}`;

    const novSummary = JSON.stringify([
      {
        C: 'City of El Paso Representative District 1',
        VF: 1,
        CH: ['Nov Leader One', 'Runner Up One', 'Third One'],
        V: [4100, 3600, 2300],
      },
      {
        C: 'City of El Paso Representative District 6',
        VF: 1,
        CH: ['Nov Leader Six', 'Runoff Winner Six', 'Third Six'],
        V: [4400, 3900, 1700],
      },
      {
        C: 'City of El Paso Representative District 8',
        VF: 1,
        CH: ['Nov Leader Eight', 'Runner Up Eight', 'Third Eight'],
        V: [4000, 3500, 2500],
      },
    ]);
    const decSummary = JSON.stringify([
      {
        C: 'City of El Paso Representative District 1',
        VF: 1,
        CH: ['Nov Leader One', 'Runner Up One'],
        V: [3100, 2700],
      },
      {
        C: 'City of El Paso Representative District 6',
        VF: 1,
        CH: ['Runoff Winner Six', 'Nov Leader Six'],
        V: [3300, 2900],
      },
      {
        C: 'City of El Paso Representative District 8',
        VF: 1,
        CH: ['Nov Leader Eight', 'Runner Up Eight'],
        V: [2800, 2400],
      },
    ]);

    const txSource = claritySource(
      'TX',
      'county',
      () =>
        Promise.resolve([
          {
            state: 'TX',
            county_fips: '48141',
            election_date: '2026-11-03',
            kind: 'General and Special Election',
            site_url: 'https://results.enr.clarityelections.com/TX/El_Paso/127348/',
            found_on: 'https://epcountyvotestx.gov/election-archives',
            found_on_read: '2026-12-14',
          },
          {
            state: 'TX',
            county_fips: '48141',
            election_date: '2026-12-12',
            kind: 'City of El Paso Runoff Election',
            site_url: 'https://results.enr.clarityelections.com/TX/El_Paso/127876/',
            found_on: 'https://epcountyvotestx.gov/election-archives',
            found_on_read: '2026-12-26',
          },
        ]),
      null,
    );

    const storeSummary = async (
      date: string,
      electionId: string,
      version: string,
      body: string,
      fetchedAt: string,
    ) => {
      const objectKey = exportKey(
        txSource,
        date,
        fetchedAt.slice(0, 10),
        `48141-${electionId}-summary.json`,
      );
      const written = await bucket.putBytes(
        objectKey,
        Buffer.from(body, 'utf8'),
        'application/json',
      );
      await bucket.putJson(
        `${objectKey}.json`,
        {
          url: `https://results.enr.clarityelections.com/TX/El_Paso/${electionId}/${version}/json/en/summary.json`,
          fetched_at: fetchedAt,
          sha256: written.sha256,
          etag: null,
          last_modified: null,
          bytes: written.bytes,
        },
        ExportSidecarSchema,
      );
    };

    await storeSummary('2026-11-03', '127348', '385000', novSummary, '2026-11-25T12:00:00.000Z');
    await storeSummary('2026-12-12', '127876', '387740', decSummary, '2026-12-23T12:00:00.000Z');

    const { ctx } = runOf(bucket, NO_FETCHER);
    const txParse: ParseContext = {
      state: 'TX',
      today: '2026-12-26',
      checkedAt: '2026-12-26T12:00:00.000Z',
      jurisdictions: [],
      districts: [],
      offices: districts.map((d) => ({
        slug: slugFor(d),
        title: `City Representative District ${String(d)}`,
        jurisdictionKey: elPasoUnit,
        districtKey: `city:4824000:district:${String(d)}`,
        officeTypeId: 'city-council',
        seats: 1,
        placeholder: false,
      })),
      elections: districts.flatMap((d) => [
        {
          key: `${slugFor(d)}|2026-11-03|general|`,
          officeSlug: slugFor(d),
          date: '2026-11-03',
          kind: 'general' as const,
          party: null,
        },
        {
          key: `${slugFor(d)}|2026-12-12|general_runoff|`,
          officeSlug: slugFor(d),
          date: '2026-12-12',
          kind: 'general_runoff' as const,
          party: null,
        },
      ]),
      tracks: [],
      officeholders: [],
    };
    const txInventory: InventoryResolveContext = {
      rules: [
        {
          state: 'TX',
          source: 'clarity-enr',
          office_pattern: '^City of (?<unit>.+) Representative (?<seat>District \\d+)$',
          office_type_id: 'city-council',
          unit_kind: 'city',
          unit_from: 'unit',
          strip_words: ['city'],
          district_from: 'seat',
          title: 'City Representative',
        },
      ],
      units: [
        {
          key: elPasoUnit,
          kind: 'city',
          name: 'El Paso city',
          folded: foldUnitName('El Paso city', []),
          countyGeoids: ['48141'],
          active: true,
        },
      ],
      offices: districts.map((d) => ({
        slug: slugFor(d),
        identity: `contest:TX|${elPasoUnit}|city-council|district-${String(d)}`,
        jurisdiction_key: elPasoUnit,
        office_type_id: 'city-council',
        district_key: `parent_fallback:${elPasoUnit}:district-${String(d)}`,
        title: `City Representative District ${String(d)}`,
      })),
    };
    const certs = new Map<string, string>(
      districts.flatMap((d) => [
        [`${slugFor(d)}|2026-11-03|general|`, '2026-11-20'],
        [`${slugFor(d)}|2026-12-12|general_runoff|`, '2026-12-21'],
      ]),
    );

    const outcome = await runStateResults(
      createRunContext({
        env: ENV,
        now: new Date('2026-12-26T17:00:00.000Z'),
        bucket,
        fetcher: NO_FETCHER,
        log: ctx.log,
      }),
      'TX',
      {
        parseContext: txParse,
        certificationByElectionKey: certs,
        inventory: txInventory,
        sources: [
          {
            ...txSource,
            listDates: () => Promise.resolve([]),
            fetchDate: () => Promise.resolve(null),
          },
        ],
      },
    );

    // November rows hold all leaders (under 50% with 3 candidates).
    for (const d of districts) {
      const nov = outcome.rows.find(
        (r) => r.office_key === slugFor(d) && r.election_date === '2026-11-03',
      );
      expect(nov?.certified).toBe(true);
      expect(nov?.candidates?.every((c) => !c.winner)).toBe(true);
      expect(nov?.winner_votes).toBeNull();
    }

    // December 12 runoff rows name the runoff winners, including the District 6 upset.
    const decWinners = districts.map((d) => {
      const dec = outcome.rows.find(
        (r) => r.office_key === slugFor(d) && r.election_date === '2026-12-12',
      );
      return [d, dec?.candidates?.filter((c) => c.winner).map((c) => c.name)];
    });
    expect(decWinners).toEqual([
      [1, ['Nov Leader One']],
      [6, ['Runoff Winner Six']],
      [8, ['Nov Leader Eight']],
    ]);

    // Deriving officeholders on 2027-04-01 seats the runoff winners, never the November leaders.
    const bOffices = districts.map((d) =>
      office(slugFor(d), {
        title: `City Representative District ${String(d)}`,
        office_type_id: 'city-council',
        jurisdiction_key: elPasoUnit,
        district_key: `parent_fallback:${elPasoUnit}:district-${String(d)}`,
        seats: 1,
        term_years: 4,
        seats_up_next: 1,
      }),
    );

    // Before the runoff file exists, nobody is seated from November alone.
    const novOnlyDerived = deriveHolders({
      today: '2027-04-01',
      state: 'TX',
      offices: bOffices,
      results: outcome.rows.filter((r) => r.election_date === '2026-11-03'),
      resultsCheckedAt: '2026-12-26T17:00:00.000Z',
      datasetOf: () => 'clarity-enr',
      holders: [],
      people: new Map(),
    });
    expect(novOnlyDerived.officeholders).toEqual([]);

    // With both November and December 12 runoff results, all three runoff winners are seated.
    const derived = deriveHolders({
      today: '2027-04-01',
      state: 'TX',
      offices: bOffices,
      results: outcome.rows,
      resultsCheckedAt: '2026-12-26T17:00:00.000Z',
      datasetOf: () => 'clarity-enr',
      holders: [],
      people: new Map(),
    });
    const personByKey = new Map(derived.people.map((p) => [p.source_key, p.name]));
    expect(
      derived.officeholders
        .map((h) => [h.office_key, personByKey.get(h.person_key)])
        .sort(([a], [b]) => (a ?? '').localeCompare(b ?? '')),
    ).toEqual([
      [slugFor(1), 'Nov Leader One'],
      [slugFor(6), 'Runoff Winner Six'],
      [slugFor(8), 'Nov Leader Eight'],
    ]);
  });

  it('gives four Minnesota cities the right winner counts using title, 1.1x mayor benchmark, and explicit seat counts', async () => {
    const bucket = createMemoryBucket();
    const cities = [
      { key: 'census:2700928', name: 'Alexandria city', slug: 'alexandria', fips: '27041' },
      { key: 'census:2705068', name: 'Bemidji city', slug: 'bemidji', fips: '27007' },
      { key: 'census:2710972', name: 'Chaska city', slug: 'chaska', fips: '27019' },
      { key: 'census:2717000', name: 'Duluth city', slug: 'duluth', fips: '27137' },
    ] as const;

    const mnCustomSource: StateResultsSource = {
      id: 'mn-sos-results',
      state: 'MN',
      status: 'export',
      resolver: 'inventory',
      parserVersion: 1,
      listDates: () => Promise.resolve([]),
      fetchDate: () => Promise.resolve(null),
      parse: () =>
        Promise.resolve([
          // City 1: Alexandria — Ward 1 names one seat in its title -> 1 winner.
          {
            contestName: 'Mayor (City of Alexandria)',
            jurisdictionText: 'City of Alexandria',
            districtText: null,
            partyText: null,
            electionLabel: 'General Election',
            magnitude: 1,
            candidates: [
              { name: 'Alex Mayor A', partyText: null, votes: 1200, writeIn: false },
              { name: 'Alex Mayor B', partyText: null, votes: 800, writeIn: false },
            ],
            writeInTotal: 0,
          },
          {
            contestName: 'Council Member Ward 1 (City of Alexandria)',
            jurisdictionText: 'City of Alexandria',
            districtText: null,
            partyText: null,
            electionLabel: 'General Election',
            magnitude: null,
            candidates: [
              { name: 'Alex Ward Winner', partyText: null, votes: 310, writeIn: false },
              { name: 'Alex Ward Runner', partyText: null, votes: 210, writeIn: false },
            ],
            writeInTotal: 0,
          },
          // City 2: Bemidji — un-numbered council draws 1.04x Mayor votes (<= 1.1x) -> 1 winner.
          {
            contestName: 'Mayor (City of Bemidji)',
            jurisdictionText: 'City of Bemidji',
            districtText: null,
            partyText: null,
            electionLabel: 'General Election',
            magnitude: 1,
            candidates: [
              { name: 'Bemidji Mayor A', partyText: null, votes: 600, writeIn: false },
              { name: 'Bemidji Mayor B', partyText: null, votes: 400, writeIn: false },
            ],
            writeInTotal: 0,
          },
          {
            contestName: 'Council Member (City of Bemidji)',
            jurisdictionText: 'City of Bemidji',
            districtText: null,
            partyText: null,
            electionLabel: 'General Election',
            magnitude: null,
            candidates: [
              { name: 'Bemidji Council A', partyText: null, votes: 580, writeIn: false },
              { name: 'Bemidji Council B', partyText: null, votes: 460, writeIn: false },
            ],
            writeInTotal: 0,
          },
          // City 3: Chaska — un-numbered council draws 1.18x Mayor votes (> 1.15x) -> stays unknown (0 winners).
          {
            contestName: 'Mayor (City of Chaska)',
            jurisdictionText: 'City of Chaska',
            districtText: null,
            partyText: null,
            electionLabel: 'General Election',
            magnitude: 1,
            candidates: [
              { name: 'Chaska Mayor A', partyText: null, votes: 550, writeIn: false },
              { name: 'Chaska Mayor B', partyText: null, votes: 450, writeIn: false },
            ],
            writeInTotal: 0,
          },
          {
            contestName: 'Council Member (City of Chaska)',
            jurisdictionText: 'City of Chaska',
            districtText: null,
            partyText: null,
            electionLabel: 'General Election',
            magnitude: null,
            candidates: [
              { name: 'Chaska Council A', partyText: null, votes: 460, writeIn: false },
              { name: 'Chaska Council B', partyText: null, votes: 410, writeIn: false },
              { name: 'Chaska Council C', partyText: null, votes: 310, writeIn: false },
            ],
            writeInTotal: 0,
          },
          // City 4: Duluth — explicit (Elect 2) -> 2 winners.
          {
            contestName: 'Mayor (City of Duluth)',
            jurisdictionText: 'City of Duluth',
            districtText: null,
            partyText: null,
            electionLabel: 'General Election',
            magnitude: 1,
            candidates: [
              { name: 'Duluth Mayor A', partyText: null, votes: 900, writeIn: false },
              { name: 'Duluth Mayor B', partyText: null, votes: 700, writeIn: false },
            ],
            writeInTotal: 0,
          },
          {
            contestName: 'Council Member (City of Duluth) (Elect 2)',
            jurisdictionText: 'City of Duluth',
            districtText: null,
            partyText: null,
            electionLabel: 'General Election',
            magnitude: null,
            candidates: [
              { name: 'Duluth Council A', partyText: null, votes: 1000, writeIn: false },
              { name: 'Duluth Council B', partyText: null, votes: 900, writeIn: false },
              { name: 'Duluth Council C', partyText: null, votes: 600, writeIn: false },
            ],
            writeInTotal: 0,
          },
        ]),
    };

    const objectKey = exportKey(mnCustomSource, '2026-11-03', '2026-11-25', 'local.txt');
    const written = await bucket.putBytes(objectKey, Buffer.from('fixture', 'utf8'), 'text/plain');
    await bucket.putJson(
      `${objectKey}.json`,
      {
        url: 'https://electionresultsfiles.sos.mn.gov/20261103/local.txt',
        fetched_at: '2026-11-25T12:00:00.000Z',
        sha256: written.sha256,
        etag: null,
        last_modified: null,
        bytes: written.bytes,
      },
      ExportSidecarSchema,
    );

    const mnParse: ParseContext = {
      state: 'MN',
      today: '2026-12-26',
      checkedAt: '2026-12-26T12:00:00.000Z',
      jurisdictions: [],
      districts: [],
      offices: cities.flatMap((c) => [
        {
          slug: `mn-${c.slug}-city-mayor`,
          title: 'Mayor',
          jurisdictionKey: c.key,
          districtKey: `tiger:place:${c.key.slice('census:'.length)}`,
          officeTypeId: 'mayor',
          seats: 1,
          placeholder: false,
        },
        {
          slug: `mn-${c.slug}-city-council`,
          title: 'City Council',
          jurisdictionKey: c.key,
          districtKey: `tiger:place:${c.key.slice('census:'.length)}`,
          officeTypeId: 'city-council',
          seats: 5,
          placeholder: false,
        },
      ]),
      elections: [],
      tracks: [],
      officeholders: [],
    };
    const mnInventory: InventoryResolveContext = {
      rules: [
        {
          state: 'MN',
          source: 'mn-sos-results',
          office_pattern: '^Mayor \\(City of (?<unit>.+)\\)$',
          office_type_id: 'mayor',
          unit_kind: 'city',
          unit_from: 'unit',
          strip_words: ['city'],
          district_from: 'none',
          title: 'Mayor',
        },
        {
          state: 'MN',
          source: 'mn-sos-results',
          office_pattern:
            '^Council Member(?: Ward \\d+)? \\(City of (?<unit>[^()]+)\\)(?: \\(Elect \\d+\\))?$',
          office_type_id: 'city-council',
          unit_kind: 'city',
          unit_from: 'unit',
          strip_words: ['city'],
          district_from: 'none',
          title: 'City Council',
        },
      ],
      units: cities.map((c) => ({
        key: c.key,
        kind: 'city',
        name: c.name,
        folded: foldUnitName(c.name, []),
        countyGeoids: [c.fips],
        active: true,
      })),
      offices: cities.flatMap((c) => [
        {
          slug: `mn-${c.slug}-city-mayor`,
          identity: `${c.key}|mayor|tiger:place:${c.key.slice('census:'.length)}`,
          jurisdiction_key: c.key,
          office_type_id: 'mayor',
          district_key: `tiger:place:${c.key.slice('census:'.length)}`,
          title: 'Mayor',
        },
        {
          slug: `mn-${c.slug}-city-council`,
          identity: `${c.key}|city-council|tiger:place:${c.key.slice('census:'.length)}`,
          jurisdiction_key: c.key,
          office_type_id: 'city-council',
          district_key: `tiger:place:${c.key.slice('census:'.length)}`,
          title: 'City Council',
        },
      ]),
    };

    const { ctx } = runOf(bucket, NO_FETCHER);
    const outcome = await runStateResults(ctx, 'MN', {
      parseContext: mnParse,
      certificationByElectionKey: new Map(),
      inventory: mnInventory,
      sources: [mnCustomSource],
    });

    const councilWinners = (city: string) =>
      outcome.rows
        .find((r) => r.office_key === `mn-${city}-city-council`)
        ?.candidates?.filter((c) => c.winner)
        .map((c) => c.name);

    expect(councilWinners('alexandria')).toEqual(['Alex Ward Winner']);
    expect(councilWinners('bemidji')).toEqual(['Bemidji Council A']);
    expect(councilWinners('chaska')).toEqual([]);
    expect(councilWinners('duluth')).toEqual(['Duluth Council A', 'Duluth Council B']);
  });

  it('uses the contest date stagger group from stage 4 office_refs for unequal staggered boards', async () => {
    const bucket = createMemoryBucket();
    const officesKey = bucketKeys.stageOut('s04-expand', 'OH', 'offices.ndjson.gz');
    const refsKey = bucketKeys.stageOut('s04-expand', 'OH', 'office_refs.ndjson.gz');
    const writtenOffices = await bucket.putBytes(
      officesKey,
      encodeNdjsonGz([
        { slug: 'oh-unequal-city-council', seats_up_next: 2 },
        { slug: 'oh-equal-city-council', seats_up_next: 2 },
      ]),
      'application/gzip',
    );
    const writtenRefs = await bucket.putBytes(
      refsKey,
      encodeNdjsonGz([
        {
          slug: 'oh-unequal-city-council',
          stagger: [
            { seats: 3, every: 4, first: 2023 },
            { seats: 2, every: 4, first: 2025 },
          ],
        },
        {
          slug: 'oh-equal-city-council',
          stagger: [
            { seats: 2, every: 4, first: 2023 },
            { seats: 2, every: 4, first: 2025 },
          ],
        },
      ]),
      'application/gzip',
    );
    await bucket.putJson(
      bucketKeys.stageMeta('s04-expand', 'OH'),
      {
        stage: 's04-expand',
        state: 'OH',
        run_id: 'fixture',
        started_at: NOW,
        finished_at: NOW,
        git_sha: null,
        datasets: {},
        files: [
          { name: 'offices', rows: 2, sha256: writtenOffices.sha256 },
          { name: 'office_refs', rows: 2, sha256: writtenRefs.sha256 },
        ],
        checks: [],
      },
      StageMetaSchema,
    );

    const ohSource: StateResultsSource = {
      id: 'oh-sos-results',
      state: 'OH',
      status: 'export',
      resolver: 'inventory',
      parserVersion: 1,
      listDates: () => Promise.resolve([]),
      fetchDate: () => Promise.resolve(null),
      parse: () =>
        Promise.resolve([
          {
            contestName: 'Unequal City Council',
            jurisdictionText: 'Unequal city',
            districtText: null,
            partyText: null,
            electionLabel: 'General Election',
            magnitude: null,
            candidates: [
              { name: 'Unequal Alpha', partyText: null, votes: 400, writeIn: false },
              { name: 'Unequal Bravo', partyText: null, votes: 350, writeIn: false },
              { name: 'Unequal Charlie', partyText: null, votes: 300, writeIn: false },
              { name: 'Unequal Delta', partyText: null, votes: 200, writeIn: false },
            ],
            writeInTotal: 0,
          },
          {
            contestName: 'Equal City Council',
            jurisdictionText: 'Equal city',
            districtText: null,
            partyText: null,
            electionLabel: 'General Election',
            magnitude: null,
            candidates: [
              { name: 'Equal Alpha', partyText: null, votes: 400, writeIn: false },
              { name: 'Equal Bravo', partyText: null, votes: 350, writeIn: false },
              { name: 'Equal Charlie', partyText: null, votes: 200, writeIn: false },
            ],
            writeInTotal: 0,
          },
        ]),
    };

    const objectKey = exportKey(ohSource, '2023-11-07', '2023-12-10', 'canvass.csv');
    const written = await bucket.putBytes(objectKey, Buffer.from('fixture', 'utf8'), 'text/csv');
    await bucket.putJson(
      `${objectKey}.json`,
      {
        url: 'https://www.ohiosos.gov/2023/canvass.csv',
        fetched_at: '2023-12-10T12:00:00.000Z',
        sha256: written.sha256,
        etag: null,
        last_modified: null,
        bytes: written.bytes,
      },
      ExportSidecarSchema,
    );

    const { ctx } = runOf(bucket, NO_FETCHER);
    const outcome = await runStateResults(ctx, 'OH', {
      parseContext: {
        state: 'OH',
        today: ctx.today,
        checkedAt: ctx.now.toISOString(),
        jurisdictions: [],
        districts: [],
        offices: [
          {
            slug: 'oh-unequal-city-council',
            title: 'City Council',
            jurisdictionKey: 'census:3900001',
            districtKey: 'tiger:place:3900001',
            officeTypeId: 'city-council',
            seats: 5,
            placeholder: false,
          },
          {
            slug: 'oh-equal-city-council',
            title: 'City Council',
            jurisdictionKey: 'census:3900002',
            districtKey: 'tiger:place:3900002',
            officeTypeId: 'city-council',
            seats: 4,
            placeholder: false,
          },
        ],
        elections: [],
        tracks: [],
        officeholders: [],
      },
      certificationByElectionKey: new Map(),
      inventory: {
        rules: [
          {
            state: 'OH',
            source: 'oh-sos-results',
            office_pattern: '^(?<unit>.+) City Council$',
            office_type_id: 'city-council',
            unit_kind: 'city',
            unit_from: 'unit',
            strip_words: ['city'],
            district_from: 'none',
            title: 'City Council',
          },
        ],
        units: [
          {
            key: 'census:3900001',
            kind: 'city',
            name: 'Unequal city',
            folded: foldUnitName('Unequal city', []),
            countyGeoids: ['39001'],
            active: true,
          },
          {
            key: 'census:3900002',
            kind: 'city',
            name: 'Equal city',
            folded: foldUnitName('Equal city', []),
            countyGeoids: ['39001'],
            active: true,
          },
        ],
        offices: [
          {
            slug: 'oh-unequal-city-council',
            identity: 'census:3900001|city-council|tiger:place:3900001',
            jurisdiction_key: 'census:3900001',
            office_type_id: 'city-council',
            district_key: 'tiger:place:3900001',
            title: 'City Council',
          },
          {
            slug: 'oh-equal-city-council',
            identity: 'census:3900002|city-council|tiger:place:3900002',
            jurisdiction_key: 'census:3900002',
            office_type_id: 'city-council',
            district_key: 'tiger:place:3900002',
            title: 'City Council',
          },
        ],
      },
      sources: [ohSource],
    });

    expect(
      outcome.rows
        .find((r) => r.office_key === 'oh-unequal-city-council')
        ?.candidates?.filter((c) => c.winner)
        .map((c) => c.name),
    ).toEqual(['Unequal Alpha', 'Unequal Bravo', 'Unequal Charlie']);
    expect(
      outcome.rows
        .find((r) => r.office_key === 'oh-equal-city-council')
        ?.candidates?.filter((c) => c.winner)
        .map((c) => c.name),
    ).toEqual(['Equal Alpha', 'Equal Bravo']);
  });

  it('refuses a county-scoped export (by FIPS prefix) from seating a namesake district in another county while aggregating genuine cross-county districts', async () => {
    const bucket = createMemoryBucket();
    const orDate = '2025-05-20';
    const columbiaPayload = Buffer.from(
      JSON.stringify([
        {
          contestName: 'Columbia Rural Fire Protection District Director',
          jurisdictionText: null,
          districtText: null,
          partyText: null,
          electionLabel: 'Regular Election',
          magnitude: 1,
          candidates: [
            { name: 'Nora Vance', partyText: null, votes: 800, writeIn: false },
            { name: 'Liam Holt', partyText: null, votes: 400, writeIn: false },
          ],
          writeInTotal: 0,
        },
        {
          contestName: 'Borderline Rural Fire Protection District Director',
          jurisdictionText: null,
          districtText: null,
          partyText: null,
          electionLabel: 'Regular Election',
          magnitude: 1,
          candidates: [
            { name: 'Elena Cruz', partyText: null, votes: 300, writeIn: false },
            { name: 'Owen Park', partyText: null, votes: 250, writeIn: false },
          ],
          writeInTotal: 0,
        },
      ]),
      'utf8',
    );
    const wascoPayload = Buffer.from(
      JSON.stringify([
        {
          contestName: 'Borderline Rural Fire Protection District Director',
          jurisdictionText: null,
          districtText: null,
          partyText: null,
          electionLabel: 'Regular Election',
          magnitude: 1,
          candidates: [
            { name: 'Elena Cruz', partyText: null, votes: 200, writeIn: false },
            { name: 'Owen Park', partyText: null, votes: 150, writeIn: false },
          ],
          writeInTotal: 0,
        },
      ]),
      'utf8',
    );
    const countySource: StateResultsSource = {
      id: 'or-county-results',
      state: 'OR',
      status: 'export',
      resolver: 'inventory',
      severalPerDate: true,
      countyScoped: true,
      certifiedLabel: null,
      parserVersion: 1,
      listDates: () => Promise.resolve([]),
      fetchDate: () => Promise.resolve(null),
      parse: (raw) => Promise.resolve(JSON.parse(Buffer.from(raw).toString('utf8'))),
      certifiedStored: () => Promise.resolve(true),
    };
    const putOrExport = async (fileName: string, payload: Buffer) => {
      const k = exportKey(countySource, orDate, '2025-06-15', fileName);
      const written = await bucket.putBytes(k, payload, 'application/json');
      await bucket.putJson(
        `${k}.json`,
        {
          url: `https://example.test/or/${fileName}`,
          fetched_at: '2025-06-15T00:00:00.000Z',
          sha256: written.sha256,
          etag: null,
          last_modified: null,
          bytes: written.bytes,
        },
        ExportSidecarSchema,
      );
    };
    await putOrExport('41009-columbia.json', columbiaPayload);
    await putOrExport('41065-wasco.json', wascoPayload);

    const orParse: ParseContext = {
      state: 'OR',
      today: '2026-12-26',
      checkedAt: NOW,
      jurisdictions: [],
      districts: [],
      offices: [
        {
          slug: 'or-columbia-rfpd-board',
          title: 'Columbia Rural Fire Protection District Director',
          jurisdictionKey: 'census:410500',
          districtKey: 'county_approx:census:410500',
          officeTypeId: 'fire-district-board',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'or-borderline-rfpd-board',
          title: 'Borderline Rural Fire Protection District Director',
          jurisdictionKey: 'census:410501',
          districtKey: 'county_approx:census:410501',
          officeTypeId: 'fire-district-board',
          seats: 5,
          placeholder: false,
        },
      ],
      elections: [],
      tracks: [],
      officeholders: [],
    };
    const orInventory: InventoryResolveContext = {
      rules: [
        {
          state: 'OR',
          source: 'or-county-results',
          office_pattern: '^(?<unit>.+?) Director$',
          office_type_id: 'fire-district-board',
          unit_kind: 'special_district',
          unit_from: 'unit',
          strip_words: [],
          district_from: 'none',
          title: 'Director',
        },
      ],
      units: [
        {
          key: 'census:410500',
          kind: 'special_district',
          name: 'Columbia Rural Fire Protection District',
          folded: foldUnitName('Columbia Rural Fire Protection District', []),
          countyGeoids: ['41065'],
          active: true,
        },
        {
          key: 'census:410501',
          kind: 'special_district',
          name: 'Borderline Rural Fire Protection District',
          folded: foldUnitName('Borderline Rural Fire Protection District', []),
          countyGeoids: ['41009', '41065'],
          active: true,
        },
      ],
      offices: [
        {
          slug: 'or-columbia-rfpd-board',
          identity: 'census:410500|fire-board|county_approx:census:410500',
          jurisdiction_key: 'census:410500',
          office_type_id: 'fire-district-board',
          district_key: 'county_approx:census:410500',
        },
        {
          slug: 'or-borderline-rfpd-board',
          identity: 'census:410501|fire-board|county_approx:census:410501',
          jurisdiction_key: 'census:410501',
          office_type_id: 'fire-district-board',
          district_key: 'county_approx:census:410501',
        },
      ],
    };

    const { ctx } = runOf(bucket, NO_FETCHER);
    const outcome = await runStateResults(ctx, 'OR', {
      parseContext: orParse,
      certificationByElectionKey: new Map(),
      inventory: orInventory,
      sources: [countySource],
    });

    // Columbia County's export (41009) never seats Wasco County's namesake district (41065);
    // Borderline (41009 + 41065) aggregates both counties cleanly (300+200 = 500 vs 250+150 = 400).
    expect(outcome.rows.map((r) => [r.office_key, r.winner_votes, r.total_votes])).toEqual([
      ['or-borderline-rfpd-board', 500, 900],
    ]);
  });

  it('backfills California June 2026 county primary dates in late December when backfillListedDates is enabled', async () => {
    const bucket = createMemoryBucket();
    const fetchedDates: string[] = [];
    const caCountyStub = STATE_RESULTS_SOURCES.CA?.find((s) => s.id === 'ca-county-results');
    expect(caCountyStub?.backfillListedDates).toBe(true);
    const caEnhancedStub = STATE_RESULTS_SOURCES.CA?.find((s) => s.id === 'enhanced-voting');
    expect(caEnhancedStub?.backfillListedDates).toBe(true);
    const { ctx } = runOf(bucket, NO_FETCHER);
    const lateDecCtx = createRunContext({
      env: ENV,
      now: new Date('2026-12-27T15:00:00.000Z'),
      bucket,
      fetcher: NO_FETCHER,
      log: ctx.log,
    });
    await runStateResults(lateDecCtx, 'CA', {
      parseContext: {
        state: 'CA',
        today: '2026-12-27',
        checkedAt: '2026-12-27T15:00:00.000Z',
        jurisdictions: [],
        districts: [],
        offices: [],
        elections: [],
        tracks: [],
        officeholders: [],
      },
      certificationByElectionKey: new Map(),
      sources: [
        {
          id: 'ca-county-results',
          state: 'CA',
          status: 'export',
          resolver: 'inventory',
          certifiedLabel: null,
          severalPerDate: true,
          backfillListedDates: true,
          parserVersion: 1,
          listDates: () => Promise.resolve(['2026-06-02', '2026-11-03']),
          fetchDate: (_ctx, date) => {
            fetchedDates.push(date);
            return Promise.resolve(null);
          },
          parse: () => Promise.resolve([]),
        },
      ],
    });
    expect(fetchedDates).toEqual(['2026-06-02', '2026-11-03']);
  });
  it('aggregates multi-county Montana district judge retentions and emits county JP retentions through mt-county-results', async () => {
    const bucket = createMemoryBucket();
    const mkPage = (blocks: readonly { heading: string; yes: number; no: number }[]) =>
      `<!DOCTYPE html><html><body>
        <input type="hidden" id="hidElectionType" value="General" />
        <input type="hidden" id="hidElectionDate" value="11/3/2026" />
        <div class="header-title"><h1>2026</h1><h2>General Election - November 3, 2026</h2></div>
        ${blocks
          .map(
            (b) => `
          <div class="display-results-box-wrapper"><div class="display-results-box-a"><h1>${b.heading}</h1></div></div>
          <div class="section group"><div class="col display-results-box-d"><h1>YES</h1><h2></h2></div><div class="col display-results-box-f"><h1>${String(b.yes)}</h1></div></div>
          <div class="section group"><div class="col display-results-box-d"><h1>NO</h1><h2></h2></div><div class="col display-results-box-f"><h1>${String(b.no)}</h1></div></div>`,
          )
          .join('')}
      </body></html>`;

    const putCounty = async (code: string, html: string) => {
      const key = exportKey(mtCountyResults, '2026-11-03', '2026-12-14', `mt-cty-${code}.html`);
      const written = await bucket.putBytes(key, Buffer.from(html, 'utf8'), 'text/html');
      await bucket.putJson(
        `${key}.json`,
        {
          url: mtCountyUrl(code),
          fetched_at: NOW,
          sha256: written.sha256,
          etag: null,
          last_modified: null,
          bytes: written.bytes,
        },
        ExportSidecarSchema,
      );
    };

    await putCounty(
      '31',
      mkPage([
        {
          heading:
            'Shall Judge SHANE A VANNATTA of the DISTRICT COURT JUDGE DISTRICT 4, DEPT 5 of the state of Montana be retained in office for another term?',
          yes: 1524,
          no: 582,
        },
      ]),
    );
    await putCounty(
      '32',
      mkPage([
        {
          heading:
            'Shall Judge SHANE A VANNATTA of the DISTRICT COURT JUDGE DISTRICT 4, DEPT 5 of the state of Montana be retained in office for another term?',
          yes: 44089,
          no: 9206,
        },
        {
          heading:
            'Shall Judge ALEX BEAL of the JUSTICE OF THE PEACE DEPARTMENT 1 of the state of Montana be retained in office for another term?',
          yes: 45583,
          no: 6994,
        },
      ]),
    );
    await putCounty(
      '56',
      mkPage([
        {
          heading:
            'Shall Judge DAVID CARTER of the JUSTICE OF THE PEACE DEPT. #1 of the state of Montana be retained in office for another term?',
          yes: 47339,
          no: 7240,
        },
        {
          heading:
            'Shall Judge JEANNE M. WALKER of the JUSTICE OF THE PEACE DEPT. #2 of the state of Montana be retained in office for another term?',
          yes: 46951,
          no: 7418,
        },
      ]),
    );

    const mtParse: ParseContext = {
      state: 'MT',
      today: '2026-12-27',
      checkedAt: NOW,
      jurisdictions: [
        { key: 'state:MT', kind: 'state', name: 'Montana', parentKey: null },
        { key: 'census:30061', kind: 'county', name: 'Mineral County', parentKey: 'state:MT' },
        { key: 'census:30063', kind: 'county', name: 'Missoula County', parentKey: 'state:MT' },
        { key: 'census:30111', kind: 'county', name: 'Yellowstone County', parentKey: 'state:MT' },
      ],
      districts: [],
      offices: [
        {
          slug: 'mt-district-court-judge-4-5',
          title: 'Montana District Court Judge, 4th Judicial District, Department 5',
          jurisdictionKey: 'state:MT',
          districtKey: 'county_union:MT:court-district-4',
          officeTypeId: 'trial-judge',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'mt-missoula-county-justice-of-the-peace-dept-1',
          title: 'Missoula County Justice of the Peace, Department 1',
          jurisdictionKey: 'census:30063',
          districtKey: 'tiger:county:30063',
          officeTypeId: 'trial-judge',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'mt-yellowstone-county-justice-of-the-peace-dept-1',
          title: 'Yellowstone County Justice of the Peace, Department 1',
          jurisdictionKey: 'census:30111',
          districtKey: 'tiger:county:30111',
          officeTypeId: 'trial-judge',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'mt-yellowstone-county-justice-of-the-peace-dept-2',
          title: 'Yellowstone County Justice of the Peace, Department 2',
          jurisdictionKey: 'census:30111',
          districtKey: 'tiger:county:30111',
          officeTypeId: 'trial-judge',
          seats: 1,
          placeholder: false,
        },
      ],
      elections: [],
      tracks: [],
      officeholders: [],
    };

    const { ctx } = runOf(bucket, NO_FETCHER);
    const outcome = await runStateResults(ctx, 'MT', {
      parseContext: mtParse,
      certificationByElectionKey: new Map(),
      inventory: { rules: [], units: [], offices: [] },
      sources: [
        {
          ...mtCountyResults,
          listDates: () => Promise.resolve([]),
          fetchDate: () => Promise.resolve(null),
        },
      ],
    });

    expect(outcome.rows).toHaveLength(4);
    expect(
      outcome.rows.map((r) => ({
        source_key: r.source_key,
        kind: r.kind,
        yes_votes: r.yes_votes,
        no_votes: r.no_votes,
        retained: r.retained,
        candidates: r.candidates,
      })),
    ).toEqual([
      {
        source_key: 'mt-district-court-judge-4-5|2026-11-03|retention|',
        kind: 'retention',
        yes_votes: 45613,
        no_votes: 9788,
        retained: true,
        candidates: [{ name: 'SHANE A VANNATTA', party: null, votes: 45613, winner: false }],
      },
      {
        source_key: 'mt-missoula-county-justice-of-the-peace-dept-1|2026-11-03|retention|',
        kind: 'retention',
        yes_votes: 45583,
        no_votes: 6994,
        retained: true,
        candidates: [{ name: 'ALEX BEAL', party: null, votes: 45583, winner: false }],
      },
      {
        source_key: 'mt-yellowstone-county-justice-of-the-peace-dept-1|2026-11-03|retention|',
        kind: 'retention',
        yes_votes: 47339,
        no_votes: 7240,
        retained: true,
        candidates: [{ name: 'DAVID CARTER', party: null, votes: 47339, winner: false }],
      },
      {
        source_key: 'mt-yellowstone-county-justice-of-the-peace-dept-2|2026-11-03|retention|',
        kind: 'retention',
        yes_votes: 46951,
        no_votes: 7418,
        retained: true,
        candidates: [{ name: 'JEANNE M. WALKER', party: null, votes: 46951, winner: false }],
      },
    ]);
  });

  it('drops void MN 2026 township elections via BallotQuestions.txt while seating valid clerks, school boards, and city councils', async () => {
    const bucket = createMemoryBucket();
    const localText = [
      'MN;;;4031;TOWNSHIP QUESTION 1 (Amo Twp);01441;9001;YES;;;NP;1;1;43;75.44;57',
      'MN;;;4031;TOWNSHIP QUESTION 1 (Amo Twp);01441;9002;NO;;;NP;1;1;14;24.56;57',
      'MN;;;4021;Town Clerk (Amo Township);01441;9001;Karla Nelson;;;NP;1;1;54;100.00;54',
      'MN;;;4031;TOWNSHIP QUESTION 1 (Danielson Twp);14698;9001;YES;;;NP;1;1;84;64.62;130',
      'MN;;;4031;TOWNSHIP QUESTION 1 (Danielson Twp);14698;9002;NO;;;NP;1;1;46;35.38;130',
      'MN;;;4021;Town Clerk (Danielson Township);14698;9001;Russ Peterson;;;NP;1;1;120;100.00;120',
      'MN;;;1010;Council Member (Ada) (Elect 4);00172;9001;Adam Sip;;;NP;2;2;533;52.46;1016',
      'MN;;;1010;Council Member (Ada) (Elect 4);00172;9002;Alex Tuttle;;;NP;2;2;483;47.54;1016',
    ].join('\n');
    const bqText = [
      '17;4031;01441;;TOWNSHIP QUESTION 1 (Amo Twp);APPOINTING TOWN CLERK;Should Amo Township Board be allowed to make the town clerk an appointed position?',
      '47;4031;14698;;TOWNSHIP QUESTION 1 (Danielson Twp);Danielson Township Clerk and/or Treasurer Appointment Process;In the event that no one files for and/or no one accepts an appointment from within the Township, allow supervisors to appoint an individual from outside the Township.',
    ].join('\n');
    const sdText = [
      'MN;;;5000;School Board Member (ISD #319) (Elect 3);0319;9001;Hannah Solberg;;;NP;10;10;800;100.00;800',
    ].join('\n');

    const putMn = async (fileName: string, body: string) => {
      const k = exportKey(mnSosResults, NOV_2026, '2026-12-26', fileName);
      const written = await bucket.putBytes(k, Buffer.from(body, 'utf8'), 'text/plain');
      await bucket.putJson(
        `${k}.json`,
        {
          url: `https://electionresultsfiles.sos.mn.gov/20261103/${fileName}`,
          fetched_at: '2026-12-26T12:00:00.000Z',
          sha256: written.sha256,
          etag: null,
          last_modified: null,
          bytes: written.bytes,
        },
        ExportSidecarSchema,
      );
    };

    await putMn('local.txt', localText);
    await putMn('BallotQuestions.txt', bqText);
    await putMn('SDRace.txt', sdText);

    const mnParse: ParseContext = {
      state: 'MN',
      today: '2026-12-26',
      checkedAt: NOW,
      jurisdictions: [
        { key: 'census:128857', kind: 'township', name: 'Amo township', parentKey: null },
        { key: 'census:208549', kind: 'township', name: 'Danielson township', parentKey: null },
        { key: 'census:138623', kind: 'city', name: 'Ada city', parentKey: null },
        {
          key: 'census:2723640',
          kind: 'school_district',
          name: 'Nashwauk-Keewatin School District',
          parentKey: null,
        },
      ],
      districts: [],
      offices: [
        {
          slug: 'mn-amo-township-clerk',
          title: 'Amo township Clerk',
          jurisdictionKey: 'census:128857',
          districtKey: 'census:128857',
          officeTypeId: 'township-officer',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'mn-danielson-township-clerk',
          title: 'Danielson township Clerk',
          jurisdictionKey: 'census:208549',
          districtKey: 'census:208549',
          officeTypeId: 'township-officer',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'mn-ada-city-council',
          title: 'Ada city Council',
          jurisdictionKey: 'census:138623',
          districtKey: 'census:138623',
          officeTypeId: 'city-council',
          seats: 4,
          placeholder: false,
        },
        {
          slug: 'mn-nashwauk-keewatin-school-board',
          title: 'Nashwauk-Keewatin School District School Board',
          jurisdictionKey: 'census:2723640',
          districtKey: 'census:2723640',
          officeTypeId: 'school-board',
          seats: 6,
          placeholder: false,
        },
      ],
      elections: [],
      tracks: [],
      officeholders: [],
    };
    const emptyInventory: InventoryResolveContext = { rules: [], units: [], offices: [] };

    const { ctx } = runOf(bucket, NO_FETCHER);
    const outcome = await runStateResults(ctx, 'MN', {
      parseContext: mnParse,
      certificationByElectionKey: new Map(),
      inventory: emptyInventory,
      sources: [
        {
          ...mnSosResults,
          listDates: () => Promise.resolve([]),
          fetchDate: () => Promise.resolve(null),
        },
      ],
    });

    expect(outcome.rows.map((r) => r.office_key)).toEqual([
      'mn-ada-city-council',
      'mn-danielson-township-clerk',
      'mn-nashwauk-keewatin-school-board',
    ]);
    expect(outcome.rows.find((r) => r.office_key === 'mn-amo-township-clerk')).toBeUndefined();
  });

  it('delivers both winners when an Indiana county export has two commissioner district contests on one day', async () => {
    const bucket = createMemoryBucket();
    const countyKey = 'census:180001';
    const boardSlug = 'in-fixture-county-board-of-commissioners';
    const inSource: StateResultsSource = {
      id: 'in-results',
      state: 'IN',
      status: 'export',
      resolver: 'filing_map',
      certifiedLabel: null,
      parserVersion: 1,
      listDates: () => Promise.resolve([]),
      fetchDate: () => Promise.resolve(null),
      parse: () =>
        Promise.resolve([
          {
            contestName: 'Fixture County Commissioner District 1',
            jurisdictionText: 'Fixture County',
            districtText: 'District 1',
            partyText: null,
            electionLabel: '2026 General Election',
            magnitude: 1,
            candidates: [
              { name: 'Alice Mercer', partyText: 'REP', votes: 5000, writeIn: false },
              { name: 'Charles Owen', partyText: 'DEM', votes: 4800, writeIn: false },
            ],
            writeInTotal: 0,
          },
          {
            contestName: 'Fixture County Commissioner District 3',
            jurisdictionText: 'Fixture County',
            districtText: 'District 3',
            partyText: null,
            electionLabel: '2026 General Election',
            magnitude: 1,
            candidates: [
              { name: 'Robert Vance', partyText: 'REP', votes: 4500, writeIn: false },
              { name: 'Diane Shaw', partyText: 'DEM', votes: 3000, writeIn: false },
            ],
            writeInTotal: 0,
          },
        ]),
    };

    const key = exportKey(inSource, NOV_2026, '2026-12-05', '2026-general.json');
    const written = await bucket.putBytes(key, Buffer.from('{}', 'utf8'), 'application/json');
    await bucket.putJson(
      `${key}.json`,
      {
        url: 'https://enr.indianavoters.in.gov/fixture/2026-general.json',
        fetched_at: '2026-12-05T12:00:00.000Z',
        sha256: written.sha256,
        etag: null,
        last_modified: null,
        bytes: written.bytes,
      },
      ExportSidecarSchema,
    );

    const { ctx } = runOf(bucket, NO_FETCHER);
    const inParse: ParseContext = {
      state: 'IN',
      today: ctx.today,
      checkedAt: ctx.now.toISOString(),
      jurisdictions: [
        { key: countyKey, kind: 'county', name: 'Fixture County', parentKey: 'state:IN' },
      ],
      districts: [],
      offices: [
        {
          slug: boardSlug,
          title: 'Fixture County Board of Commissioners',
          jurisdictionKey: countyKey,
          districtKey: 'tiger:county:18001',
          officeTypeId: 'county-executive',
          seats: 3,
          placeholder: false,
        },
      ],
      elections: [
        {
          key: `${boardSlug}|${NOV_2026}|general|`,
          officeSlug: boardSlug,
          date: NOV_2026,
          kind: 'general',
          party: null,
        },
      ],
      tracks: [],
      officeholders: [],
    };
    const outcome = await runStateResults(ctx, 'IN', {
      parseContext: inParse,
      certificationByElectionKey: new Map([[`${boardSlug}|${NOV_2026}|general|`, '2026-12-01']]),
      inventory: { rules: [], units: [], offices: [] },
      sources: [inSource],
    });
    expect(outcome.rows).toHaveLength(1);
    const boardRow = outcome.rows[0];
    expect(boardRow?.office_key).toBe(boardSlug);
    expect(boardRow?.candidates?.filter((c) => c.winner).map((c) => c.name)).toEqual([
      'Alice Mercer',
      'Robert Vance',
    ]);
    expect(boardRow?.candidates?.filter((c) => !c.winner).map((c) => c.name)).toEqual([
      'Charles Owen',
      'Diane Shaw',
    ]);
  });

  it('certifies North Dakota June 2024 and June 2026 city, park, school, and water finals with multi-seat unsized boards while keeping county/court/Garrison nominees Primary', async () => {
    const ndFixtures = join(import.meta.dirname, '../../__fixtures__/state-results/nd');
    const csv24 = new Uint8Array(readFileSync(join(ndFixtures, 'all-contests-2024-06-11-cut.csv')));
    const html24 = new Uint8Array(readFileSync(join(ndFixtures, 'export-2024-06-11-cut.html')));
    const json26 = new Uint8Array(
      readFileSync(join(ndFixtures, 'full-election-2026-06-09-local-cut.json')),
    );

    const bucket = createMemoryBucket();
    // Write s04-expand offices metadata marking unsized park/council/school boards seat_count_known: false.
    const officesGz = encodeNdjsonGz([
      { slug: 'nd-dickinson-park-district-board', seats_up_next: null, seat_count_known: false },
      { slug: 'nd-arnegard-park-district-board', seats_up_next: null, seat_count_known: false },
      { slug: 'nd-enderlin-park-district-board', seats_up_next: null, seat_count_known: false },
      { slug: 'nd-bottineau-city-governing-body', seats_up_next: null, seat_count_known: false },
      { slug: 'nd-yellowstone-school-board', seats_up_next: null, seat_count_known: false },
    ]);
    const officesKey = 'stage-out/s04-expand/ND/offices.ndjson.gz';
    const writtenOffices = await bucket.putBytes(officesKey, officesGz, 'application/gzip');
    await bucket.putJson(
      'stage-out/s04-expand/ND/_meta.json',
      {
        stage: 's04-expand',
        state: 'ND',
        run_id: 'fixture',
        started_at: '2026-12-27T00:00:00.000Z',
        finished_at: '2026-12-27T00:00:00.000Z',
        git_sha: null,
        datasets: {},
        files: [{ name: 'offices', rows: 5, sha256: writtenOffices.sha256 }],
        checks: [],
      },
      StageMetaSchema,
    );

    const url24 = 'https://results.sos.nd.gov/ResultsExport.aspx?eid=OhimOTJtayc.';
    const key24 = exportKey(ndResults, '2024-06-11', '2026-12-27', 'all-contests-2024-06-11.csv');
    const w24 = await bucket.putBytes(key24, csv24, 'text/csv');
    await bucket.putJson(
      `${key24}.json`,
      {
        url: url24,
        fetched_at: '2026-12-27T12:00:00.000Z',
        sha256: w24.sha256,
        etag: null,
        last_modified: null,
        bytes: w24.bytes,
      },
      ExportSidecarSchema,
    );

    const url26 = 'https://resultsnd.sos.nd.gov/#election=346';
    const key26 = exportKey(
      ndEnrResults,
      '2026-06-09',
      '2026-12-27',
      'full-election-2026-06-09.json',
    );
    const w26 = await bucket.putBytes(key26, json26, 'application/json');
    await bucket.putJson(
      `${key26}.json`,
      {
        url: url26,
        fetched_at: '2026-12-27T12:00:00.000Z',
        sha256: w26.sha256,
        etag: null,
        last_modified: null,
        bytes: w26.bytes,
      },
      ExportSidecarSchema,
    );

    const ndParse: ParseContext = {
      state: 'ND',
      today: '2026-12-27',
      checkedAt: '2026-12-27T12:00:00.000Z',
      jurisdictions: [
        { key: 'state:ND', kind: 'state', name: 'North Dakota', parentKey: null },
        { key: 'census:100001', kind: 'city', name: 'Bottineau city', parentKey: null },
        { key: 'census:100002', kind: 'city', name: 'Fargo city', parentKey: null },
        { key: 'census:100003', kind: 'city', name: 'Wilton city', parentKey: null },
        {
          key: 'census:100004',
          kind: 'special_district',
          name: 'Arnegard City Park District',
          parentKey: null,
        },
        {
          key: 'census:100010',
          kind: 'special_district',
          name: 'Dickinson Park District',
          parentKey: null,
        },
        {
          key: 'census:100005',
          kind: 'special_district',
          name: 'Enderlin Park District',
          parentKey: null,
        },
        {
          key: 'census:100006',
          kind: 'school_district',
          name: 'Yellowstone Public School District 14',
          parentKey: null,
        },
        {
          key: 'census:100007',
          kind: 'special_district',
          name: 'Southwest Water Authority',
          parentKey: null,
        },
        { key: 'census:100008', kind: 'county', name: 'Cavalier County', parentKey: null },
        {
          key: 'census:100009',
          kind: 'special_district',
          name: 'Garrison Diversion Conservancy District',
          parentKey: null,
        },
      ],
      districts: [],
      offices: [
        {
          slug: 'nd-bottineau-city-governing-body',
          title: 'Bottineau city Governing Body',
          jurisdictionKey: 'census:100001',
          districtKey: 'tiger:place:3808460',
          officeTypeId: 'city-council',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nd-fargo-city-commission',
          title: 'Fargo city Board of City Commissioners',
          jurisdictionKey: 'census:100002',
          districtKey: 'tiger:place:3825700',
          officeTypeId: 'city-council',
          seats: 4,
          placeholder: false,
        },
        {
          slug: 'nd-wilton-city-mayor',
          title: 'Wilton city Mayor',
          jurisdictionKey: 'census:100003',
          districtKey: 'tiger:place:3886620',
          officeTypeId: 'mayor',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nd-wilton-city-governing-body',
          title: 'Wilton city Governing Body',
          jurisdictionKey: 'census:100003',
          districtKey: 'tiger:place:3886620',
          officeTypeId: 'city-council',
          seats: 4,
          placeholder: false,
        },
        {
          slug: 'nd-arnegard-park-district-board',
          title: 'Arnegard City Park District Board',
          jurisdictionKey: 'census:100004',
          districtKey: 'county_approx:census:100004',
          officeTypeId: 'special-district-other',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nd-dickinson-park-district-board',
          title: 'Dickinson Park District Board',
          jurisdictionKey: 'census:100010',
          districtKey: 'county_approx:census:100010',
          officeTypeId: 'special-district-other',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nd-enderlin-park-district-board',
          title: 'Enderlin Park District Board',
          jurisdictionKey: 'census:100005',
          districtKey: 'county_approx:census:100005',
          officeTypeId: 'special-district-other',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nd-yellowstone-school-board',
          title: 'Yellowstone Public School District 14 School Board',
          jurisdictionKey: 'census:100006',
          districtKey: 'tiger:unsd:3820640',
          officeTypeId: 'school-board',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nd-swa-oliver',
          title: 'Southwest Water Authority Director, Oliver County',
          jurisdictionKey: 'census:100007',
          districtKey: 'county_approx:census:100007',
          officeTypeId: 'water-district-board',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nd-swa-morton',
          title: 'Southwest Water Authority Director, Morton County',
          jurisdictionKey: 'census:100007',
          districtKey: 'county_approx:census:100007',
          officeTypeId: 'water-district-board',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nd-swa-mercer',
          title: 'Southwest Water Authority Director, Mercer County',
          jurisdictionKey: 'census:100007',
          districtKey: 'county_approx:census:100007',
          officeTypeId: 'water-district-board',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nd-cavalier-county-sheriff',
          title: 'Cavalier County Sheriff',
          jurisdictionKey: 'census:100008',
          districtKey: 'tiger:county:38019',
          officeTypeId: 'sheriff',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nd-district-judge-east-central-6',
          title: 'District Judge, East Central Judicial District, Judgeship No. 6',
          jurisdictionKey: 'state:ND',
          districtKey: 'county_union:ND:judicial-east-central',
          officeTypeId: 'trial-judge',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nd-garrison-diversion-board',
          title: 'Garrison Diversion Conservancy District Board',
          jurisdictionKey: 'census:100009',
          districtKey: 'county_approx:census:100009',
          officeTypeId: 'special-district-other',
          seats: 1,
          placeholder: false,
        },
      ],
      elections: [],
      tracks: [],
      officeholders: [],
    };

    const htmlFetcher: Fetcher = {
      async fetch(req) {
        const htmlSha = 'a'.repeat(64);
        const key = bucketKeys.rawCache(htmlSha, 'html');
        await bucket.putBytes(key, html24, 'text/html');
        return {
          kind: 'ok',
          finalUrl: req.url,
          status: 200,
          contentType: 'text/html',
          etag: null,
          lastModified: null,
          sha256: htmlSha,
          bytes: html24.byteLength,
          cacheKey: key,
        };
      },
      download: () => Promise.reject(new Error('unused')),
      stream: () => Promise.reject(new Error('unused')),
    };

    const { ctx } = runOf(bucket, htmlFetcher, '2026-12-27T14:00:00.000Z');
    const fetched24: string[] = [];
    const fetched26: string[] = [];
    const outcome = await runStateResults(ctx, 'ND', {
      parseContext: ndParse,
      certificationByElectionKey: new Map(),
      sources: [
        {
          ...ndResults,
          fetchDate: (_c, date) => {
            fetched24.push(date);
            return Promise.resolve(null);
          },
        },
        {
          ...ndEnrResults,
          fetchDate: (_c, date) => {
            fetched26.push(date);
            return Promise.resolve(null);
          },
        },
      ],
    });

    // Both sources enable backfillListedDates so unstored listed dates backfill automatically.
    expect(STATE_RESULTS_SOURCES.ND?.every((s) => s.backfillListedDates === true)).toBe(true);
    expect(fetched24).toContain('2024-11-05');
    expect(fetched26).toContain('2026-11-03');

    const byKey = new Map(outcome.rows.map((r) => [r.source_key, r]));

    // June 2024 certified general multi-seat winners (unsized boards preserve full VoteFor counts,
    // and write-in-only park contests seat nobody).
    expect(byKey.get('nd-arnegard-park-district-board|2024-06-11|general|')).toBeUndefined();

    const dickinsonPark24 = byKey.get('nd-dickinson-park-district-board|2024-06-11|general|');
    expect(dickinsonPark24?.certified).toBe(true);
    expect((dickinsonPark24?.candidates ?? []).filter((c) => c.winner)).toHaveLength(2);

    const bottineau24 = byKey.get('nd-bottineau-city-governing-body|2024-06-11|general|');
    expect(bottineau24?.certified).toBe(true);
    expect((bottineau24?.candidates ?? []).filter((c) => c.winner)).toHaveLength(4);

    const yellowstone24 = byKey.get('nd-yellowstone-school-board|2024-06-11|general|');
    expect(yellowstone24?.certified).toBe(true);
    expect((yellowstone24?.candidates ?? []).filter((c) => c.winner)).toHaveLength(2);

    const swaOliver24 = byKey.get('nd-swa-oliver|2024-06-11|general|');
    expect(swaOliver24?.certified).toBe(true);
    expect((swaOliver24?.candidates ?? []).filter((c) => c.winner)).toHaveLength(1);

    // June 2026 certified general winners (including multi-county Wilton + Enderlin Park & unsized boards).
    const enderlinPark26 = byKey.get('nd-enderlin-park-district-board|2026-06-09|general|');
    expect(enderlinPark26?.certified).toBe(true);
    expect((enderlinPark26?.candidates ?? []).filter((c) => c.winner)).toHaveLength(2);

    const wiltonComm26 = byKey.get('nd-wilton-city-governing-body|2026-06-09|general|');
    expect(wiltonComm26?.certified).toBe(true);
    expect((wiltonComm26?.candidates ?? []).filter((c) => c.winner)).toHaveLength(2);

    const wiltonMayor26 = byKey.get('nd-wilton-city-mayor|2026-06-09|general|');
    expect(wiltonMayor26?.certified).toBe(true);
    expect((wiltonMayor26?.candidates ?? []).filter((c) => c.winner).map((c) => c.name)).toEqual([
      'Dustin Clausen',
    ]);

    const yellowstone26 = byKey.get('nd-yellowstone-school-board|2026-06-09|general|');
    expect(yellowstone26?.certified).toBe(true);
    expect((yellowstone26?.candidates ?? []).filter((c) => c.winner)).toHaveLength(2);

    const swaMorton26 = byKey.get('nd-swa-morton|2026-06-09|general|');
    expect(swaMorton26?.certified).toBe(true);
    expect((swaMorton26?.candidates ?? []).filter((c) => c.winner)).toHaveLength(1);

    // Sized 1-seat Mercer SWA with 2 IsWinner flags safely withholds winners rather than over-seating.
    const swaMercer26 = byKey.get('nd-swa-mercer|2026-06-09|general|');
    expect((swaMercer26?.candidates ?? []).filter((c) => c.winner)).toHaveLength(0);

    // June county, district court (even Unexpired!), and Garrison Diversion rows MUST stay primary!
    expect(byKey.get('nd-cavalier-county-sheriff|2024-06-11|primary|')).toBeDefined();
    expect(byKey.get('nd-cavalier-county-sheriff|2024-06-11|special|')).toBeUndefined();
    expect(byKey.get('nd-district-judge-east-central-6|2024-06-11|primary|')).toBeDefined();
    expect(byKey.get('nd-district-judge-east-central-6|2024-06-11|special|')).toBeUndefined();
    expect(byKey.get('nd-garrison-diversion-board|2024-06-11|primary|')).toBeDefined();
    expect(byKey.get('nd-garrison-diversion-board|2024-06-11|general|')).toBeUndefined();
    expect(byKey.get('nd-garrison-diversion-board|2026-06-09|primary|')).toBeDefined();
    expect(byKey.get('nd-garrison-diversion-board|2026-06-09|general|')).toBeUndefined();
  });

  it('registers Indiana with backfillListedDates enabled and backfills 2022/2023/2024 certified archives once', async () => {
    const inSource = STATE_RESULTS_SOURCES.IN?.find((s) => s.id === 'in-results');
    expect(inSource).toBeDefined();
    if (inSource === undefined) throw new Error('expected in-results source');
    expect(inSource.status).toBe('export');
    expect(inSource.backfillListedDates).toBe(true);

    const bucket = createMemoryBucket();
    const fetchedDates: string[] = [];
    const { ctx } = runOf(bucket, NO_FETCHER, '2026-12-27');
    await runStateResults(ctx, 'IN', {
      parseContext: {
        state: 'IN',
        today: '2026-12-27',
        checkedAt: NOW,
        jurisdictions: [{ key: 'state:IN', kind: 'state', name: 'Indiana', parentKey: null }],
        districts: [],
        offices: [],
        elections: [],
        tracks: [],
        officeholders: [],
      },
      certificationByElectionKey: new Map(),
      sources: [
        {
          id: 'in-results',
          state: 'IN',
          status: 'export',
          resolver: 'inventory',
          certifiedLabel: 'Certified=T',
          backfillListedDates: true,
          parserVersion: 2,
          listDates: (runCtx) => inSource.listDates(runCtx),
          fetchDate: (_runCtx, date) => {
            fetchedDates.push(date);
            return Promise.resolve(null);
          },
          parse: () => Promise.resolve([]),
        },
      ],
    });
    expect(fetchedDates).toEqual(['2022-11-08', '2023-11-07', '2024-11-05']);
  });

  it('delivers all winners when a Minnesota township has separate supervisor seat contests on one day', async () => {
    const bucket = createMemoryBucket();
    const countyKey = 'census:270001';
    const townKey = 'census:270010';
    const boardSlug = 'mn-demo-township-board';
    const mnSource: StateResultsSource = {
      id: 'mn-sos-results',
      state: 'MN',
      status: 'export',
      resolver: 'filing_map',
      certifiedLabel: null,
      parserVersion: 1,
      listDates: () => Promise.resolve([]),
      fetchDate: () => Promise.resolve(null),
      parse: () =>
        Promise.resolve([
          {
            contestName: 'Town Supervisor Seat A (Demo Township)',
            jurisdictionText: 'Demo Township, Demo County',
            districtText: null,
            partyText: null,
            electionLabel: '2026 General Election',
            magnitude: 1,
            candidates: [
              { name: 'Hannah Lind', partyText: null, votes: 210, writeIn: false },
              { name: 'Peter Solberg', partyText: null, votes: 145, writeIn: false },
            ],
            writeInTotal: 2,
          },
          {
            contestName: 'Town Supervisor Seat B (Demo Township)',
            jurisdictionText: 'Demo Township, Demo County',
            districtText: null,
            partyText: null,
            electionLabel: '2026 General Election',
            magnitude: 1,
            candidates: [
              { name: 'Nora Bergstrom', partyText: null, votes: 225, writeIn: false },
              { name: 'Owen Halvorsen', partyText: null, votes: 130, writeIn: false },
            ],
            writeInTotal: 1,
          },
        ]),
    };

    const key = exportKey(mnSource, NOV_2026, '2026-12-05', 'localprct.txt');
    const written = await bucket.putBytes(key, Buffer.from('', 'utf8'), 'text/plain');
    await bucket.putJson(
      `${key}.json`,
      {
        url: 'https://electionresultsfiles.sos.mn.gov/20261103/localprct.txt',
        fetched_at: '2026-12-05T12:00:00.000Z',
        sha256: written.sha256,
        etag: null,
        last_modified: null,
        bytes: written.bytes,
      },
      ExportSidecarSchema,
    );

    const { ctx } = runOf(bucket, NO_FETCHER);
    const mnParse: ParseContext = {
      state: 'MN',
      today: ctx.today,
      checkedAt: ctx.now.toISOString(),
      jurisdictions: [
        { key: countyKey, kind: 'county', name: 'Demo County', parentKey: 'state:MN' },
        { key: townKey, kind: 'township', name: 'Demo Township', parentKey: countyKey },
      ],
      districts: [],
      offices: [
        {
          slug: boardSlug,
          title: 'Demo Township Board of Supervisors',
          jurisdictionKey: townKey,
          districtKey: townKey,
          officeTypeId: 'township-board',
          seats: 3,
          placeholder: false,
        },
      ],
      elections: [
        {
          key: `${boardSlug}|${NOV_2026}|general|`,
          officeSlug: boardSlug,
          date: NOV_2026,
          kind: 'general',
          party: null,
        },
      ],
      tracks: [],
      officeholders: [],
    };
    const outcome = await runStateResults(ctx, 'MN', {
      parseContext: mnParse,
      certificationByElectionKey: new Map([[`${boardSlug}|${NOV_2026}|general|`, '2026-12-01']]),
      inventory: { rules: [], units: [], offices: [] },
      sources: [mnSource],
    });
    expect(outcome.rows).toHaveLength(1);
    const boardRow = outcome.rows[0];
    expect(boardRow?.office_key).toBe(boardSlug);
    expect(boardRow?.candidates?.filter((c) => c.winner).map((c) => c.name)).toEqual([
      'Nora Bergstrom',
      'Hannah Lind',
    ]);
    expect(boardRow?.candidates?.filter((c) => !c.winner).map((c) => c.name)).toEqual([
      'Peter Solberg',
      'Owen Halvorsen',
    ]);
  });
});
