import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import {
  BFilingSchema,
  BundleManifestSchema,
  LoaderInfoSchema,
  filingsReadOf,
} from '@citizenrun/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defaultCliDeps, main } from '../cli.ts';
import type { CliDeps } from '../cli.ts';
import { SnapshotSidecarSchema } from '../crawlers/archiver.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { fakeAdapter, filingsRunContext, fixtureParsedFiling } from '../testing/filings.ts';
import { getTestBucket, resetStorage } from '../testing/setup.ts';
import { putRawSnapshot } from './raw-snapshot.ts';
import { ReplayPublishRangeError, replayFilings, runReplay } from './replay.ts';
import { mergeParts } from './state-files.ts';
import { FilingFormatError } from './types.ts';
import type { FilingAdapter, MultiPartSource, ParseResult, RawPart } from './types.ts';

const URL = 'https://example.test/fixture-list';
const NOW = '2027-06-01T12:00:00.000Z';
const sha = (text: string) => createHash('sha256').update(text).digest('hex');

let out: string;

beforeEach(async () => {
  await resetStorage();
  out = mkdtempSync(join(tmpdir(), 'filings-replay-'));
});

afterEach(() => {
  rmSync(out, { recursive: true, force: true });
});

function parseNames(raw: Uint8Array): ParseResult {
  const lines = Buffer.from(raw)
    .toString('utf8')
    .split('\n')
    .filter((line) => line !== '');
  return {
    rows: lines.map((name) => fixtureParsedFiling({ name })),
    errors: 0,
    partyLabels: [],
    statusLabels: [],
  };
}

function adapter(id: string): FilingAdapter {
  return fakeAdapter({
    id,
    state: 'ZZ',
    class: 'single_file',
    conditional: true,
    bodies: [],
    rows: parseNames,
  });
}

async function keysOf(bucket: DataBucket): Promise<string[]> {
  const keys: string[] = [];
  for await (const info of bucket.list('')) {
    keys.push(info.key);
  }
  return keys.sort();
}

async function store(bucket: DataBucket, source: string, iso: string, names: readonly string[]) {
  await putRawSnapshot(bucket, {
    state: 'ZZ',
    source,
    now: new Date(iso),
    ext: 'csv',
    body: Buffer.from(names.join('\n')),
    url: URL,
    status: 200,
  });
}

/** An archiver part with its sidecar: the body at `<HHMMSS>Z-<part>.csv`. */
async function archiverPart(
  bucket: DataBucket,
  day: string,
  part: string,
  url: string,
  text: string,
) {
  await bucket.putBytes(
    bucketKeys.rawFilings('ZZ', day, 'zz-multi', '090000', 'csv', part),
    Buffer.from(text),
    'text/csv',
  );
  await bucket.putJson(
    bucketKeys.rawFilingsSidecar('ZZ', day, 'zz-multi', '090000', part),
    {
      url,
      fetched_at: `${day}T09:00:00.000Z`,
      status: 200,
      etag: null,
      last_modified: null,
      sha256: sha(text),
      bytes: Buffer.byteLength(text),
    },
    SnapshotSidecarSchema,
  );
}

