import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Tx } from '../client.ts';
import {
  fixtureEnqueue,
  fixtureFilingRow,
  fixtureFilingSource,
  fixtureJobs,
  fixtureVersion,
  getTestDb,
  loadFixture,
  resetDb,
  resetStorage,
  zzBundle,
  zzGeometry,
} from '../testing/index.ts';
import type { FixtureBundleInput } from '../testing/index.ts';
import { matchFilings } from './match.ts';
import { emptyStaging, releaseStaging } from './staging-room.ts';
import type { StagingTable } from './staging-room.ts';

// The room of the staging tables around a load (PIPE-loader).

const TODAY = '2027-01-15';
const OTHER = '0195a7e0-0000-7000-8000-00000000000b';
/** Well above what a fixture edition takes, so that a table that kept these rows shows. */
const LARGE = 8_000_000;
const TIMEOUT = 120_000;

/** A small full edition; without results no match follows its load. */
function edition(minute: number, results = false): FixtureBundleInput {
  return {
    version: fixtureVersion(`2027-01-15T06:${String(minute).padStart(2, '0')}:00Z`, 'full'),
    files: zzBundle({ today: TODAY, ...(results ? { results: 1 } : {}) }),
    geometry: zzGeometry(),
  };
}

function filingsEdition(minute: number): FixtureBundleInput {
  return {
    version: fixtureVersion(`2027-01-15T07:${String(minute).padStart(2, '0')}:00Z`, 'filings'),
    kind: 'filings',
    files: { filings: [fixtureFilingRow({ raw: { name: 'Fixture Filer' } })] },
    filingSources: [fixtureFilingSource('zz-list', 1)],
  };
}

/** The rows a larger edition left behind. */
async function leaveRows(bundleId = OTHER): Promise<void> {
  await getTestDb().execute(
    sql`insert into staging.bundle_rows (bundle_id, file, line, source_key, data)
        select ${bundleId}::uuid, 'offices', n, 'left-' || n, jsonb_build_object('text', repeat('fixture ', 60))
        from generate_series(1, 20000) n`,
  );
}

async function sizeOf(table: StagingTable): Promise<number> {
  const [row] = await getTestDb().execute<{ bytes: number }>(
    sql`select pg_relation_size(${`staging.${table}`}::regclass)::float8 as bytes`,
    'objects',
  );
  return row?.bytes ?? -1;
}

async function rowsOf(bundleId: string): Promise<number> {
  const [row] = await getTestDb().execute<{ n: number }>(
    sql`select count(*)::int as n from staging.bundle_rows where bundle_id = ${bundleId}::uuid`,
    'objects',
  );
  return row?.n ?? -1;
}

/** Runs `body` while another session reads the staging tables, as a dump does from start to end. */
async function whileRead<T>(body: () => Promise<T>): Promise<T> {
  return getTestDb().transaction(async (tx: Tx) => {
    await tx.execute(
      sql`lock table staging.bundle_rows, staging.district_geometry in access share mode`,
    );
    return body();
  });
}

beforeEach(async () => {
  await resetDb();
  await resetStorage();
  await emptyStaging(getTestDb(), 'bundle_rows');
  await emptyStaging(getTestDb(), 'district_geometry');
});

describe('the room of the staging tables', () => {
  it('a load after a failed one starts with empty files', { timeout: TIMEOUT }, async () => {
    const db = getTestDb();
    const enqueue = await fixtureEnqueue();
    let during = -1;
    await expect(
      loadFixture(db, edition(1), {
        enqueue: () => Promise.reject(new Error('Fixture failure')),
      }),
    ).rejects.toThrow('Fixture failure');
    await leaveRows();
    const before = await sizeOf('bundle_rows');
    expect(before).toBeGreaterThan(LARGE);

    const { bundleId, result } = await loadFixture(db, edition(2), {
      enqueue: async (...args) => {
        during = await sizeOf('bundle_rows');
        return enqueue(...args);
      },
    });
    expect(result.status).toBe('loaded');
    // The rows of the failed edition gave their room back before the first row was staged.
    expect(during).toBeGreaterThan(0);
    expect(during).toBeLessThan(LARGE);
    expect(await rowsOf(OTHER)).toBe(0);
    // No match follows, so nothing is left of this edition either.
    expect(await rowsOf(bundleId)).toBe(0);
    expect(await sizeOf('bundle_rows')).toBe(0);
    expect(await sizeOf('district_geometry')).toBe(0);
  });

  it('a load goes on while another session reads the tables', { timeout: TIMEOUT }, async () => {
    const db = getTestDb();
    await leaveRows();
    const { bundleId, result } = await whileRead(() => loadFixture(db, edition(3)));
    expect(result.status).toBe('loaded');
    expect(await rowsOf(OTHER)).toBe(0);
    expect(await rowsOf(bundleId)).toBe(0);
    // The reader kept the files; the next release takes them.
    expect(await sizeOf('bundle_rows')).toBeGreaterThan(LARGE);
    await releaseStaging(db, 'bundle_rows');
    expect(await sizeOf('bundle_rows')).toBe(0);
  });

  it('a waiting match keeps its rows and gives their room back', { timeout: TIMEOUT }, async () => {
    const db = getTestDb();
    await leaveRows();
    const { bundleId, result } = await loadFixture(db, filingsEdition(1));
    expect(result.status).toBe('loaded');
    expect(await fixtureJobs(db, 'filings.match')).toHaveLength(1);
    expect(await rowsOf(bundleId)).toBe(2);
    await releaseStaging(db, 'bundle_rows');
    expect(await rowsOf(bundleId)).toBe(2);

    await matchFilings(db, bundleId, {
      approved: false,
      now: new Date('2027-01-15T08:00:00Z'),
      enqueue: await fixtureEnqueue(),
    });
    expect(await rowsOf(bundleId)).toBe(0);
    expect(await sizeOf('bundle_rows')).toBe(0);
  });

  it('the results of a full load stay for its match', { timeout: TIMEOUT }, async () => {
    const db = getTestDb();
    const { bundleId, result } = await loadFixture(db, edition(4, true));
    expect(result.status).toBe('loaded');
    expect(await rowsOf(bundleId)).toBeGreaterThan(0);
    expect(await sizeOf('bundle_rows')).toBeGreaterThan(0);
  });
});
