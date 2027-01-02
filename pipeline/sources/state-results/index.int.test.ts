import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as stateRules from '@citizenrun/rules';
import { BResultSchema, STATE_CODES } from '@citizenrun/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { certificationMap } from '../../__fixtures__/state-results/zz-certification.fixtures.ts';
import type { PipelineEnv } from '../../env.ts';
import { bucketKeys } from '../../lib/bucket.ts';
import type { DataBucket } from '../../lib/bucket.ts';
import type { FetchRequest, Fetcher } from '../../lib/fetch/types.ts';
import { createRunContext } from '../../lib/runner.ts';
import type { RunContext } from '../../lib/runner.ts';
import type { ParseContext } from '../../filings/types.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { parseContextFromFile } from '../../testing/filings.ts';
import { getTestBucket, resetStorage } from '../../testing/setup.ts';
import { loadSources } from '../../lib/data-files.ts';
import { CLARITY_ELECTIONS_FILE, isClaritySite, loadClarityElections } from './clarity.ts';
import {
  CLARITY_COUNTY_STATES,
  ENHANCED_VOTING_STATES,
  RESULTS_STATES,
  STATE_RESULTS_SOURCES,
  certifiedOf,
  dueUntilCertified,
  runStateResults,
  withGeneralDate,
} from './index.ts';
import { SOURCE as arResults } from './ar.ts';
import { SOURCE as coSosResults } from './co.ts';
import { SOURCE as idResults } from './id.ts';
import { MD_SOURCES } from './md.ts';
import { ndResults } from './nd.ts';
import { scResults } from './sc.ts';
import {
  ExportSidecarSchema,
  ListingFileSchema,
  exportKey,
  listStoredExports,
  writeListing,
} from './store.ts';
import { ncEnrs } from './nc.ts';
import { keepCertifiedRows } from '../../stages/s07-results.ts';

const FIXTURES = join(import.meta.dirname, '../../__fixtures__/state-results');
const FIXTURE_ZIP = new Uint8Array(readFileSync(join(FIXTURES, 'nc/results_pct_20251104.zip')));
const LISTING_PREFIX = 'https://s3.amazonaws.com/dl.ncsbe.gov?delimiter=/&prefix=ENRS/';
const ELECTION = '2025-11-04';
const MAYOR_KEY = 'nc-charlotte-city-mayor-of-charlotte|2025-11-04|general|';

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

/** North Carolina's fixture context with only the elections of the saved export's date. */
function parseContext(): ParseContext {
  const context = parseContextFromFile(join(FIXTURES, 'nc/zz-parse-context.fixtures.ts'));
  return { ...context, elections: context.elections.filter((e) => e.date === ELECTION) };
}

/** A made-up ENRS listing page with the given date folders. */
function listingXml(dates: readonly string[]): string {
  const prefixes = dates
    .map((d) => `<CommonPrefixes><Prefix>ENRS/${d.replaceAll('-', '_')}/</Prefix></CommonPrefixes>`)
    .join('');
  return `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><Name>dl.ncsbe.gov</Name><Prefix>ENRS/</Prefix><IsTruncated>false</IsTruncated>${prefixes}</ListBucketResult>`;
}

type Recorded = { readonly kind: 'fetch' | 'download'; readonly req: FetchRequest };

/** A fetcher that answers the listing with `listing`, every download with the fixture zip, or a 304 to a conditional request when `notModified`. */
function fakeFetcher(
  bucket: DataBucket,
  opts: { listing?: string; notModified?: boolean } = {},
): Fetcher & { requests: Recorded[] } {
  const requests: Recorded[] = [];
  return {
    requests,
    async fetch(req) {
      requests.push({ kind: 'fetch', req });
      if (opts.listing === undefined || !req.url.startsWith(LISTING_PREFIX)) {
        return { kind: 'error', status: 404, reason: 'http_status' };
      }
      const body = Buffer.from(opts.listing, 'utf8');
      const sha256 = createHash('sha256').update(body).digest('hex');
      const cacheKey = bucketKeys.rawCache(sha256, 'xml');
      await bucket.putBytes(cacheKey, body, 'application/xml');
      return {
        kind: 'ok',
        finalUrl: req.url,
        status: 200,
        contentType: 'application/xml',
        etag: null,
        lastModified: null,
        sha256,
        bytes: body.byteLength,
        cacheKey,
      };
    },
    async download(req, key) {
      requests.push({ kind: 'download', req });
      if (opts.notModified === true && req.conditional !== undefined) {
        return { kind: 'not_modified', finalUrl: req.url };
      }
      const written = await bucket.putBytes(key, FIXTURE_ZIP, 'application/zip');
      return {
        kind: 'ok',
        finalUrl: req.url,
        status: 200,
        contentType: 'application/zip',
        etag: '"fixture-etag"',
        lastModified: null,
        sha256: written.sha256,
        bytes: written.bytes,
        cacheKey: key,
      };
    },
    stream: () => Promise.reject(new Error('the exports stream nothing')),
  };
}

