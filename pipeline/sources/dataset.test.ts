import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import {
  DatasetRecordMissingError,
  DatasetUnavailableError,
  EditionFileRecordSchema,
  EditionRecordSchema,
  datasetEntry,
  directoryLinks,
  editionFileRecordKey,
  ensureDatasetFile,
  readEditionRecord,
  requireDatasetFile,
} from './dataset.ts';
import type { EditionRecord } from './dataset.ts';
import { scriptedFetcher, scriptedRun, testContext } from './dataset.fixtures.ts';
import type { Answer } from './dataset.fixtures.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';

const URL = 'https://www2.census.gov/programs-surveys/fixture/2026/fixture.zip';
const FILE_KEY = bucketKeys.dataset('fixture-set', '2026', 'fixture.zip');
const RECORD_KEY = bucketKeys.dataset('fixture-set', '2026', '_edition.json');
const OPTS = { dataset: 'fixture-set', edition: '2026', url: URL, file: 'fixture.zip' } as const;
const OLD_BYTES = Buffer.from('PK old zip bytes');

const RECORD: EditionRecord = {
  dataset: 'fixture-set',
  edition: '2026',
  downloaded_on: '2026-11-01',
  source_url: URL,
  seeded: false,
  files: [
    {
      name: 'fixture.zip',
      url: URL,
      sha256: 'c'.repeat(64),
      bytes: OLD_BYTES.byteLength,
      etag: '"abc"',
      last_modified: 'Tue, 15 Sep 2026 14:08:55 GMT',
    },
  ],
};

async function seeded(answer: (url: string) => Answer | undefined) {
  const run = scriptedRun((url) => answer(url));
  await run.bucket.putBytes(FILE_KEY, OLD_BYTES, 'application/zip');
  await run.bucket.putJson(RECORD_KEY, RECORD, EditionRecordSchema);
  return run;
}

const partKeys = (keys: readonly string[]) => keys.filter((key) => key.includes('.part-'));

