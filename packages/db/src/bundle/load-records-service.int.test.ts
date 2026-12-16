import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { civicId, newId } from '@citizenrun/shared';
import { RECORDS_SERVICE_REVISION } from '@citizenrun/shared/kinds';
import { committeeKey } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../client.ts';
import type { Enqueue } from '../queue/enqueue.ts';
import { fixtureEnqueue, getTestDb } from '../testing/index.ts';
import {
  FIXTURE_COMMITTEE_SCOPE,
  FIXTURE_HOUSE,
  FIXTURE_SENATE,
  attendanceRow,
  baseRecordsRows,
  committeeKeyOf,
  committeeRow,
  dropFile,
  memberRow,
  replaceRecordsRow,
  seatRow,
  withRecordsChange,
} from './__fixtures__/records/build.ts';
import type { RecordsFixtureRows } from './__fixtures__/records/build.ts';
import {
  RECORDS_LOAD_NOW,
  firstFailedGate,
  insertLoadingRecordsBundle,
  insertRecordsWorld,
  loadRecordsFixture,
} from './__fixtures__/records/world.ts';
import type { InsertedRecordsWorld, RecordsLoadInput } from './__fixtures__/records/world.ts';
import { resolvePersonKeys } from './load-money-resolve.ts';
import {
  MEMBER_ATTENDANCE_FILE,
  loadRecordsService,
  recordsServiceParts,
} from './load-records-service.ts';
import type { RecordsServiceCounts } from './load-records-service.ts';

// The committee, seat and attendance parts of PIPE-records-loader: fixture bundles at the new
// revision through the whole load, a bundle at the previous revision, and rows staged as a records
// bundle stages them for the counts of one step. Fixture committees only, of the fixture state ZZ
// and a made-up congressional id.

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
  return `20260602T12${String(minute % 60).padStart(2, '0')}${String(Math.floor(minute / 60) % 60).padStart(2, '0')}Z-records`;
}

async function load(input: RecordsLoadInput) {
  const { result } = await loadRecordsFixture(
    db,
    dir,
    { ...input, options: { version: nextVersion(), ...input.options } },
    { enqueue },
  );
  return result;
}

async function expectLoaded(input: RecordsLoadInput) {
  const result = await load(input);
  expect(firstFailedGate(result)).toBeNull();
  expect(result.status).toBe('loaded');
  return result;
}

const US_COMMITTEE = committeeKey({ congressThomasId: 'HSZZ' });
const US_SUBCOMMITTEE = committeeKey({ congressThomasId: 'HSZZ01' });

/** Two state committees (the second a subcommittee of the first), a congressional committee with its subcommittee, their seats, and person A's and B's attendance in zz-house. */
function serviceRows(): ReturnType<typeof baseRecordsRows> {
  return withRecordsChange(world, (rows) => {
    const one = committeeKeyOf(1);
    rows.record_committees = [
      { part: FIXTURE_COMMITTEE_SCOPE, row: committeeRow(1) },
      { part: FIXTURE_COMMITTEE_SCOPE, row: committeeRow(2, one) },
      { part: FIXTURE_COMMITTEE_SCOPE, row: committeeRow(3) },
      {
        part: 'US',
        row: committeeRow(0, null, {
          source_key: US_COMMITTEE,
          scope: 'US',
          chamber: 'house',
          name: 'Fixture Committee on Fixtures',
        }),
      },
      {
        part: 'US',
        row: committeeRow(0, US_COMMITTEE, {
          source_key: US_SUBCOMMITTEE,
          scope: 'US',
          chamber: 'house',
          name: 'Fixture Subcommittee on Fixtures',
        }),
      },
    ];
    rows.committee_seats = [
      {
        part: FIXTURE_COMMITTEE_SCOPE,
        row: seatRow(one, world.personA, { role: 'chair', role_as_written: 'Chair', rank: 1 }),
      },
      { part: FIXTURE_COMMITTEE_SCOPE, row: seatRow(one, world.personB) },
      { part: FIXTURE_COMMITTEE_SCOPE, row: seatRow(committeeKeyOf(2), world.personA) },
      { part: FIXTURE_COMMITTEE_SCOPE, row: seatRow(committeeKeyOf(3), world.personB) },
      {
        part: 'US',
        row: seatRow(US_COMMITTEE, world.personB, {
          side: 'minority',
          rank: 2,
          sources: ['congress-committee-membership', 'house-clerk-members'],
          conflict: true,
        }),
      },
      { part: 'US', row: seatRow(US_SUBCOMMITTEE, world.personB) },
    ];
    rows.member_attendance = [
      { part: FIXTURE_HOUSE, row: attendanceRow(FIXTURE_HOUSE, world.personA, 's2025') },
      {
        part: FIXTURE_HOUSE,
        row: attendanceRow(FIXTURE_HOUSE, world.personA, 'term', { excused: null }),
      },
      {
        part: FIXTURE_HOUSE,
        row: attendanceRow(FIXTURE_HOUSE, world.personB, 's2025', {
          recorded: 4,
          present: 2,
          missed: 1,
          excused: 1,
          complete: false,
        }),
      },
    ];
  });
}

