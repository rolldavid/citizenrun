import { STORED_CHECK_LAG_HOURS } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { nameOffices, powerOffices, refreshOfficePowerTops } from '../sql/search.ts';
import {
  HOLD_FAULTS,
  fixtureEnqueue,
  fixtureVersion,
  getTestDb,
  loadFixture,
  resetStorage,
  snapshotCivic,
  testDataBucketClient,
  testMediaStore,
  zzBundle,
  zzGeometry,
} from '../testing/index.ts';
import type { FixtureRows } from '../testing/index.ts';
import { captureStatements } from '../testing/statement-capture.ts';
import { createMediaAssetWriter } from './assets.ts';
import {
  KEY_COLUMNS,
  LOADER_COLUMNS,
  RETIRING_TABLES,
  beforeObject,
  rowKeyObject,
} from './columns.ts';
import type { LoaderTable } from './columns.ts';
import { loadBundle, revertBundle } from './load.ts';
import { bucketReader } from './reader.ts';
import { clearStaging } from './stage.ts';

// revertBundle (PIPE-loader-hold-revert, J-bundle.revert).

const TODAY = '2027-01-15';
const NOW = new Date('2027-01-15T06:00:00Z');
const LATER = new Date('2027-01-16T06:00:00Z');
const REVERTED_AT = new Date('2027-01-17T06:00:00Z');

type Snapshot = Record<LoaderTable, Map<string, unknown>>;

function input(minute: number, files: FixtureRows) {
  return {
    version: fixtureVersion(`2027-01-15T06:${String(minute).padStart(2, '0')}:00Z`, 'full'),
    files: structuredClone(files),
    geometry: zzGeometry(),
  };
}

function rowsOf(files: FixtureRows, file: keyof FixtureRows): Record<string, unknown>[] {
  const found = files[file];
  if (found === undefined) {
    throw new Error(`No ${file} rows.`);
  }
  return found;
}

function find(
  files: FixtureRows,
  file: keyof FixtureRows,
  test: (row: Record<string, unknown>) => boolean,
) {
  const found = rowsOf(files, file).find(test);
  if (found === undefined) {
    throw new Error(`No such ${file} row.`);
  }
  return found;
}

/** Every loader table's rows by row key, holding the LOADER columns only (updated_at is not one). */
async function loaderSnapshot(): Promise<Snapshot> {
  const snapshot = {} as Snapshot;
  for (const table of Object.keys(LOADER_COLUMNS) as LoaderTable[]) {
    const rows = await getTestDb().execute<{ key: Record<string, string>; columns: unknown }>(
      sql`select ${rowKeyObject(table, 't')} as key, ${beforeObject(table, 't')} as columns
          from ${sql.identifier(table)} t`,
      'objects',
    );
    snapshot[table] = new Map(
      rows.map((row) => [KEY_COLUMNS[table].map((key) => row.key[key]).join('|'), row.columns]),
    );
  }
  return snapshot;
}

async function headlines(): Promise<unknown[]> {
  return getTestDb().execute(
    sql`select id, filing_opens::text, filing_deadline::text, filing_deadline_time::text, petition_due::text, deadline_basis
        from elections order by id`,
    'objects',
  );
}

/** The rows after the revert equal those of `before`; a row `before` lacks is a retired row of a retiring table. */
function expectRestored(before: Snapshot, after: Snapshot): string[] {
  const extra: string[] = [];
  for (const table of Object.keys(LOADER_COLUMNS) as LoaderTable[]) {
    for (const [key, columns] of before[table]) {
      expect(after[table].get(key), `${table} ${key}`).toEqual(columns);
    }
    for (const [key, columns] of after[table]) {
      if (!before[table].has(key)) {
        expect(RETIRING_TABLES, `${table} ${key} was not removed`).toContain(table);
        expect(
          (columns as { retired_at: string | null }).retired_at,
          `${table} ${key}`,
        ).not.toBeNull();
        extra.push(`${table} ${key}`);
      }
    }
  }
  return extra;
}

async function status(bundleId: string): Promise<string | undefined> {
  const [row] = await getTestDb().execute<{ status: string }>(
    sql`select status from data_bundles where id = ${bundleId}::uuid`,
    'objects',
  );
  return row?.status;
}

beforeEach(async () => {
  await resetStorage();
  await clearStaging(getTestDb());
});

