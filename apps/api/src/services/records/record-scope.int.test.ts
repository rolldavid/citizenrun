import type { Db } from '@citizenrun/db';
import {
  captureStatements,
  insertCandidacy,
  insertElection,
  insertJurisdiction,
  insertOffice,
  insertOfficeholder,
  insertPerson,
  insertRecordBody,
} from '@citizenrun/db/testing';
import { FIXED_STATE_BY_OFFICE_TYPE } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { recordScopeOf, recordScopesOf } from './record-scope.ts';

// Fixture rows only: the House body sits in scope `US`, the state chamber in `NC`; offices with no
// body sit in `ZZ` or `NC`.

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
});

async function houseOffice(db: Db): Promise<string> {
  return (await insertOffice(db, { officeTypeId: 'us-house' })).id;
}

async function ncChamberOffice(db: Db): Promise<string> {
  const nc = await insertJurisdiction(db, { state: 'NC' });
  return (await insertOffice(db, { jurisdictionId: nc.id, officeTypeId: 'state-house' })).id;
}

async function seat(db: Db, personId: string, officeId: string): Promise<void> {
  await insertOfficeholder(db, { personId, officeId });
}

async function candidacy(db: Db, personId: string, officeId: string): Promise<void> {
  const election = await insertElection(db, { officeId });
  await insertCandidacy(db, { personId, electionId: election.id });
}

/** A new office of the type, in `NC` when `nc` is set, else in `ZZ`. */
async function officeOf(db: Db, officeTypeId: string, nc = false): Promise<string> {
  const jurisdiction = await insertJurisdiction(db, { state: nc ? 'NC' : 'ZZ' });
  return (await insertOffice(db, { jurisdictionId: jurisdiction.id, officeTypeId })).id;
}

