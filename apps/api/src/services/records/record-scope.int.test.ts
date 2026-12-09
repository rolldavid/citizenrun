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
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { recordScopeOf, recordScopesOf } from './record-scope.ts';

// Fixture rows only: the House body sits in scope `US`, the state chamber in `NC`.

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
    });
  });

  it('a person with neither has none', async () => {
    const { db } = testApp.deps;
    await insertRecordBody(db, { congress: 'us-house' });
    const person = await insertPerson(db);
    // A seat whose office no body covers gives no scope.
    await seat(db, person.id, (await insertOffice(db, { officeTypeId: 'governor' })).id);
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
    });
  });

  it('fifty people cost three statements', async () => {
    const { db } = testApp.deps;
    const house = await insertRecordBody(db, { congress: 'us-house' });
    const chamber = await insertRecordBody(db, {
      sourceKey: 'nc-fixture',
      scope: 'NC',
      state: 'NC',
    });
    const houseSeat = await houseOffice(db);
    const ncElection = await insertElection(db, { officeId: await ncChamberOffice(db) });
    const ids: string[] = [];
    for (let i = 0; i < 50; i += 1) {
      const person = await insertPerson(db);
      ids.push(person.id);
      if (i % 3 === 0) {
        await seat(db, person.id, houseSeat);
      } else if (i % 3 === 1) {
        await insertCandidacy(db, { personId: person.id, electionId: ncElection.id });
      }
    }
    const { result, statements } = await captureStatements(() => recordScopesOf(db, ids));
    expect(statements).toHaveLength(3);
    expect(result.size).toBe(34);
    expect(result.get(ids[0] ?? '')).toEqual({ scope: 'US', via: 'seat', bodyIds: [house.id] });
    expect(result.get(ids[1] ?? '')).toEqual({
      scope: 'NC',
      via: 'candidacy',
      bodyIds: [chamber.id],
    });
    expect(result.has(ids[2] ?? '')).toBe(false);
  });
});
