import { newId } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { Db } from '../client.ts';
import { getTestDb, insertPerson, insertRecordBody } from '../testing/index.ts';
import { personAttendance, personCommitteeSeats } from './records-service.ts';

// Fixture rows only: made-up committees, seats and attendance on fixture hosts.

const CHECKED_AT = '2026-11-01T06:43:00.000Z';
const SOURCE_URL = 'https://fixture.example.test/source';

type CommitteeInput = {
  key: string;
  scope: string;
  chamber: string;
  name: string;
  parentId?: string | null;
  retired?: boolean;
};

async function committee(db: Db, input: CommitteeInput): Promise<string> {
  const id = newId();
  const parentId = input.parentId ?? null;
  await db.execute(
    sql`insert into legislative_committees
          (id, source_key, scope, chamber, parent_id, classification, name, url, source_url,
           checked_at, retired_at)
        values (${id}::uuid, ${input.key}, ${input.scope}, ${input.chamber}, ${parentId}::uuid,
                ${parentId === null ? 'committee' : 'subcommittee'}, ${input.name},
                ${'https://fixture.example.test/committee'}, ${SOURCE_URL}, ${CHECKED_AT}::timestamptz,
                ${input.retired === true ? CHECKED_AT : null}::timestamptz)`,
  );
  return id;
}

async function seat(db: Db, committeeId: string, personId: string, role = 'member'): Promise<void> {
  await db.execute(
    sql`insert into committee_seats
          (committee_id, person_id, role, role_as_written, side, rank, sources, conflict, checked_at)
        values (${committeeId}::uuid, ${personId}::uuid, ${role}, null, 'majority', 2,
                ${sql.param(['congress-committee-membership'])}::text[], false,
                ${CHECKED_AT}::timestamptz)`,
  );
}

type PeriodInput = {
  bodyId: string;
  personId: string;
  key: string;
  kind: 'congress' | 'session' | 'term';
  from: string;
  to: string;
  excused?: number | null;
};

async function attendance(db: Db, input: PeriodInput): Promise<void> {
  const excused = input.excused ?? null;
  await db.execute(
    sql`insert into member_attendance
          (body_id, person_id, period_key, period_kind, period_from, period_to, roll_calls_held,
           recorded, present, missed, excused, complete, source_url, as_of)
        values (${input.bodyId}::uuid, ${input.personId}::uuid, ${input.key}, ${input.kind},
                ${input.from}::date, ${input.to}::date, 100, 100, ${98 - (excused ?? 0)}, 2,
                ${excused}::int, true, ${SOURCE_URL}, '2026-11-01')`,
  );
}