describe('recordScopesOf', () => {
  it("a sitting member's scope is the seat body's", async () => {
    const { db } = testApp.deps;
    const house = await insertRecordBody(db, { congress: 'us-house' });
    const person = await insertPerson(db);
    await seat(db, person.id, await houseOffice(db));
    expect(await recordScopeOf(db, person.id)).toEqual({
      scope: 'US',
      via: 'seat',
      bodyIds: [house.id],
      fixedOffices: [],
    });
  });

  it("a candidate's scope is the candidacy office's body", async () => {
    const { db } = testApp.deps;
    const chamber = await insertRecordBody(db, {
      sourceKey: 'nc-fixture',
      scope: 'NC',
      state: 'NC',
    });
    const person = await insertPerson(db);
    await candidacy(db, person.id, await ncChamberOffice(db));
    expect(await recordScopeOf(db, person.id)).toEqual({
      scope: 'NC',
      via: 'candidacy',
      bodyIds: [chamber.id],
      fixedOffices: [],
    });
  });

  it('a candidate for a later year too keeps the scope of the race they stand in now', async () => {
    const { db } = testApp.deps;
    await insertRecordBody(db, { congress: 'us-house' });
    await insertRecordBody(db, { sourceKey: 'nc-fixture', scope: 'NC', state: 'NC' });
    const now = new Date('2027-03-05T12:00:00.000Z');
    const race = async (
      officeId: string,
      on: string,
      status: 'filed' | 'committee_registered',
    ) => ({
      electionId: (await insertElection(db, { officeId, electionDate: on })).id,
      status,
    });
    const legislator = await insertPerson(db);
    const chamber = await race(await ncChamberOffice(db), '2027-11-02', 'filed');
    const house = await race(await houseOffice(db), '2030-11-05', 'committee_registered');
    await insertCandidacy(db, { personId: legislator.id, ...chamber });
    await insertCandidacy(db, { personId: legislator.id, ...house });
    expect((await recordScopeOf(db, legislator.id, now))?.scope).toBe('NC');
    // The same for an office no body covers.
    const sheriff = await insertPerson(db);
    const county = await race(await officeOf(db, 'sheriff', true), '2027-11-02', 'filed');
    const board = await race(
      await officeOf(db, 'school-board'),
      '2030-11-05',
      'committee_registered',
    );
    await insertCandidacy(db, { personId: sheriff.id, ...county });
    await insertCandidacy(db, { personId: sheriff.id, ...board });
    expect((await recordScopeOf(db, sheriff.id, now))?.scope).toBe('NC');
    // Once it is over, the newest.
    const later = new Date('2027-11-04T12:00:00.000Z');
    expect((await recordScopeOf(db, legislator.id, later))?.scope).toBe('US');
    expect((await recordScopeOf(db, sheriff.id, later))?.scope).toBe('ZZ');
  });

  it('a person with neither has none', async () => {
    const { db } = testApp.deps;
    await insertRecordBody(db, { congress: 'us-house' });
    const person = await insertPerson(db);
    // A seat whose office no body covers, of a type with no fixed state, gives no scope.
    await seat(db, person.id, (await insertOffice(db, { officeTypeId: 'mayor' })).id);
    expect(await recordScopeOf(db, person.id)).toBeNull();
    expect((await recordScopesOf(db, [person.id])).size).toBe(0);
  });

  it('a seat beats a candidacy', async () => {
    const { db } = testApp.deps;
    const house = await insertRecordBody(db, { congress: 'us-house' });
    await insertRecordBody(db, { sourceKey: 'nc-fixture', scope: 'NC', state: 'NC' });
    const person = await insertPerson(db);
    await seat(db, person.id, await houseOffice(db));
    await candidacy(db, person.id, await ncChamberOffice(db));
    expect(await recordScopeOf(db, person.id)).toEqual({
      scope: 'US',
      via: 'seat',
      bodyIds: [house.id],
      fixedOffices: [],
    });
  });

  it("a sheriff's scope is the office's state with its fixed state", async () => {
    const { db } = testApp.deps;
    const person = await insertPerson(db);
    const sheriff = await officeOf(db, 'sheriff', true);
    await seat(db, person.id, sheriff);
    // A candidacy for a body's office does not beat a fixed seat.
    await insertRecordBody(db, { congress: 'us-house' });
    await candidacy(db, person.id, await houseOffice(db));
    expect(await recordScopeOf(db, person.id)).toEqual({
      scope: 'NC',
      via: 'seat',
      bodyIds: [],
      fixedOffices: [{ officeId: sheriff, officeTypeId: 'sheriff', coverage: 'no_recorded_votes' }],
    });
  });

  it('a seat body beats a fixed office for the scope and keeps the fixed office', async () => {
    const { db } = testApp.deps;
    const house = await insertRecordBody(db, { congress: 'us-house' });
    const person = await insertPerson(db);
    const board = await officeOf(db, 'school-board');
    await seat(db, person.id, board);
    await seat(db, person.id, await houseOffice(db));
    expect(await recordScopeOf(db, person.id)).toEqual({
      scope: 'US',
      via: 'seat',
      bodyIds: [house.id],
      fixedOffices: [{ officeId: board, officeTypeId: 'school-board', coverage: 'documents_only' }],
    });
  });

  it('two fixed seats give the scope of the first by office type id', async () => {
    const { db } = testApp.deps;
    const person = await insertPerson(db);
    const sheriff = await officeOf(db, 'sheriff', true);
    const board = await officeOf(db, 'school-board');
    await seat(db, person.id, sheriff);
    await seat(db, person.id, board);
    const scope = await recordScopeOf(db, person.id);
    expect(scope?.scope).toBe('ZZ');
    expect(scope?.fixedOffices.map((office) => office.officeTypeId)).toEqual([
      'school-board',
      'sheriff',
    ]);
  });

  it("a candidate for a county clerk's office has the office's state by candidacy", async () => {
    const { db } = testApp.deps;
    const person = await insertPerson(db);
    await candidacy(db, person.id, await officeOf(db, 'county-clerk', true));
    expect(await recordScopeOf(db, person.id)).toEqual({
      scope: 'NC',
      via: 'candidacy',
      bodyIds: [],
      fixedOffices: [],
    });
  });

  it('a mayor with no body has no scope', async () => {
    const { db } = testApp.deps;
    const mayor = await insertPerson(db);
    await seat(db, mayor.id, await officeOf(db, 'mayor'));
    const runningForMayor = await insertPerson(db);
    await candidacy(db, runningForMayor.id, await officeOf(db, 'mayor'));
    expect((await recordScopesOf(db, [mayor.id, runningForMayor.id])).size).toBe(0);
  });

  it('every office type is classed exactly once', async () => {
    const { db } = testApp.deps;
    const rows = await db.execute<{ id: string }>(
      sql`select id from office_types order by id`,
      'objects',
    );
    const keys = Object.keys(FIXED_STATE_BY_OFFICE_TYPE);
    expect(new Set(keys).size).toBe(keys.length);
    expect([...keys].sort()).toEqual(rows.map((row) => row.id).sort());
  });

  it('fifty people cost five statements', async () => {
    const { db } = testApp.deps;
    const house = await insertRecordBody(db, { congress: 'us-house' });
    const chamber = await insertRecordBody(db, {
      sourceKey: 'nc-fixture',
      scope: 'NC',
      state: 'NC',
    });
    const houseSeat = await houseOffice(db);
    const ncElection = await insertElection(db, { officeId: await ncChamberOffice(db) });
    const clerkElection = await insertElection(db, {
      officeId: await officeOf(db, 'county-clerk', true),
    });
    const sheriffOffice = await officeOf(db, 'sheriff');
    const mayorOffice = await officeOf(db, 'mayor');
    const ids: string[] = [];
    for (let i = 0; i < 50; i += 1) {
      const person = await insertPerson(db);
      ids.push(person.id);
      switch (i % 5) {
        case 0:
          await seat(db, person.id, houseSeat);
          break;
        case 1:
          await seat(db, person.id, sheriffOffice);
          break;
        case 2:
          await insertCandidacy(db, { personId: person.id, electionId: ncElection.id });
          break;
        case 3:
          await insertCandidacy(db, { personId: person.id, electionId: clerkElection.id });
          break;
        default:
          await seat(db, person.id, mayorOffice);
      }
    }
    const one = await captureStatements(() => recordScopesOf(db, ids.slice(0, 5)));
    expect(one.statements).toHaveLength(5);
    expect(one.result.size).toBe(4);
    const { result, statements } = await captureStatements(() => recordScopesOf(db, ids));
    expect(statements).toHaveLength(5);
    expect(result.size).toBe(40);
    expect(result.get(ids[0] ?? '')).toEqual({
      scope: 'US',
      via: 'seat',
      bodyIds: [house.id],
      fixedOffices: [],
    });
    expect(result.get(ids[1] ?? '')).toEqual({
      scope: 'ZZ',
      via: 'seat',
      bodyIds: [],
      fixedOffices: [
        { officeId: sheriffOffice, officeTypeId: 'sheriff', coverage: 'no_recorded_votes' },
      ],
    });
    expect(result.get(ids[2] ?? '')).toEqual({
      scope: 'NC',
      via: 'candidacy',
      bodyIds: [chamber.id],
      fixedOffices: [],
    });
    expect(result.get(ids[3] ?? '')).toEqual({
      scope: 'NC',
      via: 'candidacy',
      bodyIds: [],
      fixedOffices: [],
    });
    expect(result.has(ids[4] ?? '')).toBe(false);
  });
});