async function liveCommittees(): Promise<Record<string, unknown>[]> {
  return db.execute(
    sql`select c.source_key, c.scope, c.chamber, c.classification, p.source_key as parent,
               c.retired_at is not null as retired
        from record_committees c left join record_committees p on p.id = c.parent_id
        order by c.source_key`,
    'objects',
  );
}

async function liveSeats(): Promise<Record<string, unknown>[]> {
  return db.execute(
    sql`select c.source_key as committee, p.source_key as person, s.role, s.role_as_written,
               s.side, s.rank, s.sources, s.conflict
        from committee_seats s
        join record_committees c on c.id = s.committee_id
        join people p on p.id = s.person_id
        order by 1, 2`,
    'objects',
  );
}

async function liveAttendance(): Promise<Record<string, unknown>[]> {
  return db.execute(
    sql`select rb.source_key as body, p.source_key as person, ma.period_key, ma.period_kind,
               ma.period_from::text, ma.period_to::text, ma.roll_calls_held, ma.recorded,
               ma.present, ma.missed, ma.excused, ma.complete, ma.source_url, ma.as_of::text
        from member_attendance ma
        join record_bodies rb on rb.id = ma.body_id
        join people p on p.id = ma.person_id
        order by 1, 2, 3`,
    'objects',
  );
}

