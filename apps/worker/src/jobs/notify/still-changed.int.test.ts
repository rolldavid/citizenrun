import {
  getTestDb,
  insertDeclaration,
  insertElection,
  insertFilingTrack,
  insertOffice,
} from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import type { DeadlineChange, DeadlinePlace } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { stillChanged } from './still-changed.ts';

// What of a `deadline_changed` notice still holds when it is sent (D-1115).

const NOW = new Date('2027-01-15T18:00:00Z');

async function plan(electionDate = '2027-11-02') {
  const db = getTestDb();
  const office = await insertOffice(db, { filingFeeCents: 5_000 });
  const election = await insertElection(db, { officeId: office.id, electionDate });
  await insertFilingTrack(db, {
    electionId: election.id,
    track: 'nonpartisan',
    opensOn: '2026-12-01',
    closesOn: '2027-01-10',
  });
  const declaration = await insertDeclaration(db, { officeId: office.id });
  return { declarationId: declaration.id, electionId: election.id };
}

const closes = (places: DeadlineChange['places']): DeadlineChange => ({
  field: 'closes_on',
  old: '2027-01-05',
  new: '2027-01-08',
  formId: null,
  places,
});
const HOLDS = closes([{ at: 'nonpartisan', old: '2027-01-05', new: '2027-01-10' }]);
const UNDONE = closes([{ at: 'nonpartisan', old: '2027-01-10', new: '2027-01-08' }]);

describe('stillChanged', () => {
  it('tells the change with the values of the place where it holds', async () => {
    expect(
      await stillChanged(getTestDb(), { ...(await plan()), changes: [HOLDS], now: NOW }),
    ).toEqual({ changes: [{ ...HOLDS, old: '2027-01-05', new: '2027-01-10' }] });
  });

  it('leaves out a change whose every place has its old value back, and drops the notice when none is left', async () => {
    const at = await plan();
    const fee: DeadlineChange = {
      field: 'fee_cents',
      old: 4_000,
      new: 5_000,
      formId: null,
      places: [{ at: 'office', old: 4_000, new: 5_000 }],
    };
    expect(await stillChanged(getTestDb(), { ...at, changes: [UNDONE, fee], now: NOW })).toEqual({
      changes: [fee],
    });
    expect(await stillChanged(getTestDb(), { ...at, changes: [UNDONE], now: NOW })).toEqual({
      dropped: 'undone',
    });
  });

  it('leaves out the places of a ballot line the runner has left since, and tells the rest', async () => {
    const db = getTestDb();
    const office = await insertOffice(db, { partisan: true });
    const election = await insertElection(db, {
      officeId: office.id,
      electionDate: '2027-11-02',
    });
    for (const track of ['party_primary', 'independent', 'write_in', 'nonpartisan', 'incumbent']) {
      await insertFilingTrack(db, { electionId: election.id, track, closesOn: '2027-03-10' });
    }
    const MOVED = { old: '2027-03-05', new: '2027-03-10' };
    const sent = async (ballotLine: string | null, at: readonly DeadlinePlace[]) => {
      const declaration = await insertDeclaration(db, { officeId: office.id, ballotLine });
      return stillChanged(db, {
        declarationId: declaration.id,
        electionId: election.id,
        changes: [closes(at.map((place) => ({ at: place, ...MOVED })))],
        now: NOW,
      });
    };
    const told = { changes: [expect.objectContaining(MOVED)] };
    const PARTY = 'party:fixture_party';

    expect(await sent('independent', ['party_primary'])).toEqual({ dropped: 'not_mine' });
    expect(await sent(PARTY, ['independent', 'write_in'])).toEqual({ dropped: 'not_mine' });
    expect(await sent('write_in', ['independent'])).toEqual({ dropped: 'not_mine' });
    expect(await sent('independent', ['party_primary', 'independent'])).toEqual(told);
    expect(await sent(PARTY, ['party_primary'])).toEqual(told);
    // What any line can be served by, and a runner who names no line, are always told.
    expect(await sent(PARTY, ['nonpartisan'])).toEqual(told);
    expect(await sent('independent', ['incumbent'])).toEqual(told);
    expect(await sent(null, ['party_primary'])).toEqual(told);
  });

  it('tells a change that names no place, since whether it was undone cannot be known', async () => {
    const unplaced = closes(undefined);
    expect(
      await stillChanged(getTestDb(), { ...(await plan()), changes: [unplaced], now: NOW }),
    ).toEqual({ changes: [unplaced] });
  });

  it('drops the notice of an election that is over, unless its date is what moved', async () => {
    const at = await plan('2027-01-14');
    const moved: DeadlineChange = {
      field: 'election_date',
      old: '2027-11-02',
      new: '2027-01-14',
      formId: null,
      places: [{ at: 'election', old: '2027-11-02', new: '2027-01-14' }],
    };
    expect(await stillChanged(getTestDb(), { ...at, changes: [HOLDS], now: NOW })).toEqual({
      dropped: 'contest_passed',
    });
    expect(await stillChanged(getTestDb(), { ...at, changes: [moved], now: NOW })).toEqual({
      changes: [moved],
    });
  });

  it('drops the notice of a run that is gone', async () => {
    expect(
      await stillChanged(getTestDb(), {
        declarationId: newId(),
        electionId: null,
        changes: [HOLDS],
        now: NOW,
      }),
    ).toEqual({ dropped: 'gone' });
  });
});
