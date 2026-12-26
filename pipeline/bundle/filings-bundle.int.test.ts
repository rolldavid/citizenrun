import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import {
  AiMonthTotalSchema,
  BFilingSchema,
  BundleManifestSchema,
  BundlePointerSchema,
  LoaderInfoSchema,
  filingsReadOf,
} from '@citizenrun/shared';
import type { BFiling } from '@citizenrun/shared';
import { CUT_LIST_READ } from '@citizenrun/shared/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { buildFilingRows } from '../filings/run.ts';
import { readPublished, rowsSha256 } from '../filings/state-files.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { filingsRunContext, fixtureParsedFiling } from '../testing/filings.ts';
import { getTestBucket, resetStorage } from '../testing/setup.ts';
import { publishFilingsBundle } from './filings-bundle.ts';
import type { FilingsBundleSource } from './filings-bundle.ts';
import { PROMOTE_FILE, PromoteArtifactSchema } from './promote-artifact.ts';

const NOW = '2027-05-04T09:29:00.000Z';
const VERSION = '20270504T092900Z-filings';
const R3 = { writerRevision: 3 } as const;

beforeEach(async () => {
  await resetStorage();
});

async function bucketWithLoader(revision: number | null): Promise<DataBucket> {
  const { bucket } = await getTestBucket('data');
  if (revision !== null) {
    await bucket.putJson(
      bucketKeys.loaderInfo(),
      { schema_version: 1, schema_revision: revision, updated_at: '2027-05-01T00:00:00.000Z' },
      LoaderInfoSchema,
    );
  }
  return bucket;
}

function rowsOf(state: 'ZZ' | 'ZY', source: string, names: readonly string[]): BFiling[] {
  // A fixture adapter of any two-letter state keys its rows as the runner does.
  return buildFilingRows(
    { id: source, state },
    {
      rows: names.map((name) => fixtureParsedFiling({ name })),
      errors: 0,
      partyLabels: [],
      statusLabels: [],
    },
  ).rows;
}

function source(
  state: 'ZZ' | 'ZY',
  id: string,
  names: readonly string[],
  fetchedAt = '2027-05-04T09:00:00.000Z',
): FilingsBundleSource {
  const proven = { complete: true, incomplete: null, unstated: [] };
  return { source: id, state, fetchedAt, proven, rows: rowsOf(state, id, names) };
}

async function keys(bucket: DataBucket, prefix: string): Promise<string[]> {
  const out: string[] = [];
  for await (const info of bucket.list(prefix)) out.push(info.key);
  return out.sort();
}

/** The keys under bundles/ other than loader.json. */
async function published(bucket: DataBucket): Promise<string[]> {
  return (await keys(bucket, 'bundles/')).filter((key) => key !== bucketKeys.loaderInfo());
}

