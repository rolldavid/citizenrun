import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { waResultsParseContext } from '../../__fixtures__/state-results/wa/zz-parse-context.fixtures.ts';
import type { ParseContext } from '../../filings/types.ts';
import type { PipelineEnv } from '../../env.ts';
import { bucketKeys } from '../../lib/bucket.ts';
import type { DataBucket } from '../../lib/bucket.ts';
import { ForbiddenHostError } from '../../lib/fetch/errors.ts';
import type { FetchRequest, Fetcher } from '../../lib/fetch/types.ts';
import { StageMetaSchema, createRunContext } from '../../lib/runner.ts';
import { encodeNdjsonGz } from '../../lib/ndjson.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { scriptedRun } from '../dataset.fixtures.ts';
import type { Answer } from '../dataset.fixtures.ts';
import {
  HistoryDateRefusedError,
  carriesCertifiedLabel,
  historyRefusal,
  runHistory,
} from './history.ts';
import type { HistorySource } from './history.ts';
import { SOURCE as arResults } from './ar.ts';
import { SOURCE as coSosResults } from './co.ts';
import { SOURCE as idResults } from './id.ts';
import { laResults, laWorkbookUrl } from './la.ts';
import { ND_LIVE_DEPS, createNdResults } from './nd.ts';
import { scResults } from './sc.ts';
import { waExportPageUrl, waResults } from './wa.ts';
import { laResultsParseContext } from '../../__fixtures__/state-results/la/zz-parse-context.fixtures.ts';

const WA = join(import.meta.dirname, '../../__fixtures__/state-results/wa');
const PAGE = new Uint8Array(readFileSync(join(WA, 'export-20250805.html')));
const CSV = new Uint8Array(readFileSync(join(WA, '20250805_AllCounties.csv')));
const DATE = '2022-11-08';
const SHERIFF = 'wa-wahkiakum-county-sheriff';
/** A page written for these tests, standing for an authority's page that labels its canvass. */
const LABEL_URL = 'https://results.vote.wa.gov/results/20221108/fixture-label.html';
const LABEL = 'Fixture Certified Canvass';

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

type Recorded = { readonly kind: 'fetch' | 'download'; readonly url: string };

/**
 * A fetcher holding Washington's saved export page and CSV for any election's export page and
 * file, and the label page with `labelPage` as its body.
 */
function fakeFetcher(
  bucket: DataBucket,
  labelPage: string,
): Fetcher & { readonly requests: Recorded[] } {
  const requests: Recorded[] = [];
  const page = async (req: FetchRequest, body: Uint8Array) => {
    const sha256 = createHash('sha256').update(body).digest('hex');
    const cacheKey = bucketKeys.rawCache(sha256, 'html');
    await bucket.putBytes(cacheKey, body, 'text/html');
    return {
      kind: 'ok' as const,
      finalUrl: req.url,
      status: 200,
      contentType: 'text/html',
      etag: null,
      lastModified: null,
      sha256,
      bytes: body.byteLength,
      cacheKey,
    };
  };
  return {
    requests,
    async fetch(req) {
      requests.push({ kind: 'fetch', url: req.url });
      if (req.url === LABEL_URL) return page(req, new TextEncoder().encode(labelPage));
      if (req.url.endsWith('/export.html')) {
        // The saved page links the 2025 file; the election's own page links its own the same way.
        const own = new TextDecoder()
          .decode(PAGE)
          .replaceAll('20250805', req.url.split('/').at(-2) ?? '');
        return page(req, new TextEncoder().encode(own));
      }
      return { kind: 'error', status: 404, reason: 'http_status' };
    },
    async download(req, key) {
      requests.push({ kind: 'download', url: req.url });
      const written = await bucket.putBytes(key, CSV, 'text/csv');
      return {
        kind: 'ok',
        finalUrl: req.url,
        status: 200,
        contentType: 'text/csv',
        etag: null,
        lastModified: 'Thu, 24 Nov 2022 00:00:00 GMT',
        sha256: written.sha256,
        bytes: written.bytes,
        cacheKey: key,
      };
    },
    stream: () => Promise.reject(new Error('the exports stream nothing')),
  };
}

