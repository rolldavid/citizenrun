import { civicId, electionKey, officeholderKey, rosterPersonKey } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, expect, it } from 'vitest';
import {
  fixtureVersion,
  getTestDb,
  insertDataBundle,
  insertSuppression,
  loadFixture,
  resetStorage,
  testDataBucketClient,
  testMediaStore,
  writeFixtureBundle,
  zzBundle,
  zzGeometry,
} from '../testing/index.ts';
import { ZZ_DISTRICTS } from '../testing/bundle-fixtures.ts';
import type { FixtureRows } from '../testing/index.ts';
import { createMediaAssetWriter } from './assets.ts';
import { listChangedOffices } from './holds.ts';
import { prepareLoad } from './prepare.ts';
import { bucketReader } from './reader.ts';
import { clearStaging } from './stage.ts';

// The offices each kind of change finds (T-offices), one office a case.

const TODAY = '2027-01-15';
const NOW = new Date('2027-01-15T06:00:00Z');
const LATER = new Date('2027-01-16T06:00:00Z');
const LAST_DAY = '2027-01-10';
const PROOF = {
  source_url: 'https://example.test/fixture-notice',
  quote: 'Fixture notice',
  confidence: 'high',
  checked_at: '2027-01-16T05:00:00.000Z',
};

type Row = Record<string, unknown>;

const seat = (n: number): string => `zz-fixture-seat-${String(n).padStart(3, '0')}`;
const holderOf = (n: number): string =>
  rosterPersonKey(seat(n), `fixture-holder-${String(n).padStart(3, '0')}`);

function rowsOf(rows: FixtureRows, file: keyof FixtureRows): Row[] {
  const found = rows[file];
  if (found === undefined) {
    throw new Error('No such file in the fixture.');
  }
  return found;
}

/** The first row of a file that is about seat `n`. */
function rowOf(rows: FixtureRows, file: keyof FixtureRows, n: number): Row {
  const found = rowsOf(rows, file).find((row) =>
    String(row.office_key ?? row.election_key ?? row.source_key).startsWith(seat(n)),
  );
  if (found === undefined) {
    throw new Error('No row of this seat.');
  }
  return found;
}

function without(rows: FixtureRows, file: keyof FixtureRows, row: Row): void {
  rows[file] = rowsOf(rows, file).filter((other) => other !== row);
}

/** Puts seats under the fixture city and gives it its last day, or none. */
function endCity(rows: FixtureRows, day: string | null): void {
  const city = rowsOf(rows, 'jurisdictions').find((row) => row.kind === 'city');
  if (city === undefined) {
    throw new Error('No city in the fixture.');
  }
  city.ended_on = day;
  city.field_meta = day === null ? {} : { ended_on: PROOF };
  for (const n of [23, 24, 25]) {
    Object.assign(rowOf(rows, 'offices', n), {
      jurisdiction_key: city.source_key,
      district_key: ZZ_DISTRICTS.cedar,
    });
  }
}

beforeEach(async () => {
  await resetStorage();
  await clearStaging(getTestDb());
});

