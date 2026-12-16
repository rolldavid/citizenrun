import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  fixtureFilingRow,
  fixtureFilingSource,
  fixtureJobs,
  fixtureVersion,
  getTestDb,
  insertCandidacy,
  insertElection,
  loadFixture,
  putTestObject,
  resetStorage,
  snapshotCivic,
  testDataBucketClient,
  zzBundle,
  zzGeometry,
} from '../testing/index.ts';
import type { FixtureBundleInput } from '../testing/index.ts';
import { BundleRestageError, restageForMatch } from './load.ts';
import type { LoadResult } from './load.ts';
import { bucketReader } from './reader.ts';
import { clearStaging } from './stage.ts';
import { BundleStatsSchema } from './stats.ts';

// TEST-bundle-loader: a filings-only bundle runs the filing steps only, and a bundle
// with a filings or results file keeps those rows staged for J-filings.match (PIPE-loader step 9).

const TODAY = '2027-01-15';

function filingsVersion(minute: number): string {
  return fixtureVersion(`2027-01-15T07:${String(minute).padStart(2, '0')}:00Z`, 'filings');
}

function fullVersion(minute: number): string {
  return fixtureVersion(`2027-01-15T06:${String(minute).padStart(2, '0')}:00Z`, 'full');
}

/** Three ZZ filings rows of one source and its full entry. */
function filingsInput(minute: number, rows = 3): FixtureBundleInput {
  const filings = Array.from({ length: rows }, (_, n) =>
    fixtureFilingRow({ raw: { name: `Fixture Filer${String(n + 1)}` } }),
  );
  return {
    version: filingsVersion(minute),
    kind: 'filings',
    files: { filings },
    filingSources: [fixtureFilingSource('zz-list', rows)],
  };
}

async function staged(bundleId: string): Promise<{ file: string; n: number }[]> {
  return getTestDb().execute<{ file: string; n: number }>(
    sql`select file, count(*)::int as n from staging.bundle_rows
        where bundle_id = ${bundleId}::uuid group by file order by file collate "C"`,
    'objects',
  );
}

async function stagedRowsOf(bundleId: string): Promise<unknown[]> {
  return getTestDb().execute(
    sql`select file, line, id, source_key, data from staging.bundle_rows
        where bundle_id = ${bundleId}::uuid order by file collate "C", line`,
    'objects',
  );
}

async function matchJobs(bundleId: string): Promise<unknown[]> {
  return (await fixtureJobs(getTestDb(), 'filings.match')).filter(
    (data) => (data as { bundleId: string }).bundleId === bundleId,
  );
}

function failed(result: LoadResult): { name: string; detail: string | null }[] {
  return result.stats.gates
    .filter((gate) => !gate.passed)
    .map((gate) => ({ name: gate.name, detail: gate.detail }));
}

beforeEach(async () => {
  await resetStorage();
  await clearStaging(getTestDb());
});

