import { BUNDLE_SCHEMA_REVISION } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SAMPLE_MANIFEST_PATH } from '../seed/steps/020-sample-bundle.ts';
import {
  fixtureEnqueue,
  fixtureJobs,
  getTestDb,
  resetStorage,
  testMediaStore,
} from '../testing/index.ts';
import { createMediaAssetWriter } from './assets.ts';
import { insertLoadingBundle, loadBundle } from './load.ts';
import { diskReader } from './reader.ts';

// TEST-bundle-loader `loads the sample bundle`: loadBundle on the committed sample folder. The
// case's J-score.offices half arrives with that job.

const NOW = new Date('2027-03-05T12:00:00.000Z');
const LOAD_TIMEOUT_MS = 300_000;

async function count(table: string): Promise<number> {
  const [row] = await getTestDb().execute<{ n: number }>(
    sql`select count(*)::int as n from ${sql.identifier(table)}`,
    'objects',
  );
  return row?.n ?? -1;
}

/** The live rows a sample file loads into: power_phrases into the powers it names. */
async function rowsOf(file: string): Promise<number> {
  if (file === 'power_phrases') {
    const [row] = await getTestDb().execute<{ n: number }>(
      sql`select count(*)::int as n from powers where cardinality(phrases) > 0`,
      'objects',
    );
    return row?.n ?? -1;
  }
  return count(file);
}

/** The bundle's rows of one file still in staging. */
async function stagedRows(bundleId: string, file: string): Promise<number> {
  const [row] = await getTestDb().execute<{ n: number }>(
    sql`select count(*)::int as n from staging.bundle_rows
        where bundle_id = ${bundleId}::uuid and file = ${file}`,
    'objects',
  );
  return row?.n ?? -1;
}

/**
 * Manifest counts against table rows, for the files a table loads; a `filings` file loads no table:
 * its rows stay staged for J-filings.match (PIPE-loader step 9).
 */
async function expectLoaded(
  bundleId: string,
  files: readonly { name: string; rows: number }[],
): Promise<void> {
  for (const file of files) {
    if (file.name === 'filings') {
      expect(await stagedRows(bundleId, 'filings'), file.name).toBe(file.rows);
    } else {
      expect(await rowsOf(file.name), file.name).toBe(file.rows);
    }
  }
}

type PowerState = { id: string; phrases: string[]; search: string | null };
let powersBefore: PowerState[] = [];

beforeEach(async () => {
  await resetStorage();
  powersBefore = await getTestDb().execute<PowerState>(
    sql`select id, phrases, search::text as search from powers`,
    'objects',
  );
});

// powers is a reference table the harness keeps between tests: the sample's phrases are undone.
afterEach(async () => {
  await getTestDb().execute(
    sql`update powers p set phrases = s.phrases, search = s.search::tsvector
        from (select * from jsonb_to_recordset(${JSON.stringify(powersBefore)}::jsonb)
              as x(id text, phrases text[], search text)) s
        where p.id = s.id`,
  );
});

