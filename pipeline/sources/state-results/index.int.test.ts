import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BResultSchema } from '@citizenrun/shared';
import { beforeEach, describe, expect, it } from 'vitest';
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
  STATE_RESULTS_SOURCES,
  runStateResults,
} from './index.ts';
import {
  ExportSidecarSchema,
  ListingFileSchema,
  exportKey,
  listStoredExports,
  writeListing,
} from './store.ts';
import { ncEnrs } from './nc.ts';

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
    // 21:00 in Raleigh on the election date.
    const { ctx, lines } = runOf(bucket, fetcher, '2025-11-05T02:00:00.000Z');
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

  it('certified only after the certification date', async () => {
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
    expect(await certifiedOn('2025-11-14T15:00:00.000Z')).toBe(false);
    expect(await certifiedOn('2025-11-15T15:00:00.000Z')).toBe(true);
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
    // After the certification date the stored copy is no longer asked for.
    const later = fakeFetcher(bucket, { notModified: true });
    const run = runOf(bucket, later, '2025-11-16T15:00:00.000Z');
    await writeListing(run.ctx, 'NC', [ELECTION]);
    await runStateResults(run.ctx, 'NC', {
      parseContext: parseContext(),
      certificationByElectionKey: certificationMap(),
    });
    expect(later.requests).toEqual([]);
  });

  it('nothing due, nothing asked', async () => {
    const bucket = await data();
    await storeFixtureAs(bucket, ELECTION, '2025-11-05');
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
    // 500 days before the run's date; no election of the context and no certification row.
    const old = '2024-09-02';
    await storeFixtureAs(bucket, old, '2024-09-10');
    const fetcher = fakeFetcher(bucket);
    const { ctx } = runOf(bucket, fetcher, '2026-01-15T15:00:00.000Z');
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
      'ak-doe-results',
      'al-sos-results',
      'ar-sos-results',
      'az-sos-results',
      'ca-county-results',
      'ca-sos-results',
      'clarity-enr',
      'co-sos-results',
      'ct-sots-results',
      'dc-boe-certified-results',
      'de-sos-results',
      'enhanced-voting',
      'fl-dos-results',
      'hi-oe-results',
      'ia-sos-results',
      'ks-sos-results',
      'la-results',
      'md-sbe-results',
      'md-sbe-results-dem',
      'md-sbe-results-np',
      'md-sbe-results-rep',
      'me-sos-results',
      'mi-sos-results',
      'mn-sos-results',
      'mo-sos-results',
      'mt-results',
      'nc-enrs',
      'nd-sos-results',
      'ne-sos-results',
      'nh-sos-results',
      'nm-sos-results',
      'nv-sos-results',
      'ny-sboe-results',
      'oh-sos-results',
      'ok-sos-results',
      'pa-dos-results',
      'ri-boe-results',
      'tn-sos-results',
      'tx-sos-results',
      'va-results',
      'vt-sos-results',
      'wa-results',
      'wi-wec-results',
      'wy-sos-results',
    ]);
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
      // After every statewide source; only the Enhanced Voting sites follow it.
      if (county !== -1) {
        expect(
          ids.slice(county + 1).every((id) => id === 'enhanced-voting'),
          state,
        ).toBe(true);
      }
    }
    expect(STATE_RESULTS_SOURCES.PA?.map((source) => source.id)).toEqual([
      'pa-dos-results',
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
    // The statewide host refused the fetcher (robots): no request goes to it.
    const hosts = new Set(fetcher.requests.map((recorded) => new URL(recorded.req.url).hostname));
    expect([...hosts]).toEqual(['results.enr.clarityelections.com']);
    const checks = (outcome.checks ?? []).map((check) => ({
      name: check.name,
      detail: JSON.parse(check.detail) as Record<string, unknown>,
    }));
    expect(checks.map((check) => check.name)).toEqual([
      'results_export:PA:pa-dos-results',
      'results_export:PA:clarity-enr',
    ]);
    expect(checks[0]?.detail).toMatchObject({
      source: 'pa-dos-results',
      status: 'robots',
      dates: 0,
    });
    // The saved export's four contests are read; with no inventory context none reaches an office.
    expect(checks[1]?.detail).toMatchObject({
      source: 'clarity-enr',
      status: 'loaded',
      dates: 1,
      contests: 4,
      mapped: 0,
    });
    expect(outcome.check.name).toBe('results_export:PA');
    expect(JSON.parse(outcome.check.detail)).toMatchObject({
      source: 'pa-dos-results,clarity-enr',
      status: 'loaded',
      dates: 1,
    });
  });
});
