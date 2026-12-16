import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import {
  BundleManifestSchema,
  FILE_FIRST_REVISION,
  LOADER_SCHEMA_REVISION,
} from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  fixtureEnqueue,
  fixtureJobs,
  fixtureVersion,
  getTestDb,
  putTestObject,
  resetStorage,
  snapshotCivic,
  testDataBucketClient,
  testMediaStore,
  writeFixtureBundle,
  zzBundle,
  zzGeometry,
} from '../testing/index.ts';
import { createMediaAssetWriter } from './assets.ts';
import { insertLoadingBundle, loadBundle } from './load.ts';
import type { LoadResult } from './load.ts';
import { bucketReader } from './reader.ts';
import { clearStaging } from './stage.ts';
import { DEFERRED_FILES } from './tables.ts';

// D-958: a full bundle may carry a file whose load step does not exist yet. Filings left that list
// when their load step was built: a full bundle's filings are checked line by line and staged for
// J-filings.match, and the load itself writes no filing (PIPE-loader step 9).

const TODAY = '2027-01-15';
const NOW = new Date('2027-01-15T06:00:00Z');
const FILING_KEY = 'ZZ|zz-fixture|2028-03-07|fixture county commissioner district 1|Fixture Person';

function filingRow(n: number): Record<string, unknown> {
  const key = `${FILING_KEY} ${String(n)}`;
  return {
    source_key: key,
    filing_key: key,
    source: 'zz-fixture',
    state: 'ZZ',
    election_kind: 'primary',
    office_hint: 'zz-fixture-county-commissioner-district-1',
    raw: {
      name: 'Fixture Person',
      first_name: 'Fixture',
      middle_name: null,
      last_name: 'Person',
      suffix: null,
      office_text: 'Fixture County Commissioner District 1',
      district_text: 'District 1',
      jurisdiction_text: 'Fixture County',
      party: 'nonpartisan',
      filed_on: '2027-12-04',
      status: 'filed',
      election_date: '2028-03-07',
      source_url: 'https://example.test/fixture-candidate-list.csv',
    },
  };
}

type Options = {
  readonly revision: number;
  readonly lines: readonly string[];
  readonly wrongSha?: boolean;
};

/** Writes the ZZ bundle at `minute`, adds filings.ndjson.gz with `lines` and lists it in the manifest at `revision`, then loads it. */
async function loadWithFilings(
  minute: number,
  opts: Options,
): Promise<{ bundleId: string; result: LoadResult }> {
  const db = getTestDb();
  const version = fixtureVersion(`2027-01-15T06:${String(minute).padStart(2, '0')}:00Z`, 'full');
  const { manifestKey, manifest } = await writeFixtureBundle({
    version,
    files: zzBundle({ today: TODAY }),
    geometry: zzGeometry(),
  });
  const gz = gzipSync(Buffer.from(opts.lines.map((line) => `${line}\n`).join(''), 'utf8'));
  await putTestObject('data', `bundles/${version}/filings.ndjson.gz`, gz, 'application/gzip');
  const listed = BundleManifestSchema.parse({
    ...manifest,
    schema_revision: opts.revision,
    files: [
      ...manifest.files,
      {
        name: 'filings',
        state: null,
        path: 'filings.ndjson.gz',
        sha256:
          opts.wrongSha === true ? '0'.repeat(64) : createHash('sha256').update(gz).digest('hex'),
        bytes: gz.length,
        rows: opts.lines.length,
      },
    ],
  });
  await putTestObject('data', manifestKey, Buffer.from(JSON.stringify(listed)), 'application/json');
  const bundleId = await db.transaction((tx) => insertLoadingBundle(tx, { version, kind: 'full' }));
  if (bundleId === null) {
    throw new Error('A bundle of this version already exists.');
  }
  const result = await loadBundle(
    db,
    bucketReader(testDataBucketClient(), manifestKey),
    'manifest.json',
    {
      bundleId,
      approved: false,
      now: NOW,
      enqueue: await fixtureEnqueue(),
      media: createMediaAssetWriter(testMediaStore()),
    },
  );
  return { bundleId, result };
}