describe('the loader on the sample bundle', () => {
  it('loads the sample bundle', { timeout: LOAD_TIMEOUT_MS }, async () => {
    const db = getTestDb();
    const reader = diskReader(SAMPLE_MANIFEST_PATH);
    const manifest = await reader.readManifest('manifest.json');
    const geometry = await reader.readManifest('../geometry/manifest.json');
    const bundleId = await db.transaction((tx) =>
      insertLoadingBundle(tx, { version: manifest.version, kind: 'full' }),
    );
    if (bundleId === null) throw new Error('No bundle row.');
    const result = await loadBundle(db, reader, 'manifest.json', {
      bundleId,
      approved: false,
      now: NOW,
      enqueue: await fixtureEnqueue(),
      media: createMediaAssetWriter(testMediaStore()),
    });
    expect(result.status).toBe('loaded');

    await expectLoaded(bundleId, manifest.files);
    // A bundle with a filings or a results file keeps those rows staged and queues one match.
    const matchFiles = manifest.files.filter(
      (file) => file.name === 'filings' || file.name === 'results',
    );
    for (const file of matchFiles) {
      expect(await stagedRows(bundleId, file.name), file.name).toBe(file.rows);
    }
    const matches = (await fixtureJobs(db, 'filings.match')).filter(
      (data) => (data as { bundleId: string }).bundleId === bundleId,
    );
    expect(matches).toEqual(matchFiles.length === 0 ? [] : [{ bundleId, approved: false }]);
    const zip = geometry.files.find((file) => file.name === 'zip_centroids');
    expect(await count('zip_centroids')).toBe(zip?.rows);

    const [bare] = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from districts d
          where d.geometry_quality = 'exact'
            and not exists (select 1 from district_parts p where p.district_id = d.id)`,
      'objects',
    );
    expect(bare?.n).toBe(0);

    const withPowers = (
      await db.execute<{ id: string }>(
        sql`select distinct office_id::text as id from office_powers order by 1`,
        'objects',
      )
    ).map((row) => row.id);
    expect(withPowers.length).toBeGreaterThan(0);
    const queued = new Set<string>();
    for (const data of await fixtureJobs(db, 'score.issues')) {
      const { scope, officeIds } = data as { scope: string; officeIds: string[] };
      expect(scope).toBe('offices');
      for (const id of officeIds) queued.add(id);
    }
    expect([...queued].sort()).toEqual(withPowers);
  });

  // TEST-bundle-loader `the sample bundle is labelled` (PIPE-loader-completeness): the committed
  // sample keeps its own revision, and its load labels every office.
  it('the sample bundle is labelled', { timeout: LOAD_TIMEOUT_MS }, async () => {
    const db = getTestDb();
    const reader = diskReader(SAMPLE_MANIFEST_PATH);
    const manifest = await reader.readManifest('manifest.json');
    expect(manifest.files.some((file) => file.name === 'field_report_resolutions')).toBe(false);
    const bundleId = await db.transaction((tx) =>
      insertLoadingBundle(tx, { version: manifest.version, kind: 'full' }),
    );
    if (bundleId === null) throw new Error('No bundle row.');
    const result = await loadBundle(db, reader, 'manifest.json', {
      bundleId,
      approved: false,
      now: NOW,
      enqueue: await fixtureEnqueue(),
      media: createMediaAssetWriter(testMediaStore()),
    });
    expect(result.status).toBe('loaded');
    const [labels] = await db.execute<{ live: number; unlabelled: number }>(
      sql`select count(*)::int as live, count(*) filter (where completeness is null)::int as unlabelled
          from offices where retired_at is null`,
      'objects',
    );
    expect(labels?.live).toBeGreaterThan(0);
    expect(labels?.unlabelled).toBe(0);
  });

  it('the sample loads at its committed revision', { timeout: LOAD_TIMEOUT_MS }, async () => {
    const db = getTestDb();
    const reader = diskReader(SAMPLE_MANIFEST_PATH);
    const manifest = await reader.readManifest('manifest.json');
    // The sample's full folder stays at revision 2 until it is rebuilt from a bundle that carries
    // filings; the loader accepts any revision up to its own (D-958).
    expect(manifest.schema_revision).toBe(2);
    expect(manifest.schema_revision).toBeLessThanOrEqual(BUNDLE_SCHEMA_REVISION);
    const bundleId = await db.transaction((tx) =>
      insertLoadingBundle(tx, { version: manifest.version, kind: 'full' }),
    );
    if (bundleId === null) throw new Error('No bundle row.');
    const result = await loadBundle(db, reader, 'manifest.json', {
      bundleId,
      approved: false,
      now: NOW,
      enqueue: await fixtureEnqueue(),
      media: createMediaAssetWriter(testMediaStore()),
    });
    expect(result.status).toBe('loaded');
    const names = manifest.files.map((file) => file.name);
    expect(names).toEqual(expect.arrayContaining(['results', 'power_phrases', 'search_synonyms']));
    await expectLoaded(bundleId, manifest.files);
    const [searchable] = await db.execute<{ n: number; all: number }>(
      sql`select count(*) filter (where search is not null)::int as n, count(*)::int as all
          from powers`,
      'objects',
    );
    expect(searchable?.n).toBe(searchable?.all);
    expect(searchable?.n).toBeGreaterThan(0);
    const bands = await db.execute<{ zoom_band: number }>(
      sql`select distinct zoom_band from district_display order by 1`,
      'objects',
    );
    expect(bands.map((row) => row.zoom_band)).toEqual([0, 1, 2, 3]);
  });
});
