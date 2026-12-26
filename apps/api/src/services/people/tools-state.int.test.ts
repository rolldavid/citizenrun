import {
  insertCandidacy,
  insertElection,
  insertJurisdiction,
  insertOffice,
  insertOfficeholder,
  insertPerson,
} from '@citizenrun/db/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { personToolsState } from './tools-state.ts';

// L-person-resolve rule 4 (PB-13): the state whose candidate-tools flag applies to a person.

const NOW = new Date('2027-03-05T18:00:00Z');

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
});

async function officeIn(state: string) {
  const { db } = testApp.deps;
  const jurisdiction = await insertJurisdiction(db, { state });
  return insertOffice(db, { jurisdictionId: jurisdiction.id });
}

async function candidacy(
  personId: string,
  state: string,
  electionDate: string,
  status = 'filed',
): Promise<void> {
  const { db } = testApp.deps;
  const office = await officeIn(state);
  const election = await insertElection(db, { officeId: office.id, electionDate });
  await insertCandidacy(db, { personId, electionId: election.id, status });
}

describe('personToolsState', () => {
  it('the state of the race stood in now wins, else of the newest', async () => {
    const { db } = testApp.deps;
    const person = await insertPerson(db);
    await candidacy(person.id, 'WA', '2026-11-03');
    await candidacy(person.id, 'NC', '2027-11-02');
    // A committee for a later year is no filing.
    await candidacy(person.id, 'DC', '2030-11-05', 'committee_registered');
    // A current seat elsewhere does not change it.
    await insertOfficeholder(db, {
      personId: person.id,
      officeId: (await officeIn('ZZ')).id,
      since: '2021-01-04',
    });
    expect(await personToolsState(db, person.id, NOW)).toBe('NC');
    expect(await personToolsState(db, person.id, new Date('2027-12-01T18:00:00Z'))).toBe('DC');
  });

  it("with no candidacy, the current seat's state", async () => {
    const { db } = testApp.deps;
    const person = await insertPerson(db);
    await insertOfficeholder(db, {
      personId: person.id,
      officeId: (await officeIn('WA')).id,
      since: '2019-01-07',
      until: '2023-01-02',
    });
    await insertOfficeholder(db, {
      personId: person.id,
      officeId: (await officeIn('NC')).id,
      since: '2023-01-02',
    });
    expect(await personToolsState(db, person.id, NOW)).toBe('NC');
  });

  it('with neither, null', async () => {
    const { db } = testApp.deps;
    const person = await insertPerson(db);
    expect(await personToolsState(db, person.id, NOW)).toBeNull();
    // A past seat only is not a tools state.
    await insertOfficeholder(db, {
      personId: person.id,
      officeId: (await officeIn('WA')).id,
      since: '2015-01-05',
      until: '2019-01-07',
    });
    expect(await personToolsState(db, person.id, NOW)).toBeNull();
  });
});