function rowsIn(dir: string): string[] {
  return gunzipSync(readFileSync(join(dir, 'filings.ndjson.gz')))
    .toString('utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => BFilingSchema.parse(JSON.parse(line)).raw.name);
}

describe('replayFilings', () => {
  it('writes one bundle per day that holds a body, a missing source as none', async () => {
    const { bucket } = await getTestBucket('data');
    await store(bucket, 'zz-alpha', '2027-05-03T09:00:00.000Z', ['Alpha One', 'Alpha Two']);
    await store(bucket, 'zz-beta', '2027-05-03T09:05:00.000Z', ['Beta One']);
    await store(bucket, 'zz-beta', '2027-05-04T09:05:00.000Z', ['Beta One', 'Beta Two']);
    // Day three: alpha's archiver copy was unchanged since day one; beta has a new body.
    await bucket.putJson(
      bucketKeys.rawFilingsSidecar('ZZ', '2027-05-05', 'zz-alpha', '090000'),
      {
        url: URL,
        fetched_at: '2027-05-05T09:00:00.000Z',
        status: 200,
        etag: null,
        last_modified: null,
        sha256: sha('Alpha One\nAlpha Two'),
        bytes: Buffer.byteLength('Alpha One\nAlpha Two'),
        unchanged: true,
      },
      SnapshotSidecarSchema,
    );
    await store(bucket, 'zz-beta', '2027-05-05T09:05:00.000Z', ['Beta Three']);
    const before = await keysOf(bucket);
    const ctx = filingsRunContext({ bucket, now: NOW });
    const adapters = [adapter('zz-beta'), adapter('zz-alpha')];

    const days = await replayFilings(ctx, {
      state: 'ZZ',
      from: '2027-05-02',
      to: '2027-05-06',
      out,
      adapters,
    });
    expect(days.map((day) => day.day)).toEqual(['2027-05-03', '2027-05-04', '2027-05-05']);
    expect(readdirSync(out).sort()).toEqual(['2027-05-03', '2027-05-04', '2027-05-05']);
    expect(days[1]?.sources).toEqual([
      { source: 'zz-alpha', snapshot: 'none', rows: 0 },
      { source: 'zz-beta', snapshot: 'full', rows: 2 },
    ]);
    expect(rowsIn(join(out, '2027-05-05'))).toEqual(['Alpha One', 'Alpha Two', 'Beta Three']);

    for (const day of days) {
      const manifest = BundleManifestSchema.parse(
        JSON.parse(readFileSync(join(day.dir, 'manifest.json'), 'utf8')),
      );
      expect(manifest.kind).toBe('filings');
      expect(manifest.version).toBe(`${day.day.replaceAll('-', '')}T000000Z-filings`);
      expect(manifest.created_at).toBe(NOW);
      expect(manifest.states).toEqual(['ZZ']);
      expect(manifest.files).toHaveLength(1);
      expect(manifest.files[0]?.name).toBe('filings');
      expect(manifest.files[0]?.sha256).toBe(
        createHash('sha256')
          .update(readFileSync(join(day.dir, 'filings.ndjson.gz')))
          .digest('hex'),
      );
      expect(manifest.checks).toEqual([
        { name: 'personal_data', passed: true, detail: `rows ${String(manifest.files[0]?.rows)}` },
        ...manifest.filing_sources
          .filter((entry) => entry.snapshot === 'full')
          .map((entry) => ({
            name: `filings_read:${entry.source}:ZZ`,
            passed: true,
            detail: 'complete',
          })),
      ]);
      expect(manifest.geometry_version).toBeNull();
      expect(manifest.coverage_path).toBeNull();
    }
    const middle = BundleManifestSchema.parse(
      JSON.parse(readFileSync(join(out, '2027-05-04', 'manifest.json'), 'utf8')),
    );
    expect(middle.filing_sources).toEqual([
      { source: 'zz-alpha', state: 'ZZ', snapshot: 'none', fetched_at: null, rows: 0 },
      {
        source: 'zz-beta',
        state: 'ZZ',
        snapshot: 'full',
        fetched_at: '2027-05-04T09:05:00.000Z',
        rows: 2,
      },
    ]);
    expect(await keysOf(bucket)).toEqual(before);

    const again = mkdtempSync(join(tmpdir(), 'filings-replay-'));
    try {
      await replayFilings(ctx, {
        state: 'ZZ',
        from: '2027-05-02',
        to: '2027-05-06',
        out: again,
        adapters,
      });
      for (const day of ['2027-05-03', '2027-05-04', '2027-05-05']) {
        for (const file of ['filings.ndjson.gz', 'manifest.json']) {
          expect(readFileSync(join(again, day, file))).toEqual(readFileSync(join(out, day, file)));
        }
      }
    } finally {
      rmSync(again, { recursive: true, force: true });
    }
  });

  it('the empty rule takes the previous replayed day', async () => {
    const { bucket } = await getTestBucket('data');
    await store(bucket, 'zz-alpha', '2027-05-03T09:00:00.000Z', ['Alpha One']);
    await store(bucket, 'zz-alpha', '2027-05-04T09:00:00.000Z', []);
    const days = await replayFilings(filingsRunContext({ bucket, now: NOW }), {
      state: 'ZZ',
      from: '2027-05-03',
      to: '2027-05-04',
      out,
      adapters: [adapter('zz-alpha')],
    });
    expect(days.map((day) => day.sources[0]?.snapshot)).toEqual(['full', 'none']);
  });

  it('a short list with one bad row is a list of its day that proves nobody absent', async () => {
    const { bucket } = await getTestBucket('data');
    await store(bucket, 'zz-alpha', '2027-05-03T09:00:00.000Z', ['Alpha One', 'Alpha Two']);
    const oneBad = (raw: Uint8Array): ParseResult => ({ ...parseNames(raw), errors: 1 });
    await replayFilings(filingsRunContext({ bucket, now: NOW }), {
      state: 'ZZ',
      from: '2027-05-03',
      to: '2027-05-03',
      out,
      adapters: [{ ...adapter('zz-alpha'), parse: oneBad }],
    });
    const manifest = BundleManifestSchema.parse(
      JSON.parse(readFileSync(join(out, '2027-05-03', 'manifest.json'), 'utf8')),
    );
    expect(manifest.filing_sources).toMatchObject([{ snapshot: 'full', rows: 2 }]);
    expect(filingsReadOf(manifest.checks, 'zz-alpha', 'ZZ').complete).toBe(false);
  });

  it('a multi-part source combines the archiver parts with the labels of its parts.json', async () => {
    const { bucket } = await getTestBucket('data');
    const day = '2027-05-04';
    await archiverPart(bucket, day, '2', `${URL}?e=2`, 'Second Fixture');
    await archiverPart(bucket, day, '1', `${URL}?e=1`, 'First Fixture');
    await mergeParts(bucket, 'zz-multi', [
      { url: `${URL}?e=1`, label: 'Fixture General', seenAt: `${day}T09:00:00.000Z` },
    ]);
    const combined: RawPart[][] = [];
    const multi: FilingAdapter & MultiPartSource = {
      ...adapter('zz-multi'),
      combineParts(parts) {
        combined.push([...parts]);
        const sorted = [...parts].sort((a, b) => (a.url < b.url ? -1 : 1));
        return Buffer.from(
          sorted
            .map((part) => `${part.label ?? 'none'} ${Buffer.from(part.body).toString()}`)
            .join('\n'),
        );
      },
    };
    const before = await keysOf(bucket);
    const days = await replayFilings(filingsRunContext({ bucket, now: NOW }), {
      state: 'ZZ',
      from: day,
      to: day,
      out,
      adapters: [multi],
    });
    expect(combined).toHaveLength(1);
    expect(combined[0]?.map((part) => [part.url, part.label]).sort()).toEqual([
      [`${URL}?e=1`, 'Fixture General'],
      [`${URL}?e=2`, null],
    ]);
    expect(days[0]?.sources).toEqual([{ source: 'zz-multi', snapshot: 'full', rows: 2 }]);
    expect(rowsIn(join(out, day))).toEqual([
      'Fixture General First Fixture',
      'none Second Fixture',
    ]);
    expect(await keysOf(bucket)).toEqual(before);
    const read = async () => {
      await replayFilings(filingsRunContext({ bucket, now: NOW }), {
        state: 'ZZ',
        from: day,
        to: day,
        out,
        adapters: [multi],
      });
      const text = readFileSync(join(out, day, 'manifest.json'), 'utf8');
      return BundleManifestSchema.parse(JSON.parse(text)).checks.at(-1);
    };
    const name = 'filings_read:zz-multi:ZZ';
    expect(await read()).toEqual({ name, passed: true, detail: 'complete' });
    // A part of the day before that this day's bodies lack: the day is no proof of who left.
    await mergeParts(bucket, 'zz-multi', [
      { url: `${URL}?e=3`, label: null, seenAt: '2027-05-03T09:00:00.000Z' },
    ]);
    expect((await read())?.name).toBe('personal_data');
  });

  it('names the rows of a day that no status is true of', async () => {
    const { bucket } = await getTestBucket('data');
    await archiverPart(bucket, '2027-05-04', '1', `${URL}?e=1`, 'First Fixture');
    const single = adapter('zz-multi');
    const unsaid: FilingAdapter & MultiPartSource = {
      ...single,
      combineParts: (parts) => parts[0]?.body ?? new Uint8Array(),
      parse: (raw, ctx) => {
        const { rows, ...rest } = single.parse(raw, ctx);
        return {
          ...rest,
          rows: [],
          withheld: rows.length,
          unstated: rows.map(({ row }) => ({
            electionDate: row.election_date,
            officeText: row.office_text,
            rawName: row.name,
          })),
        };
      },
    };

    await replayFilings(filingsRunContext({ bucket, now: NOW }), {
      state: 'ZZ',
      from: '2027-05-04',
      to: '2027-05-04',
      out,
      adapters: [unsaid],
    });
    const text = readFileSync(join(out, '2027-05-04', 'manifest.json'), 'utf8');
    const { checks } = BundleManifestSchema.parse(JSON.parse(text));
    expect(filingsReadOf(checks, 'zz-multi', 'ZZ').unstated).toHaveLength(1);
  });

  it('parts a multi-part source refuses make the day none', async () => {
    const { bucket } = await getTestBucket('data');
    await archiverPart(bucket, '2027-05-04', '1', `${URL}?e=1`, '%PDF-fixture');
    const refusing: FilingAdapter & MultiPartSource = {
      ...adapter('zz-multi'),
      combineParts() {
        throw new FilingFormatError('fixture');
      },
    };
    const days = await replayFilings(filingsRunContext({ bucket, now: NOW }), {
      state: 'ZZ',
      from: '2027-05-04',
      to: '2027-05-04',
      out,
      adapters: [refusing],
    });
    expect(days).toEqual([]);
    expect(existsSync(join(out, '2027-05-04'))).toBe(false);
  });
});

describe('replay --publish', () => {
  async function withLoader(bucket: DataBucket, revision: number): Promise<void> {
    await bucket.putJson(
      bucketKeys.loaderInfo(),
      { schema_version: 1, schema_revision: revision, updated_at: '2027-05-01T00:00:00.000Z' },
      LoaderInfoSchema,
    );
  }

  it('--publish refuses a range of days', async () => {
    const { bucket } = await getTestBucket('data');
    await withLoader(bucket, 3);
    await store(bucket, 'zz-alpha', '2027-05-03T09:00:00.000Z', ['Alpha One']);
    const before = await keysOf(bucket);
    await expect(
      replayFilings(filingsRunContext({ bucket, now: NOW }), {
        state: 'ZZ',
        from: '2027-05-03',
        to: '2027-05-04',
        out,
        adapters: [adapter('zz-alpha')],
        publish: true,
        writerRevision: 3,
      }),
    ).rejects.toBeInstanceOf(ReplayPublishRangeError);
    expect(readdirSync(out)).toEqual([]);
    expect(await keysOf(bucket)).toEqual(before);

    // The command line stops it before reading the environment: exit 2, `replay.publish_one_day`.
    const { log, lines } = captureLogger();
    const deps: CliDeps = { ...defaultCliDeps(), makeLogger: () => log };
    const argv = ['filings', 'replay', '--state', 'ZZ', '--from', '2027-05-03', '--to'];
    expect(await main([...argv, '2027-05-04', '--out', out, '--publish'], deps)).toBe(2);
    expect(lines.map((line) => line.parsed.event)).toContain('replay.publish_one_day');
    expect(await keysOf(bucket)).toEqual(before);
  });

  it('--publish versions the day at publication time and writes the pointer after the manifest', async () => {
    const { bucket: base } = await getTestBucket('data');
    await withLoader(base, 3);
    await store(base, 'zz-alpha', '2027-05-03T09:00:00.000Z', ['Alpha One', 'Alpha Two']);
    await store(base, 'zz-beta', '2027-05-04T09:05:00.000Z', ['Beta One']);
    const writes: string[] = [];
    const bucket: DataBucket = {
      ...base,
      putBytes(key, body, type) {
        writes.push(key);
        return base.putBytes(key, body, type);
      },
      putJson(key, value, schema) {
        writes.push(key);
        return base.putJson(key, value, schema);
      },
    };
    const result = await runReplay(filingsRunContext({ bucket, now: NOW }), {
      state: 'ZZ',
      from: '2027-05-03',
      to: '2027-05-03',
      out,
      adapters: [adapter('zz-beta'), adapter('zz-alpha')],
      publish: true,
      writerRevision: 3,
    });
    const version = '20270601T120000Z-filings';
    expect(result.exitCode).toBe(0);
    expect(result.publication).toEqual({ status: 'published', version });
    expect(writes).toEqual([
      `bundles/${version}/filings.ndjson.gz`,
      `bundles/${version}/manifest.json`,
      'bundles/index/filings.json',
      bucketKeys.filingsPublished(),
    ]);
    const manifest = await base.getJson(`bundles/${version}/manifest.json`, BundleManifestSchema);
    expect(manifest?.schema_revision).toBe(3);
    expect(manifest?.created_at).toBe(NOW);
    // The day's full source only, its fetched_at from the body's sidecar; beta had no body that day.
    expect(manifest?.filing_sources).toEqual([
      {
        source: 'zz-alpha',
        state: 'ZZ',
        snapshot: 'full',
        fetched_at: '2027-05-03T09:00:00.000Z',
        rows: 2,
      },
    ]);
    // The rows as written to the day's folder.
    expect(
      readFileSync(join(out, '2027-05-03', 'filings.ndjson.gz')).equals(
        Buffer.from((await base.getBytes(`bundles/${version}/filings.ndjson.gz`)) ?? []),
      ),
    ).toBe(true);
    // The local folder keeps the archived day's version.
    const local = BundleManifestSchema.parse(
      JSON.parse(readFileSync(join(out, '2027-05-03', 'manifest.json'), 'utf8')),
    );
    expect(local.version).toBe('20270503T000000Z-filings');
  });

  it('--publish below revision 3 exits 1 with revision_too_low', async () => {
    const { bucket } = await getTestBucket('data');
    await withLoader(bucket, 2);
    await store(bucket, 'zz-alpha', '2027-05-03T09:00:00.000Z', ['Alpha One']);
    const result = await runReplay(filingsRunContext({ bucket, now: NOW }), {
      state: 'ZZ',
      from: '2027-05-03',
      to: '2027-05-03',
      out,
      adapters: [adapter('zz-alpha')],
      publish: true,
      writerRevision: 2,
    });
    expect(result.exitCode).toBe(1);
    expect(result.publication).toEqual({ status: 'refused', reason: 'revision_too_low' });
    expect((await keysOf(bucket)).filter((key) => key.startsWith('bundles/'))).toEqual([
      bucketKeys.loaderInfo(),
    ]);
    expect(await keysOf(bucket)).not.toContain(bucketKeys.filingsPublished());
  });
});
