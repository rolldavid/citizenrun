// The field-report pull (PIPE-promote) against the bucket of the local store that stands in for a
// deployed environment's. Every report id, slug and link here is a fixture.
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { encodeNdjsonGz } from '../lib/ndjson.ts';
import { NO_FETCHER, createRunContext } from '../lib/runner.ts';
import { RAW_ENV } from '../money/raw-testing.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { getTestBucket, resetStorage } from '../testing/setup.ts';
import { FieldReportsFromError } from './field-reports.ts';
import {
  PULLED_FIELD_REPORTS_PREFIX,
  PullSourceError,
  fetchFieldReports,
  pullFieldReports,
  pushFieldReports,
} from './field-reports-pull.ts';

const NOW = new Date('2027-06-14T12:00:00.000Z');
const dirs: string[] = [];

afterAll(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

beforeEach(async () => {
  await resetStorage();
});

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'field-reports-pull-'));
  dirs.push(dir);
  return dir;
}

async function filesUnder(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)).split(sep).join('/'))
    .sort();
}

function row(n: number, date: string): Record<string, unknown> {
  return {
    report_id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    office_slug: 'fixture-office-a',
    field: 'filing_fee_cents',
    source_url: 'https://www.example.gov/fees',
    created_at: `${date}T03:00:00.000Z`,
  };
}

const TODAY = 'field-reports/2027-06-14/export-1.ndjson.gz';
const YESTERDAY = 'field-reports/2027-06-13/export-1.ndjson.gz';
const OLDER = 'field-reports/2027-06-11/export-1.ndjson.gz';

/** The three exports; yesterday's holds a line with an extra key between its two rows. */
async function setup() {
  const { bucket } = await getTestBucket('production');
  const put = (key: string, rows: readonly Record<string, unknown>[]) =>
    bucket.putBytes(key, encodeNdjsonGz(rows), 'application/gzip');
  await put(TODAY, [row(1, '2027-06-14')]);
  await put(YESTERDAY, [
    row(2, '2027-06-13'),
    { ...row(3, '2027-06-13'), message: 'MARKER-MESSAGE' },
    row(4, '2027-06-13'),
  ]);
  await put(OLDER, [row(5, '2027-06-11')]);
  // Another file of the bucket is never read.
  await bucket.putBytes('field-reports/2027-06-14/notes.txt', Buffer.from('x'), 'text/plain');
  return bucket;
}

async function pull(bucket: DataBucket, out: string, dryRun = false) {
  const { log, lines } = captureLogger();
  const ctx = createRunContext({ env: RAW_ENV, now: NOW, bucket, fetcher: NO_FETCHER, log });
  const result = await pullFieldReports(ctx, { sinceDays: 2, out, dryRun });
  return { result, lines };
}

