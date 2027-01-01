import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../env.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { FetchResult, Fetcher } from '../lib/fetch/types.ts';
import { createRunContext } from '../lib/runner.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';

const TEST_ENV: PipelineEnv = Object.freeze({
  DATA_BUCKET: 'fixture',
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'fixture',
  DATA_SECRET_ACCESS_KEY: 'fixture',
  S3_FORCE_PATH_STYLE: true,
  LOG_LEVEL: 'debug',
  PIPELINE_RUN_ID: null,
  FEC_API_KEY: null,
  PIPELINE_SCRATCH_URL: null,
  ANTHROPIC_API_KEY: null,
  AI_BUDGET_USD: null,
  AI_LABELS_BUDGET_USD: null,
  isCi: false,
});
import {
  YearEndSidecarSchema,
  extensionForYearEnd,
  extractFollowLinks,
  failedYearEndEntries,
  lostYearEndEntries,
  loadYearEndSaves,
  runYearEndSaves,
  urlPartId,
  yearEndExitCode,
} from './year-end-saves.ts';
import type { YearEndOutcome, YearEndSaveEntry } from './year-end-saves.ts';

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function makeStubFetcher(
  bucket: ReturnType<typeof createMemoryBucket>,
  handler: (url: string) =>
    | {
        kind: 'ok';
        body: string;
        contentType: string;
        status?: number;
      }
    | Exclude<FetchResult, { kind: 'ok' }>,
): Fetcher {
  return {
    fetch() {
      return Promise.reject(new Error('unexpected fetch'));
    },
    stream() {
      return Promise.reject(new Error('unexpected stream'));
    },
    async download(req, destKey) {
      const reply = handler(req.url);
      if (reply.kind !== 'ok') return reply;
      const bytes = new TextEncoder().encode(reply.body);
      await bucket.putBytes(destKey, bytes, reply.contentType);
      return {
        kind: 'ok',
        status: reply.status ?? 200,
        finalUrl: req.url,
        contentType: reply.contentType,
        etag: null,
        lastModified: null,
        sha256: sha256(bytes),
        bytes: bytes.byteLength,
        cacheKey: destKey,
      };
    },
  };
}

