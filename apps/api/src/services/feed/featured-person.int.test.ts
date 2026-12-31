import type { Db } from '@citizenrun/db';
import {
  insertOffice,
  insertOfficeholder,
  insertPerson,
  insertRecordBody,
} from '@citizenrun/db/testing';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { featuredPersonIds } from './featured-person.ts';

// The person a run-against card features (D-485), on fixture offices and people.

let testApp: TestApp;
let db: Db;

beforeEach(async () => {
  testApp = await createTestApp();
  db = testApp.deps.db;
});

describe('featuredPersonIds', () => {
  it('single seat: the current officeholder', async () => {
    const office = await insertOffice(db, { seats: 1 });
    const former = await insertPerson(db);
    const current = await insertPerson(db);
    await insertOfficeholder(db, {
      officeId: office.id,
      personId: former.id,
      since: '2015-01-01',
      until: '2019-01-01',
    });
    await insertOfficeholder(db, {
      officeId: office.id,
      personId: current.id,
      since: '2019-01-01',
    });
    const featured = await featuredPersonIds(db, [office.id], testApp.deps.clock.now());
    expect(featured.get(office.id)).toBe(current.id);
  });

  it('multi seat: the holder whose seat is up next, earliest since', async () => {
    const office = await insertOffice(db, { seats: 3 });
    const notUp = await insertPerson(db);
    const laterUp = await insertPerson(db);
    const earlierUp = await insertPerson(db);
    await insertOfficeholder(db, {
      officeId: office.id,
      personId: notUp.id,
      since: '2010-01-01',
      seatUpNext: false,
    });
    await insertOfficeholder(db, {
      officeId: office.id,
      personId: laterUp.id,
      since: '2020-01-01',
      seatUpNext: true,
    });
    await insertOfficeholder(db, {
      officeId: office.id,
      personId: earlierUp.id,
      since: '2016-01-01',
      seatUpNext: true,
    });
    const featured = await featuredPersonIds(db, [office.id], testApp.deps.clock.now());
    expect(featured.get(office.id)).toBe(earlierUp.id);
  });

  it('multi seat: a holder whose seat is up next but who has left is never featured', async () => {
    const office = await insertOffice(db, { seats: 3 });
    const left = await insertPerson(db);
    await insertOfficeholder(db, {
      officeId: office.id,
      personId: left.id,
      since: '2012-01-01',
      until: '2020-01-01',
      seatUpNext: true,
    });
    expect(
      (await featuredPersonIds(db, [office.id], testApp.deps.clock.now())).get(office.id),
    ).toBeNull();
  });

  it('a number of seats not known: only a holder whose seat is up next', async () => {
    const office = await insertOffice(db, { seats: 1, seatsKnown: false });
    await insertOfficeholder(db, { officeId: office.id, since: '2010-01-01' });
    expect(
      (await featuredPersonIds(db, [office.id], testApp.deps.clock.now())).get(office.id),
    ).toBeNull();
    const up = await insertOfficeholder(db, {
      officeId: office.id,
      since: '2020-01-01',
      seatUpNext: true,
    });
    expect(
      (await featuredPersonIds(db, [office.id], testApp.deps.clock.now())).get(office.id),
    ).toBe(up.personId);
  });

  it('a placeholder: no holder is featured as if it had one seat', async () => {
    const office = await insertOffice(db, { placeholder: true });
    await insertOfficeholder(db, { officeId: office.id, since: '2010-01-01' });
    await insertOfficeholder(db, { officeId: office.id, since: '2020-01-01' });
    expect(
      (await featuredPersonIds(db, [office.id], testApp.deps.clock.now())).get(office.id),
    ).toBeNull();
  });

  it('people who are retired, merged or roster-only are never featured', async () => {
    const survivor = await insertPerson(db);
    const retired = await insertPerson(db, { retiredAt: new Date('2024-01-01T00:00:00Z') });
    const merged = await insertPerson(db, { mergedInto: survivor.id });
    const rosterOnly = await insertPerson(db, { rosterOnly: true });
    const offices = [];
    for (const person of [retired, merged, rosterOnly]) {
      const office = await insertOffice(db, { seats: 1 });
      await insertOfficeholder(db, {
        officeId: office.id,
        personId: person.id,
        since: '2020-01-01',
      });
      offices.push(office.id);
    }
    const featured = await featuredPersonIds(db, offices, testApp.deps.clock.now());
    for (const id of offices) {
      expect(featured.get(id)).toBeNull();
    }
  });

  it('no officeholder gives null', async () => {
    const office = await insertOffice(db);
    const featured = await featuredPersonIds(db, [office.id], testApp.deps.clock.now());
    expect(featured.has(office.id)).toBe(true);
    expect(featured.get(office.id)).toBeNull();
  });

  it("nobody for an office whose body's records are live, from one more read for the set", async () => {
    await insertRecordBody(db, { congress: 'us-house', stage: 'listed', listedOn: '2026-01-05' });
    const live: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const office = await insertOffice(db, { officeTypeId: 'us-house', seats: 1 });
      await insertOfficeholder(db, { officeId: office.id, since: '2025-01-03' });
      live.push(office.id);
    }
    const other = await insertOffice(db, { seats: 1 });
    const holder = await insertOfficeholder(db, { officeId: other.id, since: '2025-01-03' });
    const read = async (ids: string[]) => {
      testApp.resetStatementCount();
      const featured = await featuredPersonIds(db, ids, testApp.deps.clock.now());
      return { featured, statements: testApp.statementCount() };
    };
    await db.execute(sql`update app_flags set enabled = false where key = 'records_on'`);
    const off = await read([...live, other.id]);
    expect([...off.featured.values()].every((id) => id !== null)).toBe(true);
    await db.execute(sql`update app_flags set enabled = true where key = 'records_on'`);
    const on = await read([...live, other.id]);
    expect(live.map((id) => on.featured.get(id))).toEqual([null, null, null]);
    expect(on.featured.get(other.id)).toBe(holder.personId);
    expect(on.statements).toBe(3);
    expect((await read(live.slice(0, 1))).statements).toBe(3);
  });

  it('every requested id is a key', async () => {
    const held = await insertOffice(db, { seats: 1 });
    const holder = await insertOfficeholder(db, { officeId: held.id, since: '2021-01-01' });
    const empty = await insertOffice(db);
    const featured = await featuredPersonIds(
      db,
      [held.id, empty.id, held.id],
      testApp.deps.clock.now(),
    );
    expect([...featured.keys()].sort()).toEqual([held.id, empty.id].sort());
    expect(featured.get(held.id)).toBe(holder.personId);
    expect(featured.get(empty.id)).toBeNull();
    expect((await featuredPersonIds(db, [], testApp.deps.clock.now())).size).toBe(0);
  });

  it('the same three statements for 1 and for 50 offices: the holders, the records switch and the live-body check', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 50; i += 1) {
      const office = await insertOffice(db, { seats: 1 });
      await insertOfficeholder(db, { officeId: office.id, since: '2020-01-01' });
      ids.push(office.id);
    }
    const one = ids.slice(0, 1);

    testApp.resetStatementCount();
    const many = await featuredPersonIds(db, ids, testApp.deps.clock.now());
    const forMany = testApp.statementCount();

    testApp.resetStatementCount();
    await featuredPersonIds(db, one, testApp.deps.clock.now());
    const forOne = testApp.statementCount();

    expect(many.size).toBe(50);
    expect([...many.values()].every((id) => id !== null)).toBe(true);
    expect(forMany).toBe(forOne);
    expect(forOne).toBe(3);
  });
});