function runOf(bucket: DataBucket, fetcher: Fetcher, now: string) {
  const captured = captureLogger();
  const ctx: RunContext = createRunContext({
    env: ENV,
    now: new Date(now),
    bucket,
    fetcher,
    log: captured.log,
  });
  return { ctx, lines: captured.lines };
}

/** Stores the fixture zip as the export of `date`, downloaded on `downloadedOn`. */
async function storeFixtureAs(
  bucket: DataBucket,
  date: string,
  downloadedOn: string,
): Promise<void> {
  const compact = date.replaceAll('-', '');
  const key = exportKey(ncEnrs, date, downloadedOn, `results_pct_${compact}.zip`);
  const written = await bucket.putBytes(key, FIXTURE_ZIP, 'application/zip');
  await bucket.putJson(
    `${key}.json`,
    {
      url: `https://s3.amazonaws.com/dl.ncsbe.gov/ENRS/${date.replaceAll('-', '_')}/results_pct_${compact}.zip`,
      fetched_at: `${downloadedOn}T12:00:00.000Z`,
      sha256: written.sha256,
      etag: '"fixture-etag"',
      last_modified: null,
      bytes: written.bytes,
    },
    ExportSidecarSchema,
  );
}

async function data(): Promise<DataBucket> {
  return (await getTestBucket('data')).bucket;
}

beforeEach(async () => {
  await resetStorage();
});