describe('year-end volatile pages & PA county election-board snapshots', () => {
  it('loads and validates data/year-end-saves.yaml with NM/FL governor orders and PA county results', async () => {
    const entries = await loadYearEndSaves();
    const byEntry = new Map(entries.map((e) => [e.entry, e]));
    expect(byEntry.has('nm-governor-orders')).toBe(true);
    expect(byEntry.get('nm-governor-orders')?.recipe.urls).toHaveLength(2);
    expect(byEntry.has('fl-governor-orders')).toBe(true);
    expect(byEntry.get('fl-governor-orders')?.recipe.urls).toHaveLength(86);
    expect(byEntry.has('il-pollresults')).toBe(true);
    expect(byEntry.get('il-pollresults')?.recipe.urls).toHaveLength(33);
    expect(byEntry.has('pa-county-results')).toBe(true);
    expect(byEntry.get('pa-county-results')?.recipe.urls.length ?? 0).toBeGreaterThanOrEqual(50);
    expect(byEntry.has('pa-philadelphia-board-workers')).toBe(true);
    expect(byEntry.get('ga-governor-orders')?.recipe.max_follow).toBe(1000);
    expect(byEntry.get('ga-governor-orders')?.local_only).toBe(true);
    expect(byEntry.get('co-governor-orders')?.recipe.urls).toEqual([
      'https://spl.cde.state.co.us/artemis/goserials/go4312internet/',
    ]);
    expect(byEntry.get('co-governor-orders')?.recipe.follow).toBe('\\.pdf(?:\\?|$)');
    expect(byEntry.get('co-governor-orders')?.recipe.max_follow).toBe(1000);
    expect(byEntry.get('me-governor-orders')?.recipe.urls).toEqual([
      'https://legislature.maine.gov/lawlib/lldl/execorders/eomaster.html',
    ]);
    expect(byEntry.get('me-governor-orders')?.recipe.max_follow).toBe(200);
    expect(byEntry.get('mt-county-results')?.recipe.delay_ms).toBe(1500);
    expect(byEntry.get('mt-county-results')?.recipe.retries).toBe(1);
    const caOrders = byEntry.get('ca-governor-orders');
    expect(
      caOrders?.recipe.urls.every((u) => u.includes('_fields=id,date,title,link,content')),
    ).toBe(true);
    expect(caOrders?.recipe.follow).toBe('wp-content/uploads/.*\\.pdf(?:\\?|$)');
    expect(byEntry.get('mo-lewis-results')?.recipe.follow).toContain('wpdmdl=');

    // Missouri April 2027 online county filing pages are wired into loadYearEndSaves() via toYearEndSaveEntries().
    expect(byEntry.has('mo-laclede-filing-list')).toBe(true);
    expect(byEntry.has('mo-jefferson-filing-list')).toBe(true);
    expect(byEntry.get('mo-jefferson-filing-list')?.holds_home_addresses).toBe(true);
    expect(byEntry.has('mo-stlouis-city-filing-list')).toBe(true);
    expect(byEntry.get('mo-stlouis-city-filing-list')?.holds_home_addresses).toBe(true);
    expect(byEntry.has('mo-county-candidate-pages-april-2027')).toBe(true);
    expect(
      byEntry.get('mo-county-candidate-pages-april-2027')?.recipe.urls.length,
    ).toBeGreaterThanOrEqual(25);
    // Offline clerk-only entries remain excluded from automated HTTP recipes.
    expect(byEntry.has('mo-raymore-april-2027-filing')).toBe(false);
    expect(byEntry.has('mo-springfield-april-2027-filing')).toBe(false);
  });

  it('rewrites Google Drive viewer links to direct download URLs and extracts JSON-escaped WordPress upload PDFs', () => {
    const coHtml = [
      '<a href="https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/view?usp=sharing">EO D 2026 001</a>',
      '<a href="https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/preview">Duplicate EO</a>',
      '<a href="https://www.colorado.gov/governor/other-page">Not a Drive file</a>',
    ].join('');
    expect(
      extractFollowLinks(
        coHtml,
        'https://www.colorado.gov/governor/2026-executive-orders',
        'drive\\.google\\.com/file/d/[A-Za-z0-9_-]+',
      ),
    ).toEqual(['https://drive.google.com/uc?export=download&id=1AbCdEfGhIjKlMnOpQrStUvWxYz']);

    const caJson = JSON.stringify([
      {
        id: 101,
        link: 'https://www.gov.ca.gov/2026/12/20/executive-order-n-01-26/',
        content: {
          rendered:
            '<p>Read the order at <a href="https://www.gov.ca.gov/wp-content/uploads/2026/12/N-01-26.pdf">PDF</a> and <a href="https://www.gov.ca.gov/wp-content/uploads/2026/12/N-02-26.pdf?v=1">PDF 2</a>.</p>',
        },
      },
    ]).replaceAll('/', '\\/');
    expect(
      extractFollowLinks(
        caJson,
        'https://www.gov.ca.gov/wp-json/wp/v2/posts?categories=27&per_page=100&_fields=id,date,title,link,content&page=1',
        'wp-content/uploads/.*\\.pdf(?:\\?|$)',
      ),
    ).toEqual([
      'https://www.gov.ca.gov/wp-content/uploads/2026/12/N-01-26.pdf',
      'https://www.gov.ca.gov/wp-content/uploads/2026/12/N-02-26.pdf?v=1',
    ]);
  });

  it('ends with exit code 1 when 20 followed files behind one list fail', async () => {
    const bucket = createMemoryBucket();
    const { log } = captureLogger();
    const driveLinks = Array.from(
      { length: 20 },
      (_, idx) =>
        `<a href="https://drive.google.com/file/d/OrderFile${String(idx + 1).padStart(2, '0')}/view">Order ${String(idx + 1)}</a>`,
    ).join('');
    const entry: YearEndSaveEntry = {
      entry: 'co-governor-orders',
      state: 'CO',
      windows: [{ from: '2026-12-26', to: '2027-01-31' }],
      recipe: {
        kind: 'get_list',
        urls: ['https://orders.example.gov/2026-executive-orders'],
        follow: 'drive\\.google\\.com/file/d/[A-Za-z0-9_-]+',
        max_follow: 1000,
      },
    };
    const requested: string[] = [];
    const fetcher = makeStubFetcher(bucket, (url) => {
      requested.push(url);
      if (url === 'https://orders.example.gov/2026-executive-orders') {
        return { kind: 'ok', body: driveLinks, contentType: 'text/html' };
      }
      return { kind: 'error', status: 503, reason: 'http_status' };
    });
    const ctx = createRunContext({
      env: { ...TEST_ENV, PIPELINE_RUN_ID: 'run-20-fail' },
      bucket,
      fetcher,
      log,
      now: new Date('2026-12-26T06:13:00.000Z'),
    });
    const outcomes = await runYearEndSaves(ctx, [entry], { states: 'all' });
    expect(
      requested.filter((u) => u.startsWith('https://drive.google.com/uc?export=download&id=')),
    ).toHaveLength(20);
    expect(outcomes.filter((o) => o.followed === true && o.result === 'error')).toHaveLength(20);
    expect(failedYearEndEntries(outcomes)).toEqual(['co-governor-orders']);
    expect(yearEndExitCode(outcomes)).toBe(1);
  });

  it('stores JSON bodies beside .meta.json sidecars without overwriting, uses URL-hash parts, and follows links with index progress', async () => {
    const bucket = createMemoryBucket();
    const { log } = captureLogger();
    const fetched: string[] = [];
    const entry: YearEndSaveEntry = {
      entry: 'nm-governor-orders',
      state: 'NM',
      windows: [{ from: '2026-12-26', to: '2027-01-31' }],
      recipe: {
        kind: 'get_list',
        urls: [
          'https://orders.example.gov/api/list.json',
          'https://orders.example.gov/executive-orders/',
        ],
        follow: '\\.pdf(?:\\?|$)',
        max_follow: 1,
      },
    };
    const fetcher = makeStubFetcher(bucket, (url) => {
      fetched.push(url);
      if (url.endsWith('.json')) {
        return { kind: 'ok', body: '{"orders":[1,2]}', contentType: 'application/json' };
      }
      if (url.endsWith('/executive-orders/')) {
        return {
          kind: 'ok',
          body: '<a href="/eo-1.pdf">EO 1</a><a href="/eo-2.pdf">EO 2</a>',
          contentType: 'text/html',
        };
      }
      return { kind: 'ok', body: '%PDF-1.4 order', contentType: 'application/pdf' };
    });

    const ctx1 = createRunContext({
      env: { ...TEST_ENV, PIPELINE_RUN_ID: 'run-1' },
      bucket,
      fetcher,
      log,
      now: new Date('2026-12-26T06:13:00.000Z'),
    });
    const out1 = await runYearEndSaves(ctx1, [entry], { states: 'all' });
    // 2 index URLs + 1 followed PDF (max_follow=1)
    expect(out1).toHaveLength(3);
    expect(out1.every((o) => o.result === 'saved')).toBe(true);

    // JSON body and .meta.json sidecar coexist without collision.
    const jsonPart = urlPartId('https://orders.example.gov/api/list.json');
    const jsonBodyKey = bucketKeys.rawYearEnd(
      'NM',
      '2026-12-26',
      'nm-governor-orders',
      '061300',
      'json',
      jsonPart,
    );
    const jsonMetaKey = bucketKeys.rawYearEndSidecar(
      'NM',
      '2026-12-26',
      'nm-governor-orders',
      '061300',
      jsonPart,
    );
    const rawJson = await bucket.getBytes(jsonBodyKey);
    expect(new TextDecoder().decode(rawJson ?? new Uint8Array())).toBe('{"orders":[1,2]}');
    const sidecar = await bucket.getJson(jsonMetaKey, YearEndSidecarSchema);
    expect(sidecar?.part).toBe(jsonPart);

    // Second run skips eo-1.pdf (already in saved index), advances to eo-2.pdf, and marks unchanged index pages unchanged.
    const ctx2 = createRunContext({
      env: { ...TEST_ENV, PIPELINE_RUN_ID: 'run-2' },
      bucket,
      fetcher,
      log,
      now: new Date('2026-12-27T06:13:00.000Z'),
    });
    const out2 = await runYearEndSaves(ctx2, [entry], { states: 'all' });
    expect(out2.map((o) => o.result)).toEqual(['unchanged', 'unchanged', 'saved']);
    expect(fetched.filter((u) => u.endsWith('eo-1.pdf'))).toHaveLength(1);
    expect(fetched.filter((u) => u.endsWith('eo-2.pdf'))).toHaveLength(1);
  });

  it('stops cleanly on a host refusal without breaking other hosts or entries', async () => {
    const bucket = createMemoryBucket();
    const { log } = captureLogger();
    const fetched: string[] = [];
    const entries: YearEndSaveEntry[] = [
      {
        entry: 'pa-county-results',
        state: 'PA',
        windows: [{ from: '2026-12-26', to: '2027-01-31' }],
        recipe: {
          kind: 'get_list',
          urls: [
            'https://refusing.example.gov/results1.pdf',
            'https://refusing.example.gov/results2.pdf',
            'https://working.example.gov/results.pdf',
          ],
        },
      },
    ];
    const fetcher = makeStubFetcher(bucket, (url) => {
      fetched.push(url);
      if (url.includes('refusing.example.gov')) {
        return { kind: 'challenge', status: 403, marker: 'cloudflare' };
      }
      return { kind: 'ok', body: '%PDF-1.4 ok', contentType: 'application/pdf' };
    });

    const ctx = createRunContext({
      env: { ...TEST_ENV, PIPELINE_RUN_ID: 'run-3' },
      bucket,
      fetcher,
      log,
      now: new Date('2026-12-26T06:13:00.000Z'),
    });
    const outcomes = await runYearEndSaves(ctx, entries, { states: 'all' });
    expect(outcomes.map((o) => o.result)).toEqual(['challenge', 'refused', 'saved']);
    // Second URL on the refusing host was not even fetched once the host refused.
    expect(fetched).toEqual([
      'https://refusing.example.gov/results1.pdf',
      'https://working.example.gov/results.pdf',
    ]);
    expect(extensionForYearEnd('https://example.gov/file.pdf', null)).toBe('pdf');
    expect(
      extractFollowLinks('<a href="/a.pdf">A</a>', 'https://example.gov/page', '\\.pdf$'),
    ).toEqual(['https://example.gov/a.pdf']);
  });

  it('computes failed entries using the 9-of-10 parts threshold, allows CA/SC near-complete runs, and skips local_only entries in CI', async () => {
    const caParts: YearEndOutcome[] = [
      ...Array.from({ length: 217 }, (_, i) => ({
        entry: 'ca-governor-orders',
        state: 'CA',
        part: `ca-${String(i)}`,
        result: 'saved' as const,
        reason: null,
        bytes: 100,
        followed: i > 1,
      })),
      {
        entry: 'ca-governor-orders',
        state: 'CA',
        part: 'ca-miss',
        result: 'error',
        reason: 'timeout',
        bytes: null,
        followed: true,
      },
    ];
    const scParts: YearEndOutcome[] = [
      ...Array.from({ length: 295 }, (_, i) => ({
        entry: 'sc-governor-orders',
        state: 'SC',
        part: `sc-${String(i)}`,
        result: 'saved' as const,
        reason: null,
        bytes: 100,
        followed: i > 0,
      })),
      ...Array.from({ length: 6 }, (_, i) => ({
        entry: 'sc-governor-orders',
        state: 'SC',
        part: `sc-miss-${String(i)}`,
        result: 'error' as const,
        reason: 'http_status',
        bytes: null,
        followed: true,
      })),
    ];
    expect(failedYearEndEntries([...caParts, ...scParts])).toEqual([]);
    expect(yearEndExitCode([...caParts, ...scParts])).toBe(0);

    // 8 of 10 parts (< 90%) fails the entry.
    const eightOfTen: YearEndOutcome[] = [
      ...Array.from({ length: 8 }, (_, i) => ({
        entry: 'entry-eight',
        state: 'MT',
        part: `ok-${String(i)}`,
        result: 'saved' as const,
        reason: null,
        bytes: 10,
      })),
      {
        entry: 'entry-eight',
        state: 'MT',
        part: 'f1',
        result: 'error',
        reason: 'timeout',
        bytes: null,
      },
      {
        entry: 'entry-eight',
        state: 'MT',
        part: 'f2',
        result: 'error',
        reason: 'timeout',
        bytes: null,
      },
    ];
    expect(failedYearEndEntries(eightOfTen)).toEqual(['entry-eight']);
    expect(yearEndExitCode(eightOfTen)).toBe(1);

    // local_only entry in CI never hits the host and never turns the job red.
    const bucket = createMemoryBucket();
    const { log } = captureLogger();
    const fetchedUrls: string[] = [];
    const gaEntry: YearEndSaveEntry = {
      entry: 'ga-governor-orders',
      state: 'GA',
      local_only: true,
      windows: [{ from: '2026-12-26', to: '2027-01-31' }],
      recipe: {
        kind: 'get_list',
        urls: ['https://gov.georgia.gov/executive-action/executive-orders/2026'],
      },
    };
    const mtEntry: YearEndSaveEntry = {
      entry: 'mt-county-results',
      state: 'MT',
      windows: [{ from: '2026-12-26', to: '2027-01-31' }],
      recipe: {
        kind: 'get_list',
        delay_ms: 1500,
        retries: 1,
        urls: [
          'https://electionresults.mt.gov/ResultsSW.aspx?type=CTYALL&cty=01&map=CTY',
          'https://electionresults.mt.gov/ResultsSW.aspx?type=CTYALL&cty=02&map=CTY',
        ],
      },
    };
    let mtFirstAttempts = 0;
    const sleeps: number[] = [];
    const fetcher = makeStubFetcher(bucket, (url) => {
      fetchedUrls.push(url);
      if (url.includes('cty=01') && mtFirstAttempts === 0) {
        mtFirstAttempts += 1;
        return { kind: 'error', status: null, reason: 'network' };
      }
      return { kind: 'ok', body: '<html>ok</html>', contentType: 'text/html' };
    });
    const ciCtx = createRunContext({
      env: { ...TEST_ENV, isCi: true, PIPELINE_RUN_ID: 'run-ci-ga-mt' },
      bucket,
      fetcher,
      log,
      now: new Date('2026-12-31T06:13:00.000Z'),
    });
    const out = await runYearEndSaves(ciCtx, [gaEntry, mtEntry], {
      states: 'all',
      sleep: (ms) => {
        sleeps.push(ms);
        return Promise.resolve();
      },
    });
    expect(fetchedUrls.some((u) => u.includes('gov.georgia.gov'))).toBe(false);
    expect(sleeps).toEqual([1500, 1500]);
    expect(failedYearEndEntries(out)).toEqual([]);
    expect(yearEndExitCode(out)).toBe(0);
  });

  it('marks an entry failed and exits non-zero when followed linked files fail even if list pages save, and logs per-entry counts', async () => {
    const bucket = createMemoryBucket();
    const { log, lines } = captureLogger();
    const pdfLinks = Array.from(
      { length: 5 },
      (_, idx) => `<a href="/eo-${String(idx + 1)}.pdf">EO ${String(idx + 1)}</a>`,
    ).join('');
    const entry: YearEndSaveEntry = {
      entry: 'nm-governor-orders',
      state: 'NM',
      windows: [{ from: '2026-12-26', to: '2027-01-31' }],
      recipe: {
        kind: 'get_list',
        urls: [
          'https://orders.example.gov/api/list.json',
          'https://orders.example.gov/executive-orders/',
        ],
        follow: '\\.pdf(?:\\?|$)',
        max_follow: 20,
      },
    };
    const fetcher = makeStubFetcher(bucket, (url) => {
      if (url.endsWith('.json')) {
        return { kind: 'ok', body: '{"orders":[1,2,3,4,5]}', contentType: 'application/json' };
      }
      if (url.endsWith('/executive-orders/')) {
        return { kind: 'ok', body: pdfLinks, contentType: 'text/html' };
      }
      return { kind: 'error', status: 500, reason: 'http_status' };
    });

    const ctx = createRunContext({
      env: { ...TEST_ENV, PIPELINE_RUN_ID: 'run-follow-fail' },
      bucket,
      fetcher,
      log,
      now: new Date('2026-12-26T06:13:00.000Z'),
    });
    const outcomes = await runYearEndSaves(ctx, [entry], { states: 'all' });
    expect(failedYearEndEntries(outcomes)).toEqual(['nm-governor-orders']);
    expect(yearEndExitCode(outcomes)).toBe(1);

    const summary = lines.find((line) => line.parsed.event === 'year_end_snapshot.entry_done');
    expect(summary?.parsed).toMatchObject({
      entry: 'nm-governor-orders',
      state: 'NM',
      parts: 7,
      saved: 2,
      failed: 5,
      followSaved: 0,
      followFailed: 5,
      entryFailed: true,
    });

    // Excessive top-level failures (>3) also fail an entry even when some pages save.
    const manyTopLevelFailures: YearEndOutcome[] = [
      {
        entry: 'pa-county-results',
        state: 'PA',
        part: '1',
        result: 'saved',
        reason: null,
        bytes: 10,
      },
      {
        entry: 'pa-county-results',
        state: 'PA',
        part: '2',
        result: 'error',
        reason: '500',
        bytes: null,
      },
      {
        entry: 'pa-county-results',
        state: 'PA',
        part: '3',
        result: 'error',
        reason: '500',
        bytes: null,
      },
      {
        entry: 'pa-county-results',
        state: 'PA',
        part: '4',
        result: 'error',
        reason: '500',
        bytes: null,
      },
      {
        entry: 'pa-county-results',
        state: 'PA',
        part: '5',
        result: 'error',
        reason: '500',
        bytes: null,
      },
    ];
    expect(failedYearEndEntries(manyTopLevelFailures)).toEqual(['pa-county-results']);
    expect(yearEndExitCode(manyTopLevelFailures)).toBe(1);
  });

  describe('caught up after a time in which it did not run', () => {
    const entry = (name: string, from: string, to: string, paths = ['a']): YearEndSaveEntry => ({
      entry: name,
      state: 'NM',
      windows: [{ from, to }],
      recipe: {
        kind: 'get_list',
        urls: paths.map((path) => `https://${name}.example.gov/${path}`),
      },
    });
    const entries = [
      entry('ended-before', '2026-12-26', '2026-12-31'),
      entry('ended-meanwhile', '2026-12-26', '2027-01-16', ['a', 'b']),
      entry('ended-and-gone', '2027-01-05', '2027-01-31', ['a', 'gone']),
      entry('open', '2026-12-26', '2027-02-28', [
        'p1',
        'p2',
        'p3',
        'p4',
        'p5',
        'p6',
        'p7',
        'p8',
        'p9',
        'gone',
      ]),
      entry('not-yet', '2027-02-10', '2027-02-28'),
    ];
    const run = async (missedSince?: Date | null) => {
      const bucket = createMemoryBucket();
      const ctx = createRunContext({
        env: { ...TEST_ENV, PIPELINE_RUN_ID: 'run-late' },
        bucket,
        fetcher: makeStubFetcher(bucket, (url) =>
          url.endsWith('/gone')
            ? { kind: 'error', status: 404, reason: 'http_status' }
            : { kind: 'ok', body: url, contentType: 'text/html' },
        ),
        log: captureLogger().log,
        now: new Date('2027-02-02T09:00:00.000Z'),
      });
      const outcomes = await runYearEndSaves(ctx, entries, {
        states: 'all',
        ...(missedSince === undefined ? {} : { missedSince }),
      });
      return {
        tried: [...new Set(outcomes.map((one) => one.entry))],
        failed: failedYearEndEntries(outcomes),
        lost: lostYearEndEntries(outcomes),
        code: yearEndExitCode(outcomes),
      };
    };

    it('still saves what a window was for that ended meanwhile, and names what is gone', async () => {
      expect(await run(new Date('2026-12-31T06:13:00.000Z'))).toEqual({
        tried: ['ended-meanwhile', 'ended-and-gone', 'open'],
        // One page of several is no failure while the window is open, for the next day tries again.
        failed: ['ended-and-gone'],
        lost: ['ended-and-gone'],
        code: 1,
      });
    });

    it('does on a regular day only what is due', async () => {
      const regular = { tried: ['open'], failed: [], lost: [], code: 0 };
      expect(await run()).toEqual(regular);
      expect(await run(null)).toEqual(regular);
    });
  });
});