async function fileRows(bucket: DataBucket, version: string): Promise<BFiling[]> {
  const bytes = await bucket.getBytes(`bundles/${version}/filings.ndjson.gz`);
  return gunzipSync(bytes ?? new Uint8Array())
    .toString('utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => BFilingSchema.parse(JSON.parse(line)));
}

/** A bucket that records the key of every write, in order. */
function recording(bucket: DataBucket): { bucket: DataBucket; writes: string[] } {
  const writes: string[] = [];
  return {
    writes,
    bucket: {
      ...bucket,
      putBytes(key, body, type) {
        writes.push(key);
        return bucket.putBytes(key, body, type);
      },
      putJson(key, value, schema) {
        writes.push(key);
        return bucket.putJson(key, value, schema);
      },
      putStream(key, body, type) {
        writes.push(key);
        return bucket.putStream(key, body, type);
      },
    },
  };
}

describe('publishFilingsBundle', () => {
  it('below revision 3 nothing is published', async () => {
    const bucket = await bucketWithLoader(2);
    const result = await publishFilingsBundle(
      filingsRunContext({ bucket, now: NOW }),
      [source('ZZ', 'zz-alpha', ['Alpha One'])],
      { writerRevision: 2 },
    );
    expect(result).toEqual({ status: 'refused', reason: 'revision_too_low' });
    expect(await published(bucket)).toEqual([]);
    expect(await keys(bucket, 'pipeline-state/')).toEqual([]);
  });

  it('publishes the file, then the manifest, then the pointer', async () => {
    const base = await bucketWithLoader(3);
    const { bucket, writes } = recording(base);
    const result = await publishFilingsBundle(
      filingsRunContext({ bucket, now: NOW }),
      [source('ZZ', 'zz-alpha', ['Alpha One', 'Alpha Two'])],
      R3,
    );
    expect(result).toEqual({ status: 'published', version: VERSION });
    expect(writes).toEqual([
      `bundles/${VERSION}/filings.ndjson.gz`,
      `bundles/${VERSION}/manifest.json`,
      'bundles/index/filings.json',
      bucketKeys.filingsPublished(),
    ]);
    expect(await published(base)).toEqual([
      `bundles/${VERSION}/filings.ndjson.gz`,
      `bundles/${VERSION}/manifest.json`,
      'bundles/index/filings.json',
    ]);
  });

  it('the pointer parses with BundlePointerSchema and the manifest with BundleManifestSchema', async () => {
    const bucket = await bucketWithLoader(3);
    const alpha = source('ZZ', 'zz-alpha', ['Alpha One', 'Alpha Two'], '2027-05-04T08:00:00.000Z');
    await publishFilingsBundle(filingsRunContext({ bucket, now: NOW }), [alpha], R3);
    const pointer = await bucket.getJson('bundles/index/filings.json', BundlePointerSchema);
    expect(pointer).toMatchObject({
      kind: 'filings',
      version: VERSION,
      manifest: `bundles/${VERSION}/manifest.json`,
    });
    const manifest = await bucket.getJson(`bundles/${VERSION}/manifest.json`, BundleManifestSchema);
    expect(manifest).toMatchObject({
      format: 'citizenrun-bundle',
      kind: 'filings',
      version: VERSION,
      schema_version: 1,
      schema_revision: 3,
      created_at: NOW,
      geometry_version: null,
      tiger_vintage: null,
      states: ['ZZ'],
      assets: [],
      datasets: {},
      checks: [
        { name: 'personal_data', passed: true, detail: 'rows 2' },
        { name: 'filings_read:zz-alpha:ZZ', passed: true, detail: 'complete' },
      ],
      filing_sources: [
        {
          source: 'zz-alpha',
          state: 'ZZ',
          snapshot: 'full',
          fetched_at: '2027-05-04T08:00:00.000Z',
          rows: 2,
        },
      ],
      two_source_fields: 0,
      coverage_path: null,
      attribution_path: null,
    });
    expect(manifest?.git_sha).toMatch(/^[0-9a-f]{40}$/);
    expect(manifest?.files).toEqual([
      expect.objectContaining({ name: 'filings', state: null, path: 'filings.ndjson.gz', rows: 2 }),
    ]);
    const bytes = await bucket.getBytes(`bundles/${VERSION}/filings.ndjson.gz`);
    expect(bytes?.byteLength).toBe(manifest?.files[0]?.bytes);
    // Gzip header: no file name, mtime 0 (PIPE-bundle-writer step 10).
    expect(bytes?.[3]).toBe(0);
    expect([...(bytes ?? new Uint8Array()).subarray(4, 8)]).toEqual([0, 0, 0, 0]);
    expect((await fileRows(bucket, VERSION)).map((row) => row.raw.name)).toEqual([
      'Alpha One',
      'Alpha Two',
    ]);
  });

  it('without loader.json, or with a lower revision, nothing is written under bundles/', async () => {
    const none = await bucketWithLoader(null);
    expect(
      await publishFilingsBundle(
        filingsRunContext({ bucket: none, now: NOW }),
        [source('ZZ', 'zz-alpha', ['Alpha One'])],
        R3,
      ),
    ).toEqual({ status: 'refused', reason: 'loader_missing' });
    expect(await keys(none, 'bundles/')).toEqual([]);

    await resetStorage();
    const older = await bucketWithLoader(2);
    expect(
      await publishFilingsBundle(
        filingsRunContext({ bucket: older, now: NOW }),
        [source('ZZ', 'zz-alpha', ['Alpha One'])],
        R3,
      ),
    ).toEqual({ status: 'refused', reason: 'loader_too_old' });
    expect(await published(older)).toEqual([]);
    expect(await keys(older, 'pipeline-state/')).toEqual([]);
  });

  it('a personal-data row is left out, its source is not written as full, and the others are', async () => {
    const bucket = await bucketWithLoader(3);
    const { log, lines } = captureLogger();
    const result = await publishFilingsBundle(
      filingsRunContext({ bucket, now: NOW, log }),
      [
        source('ZZ', 'zz-alpha', ['Alpha One', 'Fixture 123 Main Street']),
        source('ZY', 'zy-beta', ['Beta One']),
      ],
      R3,
    );
    expect(result.status).toBe('published');
    const written = await fileRows(bucket, VERSION);
    expect(written.map((row) => row.raw.name).sort()).toEqual(['Alpha One', 'Beta One']);
    const manifest = await bucket.getJson(
      bucketKeys.bundleFile(VERSION, 'manifest.json'),
      BundleManifestSchema,
    );
    expect(
      manifest?.filing_sources.map((entry) => [entry.source, entry.snapshot, entry.rows]),
    ).toEqual([
      ['zy-beta', 'full', 1],
      ['zz-alpha', 'none', 1],
    ]);
    expect(manifest?.checks).toContainEqual({
      name: 'rows_cut',
      passed: true,
      detail: 'filings row with personal data: 1',
    });
    expect(manifest?.checks).toContainEqual({
      name: 'filing_sources_incomplete',
      passed: true,
      detail: 'zz-alpha ZZ days=1',
    });
    const read = (id: string, state: string) => filingsReadOf(manifest?.checks ?? [], id, state);
    expect(read('zy-beta', 'ZY')).toMatchObject({ complete: true, incomplete: null });
    expect(read('zz-alpha', 'ZZ')).toMatchObject({
      complete: false,
      incomplete: { bad_rows: 1 },
    });
    expect(JSON.stringify(manifest)).not.toContain('Main Street');
    expect(lines.map((line) => line.raw).join('\n')).not.toContain('Main Street');
  });

  it('says of a list with a row left out what the loader is tested with', async () => {
    const bucket = await bucketWithLoader(3);
    const list = source('ZZ', 'zz-list', ['Alpha One', 'Alpha Two', 'Alpha Three']);
    const rows = list.rows.map((row, at) =>
      at === 0 ? { ...row, raw: { ...row.raw, election_date: '2027-02-31' } } : row,
    );
    const [read] = CUT_LIST_READ.filing_sources;
    const result = await publishFilingsBundle(
      filingsRunContext({ bucket, now: '2027-01-16T06:00:00.000Z' }),
      [{ ...list, rows, fetchedAt: read?.fetched_at ?? '' }],
      R3,
    );
    expect(result.status).toBe('published');
    const manifest = await bucket.getJson(
      bucketKeys.bundleFile('20270116T060000Z-filings', 'manifest.json'),
      BundleManifestSchema,
    );
    expect(manifest?.filing_sources).toEqual(CUT_LIST_READ.filing_sources);
    expect(manifest?.checks).toEqual(expect.arrayContaining(CUT_LIST_READ.checks));
  });

  it('a row whose election day does not exist is left out, and its source is not written as full', async () => {
    const bucket = await bucketWithLoader(3);
    const alpha = source('ZZ', 'zz-alpha', ['Alpha One', 'Alpha Two', 'Alpha Three']);
    const [first, second, third] = alpha.rows;
    if (first === undefined || second === undefined || third === undefined) expect.fail('no rows');
    const rows = [
      { ...first, raw: { ...first.raw, election_date: '2027-02-31' } },
      { ...second, raw: { ...second.raw, filed_on: '2027-02-31' } },
      third,
    ];
    const result = await publishFilingsBundle(
      filingsRunContext({ bucket, now: NOW }),
      [{ ...alpha, rows }, source('ZZ', 'zz-beta', ['Beta One'])],
      R3,
    );
    expect(result.status).toBe('published');
    const written = await fileRows(bucket, VERSION);
    expect(written.map((row) => row.raw.name).sort()).toEqual([
      'Alpha Three',
      'Alpha Two',
      'Beta One',
    ]);
    expect(written.find((row) => row.raw.name === 'Alpha Two')?.raw.filed_on).toBeNull();
    const manifest = await bucket.getJson(
      bucketKeys.bundleFile(VERSION, 'manifest.json'),
      BundleManifestSchema,
    );
    expect(manifest?.filing_sources.map((entry) => [entry.snapshot, entry.rows])).toEqual([
      ['none', 2],
      ['full', 1],
    ]);
    // The list as it was read counts as published: the next run does not publish it again.
    expect((await readPublished(bucket))['zz-alpha']?.rows_sha256).toBe(rowsSha256(rows));
  });

  it('published.json is updated after the pointer', async () => {
    const base = await bucketWithLoader(3);
    const { bucket, writes } = recording(base);
    const alpha = source('ZZ', 'zz-alpha', ['Alpha One', 'Alpha Two']);
    const beta = source('ZZ', 'zz-beta', ['Beta One']);
    await publishFilingsBundle(filingsRunContext({ bucket, now: NOW }), [alpha, beta], R3);
    expect(writes.indexOf(bucketKeys.filingsPublished())).toBe(writes.length - 1);
    expect(writes.indexOf('bundles/index/filings.json')).toBe(writes.length - 2);
    const state = await readPublished(base);
    const pointer = await base.getJson('bundles/index/filings.json', BundlePointerSchema);
    expect(state).toEqual({
      'zz-alpha': {
        state: 'ZZ',
        rows: 2,
        rows_sha256: rowsSha256(alpha.rows),
        version: VERSION,
        published_at: pointer?.published_at,
      },
      'zz-beta': {
        state: 'ZZ',
        rows: 1,
        rows_sha256: rowsSha256(beta.rows),
        version: VERSION,
        published_at: pointer?.published_at,
      },
    });
  });

  it('two sources in one bundle are sorted by source_key', async () => {
    const bucket = await bucketWithLoader(3);
    // Given out of order: ZZ's source first, the Z sorted names last.
    const zz = source('ZZ', 'zz-alpha', ['Zed Fixture', 'Able Fixture']);
    const zy = source('ZY', 'zy-alpha', ['Zed Fixture', 'Able Fixture']);
    await publishFilingsBundle(filingsRunContext({ bucket, now: NOW }), [zz, zy], R3);
    const rows = await fileRows(bucket, VERSION);
    const keysInFile = rows.map((row) => row.source_key);
    expect(keysInFile).toHaveLength(4);
    expect(keysInFile).toEqual(
      [...keysInFile].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))),
    );
    expect(keysInFile[0]?.startsWith('ZY|zy-alpha|')).toBe(true);
    // Keys in the schema's order on every line.
    expect(Object.keys(rows[0] ?? {})).toEqual([
      'source_key',
      'filing_key',
      'source',
      'state',
      'election_kind',
      'office_hint',
      'raw',
    ]);
    const manifest = await bucket.getJson(`bundles/${VERSION}/manifest.json`, BundleManifestSchema);
    expect(manifest?.states).toEqual(['ZY', 'ZZ']);
    expect(manifest?.filing_sources.map((entry) => [entry.source, entry.state])).toEqual([
      ['zy-alpha', 'ZY'],
      ['zz-alpha', 'ZZ'],
    ]);
  });

  it('a taken version moves one second', async () => {
    const bucket = await bucketWithLoader(3);
    const ctx = filingsRunContext({ bucket, now: NOW });
    const first = await publishFilingsBundle(ctx, [source('ZZ', 'zz-alpha', ['Alpha One'])], R3);
    const second = await publishFilingsBundle(ctx, [source('ZZ', 'zz-alpha', ['Alpha Two'])], R3);
    const third = await publishFilingsBundle(ctx, [source('ZZ', 'zz-alpha', ['Alpha Six'])], R3);
    expect([first, second, third]).toEqual([
      { status: 'published', version: VERSION },
      { status: 'published', version: '20270504T092901Z-filings' },
      { status: 'published', version: '20270504T092902Z-filings' },
    ]);
    const pointer = await bucket.getJson('bundles/index/filings.json', BundlePointerSchema);
    expect(pointer?.version).toBe('20270504T092902Z-filings');
    expect((await fileRows(bucket, VERSION)).map((row) => row.raw.name)).toEqual(['Alpha One']);
  });

  it('a national source gives one entry per state', async () => {
    const bucket = await bucketWithLoader(3);
    const all = buildFilingRows(
      { id: 'fec', state: 'US' },
      {
        rows: [
          fixtureParsedFiling({ name: 'Fixture North', jurisdiction_text: 'NC' }),
          fixtureParsedFiling({ name: 'Fixture West', jurisdiction_text: 'WA' }),
        ],
        errors: 0,
        partyLabels: [],
        statusLabels: [],
      },
    ).rows;
    const fetchedAt = '2027-05-03T09:29:00.000Z';
    const of = (state: string): FilingsBundleSource => ({
      source: 'fec',
      state,
      fetchedAt,
      proven: { complete: false, incomplete: null, unstated: [] },
      rows: all.filter((row) => row.state === state),
      national: true,
    });
    const result = await publishFilingsBundle(
      filingsRunContext({ bucket, now: NOW }),
      [of('WA'), of('NC')],
      R3,
    );
    expect(result).toEqual({ status: 'published', version: VERSION });
    expect(
      (await fileRows(bucket, VERSION)).map((row) => [row.state, row.raw.name]).sort(),
    ).toEqual([
      ['NC', 'Fixture North'],
      ['WA', 'Fixture West'],
    ]);
    const manifest = BundleManifestSchema.parse(
      await bucket.getJson(`bundles/${VERSION}/manifest.json`, BundleManifestSchema),
    );
    expect(manifest.states).toEqual(['NC', 'WA']);
    expect(manifest.filing_sources).toEqual([
      { source: 'fec', state: 'NC', snapshot: 'full', fetched_at: fetchedAt, rows: 1 },
      { source: 'fec', state: 'WA', snapshot: 'full', fetched_at: fetchedAt, rows: 1 },
    ]);
    // The read proves nobody absent, in any state, and no check fails for it.
    expect(manifest.checks.map((check) => check.name)).toEqual(['personal_data']);
    // published.json keeps one entry for the national source: state US, every state's rows.
    expect((await readPublished(bucket))['fec']).toEqual({
      state: 'US',
      rows: 2,
      rows_sha256: rowsSha256(all),
      version: VERSION,
      published_at: expect.any(String),
    });
  });

  it('no source publishes nothing', async () => {
    const bucket = await bucketWithLoader(3);
    expect(await publishFilingsBundle(filingsRunContext({ bucket, now: NOW }), [], R3)).toEqual({
      status: 'refused',
      reason: 'nothing_to_publish',
    });
    expect(await published(bucket)).toEqual([]);
    expect(await keys(bucket, 'pipeline-state/')).toEqual([]);
  });
});