describe('runStateResults', () => {
  it('no request on election night', async () => {
    const bucket = await data();
    await storeFixtureAs(bucket, ELECTION, '2025-11-04');
    const fetcher = fakeFetcher(bucket, { listing: listingXml([ELECTION, '2025-11-05']) });
    // 19:00 in Raleigh on the election date (before NC's 19:30 polls-close opt-in).
    const { ctx, lines } = runOf(bucket, fetcher, '2025-11-05T00:00:00.000Z');
    const outcome = await runStateResults(ctx, 'NC', {
      parseContext: parseContext(),
      certificationByElectionKey: certificationMap(),
    });
    expect(fetcher.requests).toEqual([]);
    expect(outcome.rows.map((r) => r.source_key)).toEqual([
      'nc-charlotte-city-council-at-large|2025-11-04|general|',
      MAYOR_KEY,
    ]);
    expect(outcome.rows.every((r) => !r.certified && BResultSchema.safeParse(r).success)).toBe(
      true,
    );
    expect(lines.some((l) => l.parsed['event'] === 'results_export.election_night')).toBe(true);
  });

  it('certified only after the certification date and when fetched after it', async () => {
    const bucket = await data();
    await storeFixtureAs(bucket, ELECTION, '2025-11-05');
    const certification = certificationMap();
    expect(certification.get(MAYOR_KEY)).toBe('2025-11-14');
    const certifiedOn = async (now: string): Promise<boolean | undefined> => {
      const { ctx } = runOf(bucket, fakeFetcher(bucket, { notModified: true }), now);
      await writeListing(ctx, 'NC', [ELECTION]);
      const outcome = await runStateResults(ctx, 'NC', {
        parseContext: parseContext(),
        certificationByElectionKey: certification,
      });
      return outcome.rows.find((r) => r.source_key === MAYOR_KEY)?.certified;
    };
    // Export fetched before certification stays uncertified on certification day, and once
    // verified unchanged (HTTP 304) after certification day it certifies without re-downloading.
    expect(await certifiedOn('2025-11-14T15:00:00.000Z')).toBe(false);
    expect(await certifiedOn('2025-11-15T15:00:00.000Z')).toBe(true);
    // An unverified pre-certification export stays uncertified when no post-cert check occurs.
    const bucket2 = await data();
    await storeFixtureAs(bucket2, ELECTION, '2025-11-05');
    const offline = runOf(bucket2, fakeFetcher(bucket2), '2025-11-15T15:00:00.000Z');
    await writeListing(offline.ctx, 'NC', [ELECTION]);
    await storeFixtureAs(bucket2, ELECTION, '2025-11-15');
    const beforeCert = await runStateResults(
      runOf(bucket2, fakeFetcher(bucket2, { notModified: true }), '2025-11-14T15:00:00.000Z').ctx,
      'NC',
      { parseContext: parseContext(), certificationByElectionKey: certification },
    );
    expect(beforeCert.rows.find((r) => r.source_key === MAYOR_KEY)?.certified).toBe(false);
    const afterCert = await runStateResults(
      runOf(bucket2, fakeFetcher(bucket2, { notModified: true }), '2025-11-15T15:00:00.000Z').ctx,
      'NC',
      { parseContext: parseContext(), certificationByElectionKey: certification },
    );
    expect(afterCert.rows.find((r) => r.source_key === MAYOR_KEY)?.certified).toBe(true);
  });

  it('certifiedOf checks fetchedAt against certifiedOn and allows recent certifiedStated exports', () => {
    const contest = {
      officeSlug: 'zz-mayor',
      kind: 'general' as const,
      party: null,
      electionKey: 'zz-mayor|2026-11-03|general|',
    };
    const withDate = new Map([[contest.electionKey, '2026-11-17']]);
    // Pre-certification fetch is blocked even when today is past certifiedOn.
    expect(
      certifiedOf({
        today: '2026-11-20',
        contest,
        date: '2026-11-03',
        fetchedAt: '2026-11-04T04:00:00.000Z',
        certifiedStated: true,
        certification: withDate,
        archivedCertification: null,
      }),
    ).toBe(false);
    // Fetch on certification day itself is not strictly after certifiedOn.
    expect(
      certifiedOf({
        today: '2026-11-20',
        contest,
        date: '2026-11-03',
        fetchedAt: '2026-11-17T18:00:00.000Z',
        certifiedStated: false,
        certification: withDate,
        archivedCertification: null,
      }),
    ).toBe(false);
    // Fetch strictly after certifiedOn certifies once today is past certifiedOn.
    expect(
      certifiedOf({
        today: '2026-11-20',
        contest,
        date: '2026-11-03',
        fetchedAt: '2026-11-18T12:00:00.000Z',
        certifiedStated: false,
        certification: withDate,
        archivedCertification: null,
      }),
    ).toBe(true);
    // Without a statutory date, a recent (<400d) export with certifiedStated=true certifies
    // only when fetched more than 2 days after election day.
    expect(
      certifiedOf({
        today: '2026-11-20',
        contest,
        date: '2026-11-03',
        fetchedAt: '2026-11-05T23:59:00.000Z',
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
    // Archived fallback also requires fetchedAt > ruled.
    expect(
      certifiedOf({
        today: '2026-12-24',
        contest: { ...contest, electionKey: null },
        date: '2024-11-05',
        fetchedAt: '2024-11-06T12:00:00.000Z',
        certifiedStated: false,
        certification: new Map(),
        archivedCertification: () => '2024-11-20',
      }),
    ).toBe(false);
    expect(
      certifiedOf({
        today: '2026-12-24',
        contest: { ...contest, electionKey: null },
        date: '2024-11-05',
        fetchedAt: '2024-11-21T12:00:00.000Z',
        certifiedStated: false,
        certification: new Map(),
        archivedCertification: () => '2024-11-20',
      }),
    ).toBe(true);
  });

  it('history is fetched once', async () => {
    const bucket = await data();
    const history = ['2014-11-04', '2018-11-06', '2022-11-08'];
    const now = '2026-01-15T15:00:00.000Z';
    const first = fakeFetcher(bucket, { listing: listingXml(history) });
    const run1 = runOf(bucket, first, now);
    const outcome = await runStateResults(run1.ctx, 'NC', {
      parseContext: parseContext(),
      certificationByElectionKey: certificationMap(),
      history: { fromYear: 2014 },
    });
    expect(first.requests.filter((r) => r.kind === 'fetch')).toHaveLength(1);
    // The listed archive and the state's own past election (outside the due window) since 2014.
    expect(first.requests.filter((r) => r.kind === 'download').map((r) => r.req.url)).toEqual(
      [...history, ELECTION].map(
        (d) =>
          `https://s3.amazonaws.com/dl.ncsbe.gov/ENRS/${d.replaceAll('-', '_')}/results_pct_${d.replaceAll('-', '')}.zip`,
      ),
    );
    expect(outcome.coverage).toMatchObject({ status: 'loaded', dates: 4 });
    expect(outcome.datasets).toEqual({
      'nc-enrs': {
        edition: ELECTION,
        downloaded_on: '2026-01-15',
        source_url:
          'https://s3.amazonaws.com/dl.ncsbe.gov/ENRS/2025_11_04/results_pct_20251104.zip',
      },
    });
    const second = fakeFetcher(bucket, { listing: listingXml(history) });
    await runStateResults(runOf(bucket, second, now).ctx, 'NC', {
      parseContext: parseContext(),
      certificationByElectionKey: certificationMap(),
      history: { fromYear: 2014 },
    });
    expect(second.requests).toEqual([]);
  });

  it('a due date is fetched again until certified', async () => {
    const bucket = await data();
    await storeFixtureAs(bucket, ELECTION, '2025-11-05');
    const fetcher = fakeFetcher(bucket, { notModified: true });
    const { ctx } = runOf(bucket, fetcher, '2025-11-14T15:00:00.000Z');
    await bucket.putJson(
      'pipeline-state/results/NC/listing.json',
      { listed_at: '2025-11-13T15:00:00.000Z', dates: [ELECTION] },
      ListingFileSchema,
    );
    await runStateResults(ctx, 'NC', {
      parseContext: parseContext(),
      certificationByElectionKey: certificationMap(),
    });
    expect(fetcher.requests.map((r) => [r.kind, r.req.conditional])).toEqual([
      ['download', { etag: '"fixture-etag"', lastModified: null }],
    ]);
    const stored = await listStoredExports(ctx, ncEnrs);
    expect(stored.map((s) => s.objectKey)).toEqual([
      'datasets/nc-enrs-20251104/2025-11-05/results_pct_20251104.zip',
    ]);
    // After certification day, one more conditional check verifies the stored copy (304) and
    // records verified_at; after that, no further request is made.
    const verifyFetcher = fakeFetcher(bucket, { notModified: true });
    const verifyRun = runOf(bucket, verifyFetcher, '2025-11-16T15:00:00.000Z');
    await writeListing(verifyRun.ctx, 'NC', [ELECTION]);
    await runStateResults(verifyRun.ctx, 'NC', {
      parseContext: parseContext(),
      certificationByElectionKey: certificationMap(),
    });
    expect(verifyFetcher.requests).toHaveLength(1);
    const later = fakeFetcher(bucket, { notModified: true });
    const run = runOf(bucket, later, '2025-11-17T15:00:00.000Z');
    await writeListing(run.ctx, 'NC', [ELECTION]);
    await runStateResults(run.ctx, 'NC', {
      parseContext: parseContext(),
      certificationByElectionKey: certificationMap(),
    });
    expect(later.requests).toEqual([]);
  });

  it('nothing due, nothing asked', async () => {
    const bucket = await data();
    await storeFixtureAs(bucket, ELECTION, '2025-11-15');
    const fetcher = fakeFetcher(bucket, { listing: listingXml([ELECTION]) });
    const { ctx, lines } = runOf(bucket, fetcher, '2026-01-15T15:00:00.000Z');
    await bucket.putJson(
      'pipeline-state/results/NC/listing.json',
      { listed_at: '2026-01-14T15:00:00.000Z', dates: [ELECTION] },
      ListingFileSchema,
    );
    const outcome = await runStateResults(ctx, 'NC', {
      parseContext: parseContext(),
      certificationByElectionKey: certificationMap(),
    });
    expect(fetcher.requests).toEqual([]);
    expect(outcome.check.name).toBe('results_export:NC');
    expect(outcome.check.passed).toBe(true);
    expect(JSON.parse(outcome.check.detail)).toEqual({
      source: 'nc-enrs',
      status: 'loaded',
      dates: 1,
      contests: 951,
      mapped: 2,
      unmapped: 949,
      skipped: { too_many_candidates: 0, tie: 0 },
    });
    const reasons = (
      JSON.parse(outcome.checks?.[0]?.detail ?? '{}') as { reasons: Record<string, number> }
    ).reasons;
    expect(Object.values(reasons).reduce((n, v) => n + v, 0)).toBe(949);
    expect(Object.keys(JSON.parse(outcome.check.detail) as object)).toEqual([
      'source',
      'status',
      'dates',
      'contests',
      'mapped',
      'unmapped',
      'skipped',
    ]);
    expect(outcome.coverage).toEqual({
      status: 'loaded',
      dates: 1,
      contests: 951,
      mapped: 2,
      unmapped: 949,
      skipped: 0,
    });
    // Counts only: no contest or candidate name reaches the log.
    const done = lines.find((l) => l.parsed['event'] === 'results_export.done');
    expect(done?.parsed).toMatchObject({ state: 'NC', source: 'nc-enrs', dates: 1, fetched: 0 });
    expect(lines.some((l) => l.raw.includes('CHARLOTTE') || l.raw.includes('Lyles'))).toBe(false);
  });

  it('a result older than the window stays uncertified', async () => {
    const bucket = await data();
    // More than 400 days after `old` and past the 120-day uncertified window for ELECTION.
    const old = '2024-09-02';
    await storeFixtureAs(bucket, old, '2024-09-10');
    const fetcher = fakeFetcher(bucket);
    const { ctx } = runOf(bucket, fetcher, '2026-04-15T15:00:00.000Z');
    await writeListing(ctx, 'NC', [old]);
    const outcome = await runStateResults(ctx, 'NC', {
      parseContext: parseContext(),
      certificationByElectionKey: new Map(),
    });
    expect(fetcher.requests).toEqual([]);
    expect(outcome.rows.map((r) => [r.source_key, r.election_key, r.certified])).toEqual([
      ['nc-charlotte-city-council-at-large|2024-09-02|general|', null, false],
      ['nc-charlotte-city-mayor-of-charlotte|2024-09-02|general|', null, false],
    ]);
  });

  it('every registered source has a sources.yaml entry with results_host and a cadence', async () => {
    const entries = new Map((await loadSources()).map((entry) => [entry.id, entry]));
    const registered = Object.entries(STATE_RESULTS_SOURCES).flatMap(([state, list]) =>
      list.map((source) => ({ state, source })),
    );
    expect(registered.length).toBeGreaterThan(10);
    for (const { state, source } of registered) {
      const entry = entries.get(source.id);
      expect(entry, source.id).toBeDefined();
      expect(entry?.results_host, source.id).toBe(true);
      expect(entry?.cadence, source.id).toBeDefined();
      expect(source.state, source.id).toBe(state);
      // A host that refused the fetcher or whose terms forbid reading ships as robots or terms.
      expect(['export', 'robots', 'terms'], source.id).toContain(source.status);
    }
    // Every source id of the stage is registered in some state.
    expect([...new Set(registered.map(({ source }) => source.id))].sort()).toEqual([
      'ak-county-results',
      'ak-doe-results',
      'al-sos-results',
      'ar-results',
      'as-eo',
      'az-enhanced-county-results',
      'az-sos-results',
      'ca-ceda-city-results',
      'ca-ceda-school-results',
      'ca-county-files',
      'ca-county-results',
      'ca-sos-results',
      'civera-archives',
      'clarity-enr',
      'co-colorado-springs',
      'co-sos-results',
      'county-archive-official',
      'county-local-vote-papers',
      'ct-ctems-results',
      'ct-sots-results',
      'dc-boe-certified-results',
      'de-sos-results',
      'enhanced-voting',
      'fl-dos-results',
      'ga-sos-results',
      'gu-gec',
      'hi-oe-results',
      'ia-clarity-results',
      'ia-sos-results',
      'id-results',
      'il-county-results',
      'il-electionstats-results',
      'il-kane-results',
      'il-liberty-txt',
      'il-platinum-results',
      'il-regional-enr',
      'il-sbe-results',
      'in-results',
      'ks-local-results',
      'ks-sos-results',
      'ky-sbe-results',
      'ky-wkyt-results',
      'la-results',
      'ma-sos-results',
      'ma-town-results',
      'md-municipal-results',
      'md-sbe-results',
      'md-sbe-results-dem',
      'md-sbe-results-np',
      'md-sbe-results-rep',
      'me-sos-results',
      'mi-county-pdfs',
      'mi-marquette-archive',
      'mi-sos-results',
      'mn-sos-results',
      'mo-county-results',
      'mo-sos-results',
      'mp-cec',
      'ms-sos-results',
      'mt-county-results',
      'mt-results',
      'nc-enrs',
      'nd-enr-results',
      'nd-results',
      'ne-canvass-book',
      'ne-county-results',
      'ne-sos-results',
      'nh-sos-results',
      'nj-county-results',
      'nj-dos-results',
      'nj-gloucester-civera',
      'nm-sos-results',
      'nv-clark-results',
      'nv-sos-results',
      'ny-dutchess-results',
      'ny-greene-results',
      'ny-monroe-villages',
      'ny-nyc-boe-results',
      'ny-oswego-results',
      'ny-otsego-results',
      'ny-sboe-results',
      'ny-schoharie-results',
      'ny-seneca-results',
      'ny-westchester-canvass',
      'oh-county-canvass',
      'oh-county-results',
      'oh-sos-results',
      'ok-sos-results',
      'openelections-county-officers',
      'or-county-results',
      'or-sos-results',
      'pa-county-results',
      'pa-dos-results',
      'pr-cee-results',
      'ri-boe-results',
      'sc-results',
      'sd-sos-results',
      'sd-sos-results-leg',
      'tn-county-canvass',
      'tn-rutherford',
      'tn-sos-results',
      'tx-may-2026-districts',
      'tx-sos-results',
      'tx-sos-unopposed',
      'tx-tlc-results',
      'ut-ltgov-results',
      'va-results',
      'vt-sos-open-results',
      'vt-sos-results',
      'wa-results',
      'wi-county-canvass',
      'wi-dane-results',
      'wi-wec-results',
      'wv-sos-results',
      'wy-county-results',
      'wy-november-canvass',
      'wy-sos-results',
    ]);
  });

  it('every new reader is registered once', () => {
    // Maryland's general file is read by its general part (md-sbe-results), which places the
    // statewide contests through the results repair's contest map.
    const [mdGeneral] = MD_SOURCES;
    if (mdGeneral === undefined) throw new Error('no Maryland general part');
    const readers = [arResults, coSosResults, idResults, mdGeneral, ndResults, scResults];
    const statewide = Object.entries(STATE_RESULTS_SOURCES).flatMap(([state, list]) =>
      // County sources (Clarity, Enhanced Voting, county adapters) serve several states;
      // Colorado's statewide Clarity source also reads participating county-child summaries.
      list
        .filter(
          (source) =>
            source.severalPerDate !== true ||
            source.id === 'co-sos-results' ||
            source.id === 'sc-results',
        )
        .map((source) => ({ state, source })),
    );
    for (const reader of readers) {
      const found = statewide.filter(({ source }) => source.id === reader.id);
      expect(found, reader.id).toHaveLength(1);
      expect(found[0]?.state, reader.id).toBe(reader.state);
      // Its state's first source, so its rows come before a county source's on one key.
      expect(STATE_RESULTS_SOURCES[reader.state as 'AR']?.[0]?.id, reader.id).toBe(reader.id);
      // The reader as registered: its own fields, and for a state with no rules module the general
      // added to its listing.
      expect(found[0]?.source, reader.id).toMatchObject({
        status: reader.status,
        parserVersion: reader.parserVersion,
        certifiedLabel: reader.certifiedLabel,
      });
      expect(RESULTS_STATES, reader.id).toContain(reader.state);
    }
    // A statewide source id is registered in one state only.
    const ids = statewide.map(({ source }) => source.id);
    expect(new Set(ids).size).toBe(ids.length);
    // The registry follows the order of the state codes.
    const states = Object.keys(STATE_RESULTS_SOURCES);
    expect(states).toEqual(STATE_CODES.filter((code) => states.includes(code)));
  });

  it('a state with no rules module lists the November general of an even year; one with a module lists only its own', async () => {
    const bucket = await data();
    const { ctx } = runOf(bucket, fakeFetcher(bucket), '2026-11-20T15:00:00.000Z');
    // All states now have rules. Simulate an unregistered state at registration time.
    const lookup = vi.spyOn(stateRules, 'rulesFor').mockReturnValueOnce(null);
    try {
      const fallback = withGeneralDate({ ...ndResults, listDates: () => Promise.resolve(null) });
      expect(lookup).toHaveBeenCalledWith(ndResults.state);
      expect(await fallback.listDates(ctx)).toEqual(['2026-11-03']);
      const odd = runOf(bucket, fakeFetcher(bucket), '2027-11-20T15:00:00.000Z');
      expect(await fallback.listDates(odd.ctx)).toBeNull();
    } finally {
      lookup.mockRestore();
    }
    // North Dakota has one: its reader's recorded elections only.
    expect(stateRules.rulesFor('ND')).not.toBeNull();
    expect(await STATE_RESULTS_SOURCES.ND?.[0]?.listDates(ctx)).toEqual(
      await ndResults.listDates(ctx),
    );
    // Maryland has one: its general part lists only its own dates.
    const [mdGeneral] = MD_SOURCES;
    if (mdGeneral === undefined) throw new Error('no Maryland general part');
    expect(withGeneralDate(mdGeneral)).toBe(mdGeneral);
    expect(await STATE_RESULTS_SOURCES.MD?.[0]?.listDates(ctx)).toEqual(
      await mdGeneral.listDates(ctx),
    );
  });

  it('a certified state row of a past election is not undone by a later uncertified read of its key', () => {
    const row = (key: string, certified: boolean) =>
      BResultSchema.parse({
        source_key: key,
        office_key: 'fixture-office',
        election_key: null,
        election_date: '2022-11-08',
        kind: 'general',
        party: null,
        turnout_class: 'midterm_general',
        total_votes: 100,
        winner_votes: 60,
        margin_votes: 20,
        contested: true,
        candidates: null,
        certified,
        source_url: 'https://results.example.gov/2022.csv',
        checked_at: '2026-12-14T12:00:00.000Z',
      });
    const kept = { raw: { source_key: 'a', stored: true }, row: row('a', true) };
    const notCertified = { raw: { source_key: 'b' }, row: row('b', false) };
    const fresh = [row('a', false), row('b', false), row('c', true)];
    const out = keepCertifiedRows([kept, notCertified], fresh);
    // Key a keeps the stored certified row; b and c take the fresh rows.
    expect(out[0]).toBe(kept);
    expect(out[1]).toBe(fresh[1]);
    expect(out[2]).toBe(fresh[2]);
    // A fresh certified row always wins.
    expect(keepCertifiedRows([kept], [row('a', true)])[0]).not.toBe(kept);
  });

  it('a date past 60 days stays due until a post-certification copy is stored or verified', () => {
    const parse = {
      elections: [
        { key: 'fixture-office|2026-03-03|general|', date: '2026-03-03' },
        { key: 'fixture-office|2026-01-06|general|', date: '2026-01-06' },
      ],
    } as unknown as Pick<ParseContext, 'elections'>;
    const certification = new Map([
      ['fixture-office|2026-03-03|general|', '2026-05-15'],
      ['fixture-office|2026-01-06|general|', '2026-02-01'],
    ]);
    const electionDates = ['2026-01-06', '2026-03-03', '2026-04-20'];
    const due = (
      localToday: string,
      storedByDate?: ReadonlyMap<string, { fetchedAt: string; verifiedAt?: string }>,
    ) =>
      dueUntilCertified({
        electionDates,
        localToday,
        parse,
        certification,
        ...(storedByDate === undefined ? {} : { storedByDate }),
      });
    // 65 days after 2026-03-03, before its certification date: due; 2026-04-20 is inside the
    // 60-day window (dueElectionDates gives it), and 2026-01-06 is past the post-cert grace window.
    expect(due('2026-05-07')).toEqual(['2026-03-03']);
    // On the certification date: due.
    expect(due('2026-05-15')).toEqual(['2026-03-03']);
    // Day after certification with only a certification-day copy: still due!
    expect(
      due('2026-05-16', new Map([['2026-03-03', { fetchedAt: '2026-05-15T18:00:00.000Z' }]])),
    ).toEqual(['2026-03-03']);
    // Once a post-certification copy is stored or verified: no longer due.
    expect(
      due(
        '2026-05-16',
        new Map([
          [
            '2026-03-03',
            { fetchedAt: '2026-05-15T18:00:00.000Z', verifiedAt: '2026-05-16T08:00:00.000Z' },
          ],
        ]),
      ),
    ).toEqual([]);
  });

  it('the county Clarity source is registered for every state data/clarity-elections.yaml lists, after the statewide one', async () => {
    const elections = await loadClarityElections();
    const listed = [
      ...new Set(
        elections
          .filter((entry) => entry.county_fips !== null && isClaritySite(entry.site_url))
          .map((entry) => entry.state),
      ),
    ].sort();
    // The Enhanced Voting source is registered for every state the file lists a site of.
    expect([...ENHANCED_VOTING_STATES].sort()).toEqual(
      [
        ...new Set(
          elections.filter((entry) => !isClaritySite(entry.site_url)).map((entry) => entry.state),
        ),
      ].sort(),
    );
    expect([...CLARITY_COUNTY_STATES].sort(), CLARITY_ELECTIONS_FILE).toEqual(listed);
    for (const [state, list] of Object.entries(STATE_RESULTS_SOURCES)) {
      const ids = list.map((source) => source.id);
      const county = ids.indexOf('clarity-enr');
      expect(county === -1, state).toBe(
        !(CLARITY_COUNTY_STATES as readonly string[]).includes(state),
      );
      // After every statewide source; only Enhanced Voting sites and public county archives follow it.
      if (county !== -1) {
        expect(
          ids
            .slice(county + 1)
            .every((id) => id === 'enhanced-voting' || id === 'county-archive-official'),
          state,
        ).toBe(true);
      }
    }
    expect(STATE_RESULTS_SOURCES.PA?.map((source) => source.id)).toEqual([
      'pa-dos-results',
      'pa-county-results',
      'clarity-enr',
    ]);
  });

  it('a state with a statewide and a county source runs both and reports two checks', async () => {
    const bucket = await data();
    const zip = new Uint8Array(
      readFileSync(join(FIXTURES, 'clarity/allegheny-detailxml-2024-11-05-cut.zip')),
    );
    const key = exportKey(
      { id: 'clarity-enr', state: 'PA' },
      '2024-11-05',
      '2024-11-06',
      '42003-122424-detailxml.zip',
    );
    const written = await bucket.putBytes(key, zip, 'application/zip');
    await bucket.putJson(
      `${key}.json`,
      {
        url: 'https://results.enr.clarityelections.com/PA/Allegheny/122424/355869/reports/detailxml.zip',
        fetched_at: '2024-11-06T12:00:00.000Z',
        sha256: written.sha256,
        etag: null,
        last_modified: null,
        bytes: written.bytes,
      },
      ExportSidecarSchema,
    );
    // Every other listed date of the county sites answers 404: nothing published.
    const fetcher = fakeFetcher(bucket);
    const { ctx } = runOf(bucket, fetcher, '2026-12-06T17:00:00.000Z');
    const parse: ParseContext = {
      state: 'PA',
      today: ctx.today,
      checkedAt: ctx.now.toISOString(),
      jurisdictions: [],
      districts: [],
      offices: [],
      elections: [],
      tracks: [],
      officeholders: [],
    };
    const outcome = await runStateResults(ctx, 'PA', {
      parseContext: parse,
      certificationByElectionKey: new Map(),
    });
    // Both the statewide election-data index and the county Clarity sites are requested.
    const hosts = [
      ...new Set(fetcher.requests.map((recorded) => new URL(recorded.req.url).hostname)),
    ].sort();
    expect(hosts).toContain('results.enr.clarityelections.com');
    expect(hosts).toContain('www.pa.gov');
    const checks = (outcome.checks ?? []).map((check) => ({
      name: check.name,
      detail: JSON.parse(check.detail) as Record<string, unknown>,
    }));
    expect(checks.map((check) => check.name)).toEqual([
      'results_export:PA:pa-dos-results',
      'results_export:PA:pa-county-results',
      'results_export:PA:clarity-enr',
    ]);
    expect(checks[0]?.detail).toMatchObject({
      source: 'pa-dos-results',
      status: 'none',
      dates: 0,
    });
    // The saved export's four contests are read; with no inventory context none reaches an office.
    expect(checks[2]?.detail).toMatchObject({
      source: 'clarity-enr',
      status: 'loaded',
      dates: 1,
      contests: 4,
      mapped: 0,
    });
    expect(outcome.check.name).toBe('results_export:PA');
    expect(JSON.parse(outcome.check.detail)).toMatchObject({
      source: 'pa-dos-results,pa-county-results,clarity-enr',
      status: 'loaded',
      dates: 1,
    });
  });
});