async function linesOf(path: string): Promise<unknown[]> {
  return gunzipSync(await readFile(path))
    .toString('utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as unknown);
}

describe('field-reports pull', () => {
  it('pulls today and yesterday only', async () => {
    const bucket = await setup();
    const out = await tempDir();
    const { result, lines } = await pull(bucket, out);
    expect(await filesUnder(out)).toEqual([YESTERDAY, TODAY, 'pull.json']);
    expect(await linesOf(join(out, TODAY))).toEqual([row(1, '2027-06-14')]);
    expect(result).toEqual({ exports: 2, rows: 3, invalidRows: 1, since: '2027-06-13' });
    const done = lines.find((line) => line.parsed['event'] === 'field_reports.pull.done');
    expect(done?.parsed).toMatchObject(result);
    // Counts only: never a row, a link or a slug.
    for (const line of lines) {
      expect(line.raw).not.toMatch(/https?:|example\.gov|fixture-office-a|00000000-0000|MARKER/);
    }
    // The exports stay in the bucket for the worker's own retention.
    for (const key of [TODAY, YESTERDAY, OLDER]) expect(await bucket.head(key)).not.toBeNull();
  });

  it('drops invalid rows and counts them', async () => {
    const bucket = await setup();
    const out = await tempDir();
    const { result } = await pull(bucket, out);
    expect(result.invalidRows).toBe(1);
    expect(await linesOf(join(out, YESTERDAY))).toEqual([
      row(2, '2027-06-13'),
      row(4, '2027-06-13'),
    ]);
    for (const file of await filesUnder(out)) {
      const bytes = await readFile(join(out, file));
      const text = (file.endsWith('.gz') ? gunzipSync(bytes) : bytes).toString('utf8');
      expect(text, file).not.toContain('message');
      expect(text, file).not.toContain('MARKER-MESSAGE');
    }
  });

  it('pull.json is written even when nothing was pulled', async () => {
    const { bucket } = await getTestBucket('production');
    const out = join(await tempDir(), 'not-made-yet');
    await pull(bucket, out);
    expect(await filesUnder(out)).toEqual(['pull.json']);
    expect(JSON.parse(await readFile(join(out, 'pull.json'), 'utf8'))).toEqual({
      format: 'citizenrun-field-reports-pull',
      since: '2027-06-13',
      exports: 0,
      rows: 0,
      invalidRows: 0,
    });
  });

  it("refuses the pipeline's home", async () => {
    const bucket = await setup();
    await bucket.putBytes(bucketKeys.hosts(), Buffer.from('{}'), 'application/json');
    const out = await tempDir();
    await expect(pull(bucket, out)).rejects.toBeInstanceOf(PullSourceError);
    expect(await filesUnder(out)).toEqual([]);
  });

  it('writes nothing on a dry run', async () => {
    const bucket = await setup();
    const out = await tempDir();
    const { result } = await pull(bucket, out, true);
    expect(result).toEqual({ exports: 2, rows: 3, invalidRows: 1, since: '2027-06-13' });
    expect(await filesUnder(out)).toEqual([]);
  });
});

describe('field-reports push and fetch', () => {
  it('round-trips pulled exports through the home bucket and prunes stale files', async () => {
    const prod = await setup();
    const { bucket: home } = await getTestBucket('data');
    const pulled = await tempDir();
    await pull(prod, pulled);

    // Pre-seed a stale export under the pulled-exports prefix to verify pruning.
    const staleKey = `${PULLED_FIELD_REPORTS_PREFIX}2027-06-01/old.ndjson.gz`;
    await home.putBytes(staleKey, encodeNdjsonGz([row(9, '2027-06-01')]), 'application/gzip');

    const { log, lines } = captureLogger();
    const homeCtx = createRunContext({
      env: RAW_ENV,
      now: NOW,
      bucket: home,
      fetcher: NO_FETCHER,
      log,
    });
    const pushed = await pushFieldReports(homeCtx, { from: pulled, dryRun: false });
    expect(pushed).toEqual({ exports: 2, rows: 3, invalidRows: 0, deleted: 1 });
    expect(await home.head(staleKey)).toBeNull();
    expect(await home.head(`${PULLED_FIELD_REPORTS_PREFIX}pull.json`)).not.toBeNull();

    const fetchedDir = await tempDir();
    const fetched = await fetchFieldReports(homeCtx, { out: fetchedDir, dryRun: false });
    expect(fetched).toEqual({ present: true, exports: 2 });
    expect(await filesUnder(fetchedDir)).toEqual([YESTERDAY, TODAY, 'pull.json']);
    expect(await linesOf(join(fetchedDir, TODAY))).toEqual([row(1, '2027-06-14')]);
    expect(await linesOf(join(fetchedDir, YESTERDAY))).toEqual([
      row(2, '2027-06-13'),
      row(4, '2027-06-13'),
    ]);

    for (const line of lines) {
      expect(line.raw).not.toMatch(/https?:|example\.gov|fixture-office-a|00000000-0000|MARKER/);
    }
  });

  it('fetch writes nothing and returns present=false when nothing was pushed', async () => {
    const { bucket: home } = await getTestBucket('data');
    const { log } = captureLogger();
    const homeCtx = createRunContext({
      env: RAW_ENV,
      now: NOW,
      bucket: home,
      fetcher: NO_FETCHER,
      log,
    });
    const out = join(await tempDir(), 'absent');
    const fetched = await fetchFieldReports(homeCtx, { out, dryRun: false });
    expect(fetched).toEqual({ present: false, exports: 0 });
    await expect(readdir(out)).rejects.toThrow();
  });

  it('push rejects a folder without a valid pull.json', async () => {
    const { bucket: home } = await getTestBucket('data');
    const { log } = captureLogger();
    const homeCtx = createRunContext({
      env: RAW_ENV,
      now: NOW,
      bucket: home,
      fetcher: NO_FETCHER,
      log,
    });
    const empty = await tempDir();
    await expect(pushFieldReports(homeCtx, { from: empty, dryRun: false })).rejects.toBeInstanceOf(
      FieldReportsFromError,
    );
  });
});