function runAt(now: string, labelPage = '<html><body><h1>Results</h1></body></html>') {
  const bucket = createMemoryBucket();
  const fetcher = fakeFetcher(bucket, labelPage);
  const ctx = createRunContext({
    env: ENV,
    now: new Date(now),
    bucket,
    fetcher,
    log: captureLogger().log,
  });
  return { ctx, fetcher };
}

/** Washington's saved context with no election of the date: a past election PIPE-expand dropped. */
function context(): ParseContext {
  return { ...waResultsParseContext, elections: [] };
}

/** Washington's reader with a certified label on a page of the authority's, written for these tests. */
const labelled: HistorySource = {
  ...waResults,
  certifiedLabel: LABEL,
  certifiedLabelUrl: () => LABEL_URL,
};

describe('runHistory', () => {
  it('keeps inventory-only exports out of the single-date result rows', async () => {
    const { ctx } = runAt('2026-12-15T18:00:00Z');
    const outcome = await runHistory(
      ctx,
      { ...waResults, inventoryOnly: true },
      DATE,
      context(),
      new Map(),
    );
    expect(outcome.coverage.status).toBe('loaded');
    expect(outcome.rows).toEqual([]);
  });

  it('a past date is fetched outside the window', async () => {
    const { ctx, fetcher } = runAt('2026-12-15T18:00:00Z');
    const outcome = await runHistory(ctx, waResults, DATE, context(), new Map());
    expect(fetcher.requests).toEqual([
      { kind: 'fetch', url: waExportPageUrl(DATE) },
      {
        kind: 'download',
        url: 'https://results.vote.wa.gov/results/20221108/export/20221108_AllCounties.csv',
      },
    ]);
    expect(outcome.coverage.status).toBe('loaded');
    const sheriff = outcome.rows.find((row) => row.office_key === SHERIFF);
    // The saved file's Wahkiakum sheriff contest, as its own test hand-checks it.
    expect(sheriff).toMatchObject({
      source_key: `${SHERIFF}|${DATE}|general|`,
      election_date: DATE,
      kind: 'general',
      total_votes: 1454 + 259 + 4,
      source_url: 'https://results.vote.wa.gov/results/20221108/export/20221108_AllCounties.csv',
    });
    expect(outcome.check.name).toBe('results_history:WA');
    expect(outcome.check.passed).toBe(true);
    expect(outcome.datasets).toHaveProperty('wa-results');
  });

  it('election night is refused', async () => {
    // 21:00 in Washington on the election date, then 05:00 the next morning: no request either time.
    for (const now of ['2022-11-09T05:00:00Z', '2022-11-09T13:00:00Z']) {
      const { ctx, fetcher } = runAt(now);
      const run = runHistory(ctx, waResults, DATE, context(), new Map());
      await expect(run).rejects.toThrow(HistoryDateRefusedError);
      await expect(run).rejects.toMatchObject({ reason: 'election_night' });
      expect(fetcher.requests).toEqual([]);
    }
    // A date not yet past is refused the same way.
    const { ctx } = runAt('2022-11-08T15:00:00Z');
    await expect(runHistory(ctx, waResults, DATE, context(), new Map())).rejects.toMatchObject({
      reason: 'not_past',
    });
  });

  it('the morning after election night may be read', () => {
    const zone = 'America/Los_Angeles';
    expect(historyRefusal(DATE, new Date('2022-11-09T14:00:00Z'), zone)).toBeNull();
    expect(historyRefusal(DATE, new Date('2022-11-09T13:59:00Z'), zone)).toBe('election_night');
    expect(historyRefusal(DATE, new Date('2022-11-08T23:00:00Z'), zone)).toBe('not_past');
    expect(historyRefusal(DATE, new Date('2022-11-09T01:00:00Z'), zone)).toBe('election_night');
  });

  it('a certified label makes a past result certified', async () => {
    const { ctx, fetcher } = runAt(
      '2026-12-15T18:00:00Z',
      `<html><body><h1><span>${LABEL.split(' ')[0] ?? ''}</span> ${LABEL.split(' ').slice(1).join(' ')}</h1></body></html>`,
    );
    const outcome = await runHistory(ctx, labelled, DATE, context(), new Map());
    expect(fetcher.requests.map((r) => r.url)).toContain(LABEL_URL);
    expect(outcome.rows.length).toBeGreaterThan(0);
    expect(outcome.rows.every((row) => row.certified)).toBe(true);
    expect(JSON.parse(outcome.check.detail)).toMatchObject({ certified_label: true });
  });

  it('with no label the row stays unofficial', async () => {
    // A source with no certified label.
    const { ctx: plainCtx, fetcher: plainFetcher } = runAt('2026-12-15T18:00:00Z');
    const plain = await runHistory(plainCtx, waResults, DATE, context(), new Map());
    expect(plain.rows.length).toBeGreaterThan(0);
    expect(plain.rows.some((row) => row.certified)).toBe(false);
    expect(plainFetcher.requests.map((r) => r.url)).not.toContain(LABEL_URL);
    // A source with a label its page does not carry (an unofficial heading).
    const { ctx } = runAt(
      '2026-12-15T18:00:00Z',
      `<html><body><h1>Un${LABEL.toLowerCase()}</h1></body></html>`,
    );
    const unlabelled = await runHistory(ctx, labelled, DATE, context(), new Map());
    expect(unlabelled.rows.length).toBeGreaterThan(0);
    expect(unlabelled.rows.some((row) => row.certified)).toBe(false);
  });

  it('a date inside the window is certified by its certification date alone', async () => {
    const recent = '2026-11-03';
    const parse: ParseContext = {
      ...waResultsParseContext,
      elections: [
        {
          key: `${SHERIFF}|${recent}|general|`,
          officeSlug: SHERIFF,
          date: recent,
          kind: 'general',
          party: null,
        },
      ],
    };
    const certification = new Map([[`${SHERIFF}|${recent}|general|`, '2026-12-01']]);
    const { ctx, fetcher } = runAt('2026-12-15T18:00:00Z', `<h1>${LABEL}</h1>`);
    const outcome = await runHistory(ctx, labelled, recent, parse, certification);
    // Inside PIPE-expand's window the label is not asked for: rule 3 decides.
    expect(fetcher.requests.map((r) => r.url)).not.toContain(LABEL_URL);
    const sheriff = outcome.rows.find((row) => row.office_key === SHERIFF);
    expect(sheriff?.certified).toBe(true);
    expect(sheriff?.election_key).toBe(`${SHERIFF}|${recent}|general|`);
    expect(outcome.rows.filter((row) => row.office_key !== SHERIFF).some((r) => r.certified)).toBe(
      false,
    );
  });

  it('a source with no allowed path makes no request', async () => {
    const { ctx, fetcher } = runAt('2026-12-15T18:00:00Z');
    const outcome = await runHistory(
      ctx,
      { ...waResults, status: 'robots' },
      DATE,
      context(),
      new Map(),
    );
    expect(outcome.coverage.status).toBe('robots');
    expect(outcome.rows).toEqual([]);
    expect(fetcher.requests).toEqual([]);
  });
});