describe('the promotion artifact of a filings bundle', () => {
  const dirs: string[] = [];

  afterAll(async () => {
    await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
  });

  async function artifactFolder(): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'filings-artifact-'));
    dirs.push(dir);
    return dir;
  }

  it('a published filings bundle writes a complete artifact', async () => {
    const bucket = await bucketWithLoader(3);
    const total = bucketKeys.aiLedgerTotal('2027-05');
    await bucket.putJson(
      total,
      {
        month: '2027-05',
        settled_micro_usd: 1200,
        reserved_micro_usd: 0,
        updated_at: '2027-05-04T08:00:00.000Z',
      },
      AiMonthTotalSchema,
    );
    const artifactDir = await artifactFolder();
    await publishFilingsBundle(
      filingsRunContext({ bucket, now: NOW }),
      [source('ZZ', 'zz-alpha', ['Alpha One'])],
      { ...R3, artifactDir },
    );
    const artifact = PromoteArtifactSchema.parse(
      JSON.parse(await readFile(join(artifactDir, PROMOTE_FILE), 'utf8')) as unknown,
    );
    expect(artifact).toMatchObject({ kind: 'filings', version: VERSION, complete: true });
    expect(artifact.files.map((file) => file.key)).toEqual([
      total,
      `bundles/${VERSION}/filings.ndjson.gz`,
      `bundles/${VERSION}/manifest.json`,
    ]);
    for (const { key } of artifact.files) {
      expect(await readFile(join(artifactDir, key))).toEqual(
        Buffer.from((await bucket.getBytes(key)) ?? []),
      );
    }
  });

  it('nothing published, no artifact', async () => {
    const bucket = await bucketWithLoader(2);
    const artifactDir = await artifactFolder();
    for (const sources of [[], [source('ZZ', 'zz-alpha', ['Alpha One'])]]) {
      const result = await publishFilingsBundle(filingsRunContext({ bucket, now: NOW }), sources, {
        ...R3,
        artifactDir,
      });
      expect(result.status).toBe('refused');
    }
    expect(await readdir(artifactDir)).toEqual([]);
  });
});
