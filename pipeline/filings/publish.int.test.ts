import { BundleManifestSchema, LoaderInfoSchema } from '@citizenrun/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { housekeeping } from '../lib/housekeeping.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { fakeAdapter, filingsRunContext, fixtureParsedFiling } from '../testing/filings.ts';
import { getTestBucket, resetStorage } from '../testing/setup.ts';
import { FilingsReportSchema, filingsReportKey, publishRun } from './publish.ts';
import { mergeRunRecord, runFilings, runStateKey } from './run.ts';
import type { FilingsRunOptions } from './run.ts';
import { readAttempts, readPublished, writeAttempts } from './state-files.ts';
import type { FilingAdapter, ParseResult } from './types.ts';

const NOW = '2026-05-04T09:29:00.000Z';
const R3 = { writerRevision: 3 } as const;
const NO_PAGES = { ...R3, watched: () => Promise.resolve([]) };
const DAY_MS = 24 * 60 * 60 * 1000;

beforeEach(async () => {
  await resetStorage();
});

async function bucketWithLoader(revision: number | null): Promise<DataBucket> {
  const { bucket } = await getTestBucket('data');
  if (revision !== null) {
    await writeLoader(bucket, revision);
  }
  return bucket;
}

async function writeLoader(bucket: DataBucket, revision: number): Promise<void> {
  await bucket.putJson(
    bucketKeys.loaderInfo(),
    { schema_version: 1, schema_revision: revision, updated_at: '2027-05-01T00:00:00.000Z' },
    LoaderInfoSchema,
  );
}

function parseNames(raw: Uint8Array): ParseResult {
  const names = Buffer.from(raw)
    .toString('utf8')
    .split('\n')
    .filter((line) => line !== '');
  return {
    rows: names.map((name) => fixtureParsedFiling({ name })),
    errors: 0,
    partyLabels: [],
    statusLabels: [],
  };
}

/** A fixture adapter of `state` whose fetches return `bodies` in turn, then not modified. */
function listAdapter(id: string, state: string, bodies: readonly string[]): FilingAdapter {
  const base = fakeAdapter({
    id,
    state: 'ZZ',
    class: 'single_file',
    conditional: true,
    bodies: bodies.map((text) => Buffer.from(text)),
    rows: parseNames,
  });
  return { ...base, state };
}

/** One state job of a run: its forced source, `--no-publish`. */
async function stateJob(
  bucket: DataBucket,
  runId: string,
  adapter: FilingAdapter,
  now = NOW,
): Promise<void> {
  const opts: FilingsRunOptions = {
    sources: [adapter.id],
    states: [adapter.state],
    fromArchive: false,
    dryRun: false,
    adapters: [adapter],
    publish: false,
    ...R3,
  };
  const result = await runFilings(filingsRunContext({ bucket, now, runId }), opts);
  expect(result.publication).toEqual({ status: 'none' });
}

async function bundleManifests(bucket: DataBucket): Promise<string[]> {
  const out: string[] = [];
  for await (const info of bucket.list('bundles/')) {
    if (info.key.endsWith('/manifest.json')) out.push(info.key);
  }
  return out.sort();
}