/** The words of any office's search vector that `search_words` should hold and does not. */
async function missingWords(): Promise<string[]> {
  const rows = await getTestDb().execute<{ word: string }>(
    sql`select distinct w.word from offices o cross join unnest(tsvector_to_array(o.search)) as w(word)
        where w.word not in (select word from search_words)`,
    'objects',
  );
  return rows.map((row) => row.word);
}

describe('revertBundle', () => {
  it('revert restores the earlier values', async () => {
    const db = getTestDb();
    const files = zzBundle({ today: TODAY });
    await loadFixture(db, input(0, files), { now: NOW });
    const afterA = await loaderSnapshot();
    const headlinesA = await headlines();

    const b = structuredClone(files);
    find(b, 'offices', (row) => row.slug === 'zz-fixture-seat-001').title = 'Fixture Renamed Seat';
    const added = { ...find(b, 'offices', (row) => row.slug === 'zz-fixture-seat-001') };
    Object.assign(added, {
      source_key: 'zz-fixture-seat-021',
      slug: 'zz-fixture-seat-021',
      title: 'Fixture Seat 021',
    });
    rowsOf(b, 'offices').push(added);
    // Office 2 keeps its general election and loses that election's only track.
    const general = find(
      b,
      'elections',
      (row) => row.office_key === 'zz-fixture-seat-002' && row.kind === 'general',
    );
    b.filing_tracks = rowsOf(b, 'filing_tracks').filter(
      (row) => row.election_key !== general.source_key,
    );
    // Office 3 loses its primary election, and with it the election's track.
    const primary = find(
      b,
      'elections',
      (row) => row.office_key === 'zz-fixture-seat-003' && row.kind === 'primary',
    );
    b.elections = rowsOf(b, 'elections').filter((row) => row.source_key !== primary.source_key);
    b.filing_tracks = rowsOf(b, 'filing_tracks').filter(
      (row) => row.election_key !== primary.source_key,
    );
    find(b, 'people', (row) => row.slug === 'fixture-holder-004').name = 'Fixture Renamed Holder';
    const loadB = await loadFixture(db, input(1, b), { now: LATER });
    expect(loadB.result.status).toBe('loaded');
    expect(await loaderSnapshot()).not.toEqual(afterA);

    await revertBundle(db, loadB.bundleId, REVERTED_AT);
    const extra = expectRestored(afterA, await loaderSnapshot());
    expect(extra).toHaveLength(1);
    expect(extra[0]).toMatch(/^offices /);
    expect(await headlines()).toEqual(headlinesA);
    expect(await status(loadB.bundleId)).toBe('reverted');
    const [office] = await db.execute<{ retired: boolean; title: string }>(
      sql`select retired_at is not null as retired, title from offices where slug = 'zz-fixture-seat-021'`,
      'objects',
    );
    expect(office).toEqual({ retired: true, title: 'Fixture Seat 021' });
    const [renamed] = await db.execute<{ hits: number }>(
      sql`select count(*)::int as hits from offices where search @@ to_tsquery('english', 'renamed')`,
      'objects',
    );
    expect(renamed?.hits).toBe(0);
    expect(await missingWords()).toEqual([]);
    // The first offices of each power are those of the restored offices.
    expect(
      await powerOffices(db, { keptPowerIds: ['zoning-land-use'], viewerId: null }),
    ).toHaveLength(20);
    expect(await refreshOfficePowerTops(db)).toBe(0);
    // The title before the load is found again, misspelled too, and the reverted one is not.
    const found = async (text: string): Promise<string[]> => {
      const rows = await db.execute<{ slug: string }>(
        sql`select slug from offices
            where id = any(${sql.param((await nameOffices(db, text)).map((row) => row.officeId))}::uuid[])`,
        'objects',
      );
      return rows.map((row) => row.slug);
    };
    expect(await found('fixtuer seat 001')).toContain('zz-fixture-seat-001');
    expect(await found('fixtuer seat 021')).not.toContain('zz-fixture-seat-021');
    expect(await found('renamd')).toEqual([]);
  });

  it('an edition whose check dates alone moved past the limit records them alone, and a revert puts them back', async () => {
    const db = getTestDb();
    const files = zzBundle({ today: TODAY });
    const proof = {
      source_url: 'https://example.test/fixture-proof',
      quote: 'Fixture proof quote',
      confidence: 'high',
      checked_at: '2027-01-10T00:00:00.000Z',
    };
    Object.assign(
      find(files, 'offices', (row) => row.slug === 'zz-fixture-seat-001'),
      { filing_fee_cents: 0, field_meta: { filing_fee_cents: proof } },
    );
    Object.assign(
      find(files, 'elections', (row) => row.office_key === 'zz-fixture-seat-001'),
      { field_meta: { election_date: proof } },
    );
    await loadFixture(db, input(0, files), { now: NOW });
    const first = await loaderSnapshot();
    const headlinesFirst = await headlines();
    // The same facts, each check past the longest time a stored one may lag (D-1119).
    const moved = STORED_CHECK_LAG_HOURS * 3_600_000;
    const again = JSON.parse(
      JSON.stringify(files).replace(
        /"checked_at":"(\d{4}-\d{2}-\d{2})(T[^"]+)"/g,
        (_text, day: string, time: string) => {
          const next = new Date(Date.parse(`${day}T00:00:00.000Z`) + moved).toISOString();
          return `"checked_at":"${next.slice(0, 10)}${time}"`;
        },
      ),
    ) as FixtureRows;
    const { result: load, statements } = await captureStatements(() =>
      loadFixture(db, input(1, again), { now: LATER }),
    );
    expect(load.result.status).toBe('loaded');
    expect(await loaderSnapshot()).not.toEqual(first);

    // Only the proof columns stand in `before`, and every updated row has some.
    const changes = await db.execute<{ table_name: string; op: string; columns: string[] }>(
      sql`select table_name, op, array(select jsonb_object_keys(before) order by 1) as columns
          from bundle_changes where bundle_id = ${load.bundleId}::uuid`,
      'objects',
    );
    const tables = new Set(changes.map((change) => change.table_name));
    expect([...tables]).toEqual(expect.arrayContaining(['offices', 'elections', 'filing_tracks']));
    for (const { table_name: table, op, columns } of changes) {
      expect(op, table).toBe('update');
      expect(columns.length, table).toBeGreaterThan(0);
      expect(['checked_at', 'field_meta'], table).toEqual(expect.arrayContaining(columns));
    }
    // No headline deadline and no search vector is worked out again for them.
    expect(statements.filter((text) => text.includes('set filing_opens = h.opens'))).toEqual([]);
    expect(statements.filter((text) => text.includes('set search = '))).toEqual([]);
    expect(await headlines()).toEqual(headlinesFirst);

    await revertBundle(db, load.bundleId, REVERTED_AT);
    expect(await loaderSnapshot()).toEqual(first);
    expect(await headlines()).toEqual(headlinesFirst);
  });

  it('revert keeps an admin or owner edit made after the load', async () => {
    const db = getTestDb();
    const files = zzBundle({ today: TODAY });
    await loadFixture(db, input(0, files), { now: NOW });
    const b = structuredClone(files);
    find(b, 'offices', (row) => row.slug === 'zz-fixture-seat-001').title = 'Fixture Renamed Seat';
    find(b, 'offices', (row) => row.slug === 'zz-fixture-seat-002').title = 'Fixture Other Seat';
    find(b, 'people', (row) => row.slug === 'fixture-holder-004').name = 'Fixture Renamed Holder';
    const loadB = await loadFixture(db, input(1, b), { now: LATER });
    expect(loadB.result.status).toBe('loaded');

    // An admin corrects a column the load did not change and one it did; an owner sets a
    // website and a photo. Each writes the value and its overrides entry.
    await db.execute(
      sql`update offices set where_to_file = 'Admin corrected office',
            overrides = overrides || '{"where_to_file": {"role": "admin"}}'::jsonb
          where slug = 'zz-fixture-seat-001'`,
    );
    await db.execute(
      sql`update offices set title = 'Admin Corrected Seat',
            overrides = overrides || '{"title": {"role": "admin"}}'::jsonb
          where slug = 'zz-fixture-seat-002'`,
    );
    await db.execute(
      sql`update people set website = 'https://owner.example.test/',
            photo_key = 'people/owner-photo.jpg', photo_width = 640, photo_height = 800,
            photo_credit = 'Owner credit', photo_license = 'owner', photo_source_url = null,
            overrides = overrides || '{"website": {"role": "owner"}, "photo_key": {"role": "owner"}}'::jsonb
          where slug = 'fixture-holder-004'`,
    );

    await revertBundle(db, loadB.bundleId, REVERTED_AT);
    const offices = await db.execute(
      sql`select slug, title, where_to_file from offices
          where slug in ('zz-fixture-seat-001', 'zz-fixture-seat-002') order by slug`,
      'objects',
    );
    expect(offices).toEqual([
      {
        slug: 'zz-fixture-seat-001',
        title: find(files, 'offices', (row) => row.slug === 'zz-fixture-seat-001').title,
        where_to_file: 'Admin corrected office',
      },
      {
        slug: 'zz-fixture-seat-002',
        title: 'Admin Corrected Seat',
        where_to_file: find(files, 'offices', (row) => row.slug === 'zz-fixture-seat-002')
          .where_to_file,
      },
    ]);
    const [person] = await db.execute(
      sql`select name, website, photo_key, photo_width, photo_height, photo_credit, photo_license, photo_source_url
          from people where slug = 'fixture-holder-004'`,
      'objects',
    );
    expect(person).toEqual({
      name: find(files, 'people', (row) => row.slug === 'fixture-holder-004').name,
      website: 'https://owner.example.test/',
      photo_key: 'people/owner-photo.jpg',
      photo_width: 640,
      photo_height: 800,
      photo_credit: 'Owner credit',
      photo_license: 'owner',
      photo_source_url: null,
    });
  });

  it('revert is idempotent', async () => {
    const db = getTestDb();
    const files = zzBundle({ today: TODAY });
    await loadFixture(db, input(0, files), { now: NOW });
    const b = structuredClone(files);
    find(b, 'offices', (row) => row.slug === 'zz-fixture-seat-001').title = 'Fixture Renamed Seat';
    const loadB = await loadFixture(db, input(1, b), { now: LATER });
    await revertBundle(db, loadB.bundleId, REVERTED_AT);
    const once = await snapshotCivic(db);
    await revertBundle(db, loadB.bundleId, new Date('2027-01-18T06:00:00Z'));
    expect(await snapshotCivic(db)).toEqual(once);
    expect(await status(loadB.bundleId)).toBe('reverted');
  });

  it('revert of an insert deletes on child tables', async () => {
    const db = getTestDb();
    const files = zzBundle({ today: TODAY });
    await loadFixture(db, input(0, files), { now: NOW });
    const [power] = await db.execute<{ id: string }>(
      sql`select id from powers where id <> 'zoning-land-use' order by id limit 1`,
      'objects',
    );
    if (power === undefined) {
      throw new Error('No second power.');
    }
    const b = structuredClone(files);
    rowsOf(b, 'office_powers').push({
      ...find(b, 'office_powers', (row) => row.office_key === 'zz-fixture-seat-001'),
      source_key: `zz-fixture-seat-001|${power.id}`,
      power_id: power.id,
    });
    const loadB = await loadFixture(db, input(1, b), { now: LATER });
    expect(loadB.result.status).toBe('loaded');
    const powersOf = sql`select p.power_id from office_powers p join offices o on o.id = p.office_id
      where o.slug = 'zz-fixture-seat-001' order by p.power_id`;
    expect((await db.execute(powersOf, 'objects')).length).toBe(2);
    await revertBundle(db, loadB.bundleId, REVERTED_AT);
    expect(await db.execute(powersOf, 'objects')).toEqual([{ power_id: 'zoning-land-use' }]);
  });

  it('held then approved then reverted', async () => {
    const db = getTestDb();
    const fault = HOLD_FAULTS.find((candidate) => candidate.label === 'offices-over');
    if (fault === undefined) {
      throw new Error('No offices-over entry.');
    }
    const files = fault.first(TODAY);
    await loadFixture(db, input(0, files), { now: NOW });
    const afterA = await loaderSnapshot();
    const held = await loadFixture(db, fault.build(input(1, files), files), { now: LATER });
    expect(held.result.status).toBe('held');

    // The admin's approval sets the row to loading and the job loads it with approved: true.
    await db.execute(
      sql`update data_bundles set status = 'loading' where id = ${held.bundleId}::uuid`,
    );
    const approved = await loadBundle(
      db,
      bucketReader(testDataBucketClient(), held.manifestKey),
      'manifest.json',
      {
        bundleId: held.bundleId,
        approved: true,
        now: LATER,
        enqueue: await fixtureEnqueue(),
        media: createMediaAssetWriter(testMediaStore()),
      },
    );
    expect(approved.status).toBe('loaded');
    const [retitled] = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from offices where title like 'Fixture Retitled Seat %'`,
      'objects',
    );
    expect(retitled?.n).toBe(5);

    await revertBundle(db, held.bundleId, REVERTED_AT);
    expect(expectRestored(afterA, await loaderSnapshot())).toEqual([]);
    expect(await status(held.bundleId)).toBe('reverted');
  });
});