describe('runHistory with Louisiana’s reader', () => {
  it('reads a past election’s workbook through the same function', async () => {
    // The saved workbook is of 2026-06-27; the 2022 general's is at the same template.
    expect(laWorkbookUrl(DATE)).toBe(
      'https://s3-us-west-2.amazonaws.com/mediaresults.sos.la.gov/HumanReadableElectionResults/20221108/Election+Results+(11-08-2022).xlsx',
    );
    const workbook = new Uint8Array(
      readFileSync(
        join(
          import.meta.dirname,
          '../../__fixtures__/state-results/la/election-results-2026-06-27.xlsx',
        ),
      ),
    );
    const bucket = createMemoryBucket();
    const urls: string[] = [];
    const fetcher: Fetcher = {
      fetch: () => Promise.reject(new Error('the workbook is downloaded')),
      async download(req, key) {
        urls.push(req.url);
        const written = await bucket.putBytes(key, workbook, 'application/octet-stream');
        return {
          kind: 'ok',
          finalUrl: req.url,
          status: 200,
          contentType: 'application/octet-stream',
          etag: null,
          lastModified: null,
          sha256: written.sha256,
          bytes: written.bytes,
          cacheKey: key,
        };
      },
      stream: () => Promise.reject(new Error('the exports stream nothing')),
    };
    const ctx = createRunContext({
      env: ENV,
      now: new Date('2026-12-15T18:00:00Z'),
      bucket,
      fetcher,
      log: captureLogger().log,
    });
    const outcome = await runHistory(
      ctx,
      laResults,
      '2026-06-27',
      laResultsParseContext,
      new Map(),
    );
    expect(urls).toEqual([laWorkbookUrl('2026-06-27')]);
    expect(outcome.coverage.status).toBe('loaded');
    expect(outcome.rows.length).toBeGreaterThan(0);
    // No certification date is known and the reader records no label: unofficial.
    expect(outcome.rows.some((row) => row.certified)).toBe(false);
  });
});

