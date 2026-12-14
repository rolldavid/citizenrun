import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { newId } from '@citizenrun/shared';
import { attendanceKey } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../client.ts';
import type { Enqueue } from '../queue/enqueue.ts';
import { fixtureEnqueue, getTestDb } from '../testing/index.ts';
import {
  FIXTURE_HOUSE,
  FIXTURE_SENATE,
  baseRecordsRows,
  replaceRecordsRow,
  withRecordsChange,
} from './__fixtures__/records/build.ts';
import {
  insertLoadingRecordsBundle,
  insertRecordsWorld,
  loadRecordsFixture,
} from './__fixtures__/records/world.ts';
import type { InsertedRecordsWorld } from './__fixtures__/records/world.ts';
import { resolvePersonKeys } from './load-money-resolve.ts';
import {
  MEMBER_ATTENDANCE_FILE,
  loadRecordsService,
  stagedPartsOf,
} from './load-records-service.ts';
import type { RecordsServiceCounts } from './load-records-service.ts';

// The member attendance part of PIPE-records-loader on rows staged as a records bundle stages
// them, and a records bundle that does not list the file.

let db: Db;
let dir: string;
let world: InsertedRecordsWorld;
let enqueue: Enqueue;

beforeEach(async () => {
  db = getTestDb();
  dir = await mkdtemp(join(tmpdir(), 'load-records-service-'));
  world = await insertRecordsWorld(db);
  enqueue = await fixtureEnqueue();
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

let minute = 0;
function nextVersion(): string {
  minute += 1;
  return `20260602T12${String(minute % 60).padStart(2, '0')}00Z-records`;
}

async function loadBase(rows = baseRecordsRows(world)): Promise<void> {
  const { result } = await loadRecordsFixture(
    db,
    dir,
    { rows, options: { version: nextVersion() } },
    { enqueue },
  );
  expect(result.status).toBe('loaded');
}

type AttendanceRow = Record<string, unknown>;

function attendanceRow(
  body: string,
  personKey: string,
  periodKey: string,
  overrides: Record<string, unknown> = {},
): AttendanceRow {
  return {
    source_key: attendanceKey(body, personKey, periodKey),
    body_key: body,
    person_key: personKey,
    period_key: periodKey,
    period_kind: periodKey === 'term' ? 'term' : 'session',
    period_from: '2026-01-13',
    period_to: '2026-05-29',
    roll_calls_held: 5,
    recorded: 5,
    present: 4,
    missed: 0,
    excused: 1,
    complete: true,
    source_url: 'https://fixture.example.test/votes',
    as_of: '2026-05-29',
    ...overrides,
  };
}

/** Stages `rows` as file member_attendance of a new loading bundle, parted by body, and loads them. */
async function loadAttendance(rows: readonly AttendanceRow[]): Promise<RecordsServiceCounts> {
  const bundleId = await insertLoadingRecordsBundle(db, nextVersion());
  const stagedParts = new Set<string>();
  const lines = new Map<string, number>();
  for (const row of rows) {
    const part = String(row.body_key);
    const line = (lines.get(part) ?? 0) + 1;
    lines.set(part, line);
    stagedParts.add(`${MEMBER_ATTENDANCE_FILE}/${part}`);
    await db.execute(
      sql`insert into staging.money_records_rows (bundle_id, kind, file, part, line, id, source_key, data)
          values (${bundleId}::uuid, 'records', ${MEMBER_ATTENDANCE_FILE}, ${part}, ${line}, null,
                  ${String(row.source_key)}, ${JSON.stringify(row)}::jsonb)`,
    );
  }
  const persons = await resolvePersonKeys(db, [
    ...new Set(rows.map((row) => String(row.person_key))),
  ]);
  const counts = await db.transaction((tx) =>
    loadRecordsService(
      tx,
      { bundleId, persons: persons.resolved },
      { attendanceBodies: stagedPartsOf(stagedParts, MEMBER_ATTENDANCE_FILE) },
    ),
  );
  await db.execute(sql`delete from staging.money_records_rows where bundle_id = ${bundleId}::uuid`);
  return counts;
}

async function liveAttendance(): Promise<Record<string, unknown>[]> {
  return db.execute(
    sql`select rb.source_key as body, p.source_key as person, ma.period_key, ma.period_kind,
               ma.period_from::text, ma.period_to::text, ma.roll_calls_held, ma.recorded,
               ma.present, ma.missed, ma.excused, ma.complete, ma.source_url, ma.as_of::text
        from member_attendance ma
        join record_bodies rb on rb.id = ma.body_id
        join people p on p.id = ma.person_id
        where p.id in (${world.personAId}::uuid, ${world.personBId}::uuid)
        order by 1, 2, 3`,
    'objects',
  );
}

describe('loadRecordsService', () => {
  it('loads one body part of attendance rows with their counts', async () => {
    await loadBase();
    const counts = await loadAttendance([
      attendanceRow(FIXTURE_HOUSE, world.personA, 's2026'),
      attendanceRow(FIXTURE_HOUSE, world.personA, 'term', { excused: null, present: 5 }),
      attendanceRow(FIXTURE_HOUSE, world.personB, 's2026', {
        recorded: 4,
        present: 3,
        missed: 1,
        excused: 0,
        complete: false,
      }),
    ]);
    expect(counts).toEqual({
      member_attendance: { rows: 3, inserted: 3, updated: 0, retired: 0 },
    });
    const live = await liveAttendance();
    expect(live).toHaveLength(3);
    expect(live[0]).toEqual({
      body: FIXTURE_HOUSE,
      person: world.personA,
      period_key: 's2026',
      period_kind: 'session',
      period_from: '2026-01-13',
      period_to: '2026-05-29',
      roll_calls_held: 5,
      recorded: 5,
      present: 4,
      missed: 0,
      excused: 1,
      complete: true,
      source_url: 'https://fixture.example.test/votes',
      as_of: '2026-05-29',
    });
    expect(live[1]).toMatchObject({ period_key: 'term', excused: null, present: 5 });
    expect(live[2]).toMatchObject({ person: world.personB, complete: false, recorded: 4 });
  });

  it('a reload updates changed rows, deletes the rows the part no longer has and leaves other bodies alone', async () => {
    await loadBase();
    await loadAttendance([
      attendanceRow(FIXTURE_HOUSE, world.personA, 's2026'),
      attendanceRow(FIXTURE_HOUSE, world.personB, 's2026'),
      attendanceRow(FIXTURE_SENATE, world.personA, 'term'),
    ]);
    const counts = await loadAttendance([
      attendanceRow(FIXTURE_HOUSE, world.personA, 's2026', { as_of: '2026-05-30' }),
    ]);
    expect(counts).toEqual({
      member_attendance: { rows: 1, inserted: 0, updated: 1, retired: 1 },
    });
    const live = await liveAttendance();
    expect(live.map((row) => [row.body, row.person, row.period_key, row.as_of])).toEqual([
      [FIXTURE_HOUSE, world.personA, 's2026', '2026-05-30'],
      [FIXTURE_SENATE, world.personA, 'term', '2026-05-29'],
    ]);
  });

  it('the same rows twice write nothing', async () => {
    await loadBase();
    const rows = [attendanceRow(FIXTURE_HOUSE, world.personA, 's2026')];
    await loadAttendance(rows);
    expect(await loadAttendance(rows)).toEqual({
      member_attendance: { rows: 1, inserted: 0, updated: 0, retired: 0 },
    });
  });

  it('no staged part touches nothing and reports no count', async () => {
    await loadBase();
    await loadAttendance([attendanceRow(FIXTURE_HOUSE, world.personA, 's2026')]);
    expect(await loadAttendance([])).toEqual({});
    expect(await liveAttendance()).toHaveLength(1);
  });

  it('a records bundle that does not list the file leaves the attendance rows untouched', async () => {
    await loadBase();
    await loadAttendance([
      attendanceRow(FIXTURE_HOUSE, world.personA, 's2026'),
      attendanceRow(FIXTURE_SENATE, world.personB, 'term'),
    ]);
    const before = await liveAttendance();
    // A renamed body: the bodies file loads; the body parts are unchanged and skipped.
    await loadBase(
      withRecordsChange(world, (rows) => {
        replaceRecordsRow(rows, 'record_bodies', FIXTURE_HOUSE, (row) => ({
          ...row,
          name: `Fixture House ${newId().slice(0, 8)}`,
        }));
      }),
    );
    expect(await liveAttendance()).toEqual(before);
  });
});
