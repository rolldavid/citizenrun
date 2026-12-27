// History mode of the state results exports (PIPE-results-state with amendment A1): every archived
// election since the year given is asked for and read, an archived row is certified only as A1
// says, and each year's counts are reported. The detail XMLs are made-up fixtures.
import { describe, expect, it, vi } from 'vitest';
import type { ParseContext } from '../../filings/types.ts';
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
  runStateResults,
  stillUncertified,
  yearCounts,
} from './index.ts';
import type { ArchivedContest } from './index.ts';
import { fetchPage } from './read.ts';
import { SOURCE as mnSosResults } from './mn.ts';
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
      'civera-archives',
      'ca-county-files',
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
      'ny-otsego-results',
      'enhanced-voting',
    ]);
    // County sources, KY county recaps, city recaps, Montana category pages, and Wisconsin LTSB slices store several exports per date.
    for (const list of Object.values(STATE_RESULTS_SOURCES)) {
      for (const s of list) {
        const multiple =
          s.id === 'ky-sbe-results' ||
          s.id === 'mn-sos-results' ||
          s.id === 'mt-results' ||
          s.id === 'nj-dos-results' ||
          s.id === 'ny-nyc-boe-results' ||
          s.id === 'tx-sos-results' ||
          s.id === 'wi-wec-results' ||
          s.id === 'clarity-enr' ||
          s.id === 'civera-archives' ||
          s.id === 'ca-county-files' ||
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

  it('keeps distinct district, ward, at-large, and short-term contests of one board on the same date while dropping unlabelled duplicates', async () => {
    const bucket = createMemoryBucket();
    const date = '2023-11-07';
    const boardSlug = 'va-spotsylvania-county-board-of-supervisors';
    const councilSlug = 'va-fixtureville-city-council';
    const spotsylvaniaKey = 'census:114530';
    const cityKey = 'census:114540';
    const sourceUrl = 'https://historical.elections.virginia.gov/download_search.csv';
    const objectKey = exportKey(
      { id: 'va-results', state: 'VA' },
      date,
      '2024-01-10',
      'download_search.csv',
    );
    const written = await bucket.putBytes(objectKey, Buffer.from('fixture', 'utf8'), 'text/csv');
    await bucket.putJson(
      `${objectKey}.json`,
      {
        url: sourceUrl,
        fetched_at: '2024-01-10T12:00:00.000Z',
        sha256: written.sha256,
        bytes: written.bytes,
        etag: null,
        last_modified: null,
      },
      ExportSidecarSchema,
    );

    const districts = [
      ['Battlefield', 'Alice Mercer'],
      ['Berkeley', 'Brian Carter'],
      ['Chancellor', 'Carla Hayes'],
      ['Courtland', 'David Morales'],
      ['Lee Hill', 'Elena Brooks'],
      ['Livingston', 'Frank Foster'],
      ['Salem', 'Grace Kim'],
    ] as const;

    const vaMockSource: StateResultsSource = {
      id: 'va-results',
      state: 'VA',
      status: 'export',
      resolver: 'inventory',
      certifiedLabel: null,
      parserVersion: 1,
      listDates: () => Promise.resolve([]),
      fetchDate: () => Promise.resolve(null),
      parse: () =>
        Promise.resolve([
          // Seven distinct Spotsylvania districts on one board & date -> all 7 kept.
          ...districts.map(([district, winner]) => ({
            contestName: 'Board of Supervisors',
            jurisdictionText: 'Spotsylvania County',
            districtText: district,
            partyText: null,
            electionLabel: 'General',
            magnitude: 1,
            candidates: [
              { name: winner, partyText: null, votes: 4200, writeIn: false },
              { name: `${winner} Opponent`, partyText: null, votes: 3100, writeIn: false },
            ],
            writeInTotal: 15,
          })),
          // Regular (4 Year Term) + comparative short (2 Year Term) on one board & date -> both kept.
          {
            contestName: 'City Council (4 Year Term)',
            jurisdictionText: 'Fixtureville',
            districtText: null,
            partyText: null,
            electionLabel: 'General',
            magnitude: 2,
            candidates: [
              { name: 'Hannah Price', partyText: null, votes: 1800, writeIn: false },
              { name: 'Ian Shaw', partyText: null, votes: 1650, writeIn: false },
              { name: 'Jules Reed', partyText: null, votes: 900, writeIn: false },
            ],
            writeInTotal: 5,
          },
          {
            contestName: 'City Council (2 Year Term)',
            jurisdictionText: 'Fixtureville',
            districtText: null,
            partyText: null,
            electionLabel: 'General',
            magnitude: 1,
            candidates: [
              { name: 'Kara Bell', partyText: null, votes: 1500, writeIn: false },
              { name: 'Liam West', partyText: null, votes: 1200, writeIn: false },
            ],
            writeInTotal: 3,
          },
          // Two unlabelled same-term contests on a second board -> both still dropped.
          {
            contestName: 'Town Council',
            jurisdictionText: 'Twinville',
            districtText: null,
            partyText: null,
            electionLabel: 'General',
            magnitude: 1,
            candidates: [{ name: 'Mia Cole', partyText: null, votes: 500, writeIn: false }],
            writeInTotal: 0,
          },
          {
            contestName: 'Town Council',
            jurisdictionText: 'Twinville',
            districtText: null,
            partyText: null,
            electionLabel: 'General',
            magnitude: 1,
            candidates: [{ name: 'Noah Grant', partyText: null, votes: 450, writeIn: false }],
            writeInTotal: 0,
          },
        ]),
    };

    const twinKey = 'census:114541';
    const twinSlug = 'va-twinville-town-council';
    const vaParse: ParseContext = {
      state: 'VA',
      today: '2026-12-14',
      checkedAt: NOW,
      jurisdictions: [],
      districts: [],
      offices: [
        {
          slug: boardSlug,
          title: 'Spotsylvania County Board of Supervisors',
          jurisdictionKey: spotsylvaniaKey,
          districtKey: 'tiger:county:51177',
          officeTypeId: 'county-commission',
          seats: 7,
          placeholder: false,
        },
        {
          slug: councilSlug,
          title: 'Fixtureville city Council',
          jurisdictionKey: cityKey,
          districtKey: 'tiger:place:5199001',
          officeTypeId: 'city-council',
          seats: 5,
          placeholder: false,
        },
        {
          slug: twinSlug,
          title: 'Twinville town Council',
          jurisdictionKey: twinKey,
          districtKey: 'tiger:place:5199002',
          officeTypeId: 'city-council',
          seats: 5,
          placeholder: false,
        },
      ],
      elections: [],
      tracks: [],
      officeholders: [],
    };
    const vaInventory: InventoryResolveContext = {
      rules: [
        {
          state: 'VA',
          source: 'va-results',
          office_pattern: '^Board of Supervisors$',
          office_type_id: 'county-commission',
          unit_kind: 'county',
          unit_from: 'jurisdiction_name',
          strip_words: ['county'],
          district_from: 'none',
          title: 'Board of Supervisors',
        },
        {
          state: 'VA',
          source: 'va-results',
          office_pattern: '^(?:City|Town) Council$',
          office_type_id: 'city-council',
          unit_kind: 'city',
          unit_from: 'jurisdiction_name',
          strip_words: ['city', 'town'],
          district_from: 'none',
          title: 'Council',
        },
      ],
      units: [
        {
          key: spotsylvaniaKey,
          kind: 'county',
          name: 'Spotsylvania County',
          folded: foldUnitName('Spotsylvania County', []),
          countyGeoids: ['51177'],
          active: true,
        },
        {
          key: cityKey,
          kind: 'city',
          name: 'Fixtureville city',
          folded: foldUnitName('Fixtureville city', []),
          countyGeoids: ['51177'],
          active: true,
        },
        {
          key: twinKey,
          kind: 'city',
          name: 'Twinville town',
          folded: foldUnitName('Twinville town', []),
          countyGeoids: ['51177'],
          active: true,
        },
      ],
      offices: [
        {
          slug: boardSlug,
          identity: `${spotsylvaniaKey}|board-of-supervisors|tiger:county:51177`,
          jurisdiction_key: spotsylvaniaKey,
          office_type_id: 'county-commission',
          district_key: 'tiger:county:51177',
          title: 'Spotsylvania County Board of Supervisors',
          seats: 7,
        },
        {
          slug: councilSlug,
          identity: `${cityKey}|council|tiger:place:5199001`,
          jurisdiction_key: cityKey,
          office_type_id: 'city-council',
          district_key: 'tiger:place:5199001',
          title: 'Fixtureville city Council',
          seats: 5,
        },
        {
          slug: twinSlug,
          identity: `${twinKey}|council|tiger:place:5199002`,
          jurisdiction_key: twinKey,
          office_type_id: 'city-council',
          district_key: 'tiger:place:5199002',
          title: 'Twinville town Council',
          seats: 5,
        },
      ],
    };

    const { ctx } = runOf(bucket, NO_FETCHER);
    const outcome = await runStateResults(ctx, 'VA', {
      parseContext: vaParse,
      certificationByElectionKey: new Map(),
      archivedCertification: () => '2023-12-04',
      inventory: vaInventory,
      sources: [vaMockSource],
    });

    expect(outcome.rows.map((r) => r.source_key)).toEqual([
      `${councilSlug}|${date}|general|`,
      `${councilSlug}|${date}|general||short-term`,
      `${boardSlug}|${date}|general||battlefield`,
      `${boardSlug}|${date}|general||berkeley`,
      `${boardSlug}|${date}|general||chancellor`,
      `${boardSlug}|${date}|general||courtland`,
      `${boardSlug}|${date}|general||lee-hill`,
      `${boardSlug}|${date}|general||livingston`,
      `${boardSlug}|${date}|general||salem`,
    ]);
    // Both unlabelled same-term Twinville contests were dropped as sharedKey.
    expect(outcome.rows.some((r) => r.office_key === twinSlug)).toBe(false);
    const checkDetail = JSON.parse(outcome.checks?.[0]?.detail ?? '{}') as {
      reasons?: { sharedKey?: number };
    };
    expect(checkDetail.reasons?.sharedKey).toBe(2);
  });
});