it('each kind of change finds its offices and no other', { timeout: 60_000 }, async () => {
  const db = getTestDb();
  // Enough offices that the three holders the file loses are no fault of the file (`shrink`).
  const first = zzBundle({ today: TODAY, offices: 80, results: 1 });
  endCity(first, null);
  const next = structuredClone(first);
  endCity(next, LAST_DAY);
  // The first edition knows neither the second election of seat 8 nor seat 28.
  without(first, 'filing_tracks', rowOf(first, 'filing_tracks', 8));
  without(first, 'elections', rowOf(first, 'elections', 8));
  for (const file of ['offices', 'office_powers', 'officeholders', 'results'] as const) {
    without(first, file, rowOf(first, file, 28));
  }
  for (const file of ['filing_tracks', 'elections'] as const) {
    without(first, file, rowOf(first, file, 28));
    without(first, file, rowOf(first, file, 28));
  }
  const loaded = await loadFixture(
    db,
    { version: fixtureVersion(NOW.toISOString(), 'full'), files: first, geometry: zzGeometry() },
    { now: NOW },
  );
  expect(loaded.result.status).toBe('loaded');

  // Its own columns: 2 is an admin's title, 4 a suppressed place, 6 an admin's number of seats.
  rowOf(next, 'offices', 1).title = 'Fixture Title';
  rowOf(next, 'offices', 2).title = 'Fixture Title';
  await db.execute(
    sql`update offices set overrides = '{"title": {}}' where source_key = ${seat(2)}`,
  );
  rowOf(next, 'offices', 3).meeting_times = ['evenings'];
  rowOf(next, 'offices', 4).where_to_file = 'Fixture Clerk';
  await insertSuppression(db, {
    targetTable: 'offices',
    targetKey: seat(4),
    field: 'where_to_file',
    reason: 'address_removal',
  });
  rowOf(next, 'offices', 5).seats_known = false;
  rowOf(next, 'offices', 6).seats_known = false;
  await db.execute(
    sql`update offices set overrides = '{"seats": {}}' where source_key = ${seat(6)}`,
  );
  // Its elections and tracks: a re-check of 11 moves only its proof.
  rowOf(next, 'elections', 7).turnout_class = 'presidential_general';
  rowOf(next, 'filing_tracks', 9).fee_cents = 2500;
  without(next, 'filing_tracks', rowOf(next, 'filing_tracks', 10));
  Object.assign(rowOf(next, 'filing_tracks', 11), {
    basis: 'both',
    checked_at: PROOF.checked_at,
    field_meta: { closes_on: PROOF },
  });
  // Its results.
  rowsOf(next, 'results').push({
    ...rowOf(next, 'results', 12),
    source_key: electionKey(seat(12), '2022-11-08', 'general', null),
    election_date: '2022-11-08',
  });
  rowOf(next, 'results', 13).certified = false;
  // Its holders: 17 gets only a first day; 18 and 19 name a person merged into another one.
  const taker = rowOf(next, 'officeholders', 14);
  taker.person_key = holderOf(11);
  taker.source_key = officeholderKey(seat(14), holderOf(11), null);
  rowOf(next, 'officeholders', 15).seat_label = 'Fixture Seat B';
  rowOf(next, 'officeholders', 16).until = LAST_DAY;
  rowOf(next, 'officeholders', 17).since = '2023-01-02';
  const survivor = civicId('people', holderOf(11));
  for (const n of [18, 19]) {
    await db.execute(
      sql`update people set merged_into = ${survivor}::uuid where source_key = ${holderOf(n)}`,
    );
  }
  await db.execute(
    sql`update officeholders set person_id = ${survivor}::uuid
        where office_id = ${civicId('offices', seat(18))}::uuid`,
  );
  without(next, 'officeholders', rowOf(next, 'officeholders', 20));
  await insertSuppression(db, {
    targetTable: 'officeholders',
    targetKey: String(rowOf(next, 'officeholders', 21).source_key),
    field: '*',
    reason: 'wrong_match',
  });
  // The city's: the file names the holder of 23, not that of 24, and 25 was retired and closed before.
  without(next, 'officeholders', rowOf(next, 'officeholders', 24));
  without(next, 'officeholders', rowOf(next, 'officeholders', 25));
  await db.execute(
    sql`update jurisdictions set ended_on = ${LAST_DAY}::date where name = 'Fixture Cedar City'`,
  );
  await db.execute(
    sql`update officeholders set until = ${LAST_DAY}::date
        where office_id = ${civicId('offices', seat(25))}::uuid`,
  );
  await db.execute(sql`update offices set retired_at = now() where source_key = ${seat(25)}`);
  rowOf(next, 'offices', 25).title = 'Fixture Title';
  // An office retired while its government goes on is none of the live ones.
  await db.execute(sql`update offices set retired_at = now() where source_key = ${seat(26)}`);
  rowOf(next, 'offices', 26).title = 'Fixture Title';

  const version = fixtureVersion(LATER.toISOString(), 'full');
  const { manifestKey } = await writeFixtureBundle({
    version,
    files: next,
    geometry: zzGeometry(),
  });
  const bundle = await insertDataBundle(db, { status: 'loading', loadedAt: null, version });
  const outcome = await prepareLoad(
    db,
    bucketReader(testDataBucketClient(), manifestKey),
    'manifest.json',
    { bundleId: bundle.id, media: createMediaAssetWriter(testMediaStore()), now: LATER },
  );
  expect(outcome.ok ? [] : outcome.stats.gates.filter((gate) => !gate.passed)).toEqual([]);

  const found = async (
    changes?: Parameters<typeof listChangedOffices>[2],
    officesLeftOut = false,
  ): Promise<number[]> =>
    db.transaction(async (tx) => {
      await listChangedOffices(
        tx,
        { bundleId: bundle.id, today: '2027-01-15', officesLeftOut },
        changes,
      );
      const rows = await tx.execute<{ key: string }>(
        sql`select o.source_key as key from load_changed_offices c join offices o on o.id = c.office_id
            order by 1`,
        'objects',
      );
      return rows.map(({ key }) => Number(key.slice(-3)));
    });

  expect(await found(['own_columns'])).toEqual([1, 3, 5, 25]);
  expect(await found(['elections'])).toEqual([7, 8]);
  expect(await found(['new_results'])).toEqual([12]);
  expect(await found(['restated_results'])).toEqual([13]);
  expect(await found(['tracks'])).toEqual([8, 9]);
  expect(await found(['removed_tracks'])).toEqual([10]);
  expect(await found(['holders'])).toEqual([14, 15, 16, 19, 23]);
  expect(await found(['removed_holders'])).toEqual([14, 20, 21, 24]);
  // The material ones, together: a restated result is none.
  const byChildren = [7, 8, 9, 10, 12, 14, 15, 16, 19, 20, 21, 23, 24];
  expect(await found()).toEqual([1, 3, 5, ...byChildren, 25]);
  expect(await found(undefined, true)).toEqual(byChildren);
});