describe('loadBundle with filings', () => {
  it('a filings bundle runs the filing steps only', async () => {
    const db = getTestDb();
    const before = await snapshotCivic(db);
    const { bundleId, result } = await loadFixture(db, filingsInput(0));
    expect(failed(result)).toEqual([]);
    expect(result.status).toBe('loaded');
    expect(await snapshotCivic(db)).toEqual(before);

    const [row] = await db.execute<{ status: string; stats: unknown }>(
      sql`select status, stats from data_bundles where id = ${bundleId}::uuid`,
      'objects',
    );
    expect(row?.status).toBe('loaded');
    const stats = BundleStatsSchema.parse(row?.stats);
    expect(Object.keys(row?.stats as object).sort()).toEqual(
      [
        'counts',
        'datasets',
        'gates',
        'geometry_version',
        'holds',
        'match',
        'matched_at',
        'notices',
        'schema_version',
        'two_source_fields',
      ].sort(),
    );
    expect(stats).toMatchObject({
      geometry_version: null,
      counts: {},
      holds: [],
      datasets: {},
      two_source_fields: 0,
      notices: { deadline_changed: 0, new_candidacies: 0 },
      matched_at: null,
      match: null,
    });
    expect(typeof stats.schema_version).toBe('number');
    expect(stats.gates.map((gate) => gate.name)).toEqual([
      'schema_compatible',
      'pipeline_checks',
      'checksums',
      'schema_valid',
      'references',
      'personal_data',
    ]);
    expect(await staged(bundleId)).toEqual([
      { file: 'filing_sources', n: 1 },
      { file: 'filings', n: 3 },
    ]);
    expect(await matchJobs(bundleId)).toEqual([{ bundleId, approved: false }]);
    expect(await fixtureJobs(db, 'score.offices')).toEqual([]);
  });

  it('stages each filing with the candidacy id of its key and each source by source and state', async () => {
    const db = getTestDb();
    const input = filingsInput(1, 1);
    const { bundleId } = await loadFixture(db, input);
    const rows = await db.execute<{
      file: string;
      line: number;
      source_key: string;
      has_id: boolean;
    }>(
      sql`select file, line, source_key, id is not null as has_id from staging.bundle_rows
          where bundle_id = ${bundleId}::uuid order by file collate "C", line`,
      'objects',
    );
    const key = input.files.filings?.[0]?.filing_key;
    expect(rows).toEqual([
      { file: 'filing_sources', line: 0, source_key: 'zz-list|ZZ', has_id: false },
      { file: 'filings', line: 1, source_key: key, has_id: true },
    ]);
  });

  it('filings bundles skip the shrink gate', { timeout: 120_000 }, async () => {
    const db = getTestDb();
    const election = await insertElection(db);
    for (let n = 0; n < 500; n += 1) {
      await insertCandidacy(db, { electionId: election.id });
    }
    const { result } = await loadFixture(db, filingsInput(2, 1));
    expect(result.status).toBe('loaded');
    expect(result.stats.gates.some((gate) => gate.name.startsWith('shrink'))).toBe(false);
  });

  it('a filings row with an unknown key rejects the bundle, by file and line only', async () => {
    const db = getTestDb();
    const input = filingsInput(3);
    const rows = input.files.filings ?? [];
    rows[1] = { ...rows[1], fixture_extra: 'Fixture Marker Value' };
    const { bundleId, result } = await loadFixture(db, input);
    expect(result.status).toBe('rejected');
    expect(failed(result)).toEqual([{ name: 'schema_valid', detail: 'filings:2' }]);
    expect(JSON.stringify(result.stats)).not.toContain('Fixture Marker Value');
    expect(await staged(bundleId)).toEqual([]);
    expect(await matchJobs(bundleId)).toEqual([]);
  });

  it('an address-shaped value rejects the bundle', async () => {
    const db = getTestDb();
    const input = filingsInput(4);
    const rows = input.files.filings ?? [];
    const first = rows[0] as { raw: Record<string, unknown> };
    first.raw = { ...first.raw, district_text: 'Fixture 12 Main Street' };
    const { bundleId, result } = await loadFixture(db, input);
    expect(result.status).toBe('rejected');
    expect(failed(result)).toEqual([
      { name: 'personal_data', detail: 'filings:1 raw.district_text' },
    ]);
    expect(JSON.stringify(result.stats)).not.toContain('Main Street');
    expect(await staged(bundleId)).toEqual([]);
  });

  it('a flipped byte in the filings file rejects it', async () => {
    const db = getTestDb();
    const { bundleId, result } = await loadFixture(db, {
      ...filingsInput(5),
      corrupt: { file: 'filings', mode: 'flip_byte' },
    });
    expect(result.status).toBe('rejected');
    // Lines read before the damaged block may fail their schema too; checksums fails first.
    expect(failed(result)[0]?.name).toBe('checksums');
    expect(await staged(bundleId)).toEqual([]);
  });

  it('a filings bundle carrying another file is not compatible', async () => {
    const db = getTestDb();
    const input = filingsInput(6);
    const { result } = await loadFixture(db, {
      ...input,
      files: { ...input.files, results: zzBundle({ today: TODAY, results: 1 }).results ?? [] },
    });
    expect(result.status).toBe('rejected');
    expect(failed(result)).toEqual([
      { name: 'schema_compatible', detail: 'file results not supported' },
    ]);
  });

  it('staged filings, results and filing sources stay for the match', async () => {
    const db = getTestDb();
    const filings = [fixtureFilingRow()];
    const { bundleId, result } = await loadFixture(db, {
      version: fullVersion(0),
      files: { ...zzBundle({ today: TODAY, results: 1 }), filings },
      geometry: zzGeometry(),
      filingSources: [fixtureFilingSource('zz-list', 1)],
    });
    expect(failed(result)).toEqual([]);
    expect(result.status).toBe('loaded');
    const files = (await staged(bundleId)).map((row) => row.file);
    expect(files).toEqual(['filing_sources', 'filings', 'results']);
    expect(result.stats.counts.filings).toBeUndefined();
    expect(result.stats.counts.results?.rows).toBeGreaterThan(0);
  });

  it('a full bundle with a filings or results file enqueues filings.match; one with neither does not', async () => {
    const db = getTestDb();
    const withResults = await loadFixture(db, {
      version: fullVersion(1),
      files: zzBundle({ today: TODAY, results: 1 }),
      geometry: zzGeometry(),
    });
    expect(withResults.result.status).toBe('loaded');
    expect(await matchJobs(withResults.bundleId)).toEqual([
      { bundleId: withResults.bundleId, approved: false },
    ]);
    const neither = await loadFixture(db, {
      version: fullVersion(2),
      files: zzBundle({ today: TODAY }),
      geometry: zzGeometry(),
    });
    expect(neither.result.status).toBe('loaded');
    expect(await matchJobs(neither.bundleId)).toEqual([]);
    expect(await staged(neither.bundleId)).toEqual([]);
  });

  it('an approved load passes approved to the match', async () => {
    const db = getTestDb();
    const { bundleId } = await loadFixture(db, filingsInput(7), { approved: true });
    expect(await matchJobs(bundleId)).toEqual([{ bundleId, approved: true }]);
  });

  it('restaging after a crash', async () => {
    const db = getTestDb();
    const input = filingsInput(8);
    const { bundleId, manifestKey } = await loadFixture(db, input);
    const before = await stagedRowsOf(bundleId);
    expect(before).toHaveLength(4);
    // An unlogged table is empty after a crash.
    await db.execute(sql`truncate staging.bundle_rows`);
    const reader = bucketReader(testDataBucketClient(), manifestKey);
    await restageForMatch(db, reader, 'manifest.json', bundleId);
    expect(await stagedRowsOf(bundleId)).toEqual(before);
    // Restaging twice replaces the rows instead of adding to them.
    await restageForMatch(db, reader, 'manifest.json', bundleId);
    expect(await stagedRowsOf(bundleId)).toEqual(before);

    // The file's bytes changed since the load: a permanent failure, and nothing stays staged.
    await putTestObject(
      'data',
      `bundles/${input.version}/filings.ndjson.gz`,
      Buffer.from('not the loaded bytes'),
      'application/gzip',
    );
    await expect(restageForMatch(db, reader, 'manifest.json', bundleId)).rejects.toBeInstanceOf(
      BundleRestageError,
    );
    expect(await stagedRowsOf(bundleId)).toEqual([]);
  });

  it('restaging keeps the staged rows of other bundles', async () => {
    const db = getTestDb();
    const first = await loadFixture(db, filingsInput(10));
    const rowsOfFirst = await stagedRowsOf(first.bundleId);
    // A second bundle's restage must not touch the first one's rows; its own manifest is read.
    const second = await loadFixture(db, filingsInput(11));
    // The second load cleared the first bundle's rows (PIPE-loader step 2): restage the first,
    // then the second, whose restage leaves the first one's rows alone.
    await restageForMatch(
      db,
      bucketReader(testDataBucketClient(), first.manifestKey),
      'manifest.json',
      first.bundleId,
    );
    await restageForMatch(
      db,
      bucketReader(testDataBucketClient(), second.manifestKey),
      'manifest.json',
      second.bundleId,
    );
    expect(await stagedRowsOf(first.bundleId)).toEqual(rowsOfFirst);
    expect(await stagedRowsOf(second.bundleId)).toHaveLength(4);
  });
});
