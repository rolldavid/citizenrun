import { gunzipSync } from 'node:zlib';
import { BFilingSchema, BundleManifestSchema, LoaderInfoSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { loadSources } from '../lib/data-files.ts';
import { StageMetaSchema } from '../lib/runner.ts';
import { FINANCE_ADAPTERS } from '../sources/finance-adapters.ts';
import { captureLogger } from '../testing/capture-log.ts';
import {
  FIXTURE_LIST_URL,
  fakeAdapter,
  filingsRunContext,
  fixtureParsedFiling,
  memoryBucket,
  writeStageOutput,
} from '../testing/filings.ts';
import { FILING_ADAPTERS } from './adapters/index.ts';
import { NATIONAL_ROW_STATES, buildFilingRows, dueReason, runFilings } from './run.ts';
import { filingKey } from './filing-key.ts';
import { putRawSnapshot } from './raw-snapshot.ts';
import {
  SourceFailureSchema,
  SourceSnapshotSchema,
  metaFileName,
  readAttempts,
  readPublished,
  rowsSha256,
  sourceFileKey,
  writePublished,
} from './state-files.ts';
import { FilingFetchError, FilingFormatError } from './types.ts';
import type { AdapterClass, FilingAdapter, ParseContext, ParseResult } from './types.ts';

// 2027-05-03 is a Monday; the fixture window runs 2027-05-03 to 2027-05-07.
const ELECTION = 'zz-fixture-office|2027-11-02|general|';
const IN_WINDOW = '2027-05-04';
const NOW = `${IN_WINDOW}T09:29:00.000Z`;

function context(withWindow: boolean): ParseContext {
  return {
    state: 'ZZ',
    today: IN_WINDOW,
    checkedAt: NOW,
    jurisdictions: [],
    districts: [],
    offices: [],
    elections: [],
    tracks: withWindow
      ? [{ electionKey: ELECTION, opensOn: '2027-05-03', closesOn: '2027-05-07' }]
      : [],
    officeholders: [],
  };
}

/** A body of one name per line; a line `ERROR` is a row the parser could not read. */
function body(names: readonly string[]): Uint8Array {
  return Buffer.from(names.join('\n'));
}

function names(prefix: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => `${prefix} ${String(i).padStart(3, '0')}`);
}

function parseNames(raw: Uint8Array, status: 'filed' | 'withdrawn' = 'filed'): ParseResult {
  const lines = Buffer.from(raw)
    .toString('utf8')
    .split('\n')
    .filter((line) => line !== '');
  return {
    rows: lines
      .filter((line) => line !== 'ERROR')
      .map((name) => fixtureParsedFiling({ name, status })),
    errors: lines.filter((line) => line === 'ERROR').length,
    partyLabels: [],
    statusLabels: [],
  };
}

function adapter(
  id: string,
  bodies: readonly Uint8Array[],
  opts: {
    class?: AdapterClass;
    conditional?: boolean;
    rows?: (raw: Uint8Array) => ParseResult;
  } = {},
) {
  return fakeAdapter({
    id,
    state: 'ZZ',
    class: opts.class ?? 'single_file',
    conditional: opts.conditional ?? true,
    bodies,
    rows: opts.rows ?? ((raw) => parseNames(raw)),
  });
}

const RUN = { sources: null, states: null, fromArchive: false, dryRun: false } as const;

/** A memory bucket with the fixture window in its stage 5 output. */
async function windowBucket(): Promise<ReturnType<typeof memoryBucket>> {
  const bucket = memoryBucket();
  await writeStageOutput(bucket, 's05-deadlines', 'ZZ', {
    filing_tracks: [{ election_key: ELECTION, opens_on: '2027-05-03', closes_on: '2027-05-07' }],
  });
  return bucket;
}

/** A bucket that records the key of every write, in order. */
function recording(bucket: DataBucket): { bucket: DataBucket; writes: string[] } {
  const writes: string[] = [];
  return {
    writes,
    bucket: {
      ...bucket,
      putBytes(key, bytes, type) {
        writes.push(key);
        return bucket.putBytes(key, bytes, type);
      },
      putJson(key, value, schema) {
        writes.push(key);
        return bucket.putJson(key, value, schema);
      },
    },
  };
}