describe('carriesCertifiedLabel', () => {
  it('reads a label across tags and spaces, as whole words', () => {
    const text = (s: string) => new TextEncoder().encode(s);
    expect(
      carriesCertifiedLabel(text('<h1><span>Official</span>  Results</h1>'), 'Official Results'),
    ).toBe(true);
    expect(carriesCertifiedLabel(text('<h1>Unofficial Results</h1>'), 'Official Results')).toBe(
      false,
    );
    expect(carriesCertifiedLabel(text('<h1>official results</h1>'), 'Official Results')).toBe(
      false,
    );
    expect(carriesCertifiedLabel(text('<h1>Official Results</h1>'), null)).toBe(false);
  });
});

/** North Dakota's reader in a run with the browser on, the one run that asks its host. */
const ndResults = createNdResults({ ...ND_LIVE_DEPS, hasBrowser: () => true });

describe('a refused host', () => {
  /** A fetcher that refuses every host, as the fetch layer refuses a forbidden one (D-331). */
  const refuseAll = (url: string): Answer => {
    throw new ForbiddenHostError(new URL(url).hostname);
  };

  it("each new reader lets the fetcher's refusal through, so the window path counts it as the source's refusal", async () => {
    const cases: readonly (readonly [HistorySource, string])[] = [
      [arResults, '2024-11-05'],
      [coSosResults, '2020-11-03'],
      [idResults, DATE],
      [ndResults, DATE],
      [scResults, DATE],
    ];
    for (const [source, date] of cases) {
      const { ctx } = scriptedRun(refuseAll);
      await expect(source.fetchDate(ctx, date, null), source.id).rejects.toBeInstanceOf(
        ForbiddenHostError,
      );
    }
  });

  it('withholds winners on a multi-seat office when seat count is unknown, while single-seat offices still name a winner', async () => {
    const makeSource = (): HistorySource => ({
      ...waResults,
      async parse(raw, date) {
        const tallies = await waResults.parse(raw, date);
        return tallies.map((t) => ({ ...t, magnitude: null }));
      },
    });

    // Multi-seat office with unknown contest seat count and no seats_up_next -> NO winners named.
    const { ctx: multiCtx } = runAt('2026-12-15T18:00:00Z');
    const multiParse: ParseContext = {
      ...context(),
      offices: waResultsParseContext.offices.map((o) =>
        o.slug === SHERIFF ? { ...o, seats: 5 } : o,
      ),
    };
    const multiOutcome = await runHistory(multiCtx, makeSource(), DATE, multiParse, new Map(), {
      zone: 'America/Los_Angeles',
    });
    const multiRow = multiOutcome.rows.find((r) => r.office_key === SHERIFF);
    expect(multiRow).toBeDefined();
    expect(multiRow?.total_votes).toBe(1454 + 259 + 4);
    expect(multiRow?.winner_votes).toBeNull();
    expect(multiRow?.margin_votes).toBeNull();
    expect(multiRow?.contested).toBeNull();
    expect(multiRow?.candidates?.every((c) => !c.winner)).toBe(true);

    // Single-seat office with unknown contest seat count -> falls back to 1 and names top candidate.
    const { ctx: singleCtx } = runAt('2026-12-15T18:00:00Z');
    const singleParse: ParseContext = {
      ...context(),
      offices: waResultsParseContext.offices.map((o) =>
        o.slug === SHERIFF ? { ...o, seats: 1 } : o,
      ),
    };
    const singleOutcome = await runHistory(singleCtx, makeSource(), DATE, singleParse, new Map(), {
      zone: 'America/Los_Angeles',
    });
    const singleRow = singleOutcome.rows.find((r) => r.office_key === SHERIFF);
    expect(singleRow).toBeDefined();
    expect(singleRow?.winner_votes).toBe(1454);
    expect(singleRow?.margin_votes).toBe(1454 - 259);
    expect(singleRow?.candidates?.filter((c) => c.winner).length).toBe(1);
  });

  it('uses the contest year stagger group from stage 4 office_refs for past elections instead of seats_up_next', async () => {
    const { ctx } = runAt('2026-12-15T18:00:00Z');
    const officesKey = bucketKeys.stageOut('s04-expand', 'WA', 'offices.ndjson.gz');
    const refsKey = bucketKeys.stageOut('s04-expand', 'WA', 'office_refs.ndjson.gz');
    const writtenOffices = await ctx.bucket.putBytes(
      officesKey,
      encodeNdjsonGz([{ slug: SHERIFF, seats_up_next: 1 }]),
      'application/gzip',
    );
    const writtenRefs = await ctx.bucket.putBytes(
      refsKey,
      encodeNdjsonGz([
        {
          slug: SHERIFF,
          stagger: [
            { seats: 2, every: 4, first: 2022 },
            { seats: 1, every: 4, first: 2024 },
          ],
        },
      ]),
      'application/gzip',
    );
    await ctx.bucket.putJson(
      bucketKeys.stageMeta('s04-expand', 'WA'),
      {
        stage: 's04-expand',
        state: 'WA',
        run_id: 'fixture',
        started_at: '2026-12-15T18:00:00.000Z',
        finished_at: '2026-12-15T18:00:00.000Z',
        git_sha: null,
        datasets: {},
        files: [
          { name: 'offices', rows: 1, sha256: writtenOffices.sha256 },
          { name: 'office_refs', rows: 1, sha256: writtenRefs.sha256 },
        ],
        checks: [],
      },
      StageMetaSchema,
    );

    const staggeredSource: HistorySource = {
      ...waResults,
      async parse(raw, date) {
        const tallies = await waResults.parse(raw, date);
        return tallies.map((t) => ({ ...t, magnitude: null }));
      },
    };
    const staggeredParse: ParseContext = {
      ...context(),
      offices: waResultsParseContext.offices.map((o) =>
        o.slug === SHERIFF ? { ...o, seats: 3 } : o,
      ),
    };
    const outcome = await runHistory(ctx, staggeredSource, DATE, staggeredParse, new Map(), {
      zone: 'America/Los_Angeles',
    });
    const row = outcome.rows.find((r) => r.office_key === SHERIFF);
    // DATE is 2022-11-08 -> matches the 2022 stagger group (2 seats), not seats_up_next (1).
    expect(row?.candidates?.filter((c) => c.winner).length).toBe(2);
  });

  it('a past election on a refused host is no failure and makes no row', async () => {
    const { ctx } = scriptedRun(refuseAll, new Date('2026-12-15T15:00:00.000Z'));
    const outcome = await runHistory(ctx, ndResults, DATE, context(), new Map(), {
      zone: 'America/Chicago',
    });
    expect(outcome.check.passed).toBe(true);
    expect(outcome.coverage.status).toBe('robots');
    expect(outcome.rows).toEqual([]);
  });
});