describe('loadRecordsBundle with committees, seats and attendance', () => {
  it('loads two scopes of committees and seats and one body of attendance', async () => {
    const result = await expectLoaded({ rows: serviceRows() });
    expect(result.stats.counts.record_committees).toEqual({
      rows: 5,
      inserted: 5,
      updated: 0,
      retired: 0,
    });
    expect(result.stats.counts.committee_seats).toEqual({
      rows: 6,
      inserted: 6,
      updated: 0,
      retired: 0,
    });
    expect(result.stats.counts.member_attendance).toEqual({
      rows: 3,
      inserted: 3,
      updated: 0,
      retired: 0,
    });
    expect(result.stats.parts_loaded).toEqual(
      expect.arrayContaining([
        `record_committees/${FIXTURE_COMMITTEE_SCOPE}`,
        'record_committees/US',
        'committee_seats/US',
        `member_attendance/${FIXTURE_HOUSE}`,
        `member_attendance/${FIXTURE_SENATE}`,
      ]),
    );
    const committees = await liveCommittees();
    expect(committees).toContainEqual({
      source_key: US_SUBCOMMITTEE,
      scope: 'US',
      chamber: 'house',
      classification: 'subcommittee',
      parent: US_COMMITTEE,
      retired: false,
    });
    expect(committees).toContainEqual({
      source_key: committeeKeyOf(2),
      scope: FIXTURE_COMMITTEE_SCOPE,
      chamber: 'lower',
      classification: 'subcommittee',
      parent: committeeKeyOf(1),
      retired: false,
    });
    const [id] = await db.execute<{ id: string }>(
      sql`select id from record_committees where source_key = ${US_COMMITTEE}`,
      'objects',
    );
    expect(id?.id).toBe(civicId('record_committees', US_COMMITTEE));
    const seats = await liveSeats();
    expect(seats).toHaveLength(6);
    expect(seats).toContainEqual({
      committee: committeeKeyOf(1),
      person: world.personA,
      role: 'chair',
      role_as_written: 'Chair',
      side: null,
      rank: 1,
      sources: ['openstates-people'],
      conflict: false,
    });
    expect(seats).toContainEqual({
      committee: US_COMMITTEE,
      person: world.personB,
      role: 'member',
      role_as_written: null,
      side: 'minority',
      rank: 2,
      sources: ['congress-committee-membership', 'house-clerk-members'],
      conflict: true,
    });
    const attendance = await liveAttendance();
    expect(attendance).toHaveLength(3);
    expect(attendance[0]).toEqual({
      body: FIXTURE_HOUSE,
      person: world.personA,
      period_key: 's2025',
      period_kind: 'session',
      period_from: '2025-01-06',
      period_to: '2025-03-05',
      roll_calls_held: 5,
      recorded: 5,
      present: 5,
      missed: 0,
      excused: 0,
      complete: true,
      source_url: 'https://fixture.example.test/data/openstates',
      as_of: '2025-03-05',
    });
    expect(attendance[1]).toMatchObject({ period_key: 'term', excused: null });
    expect(attendance[2]).toMatchObject({ person: world.personB, recorded: 4, complete: false });
  });

  it('reloading with a committee gone retires it and drops its seats, and its return revives it', async () => {
    await expectLoaded({ rows: serviceRows() });
    const without = serviceRows();
    without.record_committees = (without.record_committees ?? []).filter(
      (entry) => entry.row.source_key !== committeeKeyOf(3),
    );
    without.committee_seats = (without.committee_seats ?? []).filter(
      (entry) => entry.row.committee_key !== committeeKeyOf(3),
    );
    const result = await expectLoaded({ rows: without });
    expect(result.stats.counts.record_committees).toMatchObject({ rows: 2, retired: 1 });
    expect(result.stats.counts.committee_seats).toMatchObject({ rows: 3, retired: 1 });
    // The congressional part did not change: it was skipped and left as it was.
    expect(result.stats.parts_loaded).not.toContain('record_committees/US');
    const committees = await liveCommittees();
    expect(committees.find((row) => row.source_key === committeeKeyOf(3))).toMatchObject({
      retired: true,
    });
    expect(committees.filter((row) => row.retired === true)).toHaveLength(1);
    const seats = await liveSeats();
    expect(seats.map((row) => row.committee)).not.toContain(committeeKeyOf(3));
    expect(seats).toHaveLength(5);
    const [when] = await db.execute<{ retired_at: string }>(
      sql`select retired_at::text from record_committees where source_key = ${committeeKeyOf(3)}`,
      'objects',
    );
    expect(new Date(when?.retired_at ?? '').toISOString()).toBe(RECORDS_LOAD_NOW.toISOString());

    const back = await expectLoaded({ rows: serviceRows() });
    expect(back.stats.counts.record_committees).toMatchObject({ retired: 0, inserted: 0 });
    expect(back.stats.counts.committee_seats).toMatchObject({ inserted: 1, retired: 0 });
    expect((await liveCommittees()).every((row) => row.retired === false)).toBe(true);
  });

  it('a seat the file drops is deleted and a changed seat updated, in its own scope only', async () => {
    await expectLoaded({ rows: serviceRows() });
    const rows = serviceRows();
    rows.committee_seats = (rows.committee_seats ?? []).filter(
      (entry) =>
        !(entry.row.committee_key === committeeKeyOf(1) && entry.row.person_key === world.personB),
    );
    replaceRecordsRow(rows, 'committee_seats', `${committeeKeyOf(2)}|${world.personA}`, (row) => ({
      ...row,
      role: 'vice_chair',
      role_as_written: 'Vice Chair',
    }));
    const result = await expectLoaded({ rows });
    expect(result.stats.counts.committee_seats).toEqual({
      rows: 3,
      inserted: 0,
      updated: 1,
      retired: 1,
    });
    expect(result.stats.counts.record_committees).toBeUndefined();
    const seats = await liveSeats();
    expect(seats).toHaveLength(5);
    expect(seats).toContainEqual(
      expect.objectContaining({
        committee: committeeKeyOf(2),
        person: world.personA,
        role: 'vice_chair',
      }),
    );
    expect(seats.filter((row) => row.committee === US_COMMITTEE)).toHaveLength(1);
  });

  it('a reload updates changed attendance, deletes the rows a part no longer has and leaves other bodies alone', async () => {
    const first = serviceRows();
    first.record_body_members.push({
      part: FIXTURE_SENATE,
      row: memberRow(FIXTURE_SENATE, world.personA),
    });
    first.member_attendance.push({
      part: FIXTURE_SENATE,
      row: attendanceRow(FIXTURE_SENATE, world.personA, 'term'),
    });
    await expectLoaded({ rows: first });
    const next = structuredClone(first);
    next.member_attendance = next.member_attendance.filter(
      (entry) => !(entry.part === FIXTURE_HOUSE && entry.row.person_key === world.personB),
    );
    replaceRecordsRow(
      next,
      'member_attendance',
      `${FIXTURE_HOUSE}|${world.personA}|s2025`,
      (row) => ({ ...row, as_of: '2025-03-06' }),
    );
    const result = await expectLoaded({ rows: next });
    expect(result.stats.counts.member_attendance).toEqual({
      rows: 2,
      inserted: 0,
      updated: 1,
      retired: 1,
    });
    expect(result.stats.parts_loaded).not.toContain(`member_attendance/${FIXTURE_SENATE}`);
    const live = await liveAttendance();
    expect(live.map((row) => [row.body, row.person, row.period_key, row.as_of])).toEqual([
      [FIXTURE_HOUSE, world.personA, 's2025', '2025-03-06'],
      [FIXTURE_HOUSE, world.personA, 'term', '2025-03-05'],
      [FIXTURE_SENATE, world.personA, 'term', '2025-03-05'],
    ]);
  });

  it('a bundle at the previous revision loads and leaves the three tables untouched', async () => {
    await expectLoaded({ rows: serviceRows() });
    const before = {
      committees: await liveCommittees(),
      seats: await liveSeats(),
      attendance: await liveAttendance(),
    };
    const older = withRecordsChange(world, (rows) => {
      replaceRecordsRow(rows, 'record_bodies', FIXTURE_HOUSE, (row) => ({
        ...row,
        name: `Fixture House ${newId().slice(0, 8)}`,
      }));
    });
    const result = await expectLoaded({
      rows: older,
      options: { schemaRevision: RECORDS_SERVICE_REVISION - 1 },
    });
    expect(result.stats.counts.record_committees).toBeUndefined();
    expect(result.stats.counts.committee_seats).toBeUndefined();
    expect(result.stats.counts.member_attendance).toBeUndefined();
    expect(
      Object.keys(result.stats.files ?? {}).filter((key) =>
        /^(record_committees|committee_seats|member_attendance)\//.test(key),
      ),
    ).toEqual([]);
    expect({
      committees: await liveCommittees(),
      seats: await liveSeats(),
      attendance: await liveAttendance(),
    }).toEqual(before);
  });
});

