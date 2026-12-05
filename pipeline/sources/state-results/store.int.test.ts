import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../../env.ts';
import type { DataBucket } from '../../lib/bucket.ts';
import type { FetchRequest, FetchResult, Fetcher } from '../../lib/fetch/types.ts';
import { createRunContext } from '../../lib/runner.ts';
import type { RunContext } from '../../lib/runner.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { getTestBucket, resetStorage } from '../../testing/setup.ts';
import { ncEnrs } from './nc.ts';
import {
  ExportSidecarSchema,
  downloadExport,
  exportKey,
  listStoredExports,
  readListing,
  readTallies,
  writeListing,
} from './store.ts';
import type { StateResultsSource } from './types.ts';

const FIXTURE = new Uint8Array(
  readFileSync(
    join(import.meta.dirname, '../../__fixtures__/state-results/nc/results_pct_20251104.zip'),
  ),
);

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

/** A fetcher whose every download writes the North Carolina fixture zip, or answers `answer`. */
function fixtureFetcher(
  bucket: DataBucket,
  answer: 'zip' | Exclude<FetchResult, { kind: 'ok' }> = 'zip',
): Fetcher & { downloads: { req: FetchRequest; key: string }[] } {
  const downloads: { req: FetchRequest; key: string }[] = [];
  return {
    downloads,
    fetch: () => Promise.reject(new Error('the store fetches no page')),
    async download(req, key) {
      downloads.push({ req, key });
      if (answer !== 'zip') return answer;
      const written = await bucket.putBytes(key, FIXTURE, 'application/zip');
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
    stream: () => Promise.reject(new Error('the store streams nothing')),
  };
}

function runOf(bucket: DataBucket, fetcher: Fetcher, now: string): RunContext {
  return createRunContext({
    env: ENV,
    now: new Date(now),
    bucket,
    fetcher,
    log: captureLogger().log,
  });
}

function urlOf(date: string): string {
  const compact = date.replaceAll('-', '');
  return `https://s3.amazonaws.com/dl.ncsbe.gov/ENRS/${date.replaceAll('-', '_')}/results_pct_${compact}.zip`;
}

async function store(ctx: RunContext, date: string) {
  return downloadExport(ctx, ncEnrs, {
    date,
    url: urlOf(date),
    fileName: `results_pct_${date.replaceAll('-', '')}.zip`,
    previous: null,
  });
}

async function data(): Promise<DataBucket> {
  return (await getTestBucket('data')).bucket;
}

beforeEach(async () => {
  await resetStorage();
});

describe('the export store', () => {
  it('one dataset id per election', async () => {
    const bucket = await data();
    const fetcher = fixtureFetcher(bucket);
    const ctx = runOf(bucket, fetcher, '2026-12-04T12:00:00.000Z');
    await store(ctx, '2025-11-04');
    await store(ctx, '2025-10-07');
    expect(fetcher.downloads.map((d) => d.key)).toEqual([
      'datasets/nc-enrs-20251104/2026-12-04/results_pct_20251104.zip',
      'datasets/nc-enrs-20251007/2026-12-04/results_pct_20251007.zip',
    ]);
    expect(fetcher.downloads.every((d) => d.req.class === 'adapter' && d.req.state === 'NC')).toBe(
      true,
    );
    const sidecar = await bucket.getJson(
      'datasets/nc-enrs-20251104/2026-12-04/results_pct_20251104.zip.json',
      ExportSidecarSchema,
    );
    expect(sidecar).toMatchObject({
      url: urlOf('2025-11-04'),
      fetched_at: '2026-12-04T12:00:00.000Z',
      etag: '"fixture-etag"',
      last_modified: null,
      bytes: FIXTURE.byteLength,
    });
    // A later download of one date is a second edition of its dataset; the newest is read.
    await store(runOf(bucket, fetcher, '2026-12-05T12:00:00.000Z'), '2025-11-04');
    const stored = await listStoredExports(ctx, ncEnrs);
    expect(stored.map((s) => [s.date, s.objectKey])).toEqual([
      ['2025-10-07', 'datasets/nc-enrs-20251007/2026-12-04/results_pct_20251007.zip'],
      ['2025-11-04', 'datasets/nc-enrs-20251104/2026-12-05/results_pct_20251104.zip'],
    ]);
    expect(exportKey('nc-enrs', '2025-11-04', '2026-12-05', 'results_pct_20251104.zip')).toBe(
      'datasets/nc-enrs-20251104/2026-12-05/results_pct_20251104.zip',
    );
  });

  it('a conditional request that is not modified stores nothing', async () => {
    const bucket = await data();
    const ctx = runOf(bucket, fixtureFetcher(bucket), '2026-12-04T12:00:00.000Z');
    const first = await store(ctx, '2025-11-04');
    const fetcher = fixtureFetcher(bucket, { kind: 'not_modified', finalUrl: urlOf('2025-11-04') });
    const again = await downloadExport(runOf(bucket, fetcher, '2026-12-05T12:00:00.000Z'), ncEnrs, {
      date: '2025-11-04',
      url: urlOf('2025-11-04'),
      fileName: 'results_pct_20251104.zip',
      previous: first,
    });
    expect(again).toBeNull();
    expect(fetcher.downloads[0]?.req.conditional).toEqual({
      etag: '"fixture-etag"',
      lastModified: null,
    });
    expect((await listStoredExports(ctx, ncEnrs)).map((s) => s.objectKey)).toEqual([
      first?.objectKey,
    ]);
  });

  it('a date the host has not published is null', async () => {
    const bucket = await data();
    const ctx = runOf(
      bucket,
      fixtureFetcher(bucket, { kind: 'error', status: 404, reason: 'http_status' }),
      '2026-12-04T12:00:00.000Z',
    );
    expect(await store(ctx, '2025-11-04')).toBeNull();
    expect(await listStoredExports(ctx, ncEnrs)).toEqual([]);
  });

  it('tallies are cached by hash and version', async () => {
    const bucket = await data();
    const ctx = runOf(bucket, fixtureFetcher(bucket), '2026-12-04T12:00:00.000Z');
    const stored = await store(ctx, '2025-11-04');
    if (stored === null) throw new Error('not stored');
    let parses = 0;
    const counting = (version: number): StateResultsSource => ({
      ...ncEnrs,
      parserVersion: version,
      parse: (raw, date) => {
        parses += 1;
        return ncEnrs.parse(raw, date);
      },
    });
    const first = await readTallies(ctx, counting(1), stored);
    const second = await readTallies(ctx, counting(1), stored);
    expect(parses).toBe(1);
    expect(second).toEqual(first);
    expect(first).toHaveLength(951);
    await readTallies(ctx, counting(2), stored);
    expect(parses).toBe(2);
    expect(await bucket.head('pipeline-state/results/NC/2025-11-04.json.gz')).not.toBeNull();
  });

  it('the listing keeps its dates and when they were listed', async () => {
    const bucket = await data();
    const ctx = runOf(bucket, fixtureFetcher(bucket), '2026-12-04T12:00:00.000Z');
    expect(await readListing(ctx, 'NC')).toBeNull();
    await writeListing(ctx, 'NC', ['2025-10-07', '2025-11-04']);
    expect(await readListing(ctx, 'NC')).toEqual({
      listed_at: '2026-12-04T12:00:00.000Z',
      dates: ['2025-10-07', '2025-11-04'],
    });
  });
});