describe('filings publish --run', () => {
  it('two states changed in one run give one bundle with both, and the report counts new keys', async () => {
    const bucket = await bucketWithLoader(3);
    await stateJob(bucket, 'run-one', listAdapter('zz-alpha', 'ZZ', ['Alpha One\nAlpha Two']));
    await stateJob(bucket, 'run-one', listAdapter('zy-beta', 'ZY', ['Beta One']));
    // The archiver's hourly run of ZY found a changed list with no adapter.
    await mergeRunRecord(bucket, 'run-one', 'ZY', { listChanged: ['zy-list-fixture'] });
    expect(await bundleManifests(bucket)).toEqual([]);

    const ctx = filingsRunContext({ bucket, now: '2026-05-04T09:41:00.000Z', runId: 'publisher' });
    const result = await publishRun(ctx, 'run-one', NO_PAGES);
    expect(result.exitCode).toBe(0);
    expect(result.publication).toEqual({
      status: 'published',
      version: '20260504T094100Z-filings',
    });
    expect(await bundleManifests(bucket)).toEqual([
      'bundles/20260504T094100Z-filings/manifest.json',
    ]);
    const manifest = await bucket.getJson(
      'bundles/20260504T094100Z-filings/manifest.json',
      BundleManifestSchema,
    );
    expect(
      manifest?.filing_sources.map((entry) => [entry.source, entry.state, entry.rows]),
    ).toEqual([
      ['zy-beta', 'ZY', 1],
      ['zz-alpha', 'ZZ', 2],
    ]);
    expect(Object.keys(await readPublished(bucket)).sort()).toEqual(['zy-beta', 'zz-alpha']);

    const report = await bucket.getJson(
      filingsReportKey('2026-05-04', 'run-one'),
      FilingsReportSchema,
    );
    expect(report).toEqual(result.report);
    expect(report?.new_keys).toEqual({ 'zy-beta': 1, 'zz-alpha': 2 });
    expect(report?.registration_list_changed).toEqual([{ state: 'ZY', source: 'zy-list-fixture' }]);
    expect(report?.registration_page_changed).toEqual([]);
    expect(report?.national).toBeNull();
    expect(report?.sources.map((entry) => [entry.source, entry.published])).toEqual([
      ['zy-beta', true],
      ['zz-alpha', true],
    ]);
    // The change is the fetch that found the new body; the latency runs to the publication.
    const publishedAt = (await readPublished(bucket))['zz-alpha']?.published_at ?? '';
    for (const entry of report?.sources ?? []) {
      expect(entry.changed_at).toBe(NOW);
      expect(entry.latency_seconds).toBe(
        Math.round((Date.parse(publishedAt) - Date.parse(NOW)) / 1000),
      );
      expect(entry.latency_seconds).toBeGreaterThan(0);
    }
  });

  it('an unchanged run publishes nothing and still writes its report', async () => {
    const bucket = await bucketWithLoader(3);
    await stateJob(bucket, 'run-one', listAdapter('zz-alpha', 'ZZ', ['Alpha One']));
    await publishRun(filingsRunContext({ bucket, now: NOW }), 'run-one', NO_PAGES);
    const before = await bundleManifests(bucket);
    expect(before).toHaveLength(1);

    const later = '2026-05-04T10:29:00.000Z';
    await stateJob(bucket, 'run-two', listAdapter('zz-alpha', 'ZZ', ['Alpha One']), later);
    const result = await publishRun(filingsRunContext({ bucket, now: later }), 'run-two', NO_PAGES);
    expect(result.publication).toEqual({ status: 'none' });
    expect(result.exitCode).toBe(0);
    expect(await bundleManifests(bucket)).toEqual(before);
    expect(result.report.new_keys).toEqual({ 'zz-alpha': 0 });
    expect(result.report.sources[0]).toMatchObject({ published: false, latency_seconds: null });
    expect(
      await bucket.getJson(filingsReportKey('2026-05-04', 'run-two'), FilingsReportSchema),
    ).toMatchObject({ publication: { status: 'none' } });
  });

  it('a refused publication is published by a later run although the list was not modified', async () => {
    const bucket = await bucketWithLoader(null);
    const alpha = listAdapter('zz-alpha', 'ZZ', ['Alpha One']);
    await stateJob(bucket, 'run-one', alpha);
    const refused = await publishRun(filingsRunContext({ bucket, now: NOW }), 'run-one', NO_PAGES);
    expect(refused.publication).toEqual({ status: 'refused', reason: 'loader_missing' });
    expect(refused.exitCode).toBe(1);
    expect(await bundleManifests(bucket)).toEqual([]);

    await writeLoader(bucket, 3);
    const later = '2026-05-04T10:29:00.000Z';
    // The same adapter's next fetch is not modified.
    await stateJob(bucket, 'run-two', alpha, later);
    const result = await publishRun(filingsRunContext({ bucket, now: later }), 'run-two', NO_PAGES);
    expect(result.report.sources[0]).toMatchObject({ outcome: 'not_modified', published: true });
    expect(result.publication).toMatchObject({ status: 'published' });
  });

  it('a dry run writes nothing', async () => {
    const bucket = await bucketWithLoader(3);
    await stateJob(bucket, 'run-one', listAdapter('zz-alpha', 'ZZ', ['Alpha One']));
    const dry: DataBucket = {
      ...bucket,
      dryRun: true,
      putBytes: () => Promise.reject(new Error('no write')),
      putJson: () => Promise.reject(new Error('no write')),
    };
    const result = await publishRun(
      filingsRunContext({ bucket: dry, now: NOW }),
      'run-one',
      NO_PAGES,
    );
    expect(result.publication).toEqual({ status: 'none' });
    expect(await bundleManifests(bucket)).toEqual([]);
  });

  it('puts back an attempt a concurrent job of the run lost', async () => {
    const bucket = await bucketWithLoader(3);
    await stateJob(bucket, 'run-one', listAdapter('zz-alpha', 'ZZ', ['Alpha One']));
    await stateJob(bucket, 'run-one', listAdapter('zy-beta', 'ZY', ['Beta One']));
    // Another job's write of the run dropped zz-alpha's entry.
    const attempts = { ...(await readAttempts(bucket)) };
    delete attempts['zz-alpha'];
    await writeAttempts(bucket, attempts);
    await publishRun(filingsRunContext({ bucket, now: NOW }), 'run-one', NO_PAGES);
    expect((await readAttempts(bucket))['zz-alpha']).toEqual({
      state: 'ZZ',
      attempted_at: NOW,
      outcome: 'full',
    });
  });
});

describe('housekeeping of the filings runs (PIPE-bucket-layout)', () => {
  it('deletes run records after 30 days and reports after 400, and nothing else of theirs', async () => {
    const { bucket } = await getTestBucket('data');
    const json = (key: string) =>
      bucket.putBytes(key, Buffer.from('{}'), 'application/json').then(() => key);
    const record = await json(runStateKey('old-run', 'NC'));
    const plan = await json('pipeline-state/filings/runs/old-run/plan.json');
    const oldReport = await json(filingsReportKey('2020-01-01', 'old-run'));
    const now = new Date(Date.now() + 31 * DAY_MS);
    const newReport = await json(filingsReportKey(now.toISOString().slice(0, 10), 'new-run'));
    const report = await housekeeping(bucket, now, captureLogger().log);
    expect(report).toMatchObject({ filingsRuns: 2, filingsReports: 1 });
    const left: string[] = [];
    for await (const info of bucket.list('')) left.push(info.key);
    expect(left).toContain(newReport);
    for (const key of [record, plan, oldReport]) expect(left).not.toContain(key);
  });
});