describe('the manifest checks of the new files', () => {
  async function expectSchemaInvalid(input: RecordsLoadInput, detail: string): Promise<void> {
    const result = await load(input);
    expect(result.status).toBe('rejected');
    expect(result.stats.gates.find((gate) => gate.name === 'schema_valid')).toEqual({
      name: 'schema_valid',
      passed: false,
      detail,
    });
  }

  it('a body missing its member_attendance file at the new revision', async () => {
    await expectSchemaInvalid(
      {
        rows: baseRecordsRows(world),
        edit: (fx) => dropFile(fx, 'member_attendance', FIXTURE_SENATE),
      },
      `member_attendance/${FIXTURE_SENATE}`,
    );
  });

  it('a scope with committees and no seats file', async () => {
    await expectSchemaInvalid(
      {
        rows: serviceRows(),
        edit: (fx) => dropFile(fx, 'committee_seats', 'US'),
      },
      'committee_seats/US',
    );
  });

  it('a bundle of the previous revision that lists an attendance file', async () => {
    const rows: RecordsFixtureRows = baseRecordsRows(world);
    await expectSchemaInvalid(
      {
        rows,
        options: { schemaRevision: RECORDS_SERVICE_REVISION - 1 },
        edit: (fx) => ({
          ...fx,
          manifest: {
            ...fx.manifest,
            files: [
              ...fx.manifest.files,
              {
                name: 'member_attendance',
                part: FIXTURE_HOUSE,
                path: `member_attendance/${FIXTURE_HOUSE}.ndjson.gz`,
                sha256: '0'.repeat(64),
                bytes: 0,
                rows: 0,
              },
            ],
          },
        }),
      },
      `member_attendance/${FIXTURE_HOUSE}`,
    );
  });

  it('a committees part whose rows name another scope', async () => {
    const result = await load({
      rows: withRecordsChange(world, (rows) => {
        rows.record_committees = [{ part: 'US', row: committeeRow(1) }];
        rows.committee_seats = [];
      }),
    });
    expect(result.status).toBe('rejected');
    expect(firstFailedGate(result)).toBe('schema_valid');
  });
});