describe('personCommitteeSeats', () => {
  it('orders seats by scope, chamber, then each committee before its subcommittees, by name', async () => {
    const db = getTestDb();
    const person = await insertPerson(db);
    const ag = await committee(db, {
      key: 'congress-committee:HSAG',
      scope: 'US',
      chamber: 'house',
      name: 'Fixture Agriculture',
    });
    const agSub = await committee(db, {
      key: 'congress-committee:HSAG15',
      scope: 'US',
      chamber: 'house',
      name: 'Fixture Aardvarks',
      parentId: ag,
    });
    const zz = await committee(db, {
      key: 'congress-committee:HSZZ',
      scope: 'US',
      chamber: 'house',
      name: 'Fixture Zoning',
    });
    const joint = await committee(db, {
      key: 'congress-committee:JSEC',
      scope: 'US',
      chamber: 'joint',
      name: 'Fixture Economic',
    });
    const senate = await committee(db, {
      key: 'congress-committee:SSAF',
      scope: 'US',
      chamber: 'senate',
      name: 'Fixture Appropriations',
    });
    const state = await committee(db, {
      key: 'openstates:ocd-organization/00000000-0000-4000-8000-000000000001',
      scope: 'NC',
      chamber: 'lower',
      name: 'Fixture State Committee',
    });
    // Inserted out of order on purpose.
    for (const id of [state, senate, zz, joint, agSub, ag]) {
      await seat(db, id, person.id, id === ag ? 'chair' : 'member');
    }
    const rows = await personCommitteeSeats(db, person.id, ['US', 'NC']);
    expect(rows.map((row) => row.committeeKey)).toEqual([
      'openstates:ocd-organization/00000000-0000-4000-8000-000000000001',
      'congress-committee:HSAG',
      'congress-committee:HSAG15',
      'congress-committee:HSZZ',
      'congress-committee:JSEC',
      'congress-committee:SSAF',
    ]);
    expect(rows[1]).toMatchObject({ role: 'chair', parent: null, side: 'majority', rank: 2 });
    expect(rows[2]?.parent).toEqual({
      committeeKey: 'congress-committee:HSAG',
      name: 'Fixture Agriculture',
    });
    expect(rows[2]?.sources).toEqual(['congress-committee-membership']);
    expect(rows[2]?.checkedAt.toISOString()).toBe(CHECKED_AT);
  });

  it("a retired committee's seat is not returned", async () => {
    const db = getTestDb();
    const person = await insertPerson(db);
    const kept = await committee(db, {
      key: 'congress-committee:HSAG',
      scope: 'US',
      chamber: 'house',
      name: 'Fixture Agriculture',
    });
    const retired = await committee(db, {
      key: 'congress-committee:HSBA',
      scope: 'US',
      chamber: 'house',
      name: 'Fixture Banking',
      retired: true,
    });
    await seat(db, kept, person.id);
    await seat(db, retired, person.id);
    const rows = await personCommitteeSeats(db, person.id, ['US']);
    expect(rows.map((row) => row.committeeKey)).toEqual(['congress-committee:HSAG']);
  });

  it('a seat outside the given scopes and another person seat are not returned', async () => {
    const db = getTestDb();
    const person = await insertPerson(db);
    const other = await insertPerson(db);
    const us = await committee(db, {
      key: 'congress-committee:HSAG',
      scope: 'US',
      chamber: 'house',
      name: 'Fixture Agriculture',
    });
    const nc = await committee(db, {
      key: 'openstates:ocd-organization/00000000-0000-4000-8000-000000000002',
      scope: 'NC',
      chamber: 'upper',
      name: 'Fixture State Committee',
    });
    await seat(db, us, person.id);
    await seat(db, nc, person.id);
    await seat(db, us, other.id);
    expect(
      (await personCommitteeSeats(db, person.id, ['US'])).map((row) => row.committeeKey),
    ).toEqual(['congress-committee:HSAG']);
    expect(await personCommitteeSeats(db, person.id, [])).toEqual([]);
  });
});

describe('personAttendance', () => {
  it('orders rows by body, then the term row first and the periods newest first', async () => {
    const db = getTestDb();
    const person = await insertPerson(db);
    const house = await insertRecordBody(db, { congress: 'us-house', sort: 10 });
    const state = await insertRecordBody(db, {
      tier: 'state',
      scope: 'NC',
      state: 'NC',
      sourceKey: 'nc-house',
      sort: 20,
    });
    await attendance(db, {
      bodyId: state.id,
      personId: person.id,
      key: 's2025',
      kind: 'session',
      from: '2025-01-08',
      to: '2025-12-31',
      excused: 1,
    });
    await attendance(db, {
      bodyId: house.id,
      personId: person.id,
      key: 'c118',
      kind: 'congress',
      from: '2023-01-03',
      to: '2025-01-03',
    });
    await attendance(db, {
      bodyId: house.id,
      personId: person.id,
      key: 'c119',
      kind: 'congress',
      from: '2025-01-03',
      to: '2026-11-01',
    });
    await attendance(db, {
      bodyId: house.id,
      personId: person.id,
      key: 'term',
      kind: 'term',
      from: '2025-01-03',
      to: '2026-11-01',
    });
    const rows = await personAttendance(db, person.id, [state.id, house.id]);
    expect(rows.map((row) => `${row.bodyKey}|${row.periodKey}`)).toEqual([
      'us-house|term',
      'us-house|c119',
      'us-house|c118',
      'nc-house|s2025',
    ]);
    expect(rows[1]).toMatchObject({
      periodKind: 'congress',
      periodFrom: '2025-01-03',
      periodTo: '2026-11-01',
      rollCallsHeld: 100,
      recorded: 100,
      present: 98,
      missed: 2,
      excused: null,
      complete: true,
      asOf: '2026-11-01',
    });
    expect(rows[3]?.excused).toBe(1);
  });

  it('a body not asked for gives no row', async () => {
    const db = getTestDb();
    const person = await insertPerson(db);
    const house = await insertRecordBody(db, { congress: 'us-house' });
    const senate = await insertRecordBody(db, { congress: 'us-senate' });
    for (const body of [house, senate]) {
      await attendance(db, {
        bodyId: body.id,
        personId: person.id,
        key: 'c119',
        kind: 'congress',
        from: '2025-01-03',
        to: '2026-11-01',
      });
    }
    const rows = await personAttendance(db, person.id, [senate.id]);
    expect(rows.map((row) => row.bodyKey)).toEqual(['us-senate']);
    expect(await personAttendance(db, person.id, [])).toEqual([]);
  });
});