async function rowsOf(bucket: DataBucket, source: string) {
  const bytes = await bucket.getBytes(sourceFileKey('ZZ', source, 'rows'));
  return gunzipSync(bytes ?? new Uint8Array())
    .toString('utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => BFilingSchema.parse(JSON.parse(line)));
}

describe('due rules', () => {
  const due = (
    a: FilingAdapter,
    now: string,
    last: string | null,
    window: boolean,
    forced = false,
  ) =>
    dueReason({
      adapter: a,
      parse: context(window),
      now: new Date(now),
      lastAttemptAt: last,
      forced,
    });
  const conditional = adapter('zz-alpha', []);
  const form = adapter('zz-beta', [], { class: 'form_driven', conditional: false });

  it('runs a conditional single-file source every hour in a window', () => {
    expect(due(conditional, `${IN_WINDOW}T03:29:00.000Z`, null, true)).toBe('hourly');
    expect(due(conditional, `${IN_WINDOW}T04:29:00.000Z`, `${IN_WINDOW}T03:29:00.000Z`, true)).toBe(
      'hourly',
    );
  });

  it('runs any other source once a day, on the first run at or after 09:00 UTC', () => {
    expect(due(form, `${IN_WINDOW}T08:29:00.000Z`, null, true)).toBeNull();
    expect(due(form, `${IN_WINDOW}T09:29:00.000Z`, '2027-05-03T09:29:00.000Z', true)).toBe('daily');
    expect(due(form, `${IN_WINDOW}T10:29:00.000Z`, `${IN_WINDOW}T09:29:00.000Z`, true)).toBeNull();
    // The 09:29 run did not happen: the 10:29 run is the day's.
    expect(due(form, `${IN_WINDOW}T10:29:00.000Z`, '2027-05-03T09:29:00.000Z', true)).toBe('daily');
  });

  it('runs every source once a week on Monday with no window', () => {
    const monday = '2027-06-07T09:29:00.000Z';
    const tuesday = '2027-06-08T09:29:00.000Z';
    for (const a of [conditional, form]) {
      expect(due(a, monday, '2027-05-31T09:29:00.000Z', false)).toBe('weekly');
      expect(due(a, '2027-06-07T08:29:00.000Z', null, false)).toBeNull();
      expect(due(a, tuesday, monday, false)).toBeNull();
      expect(due(a, tuesday, null, false)).toBeNull();
      expect(due(a, '2027-06-07T10:29:00.000Z', monday, false)).toBeNull();
    }
  });

  it('runs the FEC weekly even in a window', () => {
    const fec = adapter('fec', [], { conditional: true });
    expect(due(fec, `${IN_WINDOW}T09:29:00.000Z`, null, true)).toBeNull();
    expect(due(fec, '2027-05-03T09:29:00.000Z', null, true)).toBe('weekly');
  });

  it('forces a source named in --source', () => {
    expect(due(form, `${IN_WINDOW}T03:29:00.000Z`, `${IN_WINDOW}T02:00:00.000Z`, false, true)).toBe(
      'forced',
    );
  });

  it('a run skips a source that is not due and writes nothing', async () => {
    const bucket = memoryBucket();
    const form2 = adapter('zz-beta', [body(['Fixture Person'])], {
      class: 'form_driven',
      conditional: false,
    });
    const before = bucket.keys();
    const result = await runFilings(
      filingsRunContext({ bucket, now: '2027-05-04T03:29:00.000Z' }),
      {
        ...RUN,
        adapters: [form2],
      },
    );
    expect(result.outcomes.map((o) => o.outcome)).toEqual(['skipped']);
    expect(result.exitCode).toBe(0);
    expect(form2.fetches()).toBe(0);
    expect(bucket.keys()).toEqual(before);
  });
});

describe('runFilings', () => {
  it('not modified writes nothing under stage-out and records the attempt', async () => {
    const bucket = await windowBucket();
    const result = await runFilings(filingsRunContext({ bucket, now: NOW }), {
      ...RUN,
      adapters: [adapter('zz-alpha', [])],
    });
    expect(result.outcomes[0]).toMatchObject({ outcome: 'not_modified', changed: false });
    expect(result.exitCode).toBe(0);
    expect(bucket.keys().filter((key) => key.startsWith('stage-out/s08-filings/'))).toEqual([]);
    expect((await readAttempts(bucket))['zz-alpha']).toEqual({
      state: 'ZZ',
      attempted_at: NOW,
      outcome: 'not_modified',
    });
  });

  it('a full snapshot writes rows, facts, the record and the meta last', async () => {
    const store = await windowBucket();
    await runFilings(filingsRunContext({ bucket: store, now: NOW, runId: 'run-one' }), {
      ...RUN,
      adapters: [adapter('zz-beta', [body(['Beta Fixture'])])],
    });
    const betaRows = await store.getBytes(sourceFileKey('ZZ', 'zz-beta', 'rows'));
    const { bucket, writes } = recording(store);
    const result = await runFilings(filingsRunContext({ bucket, now: NOW, runId: 'run-two' }), {
      ...RUN,
      adapters: [adapter('zz-alpha', [body(['Zed Fixture', 'Émile Fixture', 'Adam Fixture'])])],
    });
    expect(result.outcomes[0]).toMatchObject({
      outcome: 'full',
      rows: 3,
      errors: 0,
      changed: true,
    });
    const finals = writes.filter(
      (key) => key.startsWith('stage-out/s08-filings/ZZ/') && !key.includes('.part-'),
    );
    expect(finals).toEqual([
      sourceFileKey('ZZ', 'zz-alpha', 'rows'),
      sourceFileKey('ZZ', 'zz-alpha', 'facts'),
      sourceFileKey('ZZ', 'zz-alpha', 'snapshot'),
      bucketKeys.stageMeta('s08-filings', 'ZZ'),
    ]);
    expect(store.keys().some((key) => key.includes('.part-'))).toBe(false);
    // Byte order of UTF-8: 'Z' before 'É'.
    expect((await rowsOf(store, 'zz-alpha')).map((row) => row.raw.name)).toEqual([
      'Adam Fixture',
      'Zed Fixture',
      'Émile Fixture',
    ]);
    const meta = StageMetaSchema.parse(
      await store.getJson(bucketKeys.stageMeta('s08-filings', 'ZZ'), StageMetaSchema),
    );
    expect(meta.files.map((file) => file.name)).toEqual([
      metaFileName('zz-alpha', 'rows'),
      metaFileName('zz-alpha', 'facts'),
      metaFileName('zz-alpha', 'snapshot'),
      metaFileName('zz-beta', 'rows'),
      metaFileName('zz-beta', 'facts'),
      metaFileName('zz-beta', 'snapshot'),
    ]);
    expect(await store.getBytes(sourceFileKey('ZZ', 'zz-beta', 'rows'))).toEqual(betaRows);
    expect(meta.checks.map((check) => check.name)).toEqual([
      'filings_snapshot:zz-alpha',
      'filings_snapshot:zz-beta',
      'personal_data:zz-alpha',
      'personal_data:zz-beta',
    ]);
    expect(meta.checks[0]?.detail).toBe('rows 3, errors 0');
  });

  it('the one-percent rule', async () => {
    const run = async (lines: readonly string[], published: number | null) => {
      const bucket = await windowBucket();
      if (published !== null) {
        await writePublished(bucket, {
          'zz-alpha': {
            state: 'ZZ',
            rows: published,
            rows_sha256: 'b'.repeat(64),
            version: '20270503T092900Z-filings',
            published_at: NOW,
          },
        });
      }
      const result = await runFilings(filingsRunContext({ bucket, now: NOW }), {
        ...RUN,
        adapters: [adapter('zz-alpha', [body(lines)])],
      });
      return result.outcomes[0];
    };
    expect(await run([...names('Fixture', 100), 'ERROR'], null)).toMatchObject({
      outcome: 'full',
      rows: 100,
      errors: 1,
    });
    expect(await run([...names('Fixture', 100), 'ERROR', 'ERROR'], null)).toMatchObject({
      outcome: 'none',
      reason: 'parse_errors',
    });
    expect(await run([], null)).toMatchObject({ outcome: 'none', reason: 'empty' });
    expect(await run([], 3)).toMatchObject({ outcome: 'none', reason: 'empty' });
    expect(await run([], 0)).toMatchObject({ outcome: 'full', rows: 0 });
  });

  it('a format error is none and keeps the last good output', async () => {
    const bucket = await windowBucket();
    await runFilings(filingsRunContext({ bucket, now: NOW, runId: 'run-one' }), {
      ...RUN,
      adapters: [adapter('zz-alpha', [body(['Fixture Person'])])],
    });
    const good = await bucket.getBytes(sourceFileKey('ZZ', 'zz-alpha', 'rows'));
    expect(good).not.toBeNull();
    const failing = adapter('zz-alpha', [body(['<html>'])], {
      rows: () => {
        throw new FilingFormatError('fixture');
      },
    });
    const result = await runFilings(filingsRunContext({ bucket, now: NOW, runId: 'run-two' }), {
      ...RUN,
      adapters: [failing],
    });
    expect(result.outcomes[0]).toMatchObject({ outcome: 'none', reason: 'format' });
    expect(result.exitCode).toBe(1);
    expect(await bucket.getBytes(sourceFileKey('ZZ', 'zz-alpha', 'rows'))).toEqual(good);
    expect(bucket.keys()).toContain(bucketKeys.stageFailed('s08-filings', 'ZZ', 'run-two'));
    expect((await readAttempts(bucket))['zz-alpha']?.outcome).toBe('none');
  });

  it('a source that last failed is fetched without the previous snapshot', async () => {
    const bucket = await windowBucket();
    const seen: (string | null)[] = [];
    const watching = fakeAdapter({
      id: 'zz-alpha',
      state: 'ZZ',
      class: 'single_file',
      conditional: true,
      bodies: [],
      rows: (raw) => parseNames(raw),
      fetch(ctx) {
        seen.push(ctx.previous?.url ?? null);
        return Promise.reject(new FilingFetchError('challenge'));
      },
    });
    await runFilings(filingsRunContext({ bucket, now: NOW }), {
      ...RUN,
      adapters: [adapter('zz-alpha', [body(['Fixture Person'])])],
    });
    await runFilings(filingsRunContext({ bucket, now: NOW }), { ...RUN, adapters: [watching] });
    await runFilings(filingsRunContext({ bucket, now: NOW }), { ...RUN, adapters: [watching] });
    expect(seen).toEqual(['https://example.test/fixture-list', null]);
  });

  it('personal data blocks the snapshot', async () => {
    const bucket = await windowBucket();
    const result = await runFilings(filingsRunContext({ bucket, now: NOW }), {
      ...RUN,
      adapters: [adapter('zz-alpha', [body(['Fixture Person', 'Fixture 919-555-0100'])])],
    });
    expect(result.outcomes[0]).toMatchObject({ outcome: 'none', reason: 'personal_data' });
    expect(bucket.keys()).not.toContain(sourceFileKey('ZZ', 'zz-alpha', 'rows'));
  });

  it('duplicate keys count as errors', async () => {
    const bucket = await windowBucket();
    const lines = [...names('Fixture', 150), 'Fixture 007'];
    const result = await runFilings(filingsRunContext({ bucket, now: NOW }), {
      ...RUN,
      adapters: [adapter('zz-alpha', [body(lines)])],
    });
    expect(result.outcomes[0]).toMatchObject({ outcome: 'full', rows: 150, errors: 1 });
    expect(await rowsOf(bucket, 'zz-alpha')).toHaveLength(150);
  });

  it('change detection', async () => {
    const lines = names('Fixture', 3);
    const rows = buildFilingRows({ id: 'zz-alpha', state: 'ZZ' }, parseNames(body(lines))).rows;
    const published = async (bucket: DataBucket) => {
      await writePublished(bucket, {
        'zz-alpha': {
          state: 'ZZ',
          rows: 3,
          rows_sha256: rowsSha256(rows),
          version: '20270503T092900Z-filings',
          published_at: NOW,
        },
      });
    };
    const same = await windowBucket();
    await published(same);
    const unchanged = await runFilings(filingsRunContext({ bucket: same, now: NOW }), {
      ...RUN,
      adapters: [adapter('zz-alpha', [body(lines)])],
    });
    expect(unchanged.outcomes[0]).toMatchObject({ outcome: 'full', changed: false });
    expect(unchanged.changedSources).toEqual([]);

    const other = await windowBucket();
    await published(other);
    const changed = await runFilings(filingsRunContext({ bucket: other, now: NOW }), {
      ...RUN,
      adapters: [
        adapter('zz-alpha', [body(lines)], { rows: (raw) => parseNames(raw, 'withdrawn') }),
      ],
    });
    expect(changed.outcomes[0]).toMatchObject({ outcome: 'full', changed: true });
    expect(changed.changedSources).toEqual(['zz-alpha']);
  });

  it('one failing source does not stop another', async () => {
    const bucket = await windowBucket();
    const refused = fakeAdapter({
      id: 'zz-alpha',
      state: 'ZZ',
      class: 'single_file',
      conditional: true,
      bodies: [],
      rows: (raw) => parseNames(raw),
      fetch: () => Promise.reject(new FilingFetchError('challenge')),
    });
    const result = await runFilings(filingsRunContext({ bucket, now: NOW }), {
      ...RUN,
      adapters: [adapter('zz-beta', [body(['Fixture Person'])]), refused],
    });
    expect(result.outcomes.map((o) => [o.source, o.outcome, o.reason])).toEqual([
      ['zz-alpha', 'none', 'challenge'],
      ['zz-beta', 'full', null],
    ]);
    expect(result.exitCode).toBe(1);
  });

  it('an unexpected parse failure is none with parse_failed', async () => {
    const bucket = await windowBucket();
    const broken = adapter('zz-alpha', [body(['Fixture Person'])], {
      rows: () => {
        throw new TypeError('fixture');
      },
    });
    const result = await runFilings(filingsRunContext({ bucket, now: NOW }), {
      ...RUN,
      adapters: [broken],
    });
    expect(result.outcomes[0]).toMatchObject({ outcome: 'none', reason: 'parse_failed' });
  });

  it('--dry-run writes nothing and still counts', async () => {
    const bucket = await windowBucket();
    const before = bucket.keys();
    const lines = names('Fixture', 2);
    const archived = adapter('zz-alpha', [body(lines)]);
    await runFilings(filingsRunContext({ bucket, now: '2027-05-03T09:29:00.000Z' }), {
      ...RUN,
      adapters: [archived],
    });
    const stored = bucket.keys();
    const dry = filingsRunContext({
      bucket: {
        ...bucket,
        dryRun: true,
        putBytes: () => Promise.reject(new Error('no write')),
        putJson: () => Promise.reject(new Error('no write')),
      },
      now: NOW,
    });
    const result = await runFilings(dry, {
      ...RUN,
      fromArchive: true,
      dryRun: true,
      adapters: [archived],
    });
    expect(result.outcomes[0]).toMatchObject({ outcome: 'full', rows: 2 });
    expect(bucket.keys()).toEqual(stored);
    expect(stored.length).toBeGreaterThan(before.length);
  });

  it('--from-archive parses the newest archived body and fetches nothing', async () => {
    const bucket = await windowBucket();
    const first = adapter('zz-alpha', [body(['Old Fixture'])]);
    await runFilings(filingsRunContext({ bucket, now: '2027-05-03T09:29:00.000Z' }), {
      ...RUN,
      adapters: [first],
    });
    const second = adapter('zz-alpha', [body(['New Fixture'])]);
    await runFilings(filingsRunContext({ bucket, now: '2027-05-04T08:00:00.000Z' }), {
      ...RUN,
      adapters: [second],
    });
    const never = adapter('zz-alpha', []);
    const result = await runFilings(filingsRunContext({ bucket, now: NOW }), {
      ...RUN,
      fromArchive: true,
      adapters: [never],
    });
    expect(never.fetches()).toBe(0);
    expect(result.outcomes[0]).toMatchObject({ outcome: 'full', rows: 1 });
    expect((await rowsOf(bucket, 'zz-alpha')).map((row) => row.raw.name)).toEqual(['New Fixture']);

    const empty = await windowBucket();
    const none = await runFilings(filingsRunContext({ bucket: empty, now: NOW }), {
      ...RUN,
      fromArchive: true,
      adapters: [never],
    });
    expect(none.outcomes[0]).toMatchObject({ outcome: 'none', reason: 'fetch_failed' });
  });

  it('logs carry no row content', async () => {
    const marker = 'Qzmarker';
    const { log, lines } = captureLogger();
    const bucket = await windowBucket();
    await runFilings(filingsRunContext({ bucket, now: NOW, log }), {
      ...RUN,
      adapters: [
        adapter('zz-alpha', [body([`${marker} Fixture`, `${marker} 919-555-0100`])]),
        adapter('zz-beta', [body([`${marker} Person`])]),
        adapter('zz-gamma', [body([`${marker} Format`])], {
          rows: () => {
            throw new FilingFormatError(marker);
          },
        }),
      ],
    });
    const raw = lines.map((line) => line.raw).join('\n');
    expect(lines.filter((line) => line.parsed.event === 'filings.source_done')).toHaveLength(1);
    expect(lines.filter((line) => line.parsed.event === 'filings.source_failed')).toHaveLength(2);
    expect(raw).not.toContain(marker);
    expect(raw).not.toContain('Fixture County Commissioner');
    expect(raw).not.toContain('raw/filings/');
    expect(raw).not.toContain('example.test');
  });
});

describe('the adapter registry', () => {
  it('every registered adapter has a sources entry', async () => {
    // A finance source's registrations are read from its dataset (tx-tec is one entry, kind dataset).
    const finance = new Set(FINANCE_ADAPTERS.map((entry) => entry.adapter.id));
    const adapters = new Set(
      (await loadSources())
        .filter(
          (entry) =>
            entry.kind === 'adapter' || (entry.kind === 'dataset' && finance.has(entry.id)),
        )
        .map((entry) => entry.id),
    );
    for (const registered of FILING_ADAPTERS) {
      expect(adapters.has(registered.id), registered.id).toBe(true);
    }
    const ids = FILING_ADAPTERS.map((registered) => registered.id);
    expect(ids).toEqual([...ids].sort());
  });
});

describe('publishing', () => {
  const R3 = { ...RUN, writerRevision: 3 } as const;

  async function withLoader(revision: number): Promise<ReturnType<typeof memoryBucket>> {
    const bucket = await windowBucket();
    await bucket.putJson(
      bucketKeys.loaderInfo(),
      { schema_version: 1, schema_revision: revision, updated_at: '2027-05-01T00:00:00.000Z' },
      LoaderInfoSchema,
    );
    return bucket;
  }

  const bundleKeys = (bucket: ReturnType<typeof memoryBucket>) =>
    bucket.keys().filter((key) => key.startsWith('bundles/') && key !== bucketKeys.loaderInfo());

  it('changed sources are published once', async () => {
    const bucket = await withLoader(3);
    const result = await runFilings(filingsRunContext({ bucket, now: NOW }), {
      ...R3,
      adapters: [
        adapter('zz-alpha', [body(names('Alpha', 2))]),
        adapter('zz-beta', [body(names('Beta', 3))]),
      ],
    });
    expect(result.exitCode).toBe(0);
    expect(result.changedSources).toEqual(['zz-alpha', 'zz-beta']);
    expect(result.publication).toEqual({
      status: 'published',
      version: '20270504T092900Z-filings',
    });
    const version = '20270504T092900Z-filings';
    expect(bundleKeys(bucket).sort()).toEqual(
      [
        `bundles/${version}/filings.ndjson.gz`,
        `bundles/${version}/manifest.json`,
        'bundles/index/filings.json',
      ].sort(),
    );
    const manifest = await bucket.getJson(`bundles/${version}/manifest.json`, BundleManifestSchema);
    expect(manifest?.filing_sources.map((entry) => [entry.source, entry.rows])).toEqual([
      ['zz-alpha', 2],
      ['zz-beta', 3],
    ]);
    expect(manifest?.files).toHaveLength(1);
    expect(manifest?.files[0]?.rows).toBe(5);
    const published = await readPublished(bucket);
    expect(Object.keys(published)).toEqual(['zz-alpha', 'zz-beta']);
    expect(published['zz-alpha']?.version).toBe(version);
    expect(published['zz-alpha']?.rows_sha256).toBe(
      rowsSha256(
        buildFilingRows({ id: 'zz-alpha', state: 'ZZ' }, parseNames(body(names('Alpha', 2)))).rows,
      ),
    );

    // The next run finds the same rows: nothing changed, nothing published.
    const again = await runFilings(filingsRunContext({ bucket, now: '2027-05-04T10:29:00.000Z' }), {
      ...R3,
      adapters: [
        adapter('zz-alpha', [body(names('Alpha', 2))]),
        adapter('zz-beta', [body(names('Beta', 3))]),
      ],
    });
    expect(again.changedSources).toEqual([]);
    expect(again.publication).toEqual({ status: 'none' });
    expect(bundleKeys(bucket)).toHaveLength(3);
  });

  it('unchanged sources publish nothing', async () => {
    const bucket = await withLoader(3);
    const lines = names('Fixture', 3);
    await writePublished(bucket, {
      'zz-alpha': {
        state: 'ZZ',
        rows: 3,
        rows_sha256: rowsSha256(
          buildFilingRows({ id: 'zz-alpha', state: 'ZZ' }, parseNames(body(lines))).rows,
        ),
        version: '20270503T092900Z-filings',
        published_at: NOW,
      },
    });
    const before = await readPublished(bucket);
    const result = await runFilings(filingsRunContext({ bucket, now: NOW }), {
      ...R3,
      adapters: [adapter('zz-alpha', [body(lines)])],
    });
    expect(result.outcomes[0]).toMatchObject({ outcome: 'full', changed: false });
    expect(result.publication).toEqual({ status: 'none' });
    expect(bundleKeys(bucket)).toEqual([]);
    expect(await readPublished(bucket)).toEqual(before);
  });

  it('a refused publication exits 1 and leaves published.json unchanged', async () => {
    // No loader.json: the deployed loader has not said which revision it accepts.
    const bucket = await windowBucket();
    const { log, lines } = captureLogger();
    const result = await runFilings(filingsRunContext({ bucket, now: NOW, log }), {
      ...R3,
      adapters: [adapter('zz-alpha', [body(names('Alpha', 2))])],
    });
    expect(result.outcomes[0]).toMatchObject({ outcome: 'full', changed: true });
    expect(result.publication).toEqual({ status: 'refused', reason: 'loader_missing' });
    expect(result.exitCode).toBe(1);
    expect(bundleKeys(bucket)).toEqual([]);
    expect(bucket.keys()).not.toContain(bucketKeys.filingsPublished());
    const refused = lines.filter((line) => line.parsed.event === 'filings.publish_refused');
    expect(refused.map((line) => line.parsed.reason)).toEqual(['loader_missing']);

    // Published.json was not written, so the next run with a loader publishes the source.
    await bucket.putJson(
      bucketKeys.loaderInfo(),
      { schema_version: 1, schema_revision: 3, updated_at: '2027-05-04T10:00:00.000Z' },
      LoaderInfoSchema,
    );
    const next = await runFilings(filingsRunContext({ bucket, now: '2027-05-04T10:29:00.000Z' }), {
      ...R3,
      adapters: [adapter('zz-alpha', [body(names('Alpha', 2))])],
    });
    expect(next.publication).toMatchObject({ status: 'published' });
    expect(next.exitCode).toBe(0);
  });

  it('--dry-run publishes nothing', async () => {
    const bucket = await withLoader(3);
    const archived = adapter('zz-alpha', [body(names('Alpha', 2))]);
    // A first run at revision 2 stores the body without publishing it.
    await runFilings(filingsRunContext({ bucket, now: '2027-05-03T09:29:00.000Z' }), {
      ...RUN,
      writerRevision: 2,
      adapters: [archived],
    });
    const stored = bucket.keys();
    const dry = filingsRunContext({
      bucket: {
        ...bucket,
        dryRun: true,
        putBytes: () => Promise.reject(new Error('no write')),
        putJson: () => Promise.reject(new Error('no write')),
      },
      now: NOW,
    });
    const result = await runFilings(dry, {
      ...R3,
      fromArchive: true,
      dryRun: true,
      adapters: [archived],
    });
    expect(result.outcomes[0]).toMatchObject({ outcome: 'full', changed: true });
    expect(result.publication).toEqual({ status: 'none' });
    expect(result.exitCode).toBe(0);
    expect(bucket.keys()).toEqual(stored);
    expect(bundleKeys(bucket)).toEqual([]);
  });

  it('below revision 3 changed sources are kept, not published, and the run exits 0', async () => {
    const bucket = await withLoader(2);
    const { log, lines } = captureLogger();
    const result = await runFilings(filingsRunContext({ bucket, now: NOW, log }), {
      ...RUN,
      writerRevision: 2,
      adapters: [
        adapter('zz-alpha', [body(names('Alpha', 2))]),
        adapter('zz-beta', [body(names('Beta', 1))]),
      ],
    });
    expect(result.exitCode).toBe(0);
    expect(result.changedSources).toEqual(['zz-alpha', 'zz-beta']);
    expect(result.publication).toEqual({ status: 'deferred' });
    expect(bundleKeys(bucket)).toEqual([]);
    expect(bucket.keys()).not.toContain(bucketKeys.filingsPublished());
    const deferred = lines.filter((line) => line.parsed.event === 'filings.publish_deferred');
    expect(deferred.map((line) => line.parsed)).toEqual([
      expect.objectContaining({ level: 'info', revision: 2, changedSources: 2 }),
    ]);
    // The rows wait in the stage output, and the next run still finds them changed.
    expect(await rowsOf(bucket, 'zz-alpha')).toHaveLength(2);
    const next = await runFilings(filingsRunContext({ bucket, now: '2027-05-04T10:29:00.000Z' }), {
      ...RUN,
      writerRevision: 2,
      adapters: [adapter('zz-alpha', [body(names('Alpha', 2))])],
    });
    expect(next.changedSources).toEqual(['zz-alpha']);
    expect(next.publication).toEqual({ status: 'deferred' });
  });
});

describe('a national source', () => {
  const MONDAY = '2027-05-03T09:29:00.000Z';
  // These runs write the files of all 51 states; a slow runner gets more than the default time.
  const NATIONAL_TIMEOUT_MS = 30_000;

  /** A national adapter (`state` US): each fetch stores one body, and `rows` parses it. */
  function national(
    rows: () => ParseResult,
    fetch?: () => Promise<never>,
  ): FilingAdapter & { fetches(): number } {
    let calls = 0;
    return {
      id: 'fec',
      state: 'US',
      class: 'single_file',
      conditional: false,
      coversLocalOffices: false,
      fetches: () => calls,
      async fetch(ctx) {
        calls += 1;
        if (fetch !== undefined) {
          return fetch();
        }
        return putRawSnapshot(ctx.run.bucket, {
          state: 'US',
          source: 'fec',
          now: ctx.run.now,
          ext: 'txt',
          body: Buffer.from(`fixture body ${String(calls)}`),
          url: FIXTURE_LIST_URL,
          status: 200,
        });
      },
      parse: () => rows(),
    };
  }

  const stateRows = (...states: string[]): ParseResult => ({
    rows: states.map((state, i) =>
      fixtureParsedFiling({ name: `Fixture Person ${String(i)}`, jurisdiction_text: state }),
    ),
    errors: 0,
    partyLabels: [],
    statusLabels: [],
  });

  async function stateFile(bucket: DataBucket, state: string): Promise<string[]> {
    const bytes = await bucket.getBytes(sourceFileKey(state, 'fec', 'rows'));
    expect(bytes, state).not.toBeNull();
    return gunzipSync(bytes ?? new Uint8Array())
      .toString('utf8')
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => BFilingSchema.parse(JSON.parse(line)).state);
  }

  it(
    'a national source is written per state',
    async () => {
      const bucket = memoryBucket();
      const result = await runFilings(filingsRunContext({ bucket, now: MONDAY }), {
        ...RUN,
        adapters: [national(() => stateRows('NC', 'WA', 'NC'))],
      });
      expect(result.outcomes[0]).toMatchObject({
        source: 'fec',
        state: 'US',
        outcome: 'full',
        rows: 3,
      });
      expect(await stateFile(bucket, 'NC')).toEqual(['NC', 'NC']);
      expect(await stateFile(bucket, 'WA')).toEqual(['WA']);
      expect(NATIONAL_ROW_STATES).toHaveLength(51);
      for (const state of NATIONAL_ROW_STATES) {
        if (state !== 'NC' && state !== 'WA') {
          expect(await stateFile(bucket, state)).toEqual([]);
        }
        const meta = await bucket.getJson(
          bucketKeys.stageMeta('s08-filings', state),
          StageMetaSchema,
        );
        expect(meta?.files.map((file) => file.name)).toEqual(['fec', 'fec_facts', 'fec_snapshot']);
        expect(meta?.files.find((file) => file.name === 'fec_facts')?.rows).toBe(0);
      }
      const nc = await bucket.getJson(sourceFileKey('NC', 'fec', 'snapshot'), SourceSnapshotSchema);
      expect(nc).toMatchObject({ state: 'NC', rows: 2 });
      // One attempt for the source, as the national state.
      expect((await readAttempts(bucket))['fec']).toMatchObject({ state: 'US', outcome: 'full' });
      expect(bucket.keys().some((key) => key.startsWith('stage-out/s08-filings/US/'))).toBe(false);
    },
    NATIONAL_TIMEOUT_MS,
  );

  it('a national row needs a state', () => {
    const built = buildFilingRows({ id: 'fec', state: 'US' }, stateRows('NC', 'PR', 'Texas', 'DC'));
    expect(built.rows.map((row) => row.state)).toEqual(['NC', 'DC']);
    expect(built.dropped).toBe(2);
    // The key is built with the row's state.
    for (const row of built.rows) {
      expect(row.source_key).toBe(
        filingKey({
          state: row.state,
          source: 'fec',
          electionDate: row.raw.election_date,
          officeText: row.raw.office_text,
          rawName: row.raw.name,
        }),
      );
    }
  });

  it(
    'a national row needs a state: dropped rows are counted in errors',
    async () => {
      const bucket = memoryBucket();
      const rows = (): ParseResult => {
        const good = stateRows(...Array.from({ length: 300 }, () => 'NC'));
        return { ...good, rows: [...good.rows, ...stateRows('PR', 'Texas').rows] };
      };
      const result = await runFilings(filingsRunContext({ bucket, now: MONDAY }), {
        ...RUN,
        adapters: [national(rows)],
      });
      expect(result.outcomes[0]).toMatchObject({ outcome: 'full', rows: 300, errors: 2 });
      expect(await stateFile(bucket, 'NC')).toHaveLength(300);
    },
    NATIONAL_TIMEOUT_MS,
  );

  it(
    'a refused national fetch changes no state',
    async () => {
      const bucket = memoryBucket();
      await runFilings(filingsRunContext({ bucket, now: MONDAY }), {
        ...RUN,
        adapters: [national(() => stateRows('NC'))],
      });
      const before = new Map<string, Uint8Array | null>();
      for (const state of NATIONAL_ROW_STATES) {
        for (const key of [
          sourceFileKey(state, 'fec', 'rows'),
          sourceFileKey(state, 'fec', 'snapshot'),
          bucketKeys.stageMeta('s08-filings', state),
        ]) {
          before.set(key, await bucket.getBytes(key));
        }
      }
      const refused = national(
        () => stateRows('NC'),
        () => Promise.reject(new FilingFetchError('disallowed')),
      );
      const result = await runFilings(
        filingsRunContext({ bucket, now: '2027-05-10T09:29:00.000Z', runId: 'refused-run' }),
        { ...RUN, adapters: [refused] },
      );
      expect(result.outcomes[0]).toMatchObject({ outcome: 'none', reason: 'disallowed' });
      expect(result.exitCode).toBe(1);
      const failed = await bucket.getJson(
        bucketKeys.stageFailed('s08-filings', 'US', 'refused-run'),
        SourceFailureSchema,
      );
      expect(failed).toMatchObject({ state: 'US', source: 'fec', reason: 'disallowed' });
      for (const [key, bytes] of before) {
        expect(await bucket.getBytes(key), key).toEqual(bytes);
      }
    },
    NATIONAL_TIMEOUT_MS,
  );

  it('the FEC is due on Mondays', () => {
    const fec = national(() => stateRows());
    const parse = { ...context(false), state: 'US' };
    const due = (now: string) =>
      dueReason({ adapter: fec, parse, now: new Date(now), lastAttemptAt: null, forced: false });
    expect(due('2027-06-07T09:29:00.000Z')).toBe('weekly');
    expect(due('2027-06-08T09:29:00.000Z')).toBeNull();
  });

  it(
    'a changed national source is published once, with an entry in every state',
    async () => {
      const bucket = memoryBucket();
      await bucket.putJson(
        bucketKeys.loaderInfo(),
        { schema_version: 1, schema_revision: 3, updated_at: '2027-05-01T00:00:00.000Z' },
        LoaderInfoSchema,
      );
      const result = await runFilings(filingsRunContext({ bucket, now: MONDAY }), {
        ...RUN,
        writerRevision: 3,
        adapters: [national(() => stateRows('NC', 'WA'))],
      });
      expect(result.publication).toEqual({
        status: 'published',
        version: '20270503T092900Z-filings',
      });
      const manifest = await bucket.getJson(
        'bundles/20270503T092900Z-filings/manifest.json',
        BundleManifestSchema,
      );
      expect(manifest?.filing_sources).toHaveLength(51);
      expect(manifest?.states).toEqual(NATIONAL_ROW_STATES);
      expect(
        manifest?.filing_sources
          .filter((entry) => entry.rows > 0)
          .map((entry) => [entry.source, entry.state, entry.snapshot, entry.rows]),
      ).toEqual([
        ['fec', 'NC', 'full', 1],
        ['fec', 'WA', 'full', 1],
      ]);
      expect((await readPublished(bucket))['fec']).toMatchObject({ state: 'US', rows: 2 });
      // The same rows the next week change nothing.
      const again = await runFilings(
        filingsRunContext({ bucket, now: '2027-05-10T09:29:00.000Z' }),
        {
          ...RUN,
          writerRevision: 3,
          adapters: [national(() => stateRows('NC', 'WA'))],
        },
      );
      expect(again.changedSources).toEqual([]);
      expect(again.publication).toEqual({ status: 'none' });
    },
    NATIONAL_TIMEOUT_MS,
  );
});