describe('loadRecordsService on staged rows', () => {
  /** Stages `rows` as file member_attendance of a new loading bundle, parted by body, and loads them. */
  async function loadAttendance(
    rows: readonly Record<string, unknown>[],
  ): Promise<RecordsServiceCounts> {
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
        { bundleId, persons: persons.resolved, now: RECORDS_LOAD_NOW },
        recordsServiceParts(stagedParts),
      ),
    );
    await db.execute(
      sql`delete from staging.money_records_rows where bundle_id = ${bundleId}::uuid`,
    );
    return counts;
  }

  it('the same rows twice write nothing the second time', async () => {
    await expectLoaded({ rows: baseRecordsRows(world) });
    const rows = [attendanceRow(FIXTURE_HOUSE, world.personA, 's2025')];
    expect(await loadAttendance(rows)).toEqual({
      member_attendance: { rows: 1, inserted: 1, updated: 0, retired: 0 },
    });
    expect(await loadAttendance(rows)).toEqual({
      member_attendance: { rows: 1, inserted: 0, updated: 0, retired: 0 },
    });
  });

  it('no staged part touches nothing and reports no count', async () => {
    await expectLoaded({ rows: baseRecordsRows(world) });
    await loadAttendance([attendanceRow(FIXTURE_HOUSE, world.personA, 's2025')]);
    expect(await loadAttendance([])).toEqual({});
    expect(await liveAttendance()).toHaveLength(1);
  });

  it('the parts of the three files are read from the staged file keys', () => {
    expect(
      recordsServiceParts(
        new Set([
          'record_committees/US',
          'committee_seats/US',
          'committee_seats/ZZ',
          `member_attendance/${FIXTURE_HOUSE}`,
          `roll_calls/${FIXTURE_HOUSE}`,
          'person_documents/',
        ]),
      ),
    ).toEqual({
      committeeScopes: ['US'],
      seatScopes: ['US', 'ZZ'],
      attendanceBodies: [FIXTURE_HOUSE],
    });
  });
});