describe('ensureDatasetFile', () => {
  it('an HTML answer leaves the cached file intact', async () => {
    const { bucket, ctx, fetcher } = await seeded(() => ({
      kind: 'body',
      contentType: 'text/html; charset=utf-8',
      body: '<html><form>Accept the terms</form></html>',
    }));
    const before = await bucket.getBytes(RECORD_KEY);
    await expect(ensureDatasetFile(ctx, OPTS)).resolves.toEqual({ needsSeed: true });
    expect(Buffer.from((await bucket.getBytes(FILE_KEY)) ?? [])).toEqual(OLD_BYTES);
    expect(await bucket.getBytes(RECORD_KEY)).toEqual(before);
    expect(partKeys(bucket.keys())).toEqual([]);
    // The body went to a part key, never to the file's key.
    expect(fetcher.requests[0]?.key).toBe(`${FILE_KEY}.part-${ctx.runId}`);
  });

  it('sends the record conditional values and reuses the file on not_modified', async () => {
    const { bucket, ctx, fetcher } = await seeded(() => ({ kind: 'not_modified', finalUrl: URL }));
    await expect(ensureDatasetFile(ctx, OPTS)).resolves.toEqual({ key: FILE_KEY, fromCache: true });
    expect(fetcher.requests[0]?.req.conditional).toEqual({
      etag: '"abc"',
      lastModified: 'Tue, 15 Sep 2026 14:08:55 GMT',
    });
    expect(fetcher.requests[0]?.req.class).toBe('dataset');
    expect(partKeys(bucket.keys())).toEqual([]);
    // A second call in the same run makes no request.
    await expect(ensureDatasetFile(ctx, OPTS)).resolves.toEqual({ key: FILE_KEY, fromCache: true });
    expect(fetcher.requests).toHaveLength(1);
    // The revalidation is recorded as the day the edition was confirmed (D-968).
    expect(datasetEntry(ctx, 'fixture-set', '2026')).toEqual({
      edition: '2026',
      downloaded_on: '2026-11-01',
      source_url: URL,
      confirmed_on: ctx.today,
    });
  });

  it('a revalidation writes confirmed_on to the record once a day and keeps the file entry', async () => {
    const { bucket, ctx } = await seeded(() => ({ kind: 'not_modified', finalUrl: URL }));
    await ensureDatasetFile(ctx, OPTS);
    const stored = await bucket.getJson(RECORD_KEY, EditionRecordSchema);
    expect(stored).toEqual({ ...RECORD, confirmed_on: ctx.today });
    // A second run on the same day finds it confirmed already and rewrites nothing.
    const again = scriptedRun(() => ({ kind: 'not_modified', finalUrl: URL }));
    await again.bucket.putBytes(FILE_KEY, OLD_BYTES, 'application/zip');
    await again.bucket.putJson(RECORD_KEY, stored, EditionRecordSchema);
    const before = await again.bucket.getBytes(RECORD_KEY);
    await ensureDatasetFile(again.ctx, OPTS);
    expect(await again.bucket.getBytes(RECORD_KEY)).toEqual(before);
    expect(datasetEntry(again.ctx, 'fixture-set', '2026').confirmed_on).toBe(again.ctx.today);
  });

  it('a download drops an earlier confirmed_on; a record never confirmed has none', async () => {
    const body = Buffer.from('PK changed zip bytes');
    const run = scriptedRun(() => ({ kind: 'body', contentType: 'application/zip', body }));
    await run.bucket.putBytes(FILE_KEY, OLD_BYTES, 'application/zip');
    await run.bucket.putJson(
      RECORD_KEY,
      { ...RECORD, confirmed_on: '2026-11-20' },
      EditionRecordSchema,
    );
    await expect(ensureDatasetFile(run.ctx, OPTS)).resolves.toEqual({
      key: FILE_KEY,
      fromCache: false,
    });
    const record = await readEditionRecord(run.ctx, 'fixture-set', '2026');
    expect(record?.downloaded_on).toBe(run.ctx.today);
    expect(record?.confirmed_on).toBeUndefined();
    expect(datasetEntry(run.ctx, 'fixture-set', '2026')).not.toHaveProperty('confirmed_on');
  });

  it('a failed revalidation confirms nothing', async () => {
    const { bucket, ctx } = await seeded(() => ({
      kind: 'error',
      status: 503,
      reason: 'http_status',
    }));
    const before = await bucket.getBytes(RECORD_KEY);
    await expect(requireDatasetFile(ctx, OPTS)).resolves.toBe(FILE_KEY);
    expect(await bucket.getBytes(RECORD_KEY)).toEqual(before);
    expect(datasetEntry(ctx, 'fixture-set', '2026')).not.toHaveProperty('confirmed_on');
  });

  it('a new file is moved from its part key and recorded', async () => {
    const body = Buffer.from('PK new zip bytes');
    const { bucket, ctx, fetcher } = scriptedRun(() => ({
      kind: 'body',
      contentType: 'application/zip',
      body,
      lastModified: 'Thu, 26 Nov 2026 10:00:00 GMT',
    }));
    await expect(
      ensureDatasetFile(ctx, {
        ...OPTS,
        sourceUrl: 'https://www2.census.gov/programs-surveys/fixture/',
      }),
    ).resolves.toEqual({ key: FILE_KEY, fromCache: false });
    expect(fetcher.requests[0]?.req.conditional).toBeUndefined();
    expect(Buffer.from((await bucket.getBytes(FILE_KEY)) ?? [])).toEqual(body);
    expect(partKeys(bucket.keys())).toEqual([]);
    const record = await readEditionRecord(ctx, 'fixture-set', '2026');
    expect(record).toMatchObject({
      downloaded_on: '2026-11-26',
      source_url: 'https://www2.census.gov/programs-surveys/fixture/',
      seeded: false,
      files: [{ name: 'fixture.zip', url: URL, bytes: body.byteLength, etag: null }],
    });
  });

  it('a refusal, a challenge or an error keeps the file and the record', async () => {
    const answers: Answer[] = [
      { kind: 'disallowed', reason: 'blocked_host' },
      { kind: 'challenge', status: 403 },
      { kind: 'error', status: 500, reason: 'http_status' },
    ];
    const reasons: unknown[] = [];
    for (const answer of answers) {
      const { bucket, ctx } = await seeded(() => answer);
      const before = await bucket.getBytes(RECORD_KEY);
      reasons.push(await ensureDatasetFile(ctx, OPTS));
      expect(Buffer.from((await bucket.getBytes(FILE_KEY)) ?? [])).toEqual(OLD_BYTES);
      expect(await bucket.getBytes(RECORD_KEY)).toEqual(before);
      expect(partKeys(bucket.keys())).toEqual([]);
      // requireDatasetFile falls back on the file the record lists.
      await expect(requireDatasetFile(ctx, OPTS)).resolves.toBe(FILE_KEY);
    }
    expect(reasons).toEqual([
      { failed: 'blocked_host' },
      { failed: 'challenge' },
      { failed: 'http_status', status: 500 },
    ]);
  });

  it('a content type the caller does not accept fails, and with no earlier file the dataset is unavailable', async () => {
    const { bucket, ctx } = scriptedRun(() => ({
      kind: 'body',
      contentType: 'application/pdf',
      body: '%PDF',
    }));
    const opts = { ...OPTS, expectContentType: /^application\/zip\b/ };
    await expect(ensureDatasetFile(ctx, opts)).resolves.toEqual({ failed: 'content_type' });
    expect(bucket.keys()).toEqual([]);
    await expect(requireDatasetFile(ctx, opts)).rejects.toBeInstanceOf(DatasetUnavailableError);
    expect(() => datasetEntry(ctx, 'fixture-set', '2026')).toThrow(DatasetRecordMissingError);
  });

  it('a terms gate with no earlier file is unavailable with needs_seed', async () => {
    const { ctx } = scriptedRun(() => ({
      kind: 'body',
      contentType: 'text/html',
      body: '<html></html>',
    }));
    await expect(requireDatasetFile(ctx, OPTS)).rejects.toMatchObject({
      name: 'DatasetUnavailableError',
      dataset: 'fixture-set',
      reason: 'needs_seed',
    });
  });

  it('an unconditional request sends no conditional values', async () => {
    const { ctx, fetcher } = await seeded(() => ({
      kind: 'body',
      contentType: 'application/zip',
      body: 'PK',
    }));
    await ensureDatasetFile(ctx, { ...OPTS, unconditional: true });
    expect(fetcher.requests[0]?.req.conditional).toBeUndefined();
  });

  it('20 concurrent parallel writers lose zero entries through per-file metadata records', async () => {
    const bucket = createMemoryBucket();
    const dataset = 'parallel-set';
    const edition = '2026-05-01';
    const count = 20;

    // Barrier ensures all 20 writers read the empty edition record before any downloads finish,
    // reproducing the concurrent lost-update race on _edition.json.
    let arrived = 0;
    let releaseBarrier!: () => void;
    const barrier = new Promise<void>((resolve) => {
      releaseBarrier = resolve;
    });

    const writers = Array.from({ length: count }, (_, index) => {
      const id = String(index + 1).padStart(2, '0');
      const file = `state-${id}.csv`;
      const url = `https://example.test/datasets/${file}`;
      const body = Buffer.from(`state,rows\nS${id},${String(index + 10)}\n`);
      const baseFetcher = scriptedFetcher(bucket, () => ({
        kind: 'body',
        contentType: 'text/csv',
        body,
      }));
      const gatedFetcher = {
        ...baseFetcher,
        async download(
          req: Parameters<typeof baseFetcher.download>[0],
          key: Parameters<typeof baseFetcher.download>[1],
        ) {
          arrived += 1;
          if (arrived === count) {
            releaseBarrier();
          }
          await barrier;
          return baseFetcher.download(req, key);
        },
      };
      const ctx = testContext(bucket, gatedFetcher);
      const uniqueCtx = Object.freeze({ ...ctx, runId: `parallel-run-${id}` });
      return {
        file,
        url,
        bytes: body.byteLength,
        promise: ensureDatasetFile(uniqueCtx, {
          dataset,
          edition,
          url,
          file,
          sourceUrl: 'https://example.test/datasets/',
          perFileRecord: true,
        }),
      };
    });

    const results = await Promise.all(writers.map((w) => w.promise));
    for (const result of results) {
      expect('key' in result).toBe(true);
    }

    // Even if _edition.json only kept the last writer's entry, readEditionRecord merges all 20.
    const readerCtx = testContext(
      bucket,
      scriptedFetcher(bucket, () => undefined),
    );
    const merged = await readEditionRecord(readerCtx, dataset, edition);
    expect(merged).not.toBeNull();
    expect(merged?.files).toHaveLength(count);
    expect(merged?.files.map((f) => f.name)).toEqual(writers.map((w) => w.file));
    for (const writer of writers) {
      const fileRec = await bucket.getJson(
        editionFileRecordKey(dataset, edition, writer.file),
        EditionFileRecordSchema,
      );
      expect(fileRec?.file.name).toBe(writer.file);
      expect(fileRec?.file.bytes).toBe(writer.bytes);
    }
  });

  it('merges legacy _edition.json with per-file records and supports per-file-only editions', async () => {
    const bucket = createMemoryBucket();
    const ctx = testContext(
      bucket,
      scriptedFetcher(bucket, () => undefined),
    );
    const dataset = 'merge-set';
    const edition = '2026-06-01';

    // Per-file record alone (no _edition.json) is readable.
    await bucket.putJson(
      editionFileRecordKey(dataset, edition, 'alpha.csv'),
      {
        dataset,
        edition,
        downloaded_on: '2026-06-02',
        source_url: 'https://example.test/merge/',
        seeded: false,
        file: {
          name: 'alpha.csv',
          url: 'https://example.test/merge/alpha.csv',
          sha256: 'a'.repeat(64),
          bytes: 12,
          etag: null,
          last_modified: null,
        },
      },
      EditionFileRecordSchema,
    );
    const perFileOnly = await readEditionRecord(ctx, dataset, edition);
    expect(perFileOnly?.files.map((f) => f.name)).toEqual(['alpha.csv']);
    expect(perFileOnly?.source_url).toBe('https://example.test/merge/');

    // Adding a legacy _edition.json with beta.csv merges both files and keeps per-file alpha.csv.
    await bucket.putJson(
      bucketKeys.dataset(dataset, edition, '_edition.json'),
      {
        dataset,
        edition,
        downloaded_on: '2026-06-01',
        source_url: 'https://example.test/merge/',
        seeded: false,
        files: [
          {
            name: 'alpha.csv',
            url: 'https://example.test/merge/alpha.csv',
            sha256: '0'.repeat(64),
            bytes: 1,
            etag: null,
            last_modified: null,
          },
          {
            name: 'beta.csv',
            url: 'https://example.test/merge/beta.csv',
            sha256: 'b'.repeat(64),
            bytes: 34,
            etag: null,
            last_modified: null,
          },
        ],
      },
      EditionRecordSchema,
    );
    const merged = await readEditionRecord(ctx, dataset, edition);
    expect(merged?.files.map((f) => [f.name, f.sha256])).toEqual([
      ['alpha.csv', 'a'.repeat(64)],
      ['beta.csv', 'b'.repeat(64)],
    ]);
    expect(merged?.downloaded_on).toBe('2026-06-02');
  });
});

describe('directoryLinks', () => {
  it('keeps file and folder names and drops sort links and fragments', () => {
    const html =
      '<a href="?C=N;O=D">Name</a><a href="/geo/tiger/">Parent</a><a href="tl_2026_us_state.zip">x</a>' +
      '<a href="https://www.census.gov/">site</a><a href="Alabama/">Alabama</a><a href="#top">top</a>';
    expect(directoryLinks(html)).toEqual([
      'tiger/',
      'tl_2026_us_state.zip',
      'www.census.gov/',
      'Alabama/',
    ]);
  });
});
