import { Readable } from 'node:stream';
import { crc32, createGunzip, deflateRawSync } from 'node:zlib';
import { beforeEach, describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../env.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { TestClock, makeFetcher } from '../lib/fetch/test-fakes.ts';
import type { Scripted } from '../lib/fetch/test-fakes.ts';
import type { FetchRequest, Fetcher } from '../lib/fetch/types.ts';
import { readNdjsonGz } from '../lib/ndjson.ts';
import { StageFailedSchema, createRunContext, readStageMeta } from '../lib/runner.ts';
import type { RunContext, StageMeta } from '../lib/runner.ts';
import { RSS_ALL_URL } from '../sources/fec/rss.ts';
import { FEC_STATUS_FEED_URL, FEC_STATUS_SUMMARY_URL } from '../sources/fec/statuspage.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { getTestBucket, resetStorage } from '../testing/setup.ts';
import { fixtureText } from './bulk-test-support.ts';
import {
  BULK_MAX_BYTES,
  MONEY_BULK_SCOPE,
  MONEY_BULK_STAGE,
  MoneyBulkRunReportSchema,
  RUN_REPORT_FILE,
  moneyBulkExitCode,
  runMoneyBulk,
} from './bulk.ts';
import type { MoneyBulkOptions, MoneyBulkRunReport } from './bulk.ts';
import { readStageRows } from './inputs.ts';
import { LobbyistBundleRowSchema } from '../sources/fec/lobbyist-bundle.ts';
import type { LobbyistBundleColumns } from '../sources/fec/lobbyist-bundle.ts';
import { CandidateSummaryRowSchema, FilingLogEntrySchema, StatusCacheSchema } from './types.ts';
import type { StatusCache } from './types.ts';

const BULK = 'https://www.fec.gov/files/bulk-downloads';
const FIRST_MODIFIED = 'Sun, 29 Nov 2026 08:00:00 GMT';
const ALL_2026: MoneyBulkOptions = { datasets: null, cycle: 2026 };

beforeEach(async () => {
  await resetStorage();
});

function env(runId: string): PipelineEnv {
  return {
    DATA_BUCKET: 'fixture',
    DATA_ENDPOINT: 'http://localhost:8333',
    DATA_REGION: 'us-east-1',
    DATA_ACCESS_KEY_ID: 'fixture',
    DATA_SECRET_ACCESS_KEY: 'fixture',
    S3_FORCE_PATH_STYLE: true,
    LOG_LEVEL: 'debug',
    PIPELINE_RUN_ID: runId,
    FEC_API_KEY: null,
    PIPELINE_SCRATCH_URL: null,
    ANTHROPIC_API_KEY: null,
    AI_BUDGET_USD: null,
    AI_LABELS_BUDGET_USD: null,
    isCi: false,
  };
}

/** A zip of one deflated member, as the FEC's bulk zips hold their one text file. */
function zipOf(name: string, text: string): Uint8Array {
  const data = Buffer.from(text, 'utf8');
  const body = deflateRawSync(data);
  const nameBytes = Buffer.from(name);
  const header = Buffer.alloc(30);
  header.writeUInt32LE(0x04034b50, 0);
  header.writeUInt16LE(20, 4);
  header.writeUInt16LE(0, 6);
  header.writeUInt16LE(8, 8);
  header.writeUInt32LE(crc32(data) >>> 0, 14);
  header.writeUInt32LE(body.length, 18);
  header.writeUInt32LE(data.length, 22);
  header.writeUInt16LE(nameBytes.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  return new Uint8Array(Buffer.concat([header, nameBytes, body, central]));
}

type Served = { body: Uint8Array | string; version: number; lastModified: string };

/** The fake FEC: each bulk file by path, with an ETag of its version, answering If-None-Match. */
class FakeFec {
  readonly files = new Map<string, Served>();
  status = '';
  /** The status summary's body; null answers 404, so the run reads the feed. */
  summary: string | null = null;
  feed = '';

  set(path: string, body: Uint8Array | string, lastModified = FIRST_MODIFIED): void {
    const previous = this.files.get(path);
    this.files.set(path, { body, version: (previous?.version ?? 0) + 1, lastModified });
  }

  answer(headers: Readonly<Record<string, string>>, url: URL): Scripted {
    if (url.pathname === '/robots.txt') {
      return { status: 404, body: 'not found' };
    }
    if (url.href === FEC_STATUS_SUMMARY_URL) {
      return this.summary === null
        ? { status: 404, body: 'not found' }
        : { status: 200, headers: { 'content-type': 'application/json' }, body: this.summary };
    }
    if (url.href === FEC_STATUS_FEED_URL) {
      return { status: 200, headers: { 'content-type': 'application/rss+xml' }, body: this.status };
    }
    if (url.href === RSS_ALL_URL) {
      return { status: 200, headers: { 'content-type': 'application/rss+xml' }, body: this.feed };
    }
    const file = this.files.get(url.href);
    if (file === undefined) {
      return { status: 404, body: 'not found' };
    }
    const etag = `"v${String(file.version)}"`;
    if (headers['If-None-Match'] === etag) {
      return { status: 304 };
    }
    return {
      status: 200,
      headers: {
        'content-type': url.pathname.endsWith('.zip') ? 'application/zip' : 'text/csv',
        etag,
        'last-modified': file.lastModified,
      },
      body: file.body,
    };
  }
}

async function standardFec(): Promise<FakeFec> {
  const fec = new FakeFec();
  fec.status = await fixtureText('statuspage-history.rss');
  fec.feed = await fixtureText('zz-rss-filings.xml');
  fec.set(`${BULK}/2026/cm26.zip`, zipOf('cm.txt', await fixtureText('cm26.txt')));
  fec.set(`${BULK}/2026/cn26.zip`, zipOf('cn.txt', await fixtureText('cn26.txt')));
  fec.set(`${BULK}/2026/ccl26.zip`, zipOf('ccl.txt', await fixtureText('ccl26.txt')));
  fec.set(`${BULK}/2026/pas226.zip`, zipOf('itpas2.txt', await fixtureText('pas2-26.txt')));
  fec.set(`${BULK}/2026/oth26.zip`, zipOf('itoth.txt', await fixtureText('oth-26.txt')));
  fec.set(
    `${BULK}/2026/oppexp26.zip`,
    zipOf('oppexp.txt', await fixtureText('oppexp/oppexp26.excerpt.txt')),
  );
  fec.set(`${BULK}/2026/webk26.zip`, zipOf('webk26.txt', await fixtureText('webk26.txt')));
  fec.set(`${BULK}/2026/weball26.zip`, zipOf('weball26.txt', 'not parsed here\n'));
  fec.set(
    `${BULK}/2026/committee_summary_2026.csv`,
    await fixtureText('committee_summary_2026.excerpt.csv'),
  );
  fec.set(
    `${BULK}/2026/candidate_summary_2026.csv`,
    await fixtureText('candidate_summary_2026.excerpt.csv'),
  );
  fec.set(`${BULK}/2026/independent_expenditure_2026.csv`, await fixtureText('ie-26.csv'));
  fec.set(`${BULK}/2026/CommunicationCosts_2026.csv`, await fixtureText('comm-costs-26.csv'));
  fec.set(`${BULK}/2026/ElectioneeringComm_2026.csv`, await fixtureText('ec-26.csv'));
  fec.set(`${BULK}/data.fec.gov/leadership2026.csv`, await fixtureText('leadership-26.csv'));
  fec.set(`${BULK}/data.fec.gov/lobbyist.csv`, await fixtureText('lobbyist.csv'));
  fec.set(`${BULK}/data.fec.gov/lobbyist_bundle.csv`, await fixtureText('zz-lobbyist-bundle.csv'));
  return fec;
}

type Run = {
  ctx: RunContext;
  downloads: FetchRequest[];
  pages: () => string[];
  events: () => Record<string, unknown>[];
};

async function context(
  bucket: DataBucket,
  fec: FakeFec,
  runId: string,
  now = '2026-12-04T12:00:00.000Z',
): Promise<Run> {
  const { log, lines } = captureLogger();
  const made = await makeFetcher({
    bucket,
    log,
    clock: new TestClock(now),
    handler: (req, url) => fec.answer(req.headers, url),
  });
  const downloads: FetchRequest[] = [];
  const fetcher: Fetcher = {
    fetch: (req) => made.fetcher.fetch(req),
    download: (req, key) => {
      downloads.push(req);
      return made.fetcher.download(req, key);
    },
    stream: (req, consume) => made.fetcher.stream(req, consume),
  };
  const ctx = createRunContext({ env: env(runId), now: new Date(now), bucket, fetcher, log });
  return {
    ctx,
    downloads,
    pages: () => made.transport.pages().map((req) => req.url),
    events: () => lines.map((line) => line.parsed),
  };
}

async function meta(bucket: DataBucket): Promise<StageMeta> {
  const found = await readStageMeta(bucket, MONEY_BULK_STAGE, MONEY_BULK_SCOPE);
  if (found === null) throw new Error('no _meta.json');
  return found;
}

function shaOf(stageMeta: StageMeta, name: string): string | undefined {
  return stageMeta.files.find((file) => file.name === name)?.sha256;
}

async function report(ctx: RunContext): Promise<MoneyBulkRunReport> {
  for await (const row of readStageRows(
    ctx,
    MONEY_BULK_STAGE,
    MONEY_BULK_SCOPE,
    RUN_REPORT_FILE,
    MoneyBulkRunReportSchema,
  )) {
    return row;
  }
  throw new Error('no run report');
}

async function statusCache(bucket: DataBucket): Promise<StatusCache | null> {
  return bucket.getJson(bucketKeys.fundingStateKey('status-cache.json'), StatusCacheSchema);
}

async function gunzipText(bytes: Uint8Array): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of Readable.from([bytes]).pipe(createGunzip())) {
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

describe('money-bulk', () => {
  it('a first run parses every dataset of the cycle, records each edition and lists the parses', async () => {
    const { bucket } = await getTestBucket('data');
    const fec = await standardFec();
    const run = await context(bucket, fec, 'run-1');
    const result = await runMoneyBulk(run.ctx, ALL_2026);
    expect(moneyBulkExitCode(result)).toBe(0);
    const stageMeta = await meta(bucket);
    expect(stageMeta.files.map((file) => file.name).sort()).toEqual(
      [
        'fec_candidate_summary_2026',
        'fec_ccl_2026',
        'fec_cm_2026',
        'fec_cn_2026',
        'fec_comm_costs_2026',
        'fec_committee_summary_2026',
        'fec_ec_2026',
        'fec_ie_2026',
        'fec_leadership_2026',
        'fec_lobbyist',
        'fec_lobbyist_bundle',
        'fec_oppexp_2026',
        'fec_oth_2026',
        'fec_pas2_2026',
        'fec_webk_2026',
        RUN_REPORT_FILE,
      ].sort(),
    );
    expect(stageMeta.datasets['fec-cm@2026']).toEqual({
      edition: '20261129T080000Z',
      downloaded_on: '2026-12-04',
      source_url: `${BULK}/2026/cm26.zip`,
    });
    expect(stageMeta.datasets['fec-weball@2026']).toBeUndefined();
    expect(stageMeta.datasets['fec-lobbyist']).toBeDefined();
    const runReport = await report(run.ctx);
    expect(runReport.rows).toMatchObject({
      'fec-cm@2026': 32,
      'fec-pas2@2026': 50,
      'fec-oth@2026': 44 - 35,
      'fec-lobbyist': 10,
      // The operating expenditures file's reports: two campaign committees' 3 and 8 reports.
      'fec-oppexp@2026': 11,
    });
    expect(runReport.dup_sub_id).toEqual({ '2026': 35 });
    // The candidate's own contributions and loans travel with the candidate summary rows (D-943).
    const summaries = [];
    for await (const row of readStageRows(
      run.ctx,
      MONEY_BULK_STAGE,
      MONEY_BULK_SCOPE,
      'fec_candidate_summary_2026',
      CandidateSummaryRowSchema,
    )) {
      summaries.push(row);
    }
    expect(summaries.find((row) => row.candidateId === 'H6NJ05221')).toMatchObject({
      candidateContributionsCents: 10_100,
      candidateLoansCents: 5_632_266,
    });
    expect(runReport.memo_dropped).toEqual({ 'fec-oth@2026': 3, 'fec-oppexp@2026': 23 });
    expect(runReport.stale).toBe(false);
    expect(result.checks).toContainEqual({ name: 'dup_sub_id:2026', passed: true, detail: '35' });
    const cache = await statusCache(bucket);
    expect(cache?.datasets['fec-weball@2026']).toMatchObject({ edition: '20261129T080000Z' });
    expect(
      await bucket.head(bucketKeys.dataset('fec-cm', '20261129T080000Z', 'cm26.zip')),
    ).not.toBeNull();
    expect(
      await bucket.head(bucketKeys.dataset('fec-cm', '20261129T080000Z', '_edition.json')),
    ).not.toBeNull();
  });

  it('an outage downloads nothing, keeps the last outputs and exits 1 with stale true and the last good date', async () => {
    const { bucket } = await getTestBucket('data');
    const fec = await standardFec();
    await runMoneyBulk((await context(bucket, fec, 'run-1')).ctx, ALL_2026);
    const before = await meta(bucket);
    fec.status = await fixtureText('zz-statuspage-open.rss');
    const run = await context(bucket, fec, 'run-2', '2026-12-11T12:00:00.000Z');
    const result = await runMoneyBulk(run.ctx, ALL_2026);
    expect(moneyBulkExitCode(result)).toBe(1);
    // The summary answered 404, so the feed was read.
    expect(run.pages()).toEqual([FEC_STATUS_SUMMARY_URL, FEC_STATUS_FEED_URL]);
    expect(await meta(bucket)).toEqual(before);
    const outage = result.checks.find((check) => check.name === 'fec_outage');
    expect(outage?.passed).toBe(false);
    expect(JSON.parse(outage?.detail ?? '{}')).toEqual({
      components: ['Data refresh delayed'],
      stale: true,
      last_good: '2026-12-04',
    });
    const failed = await bucket.getJson(
      bucketKeys.stageFailed(MONEY_BULK_STAGE, MONEY_BULK_SCOPE, 'run-2'),
      StageFailedSchema,
    );
    expect(failed?.checks.map((check) => check.name)).toEqual(['fec_outage']);
    expect(run.events()).toContainEqual(
      expect.objectContaining({ event: 'money.fec_outage', level: 'warn' }),
    );
  });

  it('an outage the status summary names stops the run without reading the feed (D-982)', async () => {
    const { bucket } = await getTestBucket('data');
    const fec = await standardFec();
    fec.summary = await fixtureText('zz-statuspage-summary-open.json');
    const run = await context(bucket, fec, 'run-1');
    const result = await runMoneyBulk(run.ctx, ALL_2026);
    expect(moneyBulkExitCode(result)).toBe(1);
    expect(run.pages()).toEqual([FEC_STATUS_SUMMARY_URL]);
    const outage = result.checks.find((check) => check.name === 'fec_outage');
    expect(JSON.parse(outage?.detail ?? '{}')).toMatchObject({
      components: ['Campaign finance data: Data refresh', 'Filing search slow'],
    });
  });

  it('a status feed that cannot be read is logged as unknown and the run proceeds', async () => {
    const { bucket } = await getTestBucket('data');
    const fec = await standardFec();
    fec.status = '<html>not the feed</html>';
    const run = await context(bucket, fec, 'run-1');
    const result = await runMoneyBulk(run.ctx, { datasets: ['fec-cm'], cycle: 2026 });
    expect(moneyBulkExitCode(result)).toBe(0);
    expect(run.events()).toContainEqual(expect.objectContaining({ event: 'fec.status_unknown' }));
    expect((await meta(bucket)).files.map((file) => file.name)).toContain('fec_cm_2026');
  });

  it('a 304 skips the dataset and lists its previous parse in _meta.json with the same SHA-256', async () => {
    const { bucket } = await getTestBucket('data');
    const fec = await standardFec();
    await runMoneyBulk((await context(bucket, fec, 'run-1')).ctx, ALL_2026);
    const first = await meta(bucket);
    const run = await context(bucket, fec, 'run-2', '2026-12-11T12:00:00.000Z');
    const result = await runMoneyBulk(run.ctx, ALL_2026);
    expect(moneyBulkExitCode(result)).toBe(0);
    const second = await meta(bucket);
    expect(second.run_id).toBe('run-2');
    for (const file of first.files.filter((entry) => entry.name !== RUN_REPORT_FILE)) {
      expect(shaOf(second, file.name)).toBe(file.sha256);
    }
    expect(second.datasets['fec-cm@2026']).toEqual(first.datasets['fec-cm@2026']);
    expect((await report(run.ctx)).not_modified).toContain('fec-cm@2026');
    expect(run.downloads.every((req) => req.conditional?.etag === '"v1"')).toBe(true);
  });

  it('a changed file is parsed and its edition recorded in status-cache.json', async () => {
    const { bucket } = await getTestBucket('data');
    const fec = await standardFec();
    await runMoneyBulk((await context(bucket, fec, 'run-1')).ctx, ALL_2026);
    const lines = (await fixtureText('cm26.txt')).split('\n').filter((line) => line !== '');
    fec.set(
      `${BULK}/2026/cm26.zip`,
      zipOf('cm.txt', `${lines.slice(1).join('\n')}\n`),
      'Wed, 02 Dec 2026 10:00:00 GMT',
    );
    const run = await context(bucket, fec, 'run-2', '2026-12-11T12:00:00.000Z');
    await runMoneyBulk(run.ctx, ALL_2026);
    const cache = await statusCache(bucket);
    expect(cache?.datasets['fec-cm@2026']).toMatchObject({
      edition: '20261202T100000Z',
      etag: '"v2"',
      downloaded_on: '2026-12-11',
      rows: 31,
    });
    expect(cache?.datasets['fec-cn@2026']).toMatchObject({ edition: '20261129T080000Z', rows: 26 });
    expect((await meta(bucket)).datasets['fec-cm@2026']?.edition).toBe('20261202T100000Z');
  });

  it('a field-count failure keeps that dataset previous parse and the command exits 0', async () => {
    const { bucket } = await getTestBucket('data');
    const fec = await standardFec();
    await runMoneyBulk((await context(bucket, fec, 'run-1')).ctx, ALL_2026);
    const first = await meta(bucket);
    const [head = '', ...rest] = (await fixtureText('cn26.txt')).split('\n');
    fec.set(
      `${BULK}/2026/cn26.zip`,
      zipOf('cn.txt', [head.split('|').slice(0, -1).join('|'), ...rest].join('\n')),
      'Wed, 02 Dec 2026 10:00:00 GMT',
    );
    const run = await context(bucket, fec, 'run-2', '2026-12-11T12:00:00.000Z');
    const result = await runMoneyBulk(run.ctx, ALL_2026);
    expect(moneyBulkExitCode(result)).toBe(0);
    expect(result.checks).toContainEqual({
      name: 'fields:fec-cn:2026',
      passed: false,
      detail: 'field_count',
    });
    const second = await meta(bucket);
    expect(second.run_id).toBe('run-2');
    expect(shaOf(second, 'fec_cn_2026')).toBe(shaOf(first, 'fec_cn_2026'));
    expect((await statusCache(bucket))?.datasets['fec-cn@2026']?.edition).toBe('20261129T080000Z');
    expect((await report(run.ctx)).failures).toContainEqual({
      dataset: 'fec-cn',
      cycle: 2026,
      reason: 'field_count',
    });
  });

  it('every bulk download asks for up to 1,000,000,000 bytes, so a 219 MB oth zip is not too_large', async () => {
    const { bucket } = await getTestBucket('data');
    const run = await context(bucket, await standardFec(), 'run-1');
    await runMoneyBulk(run.ctx, ALL_2026);
    expect(run.downloads).toHaveLength(16);
    expect(run.downloads.map((req) => req.maxBytes)).toEqual(Array(16).fill(BULK_MAX_BYTES));
    expect(BULK_MAX_BYTES).toBeGreaterThan(210_000_000);
    expect(run.downloads.every((req) => req.class === 'dataset')).toBe(true);
    expect(run.downloads.some((req) => /api_key|FEC_API_KEY/i.test(req.url))).toBe(false);
  });

  it('a 6% fall of a closed cycle rows is bulk_shrink and keeps the previous parse', async () => {
    const { bucket } = await getTestBucket('data');
    const fec = await standardFec();
    const lines = (await fixtureText('cm26.txt')).split('\n').filter((line) => line !== '');
    fec.set(`${BULK}/2024/cm24.zip`, zipOf('cm.txt', `${lines.join('\n')}\n`));
    const only2024: MoneyBulkOptions = { datasets: ['fec-cm'], cycle: 2024 };
    await runMoneyBulk((await context(bucket, fec, 'run-1')).ctx, only2024);
    const first = await meta(bucket);
    // 32 rows to 30: 6.25% in the closed 2023-24 period.
    fec.set(
      `${BULK}/2024/cm24.zip`,
      zipOf('cm.txt', `${lines.slice(2).join('\n')}\n`),
      'Wed, 02 Dec 2026 10:00:00 GMT',
    );
    const run = await context(bucket, fec, 'run-2', '2026-12-11T12:00:00.000Z');
    const result = await runMoneyBulk(run.ctx, only2024);
    expect(moneyBulkExitCode(result)).toBe(0);
    expect(result.checks).toContainEqual({
      name: 'bulk_shrink:fec-cm:2024',
      passed: false,
      detail: '30 rows after 32',
    });
    const second = await meta(bucket);
    expect(shaOf(second, 'fec_cm_2024')).toBe(shaOf(first, 'fec_cm_2024'));
    expect((await statusCache(bucket))?.datasets['fec-cm@2024']).toMatchObject({ rows: 32 });
  });

  it('the RSS log appends new F3X, F3, F3L and F1 items once and keeps earlier ones; an F99 item is not logged', async () => {
    const { bucket } = await getTestBucket('data');
    const fec = await standardFec();
    const first = await context(bucket, fec, 'run-1');
    await runMoneyBulk(first.ctx, { datasets: ['fec-lobbyist'], cycle: null });
    const logKey = bucketKeys.fundingStateKey('filings.ndjson.gz');
    async function log() {
      const found = await bucket.getStream(logKey);
      if (found === null) throw new Error('no filings log');
      const out = [];
      for await (const entry of readNdjsonGz(found.body, FilingLogEntrySchema)) out.push(entry);
      return out;
    }
    const entries = await log();
    expect(entries.map((entry) => [entry.fileNumber, entry.form])).toEqual([
      [9_000_001, 'F3XN'],
      [9_000_002, 'F3LN'],
      [9_000_003, 'F1N'],
      [9_000_005, 'F3N'],
    ]);
    expect(entries[0]).toEqual({
      committeeId: 'C99999001',
      fileNumber: 9_000_001,
      form: 'F3XN',
      reportType: 'POST-GENERAL',
      coverageFrom: '2026-10-01',
      coverageThrough: '2026-11-23',
      filedOn: '2026-12-03',
      seenAt: '2026-12-04T12:00:00.000Z',
    });
    expect((await report(first.ctx)).rss_appended).toBe(4);
    const second = await context(bucket, fec, 'run-2', '2026-12-05T12:00:00.000Z');
    await runMoneyBulk(second.ctx, { datasets: ['fec-lobbyist'], cycle: null });
    expect(await log()).toEqual(entries);
    expect((await report(second.ctx)).rss_appended).toBe(0);
    expect((await statusCache(bucket))?.rss_read_at).toBe('2026-12-05T12:00:00.000Z');
  });

  it('rss_gap is recorded when the feed oldest item is newer than the last read', async () => {
    const { bucket } = await getTestBucket('data');
    await bucket.putJson(
      bucketKeys.fundingStateKey('status-cache.json'),
      { version: 1, fec_status: null, rss_read_at: '2026-11-20T00:00:00.000Z', datasets: {} },
      StatusCacheSchema,
    );
    const run = await context(bucket, await standardFec(), 'run-1');
    await runMoneyBulk(run.ctx, { datasets: ['fec-lobbyist'], cycle: null });
    // The feed's oldest item: Sun, 29 Nov 2026 09:30:00 GMT.
    expect((await report(run.ctx)).rss_gap).toEqual({
      from: '2026-11-20T00:00:00.000Z',
      to: '2026-11-29T09:30:00.000Z',
    });
  });

  it('the run report and every output file hold no marker string from the marker fixture', async () => {
    const { bucket } = await getTestBucket('data');
    const fec = await standardFec();
    fec.set(`${BULK}/2026/oth26.zip`, zipOf('itoth.txt', await fixtureText('zz-oth-marker.txt')));
    const run = await context(bucket, fec, 'run-1');
    await runMoneyBulk(run.ctx, ALL_2026);
    expect((await report(run.ctx)).rows['fec-oth@2026']).toBe(4);
    const outputs: string[] = [];
    for await (const info of bucket.list(
      bucketKeys.stageOutPrefix(MONEY_BULK_STAGE, MONEY_BULK_SCOPE),
    )) {
      const bytes = await bucket.getBytes(info.key);
      if (bytes === null) continue;
      outputs.push(
        info.key.endsWith('.gz') ? await gunzipText(bytes) : Buffer.from(bytes).toString('utf8'),
      );
    }
    for (const key of [
      bucketKeys.fundingStateKey('status-cache.json'),
      bucketKeys.fundingStateKey('filings.ndjson.gz'),
    ]) {
      const bytes = await bucket.getBytes(key);
      if (bytes !== null) {
        outputs.push(
          key.endsWith('.gz') ? await gunzipText(bytes) : Buffer.from(bytes).toString('utf8'),
        );
      }
    }
    expect(outputs.length).toBeGreaterThan(14);
    for (const text of outputs) {
      expect(text).not.toContain('FIXTUREMARKER');
      expect(text).not.toContain('Fixture Person');
    }
    const logged = JSON.stringify(run.events());
    expect(logged).not.toContain('FIXTUREMARKER');
  });

  describe('fec-lobbyist-bundle', () => {
    const URL_BUNDLE = `${BULK}/data.fec.gov/lobbyist_bundle.csv`;
    /** The columns the made-up file is read with. */
    const TEST_COLUMNS: LobbyistBundleColumns = {
      committeeId: 'Committee_Id',
      reportType: 'Report_Type',
      coverageFrom: 'Coverage_Start_Date',
      coverageThrough: 'Coverage_End_Date',
      periodAmount: 'Quarterly_Contribution',
      semiAnnualAmount: 'Semi_Annual_Contribution',
      link: 'Link_Image',
      dateFormat: 'DD-MON-YY',
    };
    const ONLY_BUNDLE: MoneyBulkOptions = {
      datasets: ['fec-lobbyist-bundle'],
      cycle: null,
      lobbyistBundleColumns: TEST_COLUMNS,
    };

    it('fec-lobbyist-bundle is fetched once with a conditional request, parsed to fec-lobbyist-bundle.ndjson.gz and listed in the datasets block; a 304 keeps its previous parse', async () => {
      const { bucket } = await getTestBucket('data');
      const fec = await standardFec();
      const first = await context(bucket, fec, 'run-1');
      const result = await runMoneyBulk(first.ctx, ONLY_BUNDLE);
      expect(moneyBulkExitCode(result)).toBe(0);
      expect(first.downloads.map((req) => req.url)).toEqual([URL_BUNDLE]);
      const before = await meta(bucket);
      expect(before.files.map((file) => file.name).sort()).toEqual(
        ['fec_lobbyist_bundle', RUN_REPORT_FILE].sort(),
      );
      expect(before.datasets['fec-lobbyist-bundle']).toEqual({
        edition: '20261129T080000Z',
        downloaded_on: '2026-12-04',
        source_url: URL_BUNDLE,
      });
      const rows = [];
      for await (const row of readStageRows(
        first.ctx,
        MONEY_BULK_STAGE,
        MONEY_BULK_SCOPE,
        'fec_lobbyist_bundle',
        LobbyistBundleRowSchema,
      )) {
        rows.push(row);
      }
      expect(rows.map((row) => [row.committeeId, row.fileNumber, row.periodCents])).toEqual([
        ['C99999101', 1_000_009, 2_000_000],
        ['C99999101', null, 17_000_050],
        ['C99999102', 1_000_013, 4_500_000],
      ]);
      expect(
        await bucket.head(
          bucketKeys.dataset('fec-lobbyist-bundle', '20261129T080000Z', 'lobbyist_bundle.csv'),
        ),
      ).not.toBeNull();
      const firstReport = await report(first.ctx);
      expect(firstReport.rows['fec-lobbyist-bundle']).toBe(3);
      expect(firstReport.datasets_skipped).toEqual({});
      expect(result.checks).toContainEqual({
        name: 'bulk_shrink:fec-lobbyist-bundle:all',
        passed: true,
        detail: '3 rows after 0',
      });

      const second = await context(bucket, fec, 'run-2', '2026-12-11T12:00:00.000Z');
      await runMoneyBulk(second.ctx, ONLY_BUNDLE);
      expect(second.downloads).toHaveLength(1);
      expect(second.downloads[0]?.conditional?.etag).toBe('"v1"');
      const after = await meta(bucket);
      expect(shaOf(after, 'fec_lobbyist_bundle')).toBe(shaOf(before, 'fec_lobbyist_bundle'));
      expect((await report(second.ctx)).not_modified).toContain('fec-lobbyist-bundle');
      expect(after.datasets['fec-lobbyist-bundle']).toEqual(before.datasets['fec-lobbyist-bundle']);
    });

    it('with lobbyistBundleColumns null no request is made for fec-lobbyist-bundle, no parse is written and datasets_skipped names it columns_unrecorded', async () => {
      const { bucket } = await getTestBucket('data');
      const fec = await standardFec();
      const run = await context(bucket, fec, 'run-1');
      const result = await runMoneyBulk(run.ctx, {
        datasets: ['fec-lobbyist', 'fec-lobbyist-bundle'],
        cycle: null,
        lobbyistBundleColumns: null,
      });
      expect(moneyBulkExitCode(result)).toBe(0);
      expect(run.pages().some((url) => url.includes('lobbyist_bundle'))).toBe(false);
      expect(run.downloads.map((req) => req.url)).toEqual([`${BULK}/data.fec.gov/lobbyist.csv`]);
      const stageMeta = await meta(bucket);
      expect(stageMeta.files.map((file) => file.name)).not.toContain('fec_lobbyist_bundle');
      expect(stageMeta.datasets['fec-lobbyist-bundle']).toBeUndefined();
      expect(stageMeta.datasets['fec-lobbyist']).toBeDefined();
      const runReport = await report(run.ctx);
      expect(runReport.datasets_skipped).toEqual({ 'fec-lobbyist-bundle': 'columns_unrecorded' });
      expect(runReport.failures).toEqual([]);
    });
  });
});
