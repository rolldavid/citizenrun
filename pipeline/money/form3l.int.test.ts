import { gunzipSync } from 'node:zlib';
import { beforeEach, describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../env.ts';
import { bucketKeys, form3lCacheKey } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { TestClock, makeFetcher, robotsAnswer } from '../lib/fetch/test-fakes.ts';
import type { Scripted } from '../lib/fetch/test-fakes.ts';
import type { Fetcher } from '../lib/fetch/types.ts';
import { readNdjsonGz } from '../lib/ndjson.ts';
import { createRunContext } from '../lib/runner.ts';
import type { RunContext } from '../lib/runner.ts';
import type { LobbyistBundleRow } from '../sources/fec/lobbyist-bundle.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { getTestBucket, resetStorage } from '../testing/setup.ts';
import {
  Form3lCacheLineSchema,
  form3lFilingsUrl,
  listForm3lFilings,
  readForm3lFilings,
  runForm3lStep,
} from './form3l.ts';
import type { Form3lStepInput } from './form3l.ts';
import {
  FILE_NUMBERS,
  RECIPIENT,
  fixtureBytes,
  fixtureEarmarked,
  fixtureLinks,
} from './form3l-testing.ts';
import type { Form3lFixtureName } from './form3l-testing.ts';
import { FilingHeaderEntrySchema } from './types.ts';
import type { FilingLogEntry } from './types.ts';

const NOW = '2026-12-04T12:00:00.000Z';
const KEY = 'fixture-openfec-key';
const SEEN = '2026-11-30T10:00:00.000Z';

function env(apiKey: string | null): PipelineEnv {
  return {
    DATA_BUCKET: 'fixture',
    DATA_ENDPOINT: 'http://localhost:8333',
    DATA_REGION: 'us-east-1',
    DATA_ACCESS_KEY_ID: 'fixture',
    DATA_SECRET_ACCESS_KEY: 'fixture',
    S3_FORCE_PATH_STYLE: true,
    LOG_LEVEL: 'debug',
    PIPELINE_RUN_ID: null,
    FEC_API_KEY: apiKey,
    PIPELINE_SCRATCH_URL: null,
    ANTHROPIC_API_KEY: null,
    AI_BUDGET_USD: null,
    AI_LABELS_BUDGET_USD: null,
    isCi: false,
  };
}

beforeEach(async () => {
  await resetStorage();
});

/** The made-up filings the fake docquery serves, by file number. */
const SERVED: Readonly<Record<number, Form3lFixtureName>> = {
  [FILE_NUMBERS['zz-three-lobbyists-q1.fec']]: 'zz-three-lobbyists-q1.fec',
  [FILE_NUMBERS['zz-three-lobbyists-q2.fec']]: 'zz-three-lobbyists-q2.fec',
  [FILE_NUMBERS['zz-amendment-original.fec']]: 'zz-amendment-original.fec',
  [FILE_NUMBERS['zz-five-lobbyists.fec']]: 'zz-five-lobbyists.fec',
};
const Q1_FILE = FILE_NUMBERS['zz-three-lobbyists-q1.fec'];
const Q2_FILE = FILE_NUMBERS['zz-three-lobbyists-q2.fec'];
const Q3_FILE = FILE_NUMBERS['zz-amendment-original.fec'];
const FIVE_FILE = FILE_NUMBERS['zz-five-lobbyists.fec'];

function logEntry(
  committeeId: string,
  fileNumber: number,
  form: string,
  from: string,
  through: string,
  filedOn: string,
): FilingLogEntry {
  return {
    committeeId,
    fileNumber,
    form,
    reportType: null,
    coverageFrom: from,
    coverageThrough: through,
    filedOn,
    seenAt: SEEN,
  };
}

const LOG: FilingLogEntry[] = [
  logEntry(RECIPIENT, Q1_FILE, 'F3LN', '2026-01-01', '2026-03-31', '2026-04-15'),
  logEntry(RECIPIENT, Q2_FILE, 'F3LN', '2026-04-01', '2026-06-30', '2026-07-15'),
  logEntry(RECIPIENT, 1_000_090, 'F3XN', '2026-01-01', '2026-03-31', '2026-04-15'),
  // A Form 3L of the person's leadership PAC: never a recipient.
  logEntry('C99999102', 1_000_013, 'F3LN', '2026-01-01', '2026-03-31', '2026-04-15'),
];

function bundleRow(
  fileNumber: number | null,
  from: string,
  through: string,
  committeeId = RECIPIENT,
): LobbyistBundleRow {
  return {
    committeeId,
    reportType: 'QUARTERLY',
    coverageFrom: from,
    coverageThrough: through,
    periodCents: 1,
    semiAnnualCents: null,
    fileNumber,
  };
}

const BUNDLE: LobbyistBundleRow[] = [
  // A link that carries a file number: the third quarter's report.
  bundleRow(Q3_FILE, '2026-07-01', '2026-09-30'),
  // An image-number link: the first quarter's report, which the log lists.
  bundleRow(null, '2026-01-01', '2026-03-31'),
  // An image-number link for a report no listed file covers.
  bundleRow(null, '2026-10-01', '2026-11-23'),
];

type Run = {
  ctx: RunContext;
  requests: () => { url: string; headers: Readonly<Record<string, string>> }[];
  logText: () => string;
};

async function context(
  bucket: DataBucket,
  opts: {
    apiKey?: string | null;
    answer?: (url: URL) => Scripted | null;
    defer?: ReadonlySet<number>;
  } = {},
): Promise<Run> {
  const { log, lines } = captureLogger();
  const made = await makeFetcher({
    bucket,
    log,
    clock: new TestClock(NOW),
    handler: (_req, url) => {
      if (url.pathname === '/robots.txt') return robotsAnswer(url);
      const scripted = opts.answer?.(url) ?? null;
      if (scripted !== null) return scripted;
      const posted = /^\/dcdev\/posted\/(\d+)\.fec$/.exec(url.pathname);
      const name = posted === null ? undefined : SERVED[Number(posted[1])];
      if (url.hostname === 'docquery.fec.gov' && name !== undefined) {
        return {
          status: 200,
          headers: { 'content-type': 'text/plain' },
          body: fixtureBytes(name),
        };
      }
      return { status: 404, body: 'not found' };
    },
  });
  const defer = opts.defer ?? new Set<number>();
  const fetcher: Fetcher = {
    fetch: (req) => made.fetcher.fetch(req),
    download: (req, key) => {
      const n = /\/dcdev\/posted\/(\d+)\.fec$/.exec(req.url)?.[1];
      if (n !== undefined && defer.has(Number(n))) {
        return Promise.resolve({ kind: 'disallowed', reason: 'daily_cap' });
      }
      return made.fetcher.download(req, key);
    },
    stream: (req, consume) => made.fetcher.stream(req, consume),
  };
  const ctx = createRunContext({
    env: env(opts.apiKey ?? null),
    now: new Date(NOW),
    bucket,
    fetcher,
    log,
  });
  return {
    ctx,
    requests: () =>
      made.transport.requests
        .filter((req) => req.path !== '/robots.txt')
        .map((req) => ({ url: req.url, headers: req.headers })),
    logText: () => lines.map((line) => line.raw).join('\n'),
  };
}

function stepInput(overrides: Partial<Form3lStepInput> = {}): Form3lStepInput {
  return {
    cycles: [2026],
    links: fixtureLinks(),
    earmarked: fixtureEarmarked(),
    thresholds: [{ year: 2026, threshold_cents: 2_400_000 }],
    log: LOG,
    lobbyistBundle: BUNDLE,
    lineStatus: () => 'reconciled',
    now: NOW,
    ...overrides,
  };
}

async function keysOf(bucket: DataBucket): Promise<string[]> {
  const keys: string[] = [];
  for await (const info of bucket.list('')) keys.push(info.key);
  return keys.sort();
}

async function textOf(bucket: DataBucket, key: string): Promise<string> {
  const bytes = (await bucket.getBytes(key)) ?? new Uint8Array();
  const plain = bytes[0] === 0x1f && bytes[1] === 0x8b ? gunzipSync(bytes) : Buffer.from(bytes);
  return plain.toString('utf8');
}

const RECIPIENTS: ReadonlySet<string> = new Set([RECIPIENT]);

describe('the Form 3L stage on the test bucket', () => {
  it('keyless: the list is the log F3L entries and the lobbyist_bundle links; a report row with no file number counts as unlisted and lookupsSkipped names form3l_filing_list', async () => {
    const { bucket } = await getTestBucket('data');
    const run = await context(bucket);
    const listed = await listForm3lFilings(run.ctx, {
      cycles: [2026],
      recipients: RECIPIENTS,
      log: LOG,
      lobbyistBundle: BUNDLE,
    });
    expect(listed.entries).toEqual([
      {
        recipientCommitteeId: RECIPIENT,
        fileNumber: Q1_FILE,
        filedOn: '2026-04-15',
        source: 'log',
      },
      {
        recipientCommitteeId: RECIPIENT,
        fileNumber: Q2_FILE,
        filedOn: '2026-07-15',
        source: 'log',
      },
      {
        recipientCommitteeId: RECIPIENT,
        fileNumber: Q3_FILE,
        filedOn: null,
        source: 'lobbyist_bundle',
      },
    ]);
    expect(listed.report).toEqual({
      listSource: 'keyless',
      unlisted: 1,
      lookupsSkipped: ['form3l_filing_list'],
    });
    // No OpenFEC request is made without the key.
    expect(run.requests()).toEqual([]);

    const result = await runForm3lStep(run.ctx, stepInput());
    expect(result.ok).toBe(true);
    expect(result.report).toMatchObject({
      listSource: 'keyless',
      listed: 3,
      read: 3,
      fromCache: 0,
      unlisted: 1,
      lookupsSkipped: ['form3l_filing_list'],
      // The leadership PAC's Form 3L in the log.
      recipientNotCampaign: 1,
      suppressed: 1,
      noIdBundlers: 1,
    });
    expect(result.rows.map((row) => [row.committee_id, row.gross_cents])).toEqual([
      ['C99999902', 7_100_000],
      ['C99999903', 5_000_000],
    ]);
  });

  it('with a key: pages are read with X-Api-Key, no URL carries the key, and a 429 makes the list mixed', async () => {
    const { bucket } = await getTestBucket('data');
    const page1 = JSON.stringify({
      pagination: { pages: 2, page: 1 },
      results: [
        {
          committee_id: RECIPIENT,
          file_number: FIVE_FILE,
          receipt_date: '2026-04-14T00:00:00',
          coverage_start_date: '2026-01-01T00:00:00',
          coverage_end_date: '2026-03-31T00:00:00',
        },
        {
          committee_id: 'C99999950',
          file_number: 1_000_050,
          receipt_date: '2026-04-14T00:00:00',
          coverage_start_date: '2026-01-01T00:00:00',
          coverage_end_date: '2026-03-31T00:00:00',
        },
      ],
    });
    const run = await context(bucket, {
      apiKey: KEY,
      answer: (url) => {
        if (url.hostname !== 'api.open.fec.gov') return null;
        return url.searchParams.get('page') === '1'
          ? { status: 200, headers: { 'content-type': 'application/json' }, body: page1 }
          : { status: 429, body: 'OVER_RATE_LIMIT' };
      },
    });
    const listed = await listForm3lFilings(run.ctx, {
      cycles: [2026],
      recipients: RECIPIENTS,
      log: LOG,
      lobbyistBundle: BUNDLE,
    });
    const api = run.requests().filter((req) => req.url.includes('api.open.fec.gov'));
    // The fetcher's own back-off may repeat the refused page; no page after it is asked for.
    expect([...new Set(api.map((req) => req.url))]).toEqual([
      form3lFilingsUrl(2026, 1),
      form3lFilingsUrl(2026, 2),
    ]);
    expect(form3lFilingsUrl(2026, 1)).toBe(
      'https://api.open.fec.gov/v1/filings/?form_type=F3L&cycle=2026&per_page=100&page=1',
    );
    for (const req of api) {
      expect(req.url).not.toContain(KEY);
      expect(req.url).not.toContain('api_key');
      expect(req.headers['X-Api-Key']).toBe(KEY);
    }
    expect(listed.report.listSource).toBe('mixed');
    expect(listed.report.lookupsSkipped).toEqual([]);
    expect(listed.entries).toEqual([
      {
        recipientCommitteeId: RECIPIENT,
        fileNumber: FIVE_FILE,
        filedOn: '2026-04-14',
        source: 'api',
      },
      {
        recipientCommitteeId: RECIPIENT,
        fileNumber: Q1_FILE,
        filedOn: '2026-04-15',
        source: 'log',
      },
      {
        recipientCommitteeId: RECIPIENT,
        fileNumber: Q2_FILE,
        filedOn: '2026-07-15',
        source: 'log',
      },
      {
        recipientCommitteeId: RECIPIENT,
        fileNumber: Q3_FILE,
        filedOn: null,
        source: 'lobbyist_bundle',
      },
    ]);
    expect(run.logText()).not.toContain(KEY);
    // The 429 stopped OpenFEC for the run: a second listing makes no API request.
    const before = run.requests().length;
    const again = await listForm3lFilings(run.ctx, {
      cycles: [2026],
      recipients: RECIPIENTS,
      log: LOG,
      lobbyistBundle: BUNDLE,
    });
    expect(run.requests().length).toBe(before);
    expect(again.report.listSource).toBe('mixed');
  });

  it('a read file is cached under funding-private/txn/<cycle>/<recipient>/form3l.ndjson.gz, its header cache entry is written and its raw object is deleted; a second run makes no request for it', async () => {
    const { bucket } = await getTestBucket('data');
    const first = await context(bucket);
    const result = await runForm3lStep(first.ctx, stepInput());
    expect(result.report.read).toBe(3);
    const cacheKey = form3lCacheKey(2026, RECIPIENT);
    expect(cacheKey).toBe('funding-private/txn/2026/C99999101/form3l.ndjson.gz');
    const found = await bucket.getStream(cacheKey);
    if (found === null) throw new Error('no cache file');
    const lines = [];
    for await (const line of readNdjsonGz(found.body, Form3lCacheLineSchema)) lines.push(line);
    expect(lines.map((line) => line.file_number)).toEqual([Q1_FILE, Q2_FILE, Q3_FILE]);
    expect(lines[0]).toEqual({
      file_number: Q1_FILE,
      form: 'F3LN',
      amends: null,
      report_code: 'Q1',
      coverage_from: '2026-01-01',
      coverage_through: '2026-03-31',
      bundlers: [
        { committee_id: 'C99999901', cents: 4_000_000 },
        { committee_id: 'C99999902', cents: 2_500_000 },
      ],
      no_id_bundlers: 1,
      lobbyists: { entries: 3, cents: 7_500_000 },
      read_at: NOW,
    });
    for (const n of [Q1_FILE, Q2_FILE, Q3_FILE]) {
      expect(
        await bucket.getJson(bucketKeys.filingHeaderKey(n), FilingHeaderEntrySchema),
      ).toMatchObject({ fileNumber: n, committeeId: RECIPIENT, form: 'F3L', readAt: NOW });
    }
    expect((await keysOf(bucket)).filter((key) => key.startsWith('raw/'))).toEqual([]);
    const docquery = first.requests().filter((req) => req.url.includes('docquery'));
    expect(docquery.map((req) => req.url)).toEqual(
      [Q1_FILE, Q2_FILE, Q3_FILE].map(
        (n) => `https://docquery.fec.gov/dcdev/posted/${String(n)}.fec`,
      ),
    );

    const second = await context(bucket);
    const again = await runForm3lStep(second.ctx, stepInput());
    expect(second.requests()).toEqual([]);
    expect(again.report).toMatchObject({ read: 0, fromCache: 3, listed: 3 });
    expect(again.rows).toEqual(result.rows);
  });

  it('a refused file lands in unfetched and the other files are read; deferred stops new fetches', async () => {
    const { bucket } = await getTestBucket('data');
    const refused = await context(bucket, {
      answer: (url) =>
        url.pathname === `/dcdev/posted/${String(Q2_FILE)}.fec`
          ? { status: 403, body: 'no' }
          : null,
    });
    const read = await readForm3lFilings(
      refused.ctx,
      [
        { recipientCommitteeId: RECIPIENT, fileNumber: Q1_FILE, filedOn: null, source: 'log' },
        { recipientCommitteeId: RECIPIENT, fileNumber: Q2_FILE, filedOn: null, source: 'log' },
        { recipientCommitteeId: RECIPIENT, fileNumber: Q3_FILE, filedOn: null, source: 'log' },
      ],
      { cycles: [2026] },
    );
    expect(read.unfetched).toEqual([Q2_FILE]);
    expect(read.filings.map((filing) => filing.file_number)).toEqual([Q1_FILE, Q3_FILE]);
    expect(read.read).toBe(2);

    await resetStorage();
    const { bucket: fresh } = await getTestBucket('data');
    const deferred = await context(fresh, { defer: new Set([Q1_FILE]) });
    const stopped = await readForm3lFilings(
      deferred.ctx,
      [
        { recipientCommitteeId: RECIPIENT, fileNumber: Q1_FILE, filedOn: null, source: 'log' },
        { recipientCommitteeId: RECIPIENT, fileNumber: Q2_FILE, filedOn: null, source: 'log' },
      ],
      { cycles: [2026] },
    );
    expect(stopped.filings).toEqual([]);
    expect(stopped.unfetched).toEqual([]);
    expect(deferred.requests().filter((req) => req.url.includes('docquery'))).toEqual([]);
  });

  it('no object outside funding-private/ and raw/ holds an individual lobbyist fixture name, and the run report holds counts and ids only', async () => {
    const { bucket } = await getTestBucket('data');
    const run = await context(bucket);
    const result = await runForm3lStep(
      run.ctx,
      stepInput({
        log: [
          ...LOG,
          logEntry(RECIPIENT, FIVE_FILE, 'F3LN', '2026-01-01', '2026-03-31', '2026-04-14'),
        ],
      }),
    );
    const keys = await keysOf(bucket);
    expect(keys.some((key) => key.startsWith('funding-private/'))).toBe(true);
    for (const key of keys) {
      const text = await textOf(bucket, key);
      expect([key, /Lobbyist/.test(text)]).toEqual([key, false]);
      if (!key.startsWith('funding-private/') && !key.startsWith('raw/')) {
        expect([key, /Fixture|Testville/.test(text)]).toEqual([key, false]);
      }
    }
    const serialised = JSON.stringify(result.report);
    expect(serialised).not.toMatch(/Fixture|Lobbyist|Testville|ZZ/);
    expect(run.logText()).not.toMatch(/Lobbyist|Testville/);
    for (const value of Object.values(result.report)) {
      const flat = JSON.stringify(value);
      expect(flat).toMatch(/^[[\]{}",:a-z0-9_A-Z]*$/);
    }
  });
});
