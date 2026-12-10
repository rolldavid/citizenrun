import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../env.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { SnapshotSource } from '../lib/data-files.ts';
import type { BrowserSession } from '../lib/fetch/browser.ts';
import { BrowserExportError } from '../lib/fetch/browser.ts';
import { storeRawBody } from '../lib/fetch/cache.ts';
import type {
  BrowserManifestRow,
  FetchRequest,
  FetchResult,
  Fetcher,
  ManifestWriter,
} from '../lib/fetch/types.ts';
import { runLocalFetch } from '../lib/local-fetch.ts';
import { createRunContext } from '../lib/runner.ts';
import type { RunContext } from '../lib/runner.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import type { MemoryBucket } from '../testing/memory-bucket.ts';
import { mergeRunRecord, readRunRecord } from '../filings/run.ts';
import type { OpenWindows } from '../filings/windows.ts';
import { NeedsBrowserError } from '../collect/copies.ts';
import type { CollectContext, CollectOutcome, CollectRecipe } from '../collect/types.ts';
import {
  SnapshotSidecarSchema,
  changedSources,
  hourlyEntries,
  isDue,
  runSnapshots,
  snapshotsExitCode,
} from './archiver.ts';
import type { SnapshotOutcome } from './archiver.ts';

const ENV: PipelineEnv = Object.freeze({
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

const LIST_HOST = 'lists.example.test';
const LIST_URL = `https://${LIST_HOST}/Candidate_Listing_2026.csv`;
const LIST_BODY = 'county,contest,name\nFixture County,Fixture Office,Fixture Person\n';

type Script =
  | { kind: 'body'; status: number; contentType: string; body: string; etag?: string }
  | Exclude<FetchResult, { kind: 'ok' }>;

/** A fetcher that answers from a script, storing bodies where the real one would. */
class ScriptedFetcher implements Fetcher {
  readonly requests: { method: 'fetch' | 'download'; req: FetchRequest; key: string | null }[] = [];
  readonly #bucket: MemoryBucket;
  readonly #script: (url: string) => Script;

  constructor(bucket: MemoryBucket, script: (url: string) => Script) {
    this.#bucket = bucket;
    this.#script = script;
  }

  async fetch(req: FetchRequest): Promise<FetchResult> {
    this.requests.push({ method: 'fetch', req, key: null });
    const script = this.#script(req.url);
    if (script.kind !== 'body') {
      return script;
    }
    const bytes = new TextEncoder().encode(script.body);
    const stored = await storeRawBody(this.#bucket, bytes, script.contentType);
    return {
      kind: 'ok',
      finalUrl: req.url,
      status: script.status,
      contentType: script.contentType,
      etag: script.etag ?? null,
      lastModified: null,
      sha256: stored.sha256,
      bytes: bytes.byteLength,
      cacheKey: stored.key,
    };
  }

  async download(req: FetchRequest, key: string): Promise<FetchResult> {
    this.requests.push({ method: 'download', req, key });
    const script = this.#script(req.url);
    if (script.kind !== 'body') {
      return script;
    }
    const written = await this.#bucket.putBytes(
      key,
      new TextEncoder().encode(script.body),
      script.contentType,
    );
    return {
      kind: 'ok',
      finalUrl: req.url,
      status: script.status,
      contentType: script.contentType,
      etag: script.etag ?? null,
      lastModified: null,
      sha256: written.sha256,
      bytes: written.bytes,
      cacheKey: key,
    };
  }

  stream(): Promise<never> {
    return Promise.reject(new Error('this fixture streams nothing'));
  }
}

function csv(body: string = LIST_BODY, etag?: string): Script {
  return {
    kind: 'body',
    status: 200,
    contentType: 'text/csv',
    body,
    ...(etag === undefined ? {} : { etag }),
  };
}

function setup(opts: { now: string; script?: (url: string) => Script }) {
  const bucket = createMemoryBucket();
  const fetcher = new ScriptedFetcher(bucket, opts.script ?? (() => csv()));
  const { log, lines } = captureLogger();
  const ctx: RunContext = createRunContext({
    env: ENV,
    now: new Date(opts.now),
    bucket,
    fetcher,
    log,
  });
  return { bucket, fetcher, ctx, lines };
}

const NO_BROWSER = (): Promise<BrowserSession> => Promise.reject(new Error('not opened'));

function getEntry(overrides: Partial<SnapshotSource> = {}): SnapshotSource {
  return {
    source: 'nc-sbe',
    state: 'NC',
    always: true,
    recipe: { kind: 'get', url: LIST_URL },
    ...overrides,
  };
}

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

async function run(
  ctx: RunContext,
  entries: readonly SnapshotSource[],
  opts: { includeBlocked?: boolean; browser?: () => Promise<BrowserSession> } = {},
): Promise<readonly SnapshotOutcome[]> {
  return runSnapshots(ctx, entries, {
    includeBlocked: opts.includeBlocked ?? false,
    states: 'all',
    browser: opts.browser ?? NO_BROWSER,
  });
}

/** A browser session that records what it is asked and exports `body(pageUrl)`. */
function fakeSession(body: (pageUrl: string) => string, ids: readonly number[] = []) {
  const calls = { readElectionIds: [] as string[], exportDownload: [] as string[], closed: 0 };
  const session: BrowserSession = {
    readElectionIds(pageUrl) {
      calls.readElectionIds.push(pageUrl);
      return Promise.resolve(ids);
    },
    exportDownload({ pageUrl }) {
      calls.exportDownload.push(pageUrl);
      return Promise.resolve({
        bytes: new TextEncoder().encode(body(pageUrl)),
        suggestedName: 'CandidateList.csv',
        finalUrl: pageUrl,
        status: 200,
      });
    },
    close() {
      calls.closed += 1;
      return Promise.resolve();
    },
  };
  return { session, calls };
}

async function seedPrevious(
  bucket: MemoryBucket,
  key: string,
  sidecarKey: string,
  body: string,
): Promise<void> {
  await bucket.putBytes(key, new TextEncoder().encode(body), 'text/csv');
  await bucket.putJson(
    sidecarKey,
    {
      url: LIST_URL,
      fetched_at: '2026-11-15T05:53:12.000Z',
      status: 200,
      etag: null,
      last_modified: null,
      sha256: sha256(body),
      bytes: Buffer.byteLength(body),
    },
    SnapshotSidecarSchema,
  );
}

describe('isDue', () => {
  it('always, or inside a window with both ends included', () => {
    const windowed = getEntry({
      always: false,
      windows: [{ from: '2027-01-13', to: '2027-02-12' }],
    });
    expect(isDue(getEntry(), '2026-01-01')).toBe(true);
    expect(isDue(windowed, '2027-01-12')).toBe(false);
    expect(isDue(windowed, '2027-01-13')).toBe(true);
    expect(isDue(windowed, '2027-02-12')).toBe(true);
    expect(isDue(windowed, '2027-02-13')).toBe(false);
  });
});

describe('runSnapshots', () => {
  it('an entry with a marker is refused and nothing is requested', async () => {
    const { ctx, fetcher, bucket } = setup({ now: '2026-11-16T05:53:12.000Z' });
    const outcomes = await run(ctx, [
      getEntry({ recipe: { kind: 'get', url: '<recorded at build>' } }),
      getEntry({
        source: 'tx-sos',
        state: 'TX',
        recipe: {
          kind: 'playwright_export',
          url: 'https://app.example.test/candidates',
          export_button_text: '<recorded at build>',
        },
      }),
    ]);
    expect(outcomes.map((outcome) => [outcome.result, outcome.reason])).toEqual([
      ['refused', 'marker'],
      ['refused', 'marker'],
    ]);
    expect(fetcher.requests).toEqual([]);
    expect(bucket.keys()).toEqual([]);
    expect(snapshotsExitCode(outcomes)).toBe(0);
  });

  it('an unchanged body writes only the sidecar', async () => {
    const { ctx, bucket } = setup({ now: '2026-11-16T05:53:12.000Z' });
    await seedPrevious(
      bucket,
      'raw/filings/NC/2026-11-15/nc-sbe/055312Z.csv',
      'raw/filings/NC/2026-11-15/nc-sbe/055312Z.json',
      LIST_BODY,
    );
    const outcomes = await run(ctx, [getEntry()]);
    expect(outcomes).toEqual([
      { source: 'nc-sbe', state: 'NC', result: 'unchanged', reason: null, bytes: 65 },
    ]);
    expect(bucket.keys()).not.toContain('raw/filings/NC/2026-11-16/nc-sbe/055312Z.csv');
    const sidecar = await bucket.getJson(
      'raw/filings/NC/2026-11-16/nc-sbe/055312Z.json',
      SnapshotSidecarSchema,
    );
    expect(sidecar).toMatchObject({ unchanged: true, sha256: sha256(LIST_BODY), url: LIST_URL });
  });

  it('a previous body stored under another extension still makes the copy unchanged', async () => {
    const { ctx, bucket } = setup({ now: '2026-11-16T05:53:12.000Z' });
    // The reachability probe stores the list it downloads as an ordinary snapshot, named .bin.
    await seedPrevious(
      bucket,
      'raw/filings/NC/2026-11-16/nc-sbe/041000Z.bin',
      'raw/filings/NC/2026-11-16/nc-sbe/041000Z.json',
      LIST_BODY,
    );
    const outcomes = await run(ctx, [getEntry()]);
    expect(outcomes).toEqual([
      { source: 'nc-sbe', state: 'NC', result: 'unchanged', reason: null, bytes: 65 },
    ]);
    expect(bucket.keys()).not.toContain('raw/filings/NC/2026-11-16/nc-sbe/055312Z.csv');
  });

  it('a changed body is stored under raw/filings/<ST>/<today>/<source>/<HHMMSS>Z.<ext> with its sidecar', async () => {
    const { ctx, bucket } = setup({
      now: '2026-11-16T05:53:12.000Z',
      script: () => csv(LIST_BODY, '"v2"'),
    });
    await seedPrevious(
      bucket,
      'raw/filings/NC/2026-11-15/nc-sbe/055312Z.csv',
      'raw/filings/NC/2026-11-15/nc-sbe/055312Z.json',
      'county,contest,name\n',
    );
    const outcomes = await run(ctx, [getEntry()]);
    expect(outcomes.map((outcome) => outcome.result)).toEqual(['saved']);
    const body = await bucket.getBytes('raw/filings/NC/2026-11-16/nc-sbe/055312Z.csv');
    expect(Buffer.from(body ?? new Uint8Array()).toString('utf8')).toBe(LIST_BODY);
    const sidecar = await bucket.getJson(
      'raw/filings/NC/2026-11-16/nc-sbe/055312Z.json',
      SnapshotSidecarSchema,
    );
    expect(sidecar).toEqual({
      url: LIST_URL,
      fetched_at: '2026-11-16T05:53:12.000Z',
      status: 200,
      etag: '"v2"',
      last_modified: null,
      sha256: sha256(LIST_BODY),
      bytes: 65,
    });
  });

  it('a list whose URL names no extension takes it from the content type', async () => {
    const { ctx, bucket } = setup({
      now: '2026-11-16T05:53:12.000Z',
      script: () => ({ kind: 'body', status: 200, contentType: 'text/html', body: '<p>x</p>' }),
    });
    await run(ctx, [
      getEntry({
        source: 'va-elections',
        state: 'VA',
        recipe: { kind: 'get', url: `https://${LIST_HOST}/list/` },
      }),
    ]);
    expect(bucket.keys()).toEqual([
      'raw/filings/VA/2026-11-16/va-elections/055312Z.html',
      'raw/filings/VA/2026-11-16/va-elections/055312Z.json',
    ]);
  });

  it('window entries run only inside their window', async () => {
    const entry = getEntry({
      source: 'tx-2027-05-01',
      state: 'TX',
      always: false,
      windows: [{ from: '2027-01-13', to: '2027-02-12' }],
    });
    const results: Record<string, number> = {};
    for (const day of ['2027-01-12', '2027-01-13', '2027-02-12', '2027-02-13']) {
      const { ctx, fetcher } = setup({ now: `${day}T05:53:12.000Z` });
      const outcomes = await run(ctx, [entry]);
      results[day] = fetcher.requests.length;
      expect(outcomes.length).toBe(fetcher.requests.length);
    }
    expect(results).toEqual({
      '2027-01-12': 0,
      '2027-01-13': 1,
      '2027-02-12': 1,
      '2027-02-13': 0,
    });
  });

  it('blocked entries are skipped by the daily run and taken by the local fetch', async () => {
    const blocked = getEntry({ source: 'ga-sos', state: 'GA', blocked: true });
    const daily = setup({ now: '2026-11-16T05:53:12.000Z' });
    const skipped = await run(daily.ctx, [blocked]);
    expect(skipped).toEqual([
      { source: 'ga-sos', state: 'GA', result: 'skipped', reason: 'blocked', bytes: null },
    ]);
    expect(daily.fetcher.requests).toEqual([]);

    const local = setup({ now: '2026-11-16T05:53:12.000Z' });
    const outcome = await runLocalFetch(local.ctx, {
      state: null,
      snapshots: [blocked, getEntry()],
      browser: NO_BROWSER,
    });
    expect(outcome.exitCode).toBe(0);
    // Only the blocked entry is taken; the daily run owns the other.
    expect(local.fetcher.requests.map((request) => request.req.purpose)).toEqual([
      'snapshot:ga-sos',
    ]);
    expect(local.bucket.keys()).toContain('raw/filings/GA/2026-11-16/ga-sos/055312Z.csv');
  });

  it("discover_get picks the newest year's file", async () => {
    const page = 'https://www.example.test/results-data/candidate-lists';
    const { ctx, fetcher, bucket } = setup({
      now: '2026-11-16T05:53:12.000Z',
      script: (url) =>
        url === page
          ? {
              kind: 'body',
              status: 200,
              contentType: 'text/html',
              body: '<a href="/files/Candidate_Listing_2025.csv">2025</a><a href="/files/Candidate_Listing_2026.csv">2026</a><a href="/files/other.csv">x</a>',
            }
          : csv(),
    });
    const outcomes = await run(ctx, [
      getEntry({
        recipe: { kind: 'discover_get', page, link_pattern: 'Candidate_Listing_\\d{4}\\.csv$' },
      }),
    ]);
    expect(outcomes.map((outcome) => outcome.result)).toEqual(['saved']);
    expect(fetcher.requests.map((request) => [request.method, request.req.url])).toEqual([
      ['fetch', page],
      ['download', 'https://www.example.test/files/Candidate_Listing_2026.csv'],
    ]);
    expect(bucket.keys()).toContain('raw/filings/NC/2026-11-16/nc-sbe/055312Z.csv');
  });

  it('discover_get skips, not fails, when the page links no list', async () => {
    const page = 'https://www.example.test/candidates/candidate-filing';
    const { ctx, fetcher } = setup({
      now: '2026-11-16T05:53:12.000Z',
      script: () => ({
        kind: 'body',
        status: 200,
        contentType: 'text/html',
        body: '<a href="/files/filing-packet.pdf">packet</a>',
      }),
    });
    const outcomes = await run(ctx, [
      getEntry({
        recipe: { kind: 'discover_get', page, link_pattern: 'Candidate_Listing_\\d{4}\\.csv$' },
      }),
    ]);
    expect(outcomes.map((outcome) => [outcome.result, outcome.reason])).toEqual([
      ['skipped', 'no_link'],
    ]);
    expect(snapshotsExitCode(outcomes)).toBe(0);
    expect(fetcher.requests.map((request) => request.req.url)).toEqual([page]);
  });

  it('a list never reaches cache/raw', async () => {
    const page = 'https://www.example.test/lists';
    const pageHtml = '<a href="/files/Candidate_Listing_2026.csv">list</a>';
    const { ctx, bucket } = setup({
      now: '2026-11-16T05:53:12.000Z',
      script: (url) =>
        url === page
          ? { kind: 'body', status: 200, contentType: 'text/html', body: pageHtml }
          : csv(),
    });
    await run(ctx, [
      getEntry({ source: 'va-elections', state: 'VA' }),
      getEntry({
        recipe: { kind: 'discover_get', page, link_pattern: 'Candidate_Listing_\\d{4}\\.csv$' },
      }),
    ]);
    const cached = bucket.keys().filter((key) => key.startsWith(bucketKeys.rawCachePrefix()));
    expect(cached).toEqual([bucketKeys.rawCache(sha256(pageHtml), 'html')]);
  });

  it('the log carries no URL, key or content', async () => {
    const { ctx, lines } = setup({ now: '2026-11-16T05:53:12.000Z' });
    await run(ctx, [
      getEntry(),
      getEntry({ source: 'ga-sos', state: 'GA', blocked: true }),
      getEntry({
        source: 'va-elections',
        state: 'VA',
        recipe: { kind: 'get', url: '<recorded at build>' },
      }),
    ]);
    const done = lines.filter((line) => line.parsed.event === 'snapshot.done');
    expect(done).toHaveLength(3);
    for (const line of lines) {
      expect(line.raw).not.toContain('https://');
      expect(line.raw).not.toContain(LIST_HOST);
      expect(line.raw).not.toContain('raw/filings');
      expect(line.raw).not.toContain('055312Z');
      expect(line.raw).not.toContain('Fixture');
    }
    expect(done[0]?.parsed).toMatchObject({
      source: 'nc-sbe',
      state: 'NC',
      result: 'saved',
      reason: null,
      bytes: 65,
    });
  });

  it('a refused request is recorded, not failed', async () => {
    const { ctx, bucket } = setup({
      now: '2026-11-16T05:53:12.000Z',
      script: () => ({ kind: 'disallowed', reason: 'blocked_host' }),
    });
    const outcomes = await run(ctx, [getEntry()]);
    expect(outcomes).toEqual([
      { source: 'nc-sbe', state: 'NC', result: 'disallowed', reason: 'blocked_host', bytes: null },
    ]);
    expect(snapshotsExitCode(outcomes)).toBe(0);
    expect(bucket.keys()).toEqual([]);
  });

  it('an error fails the run and does not stop the next entry', async () => {
    const { ctx } = setup({
      now: '2026-11-16T05:53:12.000Z',
      script: (url) =>
        url === LIST_URL ? { kind: 'error', status: 500, reason: 'http_status' } : csv(),
    });
    const outcomes = await run(ctx, [
      getEntry(),
      getEntry({
        source: 'va-elections',
        state: 'VA',
        recipe: { kind: 'get', url: `https://${LIST_HOST}/va.csv` },
      }),
    ]);
    expect(outcomes.map((outcome) => [outcome.result, outcome.reason])).toEqual([
      ['error', 'http_status'],
      ['saved', null],
    ]);
    expect(snapshotsExitCode(outcomes)).toBe(1);
  });

  it('a playwright_export entry uses the session it is given', async () => {
    const { ctx, bucket, fetcher } = setup({ now: '2026-11-16T05:30:12.000Z' });
    const { session, calls } = fakeSession(() => LIST_BODY);
    let asked = 0;
    const browser = (): Promise<BrowserSession> => {
      asked += 1;
      return Promise.resolve(session);
    };
    const exportEntry = (source: string, url: string): SnapshotSource => ({
      source,
      state: 'LA',
      always: true,
      recipe: { kind: 'playwright_export', url, export_button_text: 'Export to CSV' },
    });
    const outcomes = await run(
      ctx,
      [
        exportEntry('la-sos', 'https://portal.example.test/a'),
        exportEntry('la-other', 'https://portal.example.test/b'),
      ],
      { browser },
    );
    expect(asked).toBe(1);
    expect(calls.exportDownload).toEqual([
      'https://portal.example.test/a',
      'https://portal.example.test/b',
    ]);
    // The caller closes the session it opened.
    expect(calls.closed).toBe(0);
    expect(outcomes.map((outcome) => outcome.result)).toEqual(['saved', 'saved']);
    expect(fetcher.requests).toEqual([]);
    expect(bucket.keys()).toContain('raw/filings/LA/2026-11-16/la-sos/053012Z.csv');
  });

  it('a browser refusal is recorded with its reason', async () => {
    const { ctx } = setup({ now: '2026-11-16T05:30:12.000Z' });
    const session: BrowserSession = {
      readElectionIds: () => Promise.resolve([]),
      exportDownload: () => Promise.reject(new BrowserExportError('disallowed', 'refused_path')),
      close: () => Promise.resolve(),
    };
    const outcomes = await run(
      ctx,
      [
        {
          source: 'la-sos',
          state: 'LA',
          always: true,
          recipe: {
            kind: 'playwright_export',
            url: 'https://portal.example.test/a',
            export_button_text: 'Export to CSV',
          },
        },
      ],
      { browser: () => Promise.resolve(session) },
    );
    expect(outcomes).toEqual([
      { source: 'la-sos', state: 'LA', result: 'disallowed', reason: 'refused_path', bytes: null },
    ]);
  });

  it('two election ids give two lists and two sidecars', async () => {
    const { ctx, bucket } = setup({ now: '2026-11-16T05:30:12.000Z' });
    const body894 = 'list,894\nFixture Person,Fixture Office\n';
    const body901 = 'list,901\nFixture Person,Fixture Office\n';
    const { session, calls } = fakeSession(
      (pageUrl) => (pageUrl.endsWith('=894') ? body894 : body901),
      [894, 901],
    );
    await seedPrevious(
      bucket,
      'raw/filings/WA/2026-11-15/wa-sos/053012Z-894.csv',
      'raw/filings/WA/2026-11-15/wa-sos/053012Z-894.json',
      body894,
    );
    const outcomes = await run(
      ctx,
      [
        {
          source: 'wa-sos',
          state: 'WA',
          always: true,
          recipe: {
            kind: 'playwright_export',
            url: 'https://voter.example.test/CandidateList.aspx?e={election_id}',
            election_ids_from: 'https://voter.example.test/CandidateList.aspx',
            export_button_text: 'Export to CSV',
          },
        },
      ],
      { browser: () => Promise.resolve(session) },
    );
    expect(calls.readElectionIds).toEqual(['https://voter.example.test/CandidateList.aspx']);
    expect(calls.exportDownload).toEqual([
      'https://voter.example.test/CandidateList.aspx?e=894',
      'https://voter.example.test/CandidateList.aspx?e=901',
    ]);
    expect(outcomes.map((outcome) => outcome.result)).toEqual(['unchanged', 'saved']);
    const today = bucket.keys().filter((key) => key.startsWith('raw/filings/WA/2026-11-16/'));
    expect(today).toEqual([
      'raw/filings/WA/2026-11-16/wa-sos/053012Z-894.json',
      'raw/filings/WA/2026-11-16/wa-sos/053012Z-901.csv',
      'raw/filings/WA/2026-11-16/wa-sos/053012Z-901.json',
    ]);
    const sidecar894 = await bucket.getJson(
      'raw/filings/WA/2026-11-16/wa-sos/053012Z-894.json',
      SnapshotSidecarSchema,
    );
    const sidecar901 = await bucket.getJson(
      'raw/filings/WA/2026-11-16/wa-sos/053012Z-901.json',
      SnapshotSidecarSchema,
    );
    expect(sidecar894?.unchanged).toBe(true);
    expect(sidecar901?.unchanged).toBeUndefined();
    expect(sidecar901?.url).toBe('https://voter.example.test/CandidateList.aspx?e=901');
  });

  it('a state filter keeps other states out', async () => {
    const { ctx, fetcher } = setup({ now: '2026-11-16T05:53:12.000Z' });
    const outcomes = await runSnapshots(
      ctx,
      [getEntry(), getEntry({ source: 'va-elections', state: 'VA' })],
      {
        includeBlocked: false,
        states: ['VA'],
        browser: NO_BROWSER,
      },
    );
    expect(outcomes.map((outcome) => outcome.source)).toEqual(['va-elections']);
    expect(fetcher.requests).toHaveLength(1);
  });
});

describe('the hourly run (PIPE-snapshot-archiver)', () => {
  const NC_OPEN: OpenWindows = { states: new Set(['NC']), jurisdictions: new Set() };
  const entries = [
    // An adapter reads nc-sbe's list: never archived by the hourly run.
    getEntry(),
    getEntry({ source: 'nc-list-fixture' }),
    getEntry({ source: 'nc-blocked-fixture', blocked: true }),
    getEntry({
      source: 'nc-window-fixture',
      always: false,
      windows: [{ from: '2027-03-01', to: '2027-03-31' }],
    }),
    getEntry({ source: 'va-list-fixture', state: 'VA' }),
  ];
  const select = (now: string, open: OpenWindows) =>
    hourlyEntries(entries, {
      adapterIds: new Set(['nc-sbe']),
      open,
      now: new Date(now),
      today: now.slice(0, 10),
    }).map((entry) => entry.source);

  it('an hourly run archives only open-window entries without an adapter', () => {
    expect(select('2027-01-20T14:29:00.000Z', NC_OPEN)).toEqual(['nc-list-fixture']);
    // No window and not the 09:29 run: nothing.
    const none: OpenWindows = { states: new Set(), jurisdictions: new Set() };
    expect(select('2027-01-20T14:29:00.000Z', none)).toEqual([]);
    // The 09:29 run takes every entry without an adapter once a day, its own windows allowing.
    expect(select('2027-01-20T09:29:00.000Z', none)).toEqual([
      'nc-list-fixture',
      'va-list-fixture',
    ]);
    expect(select('2027-03-02T09:29:00.000Z', none)).toEqual([
      'nc-list-fixture',
      'nc-window-fixture',
      'va-list-fixture',
    ]);
  });

  it('a changed copy records registration_list_changed; a first or unchanged copy does not', async () => {
    const { ctx, bucket } = setup({ now: '2027-01-20T14:29:00.000Z' });
    const listed = [
      getEntry({ source: 'nc-list-fixture' }),
      getEntry({ source: 'nc-same-fixture' }),
      getEntry({ source: 'nc-first-fixture' }),
    ];
    await seedPrevious(
      bucket,
      'raw/filings/NC/2027-01-20/nc-list-fixture/132900Z.csv',
      'raw/filings/NC/2027-01-20/nc-list-fixture/132900Z.json',
      'county,contest,name\n',
    );
    await seedPrevious(
      bucket,
      'raw/filings/NC/2027-01-20/nc-same-fixture/132900Z.csv',
      'raw/filings/NC/2027-01-20/nc-same-fixture/132900Z.json',
      LIST_BODY,
    );
    const outcomes = await run(ctx, listed);
    expect(outcomes.map((outcome) => [outcome.source, outcome.result, outcome.changed])).toEqual([
      ['nc-list-fixture', 'saved', true],
      ['nc-same-fixture', 'unchanged', undefined],
      ['nc-first-fixture', 'saved', undefined],
    ]);
    expect(changedSources(outcomes)).toEqual(['nc-list-fixture']);
    await mergeRunRecord(bucket, 'hourly-run', 'NC', { listChanged: changedSources(outcomes) });
    const record = await readRunRecord(bucket, 'hourly-run', 'NC');
    expect(record?.registration_list_changed).toEqual(['nc-list-fixture']);
    expect(record?.sources).toEqual([]);
  });
});

describe('the collect kind (PIPE-collect)', () => {
  const NOW = '2027-01-20T14:29:00.000Z';
  const KEY = 'raw/filings/NC/2027-01-20/nc-sbe/142900Z.csv';

  /** A manifest writer that keeps its rows and counts its flushes. */
  function keptManifest(): ManifestWriter & { rows: BrowserManifestRow[]; flushes: number } {
    const kept = {
      rows: [] as BrowserManifestRow[],
      flushes: 0,
      add(row: BrowserManifestRow) {
        kept.rows.push(row);
      },
      flush() {
        kept.flushes += 1;
        return Promise.resolve();
      },
    };
    return kept;
  }

  /** A list recipe of `nc-sbe` that stores `body` at its raw/filings key, as a real one does. */
  function listRecipe(
    body: string,
    seen: CollectContext[] = [],
    overrides: Partial<CollectRecipe> = {},
  ): CollectRecipe {
    return {
      id: 'nc-sbe-export',
      sourceId: 'nc-sbe',
      state: 'NC',
      kind: 'postback',
      hosts: [LIST_HOST],
      sink: 'raw_filings',
      async run(cctx): Promise<CollectOutcome> {
        seen.push(cctx);
        const written = await cctx.run.bucket.putBytes(
          KEY,
          new TextEncoder().encode(body),
          'text/csv',
        );
        return {
          result: 'saved',
          rows: 1,
          files: [
            {
              key: KEY,
              sha256: written.sha256,
              bytes: written.bytes,
              contentType: 'text/csv',
              url: LIST_URL,
              finalUrl: LIST_URL,
              fetchedAt: NOW,
              via: 'browser',
              capture: null,
            },
          ],
        };
      },
      ...overrides,
    };
  }

  const collectEntry = (recipe = 'nc-sbe-export') =>
    getEntry({ recipe: { kind: 'collect', recipe } });

  it("calls the registry's recipe for the list, with the run's browser and manifest", async () => {
    const { ctx, fetcher } = setup({ now: NOW });
    const seen: CollectContext[] = [];
    const manifest = keptManifest();
    const browser = () => Promise.reject(new Error('the fixture opens no browser'));
    const outcomes = await runSnapshots(ctx, [collectEntry()], {
      includeBlocked: false,
      states: 'all',
      browser: NO_BROWSER,
      collect: { recipes: [listRecipe(LIST_BODY, seen)], browser, manifest },
    });
    expect(outcomes).toEqual([
      {
        source: 'nc-sbe',
        state: 'NC',
        result: 'saved',
        reason: null,
        bytes: Buffer.byteLength(LIST_BODY),
      },
    ]);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.state).toBe('NC');
    expect(seen[0]?.local).toBe(false);
    expect(seen[0]?.browser).toBe(browser);
    expect(seen[0]?.manifest).toBe(manifest);
    expect(seen[0]?.run).toBe(ctx);
    // The archiver itself requests nothing: the recipe reads the list.
    expect(fetcher.requests).toEqual([]);
    expect(manifest.flushes).toBe(1);
  });

  it('a list that differs from the previous copy is changed; a first copy is not', async () => {
    const first = setup({ now: NOW });
    const [fresh] = await runSnapshots(first.ctx, [collectEntry()], {
      includeBlocked: false,
      states: 'all',
      browser: NO_BROWSER,
      collect: { recipes: [listRecipe(LIST_BODY)], manifest: keptManifest() },
    });
    expect(fresh?.changed).toBeUndefined();
    const later = setup({ now: NOW });
    await seedPrevious(
      later.bucket,
      'raw/filings/NC/2027-01-20/nc-sbe/132900Z.csv',
      'raw/filings/NC/2027-01-20/nc-sbe/132900Z.json',
      'county,contest,name\n',
    );
    const outcomes = await runSnapshots(later.ctx, [collectEntry()], {
      includeBlocked: false,
      states: 'all',
      browser: NO_BROWSER,
      collect: { recipes: [listRecipe(LIST_BODY)], manifest: keptManifest() },
    });
    expect(outcomes.map((outcome) => [outcome.result, outcome.changed])).toEqual([['saved', true]]);
    expect(changedSources(outcomes)).toEqual(['nc-sbe']);
  });

  it("a recipe's challenge, refusal and switched-off answer are outcomes, not failures", async () => {
    const answers: CollectOutcome[] = [
      { result: 'challenge', host: LIST_HOST, marker: 'incapsula' },
      { result: 'disallowed', reason: 'voter_file' },
      { result: 'not_enabled', reason: 'export_not_known' },
    ];
    const results: (readonly SnapshotOutcome[])[] = [];
    for (const answer of answers) {
      const { ctx } = setup({ now: NOW });
      results.push(
        await runSnapshots(ctx, [collectEntry()], {
          includeBlocked: false,
          states: 'all',
          browser: NO_BROWSER,
          collect: {
            recipes: [listRecipe('', [], { run: () => Promise.resolve(answer) })],
            manifest: keptManifest(),
          },
        }),
      );
    }
    expect(results.map((outcomes) => outcomes.map((o) => [o.result, o.reason]))).toEqual([
      [['challenge', 'incapsula']],
      [['disallowed', 'voter_file']],
      [['skipped', 'export_not_known']],
    ]);
    expect(results.map((outcomes) => snapshotsExitCode(outcomes))).toEqual([0, 0, 0]);
  });

  it('an unknown recipe, or one that is not this list, is an error and runs nothing', async () => {
    const { ctx } = setup({ now: NOW });
    const seen: CollectContext[] = [];
    const outcomes = await runSnapshots(
      ctx,
      [
        collectEntry('nc-no-such-recipe'),
        collectEntry('nc-page-copy'),
        collectEntry('nc-other-list'),
      ],
      {
        includeBlocked: false,
        states: 'all',
        browser: NO_BROWSER,
        collect: {
          recipes: [
            listRecipe(LIST_BODY, seen, { id: 'nc-page-copy', sink: 'collected' }),
            listRecipe(LIST_BODY, seen, { id: 'nc-other-list', sourceId: 'nc-other' }),
          ],
          manifest: keptManifest(),
        },
      },
    );
    expect(outcomes.map((outcome) => [outcome.result, outcome.reason])).toEqual([
      ['error', 'unknown_recipe'],
      ['error', 'not_this_list'],
      ['error', 'not_this_list'],
    ]);
    expect(seen).toEqual([]);
  });

  it("reads the registry when no recipes are given, and a job with no browser refuses the recipe's browser", async () => {
    const { ctx } = setup({ now: NOW });
    expect(
      await runSnapshots(ctx, [collectEntry('nc-no-such-recipe')], {
        includeBlocked: false,
        states: 'all',
        browser: NO_BROWSER,
        collect: { manifest: keptManifest() },
      }),
    ).toEqual([
      { source: 'nc-sbe', state: 'NC', result: 'error', reason: 'unknown_recipe', bytes: null },
    ]);
    const refused: unknown[] = [];
    const outcomes = await runSnapshots(ctx, [collectEntry()], {
      includeBlocked: false,
      states: 'all',
      browser: NO_BROWSER,
      collect: {
        recipes: [
          listRecipe('', [], {
            async run(cctx) {
              try {
                await cctx.browser();
              } catch (error) {
                refused.push(error);
              }
              return { result: 'error', reason: 'browser' };
            },
          }),
        ],
        manifest: keptManifest(),
      },
    });
    expect(refused).toHaveLength(1);
    expect(refused[0]).toBeInstanceOf(NeedsBrowserError);
    expect(outcomes.map((outcome) => outcome.reason)).toEqual(['browser']);
  });
});