function failedGates(result: LoadResult): { name: string; detail: string | null }[] {
  return result.stats.gates
    .filter((gate) => !gate.passed)
    .map((gate) => ({ name: gate.name, detail: gate.detail }));
}

async function filingChanges(bundleId: string): Promise<number> {
  const [row] = await getTestDb().execute<{ n: number }>(
    sql`select count(*)::int as n from bundle_changes
        where bundle_id = ${bundleId}::uuid and table_name like '%filing%'
          and table_name <> 'filing_tracks'`,
    'objects',
  );
  return row?.n ?? -1;
}

beforeEach(async () => {
  await resetStorage();
  await clearStaging(getTestDb());
});

async function stagedFilings(bundleId: string): Promise<number> {
  const [row] = await getTestDb().execute<{ n: number }>(
    sql`select count(*)::int as n from staging.bundle_rows
        where bundle_id = ${bundleId}::uuid and file = 'filings'`,
    'objects',
  );
  return row?.n ?? -1;
}

describe('filings in a full bundle', () => {
  it('no file is deferred, and filings are read from their own revision, at or below the loader', () => {
    expect([...DEFERRED_FILES]).toEqual([]);
    expect(FILE_FIRST_REVISION.filings).toBeLessThanOrEqual(LOADER_SCHEMA_REVISION);
  });

  it('a bundle carrying filings loads, stages them for the match and loads no filing', async () => {
    const lines = [1, 2, 3].map((n) => JSON.stringify(filingRow(n)));
    const { bundleId, result } = await loadWithFilings(0, {
      revision: LOADER_SCHEMA_REVISION,
      lines,
    });
    expect(failedGates(result)).toEqual([]);
    expect(result.status).toBe('loaded');
    expect(result.stats.counts['deferred:filings']).toBeUndefined();
    expect(result.stats.counts.filings).toBeUndefined();
    expect(await filingChanges(bundleId)).toBe(0);
    expect(await stagedFilings(bundleId)).toBe(3);
    const matches = (await fixtureJobs(getTestDb(), 'filings.match')).filter(
      (data) => (data as { bundleId: string }).bundleId === bundleId,
    );
    expect(matches).toEqual([{ bundleId, approved: false }]);
  });

  it('the bundle at the first revision of filings is accepted too', async () => {
    const { bundleId, result } = await loadWithFilings(1, {
      revision: FILE_FIRST_REVISION.filings,
      lines: [JSON.stringify(filingRow(1))],
    });
    expect(failedGates(result)).toEqual([]);
    expect(result.status).toBe('loaded');
    expect(await stagedFilings(bundleId)).toBe(1);
  });

  it('a filings line that fails its row schema fails schema_valid by file and line', async () => {
    const db = getTestDb();
    const before = await snapshotCivic(db);
    const bad = { ...filingRow(2), filing_key: 'not the source key' };
    const { result } = await loadWithFilings(2, {
      revision: LOADER_SCHEMA_REVISION,
      lines: [JSON.stringify(filingRow(1)), JSON.stringify(bad), '{not json'],
    });
    expect(result.status).toBe('rejected');
    expect(failedGates(result)).toEqual([{ name: 'schema_valid', detail: 'filings:2, filings:3' }]);
    expect(await snapshotCivic(db)).toEqual(before);
  });

  it('a filings file whose checksum differs fails checksums', async () => {
    const { result } = await loadWithFilings(3, {
      revision: LOADER_SCHEMA_REVISION,
      lines: [JSON.stringify(filingRow(1))],
      wrongSha: true,
    });
    expect(result.status).toBe('rejected');
    expect(failedGates(result).map((gate) => gate.name)).toEqual(['checksums']);
  });

  it('a bundle below the first revision of filings that lists it is refused', async () => {
    const { result } = await loadWithFilings(4, {
      revision: FILE_FIRST_REVISION.filings - 1,
      lines: [JSON.stringify(filingRow(1))],
    });
    expect(result.status).toBe('rejected');
    expect(failedGates(result)).toEqual([
      { name: 'schema_compatible', detail: 'file filings not supported' },
    ]);
  });
});
