import {
  getTestDb,
  insertBundleChange,
  insertCandidacy,
  insertDataBundle,
  insertElection,
  insertFollow,
  insertJurisdiction,
  insertOffice,
  insertPerson,
  insertUser,
} from '@citizenrun/db/testing';
import { describe, expect, it } from 'vitest';
import { readChangePage } from './status-changes.ts';

// What is read of a load's changes; read.int.test.ts has what people are told of it.

const now = new Date('2027-03-02T15:00:00.000Z');
const db = () => getTestDb();
const step = (status: 'filed' | 'withdrawn') => ({ status, on: '2027-03-01', source_url: null });

/** A candidacy that a load has set to withdrawn. */
async function withdrawn(bundleId: string) {
  const place = await insertJurisdiction(db(), { state: 'ZZ' });
  const office = await insertOffice(db(), { jurisdictionId: place.id });
  const election = await insertElection(db(), { officeId: office.id, electionDate: '2027-11-02' });
  const person = await insertPerson(db());
  const candidacy = await insertCandidacy(db(), {
    personId: person.id,
    electionId: election.id,
    status: 'withdrawn',
    statusHistory: [step('filed'), step('withdrawn')],
  });
  await insertBundleChange(db(), {
    bundleId,
    tableName: 'candidacies',
    rowKey: { id: candidacy.id },
    op: 'update',
    before: { status: 'filed', status_history: [step('filed')] },
  });
  return { office: office.id, person: person.id, candidacyId: candidacy.id };
}

describe('readChangePage', () => {
  it('reads the changes that a follower of the office or of the person would hear, and no others', async () => {
    const { id: bundleId } = await insertDataBundle(db(), { kind: 'filings', status: 'loaded' });
    const [byOffice, byPerson, byNobody, bySuspended] = [
      await withdrawn(bundleId),
      await withdrawn(bundleId),
      await withdrawn(bundleId),
      await withdrawn(bundleId),
    ];
    const { id: fan } = await insertUser(db());
    const { id: gone } = await insertUser(db(), { status: 'suspended', suspendedAt: now });
    const follow = (followerId: string, targetType: 'office' | 'person', targetId: string) =>
      insertFollow(db(), { followerId, targetType, targetId });
    await follow(fan, 'office', byOffice.office);
    await follow(fan, 'person', byPerson.person);
    await follow(gone, 'office', bySuspended.office);

    const page = await readChangePage(db(), { bundleId, cursor: 0, limit: 10, now });
    expect(page).toMatchObject({ changes: 2, cursor: null });
    expect(page.events).toEqual(
      [byOffice, byPerson].map(({ candidacyId }) => ({
        event: 'candidacy_changed',
        candidacyId,
        news: 'withdrawn',
        step: 1,
        bundleId,
      })),
    );
    expect(page.events.map(({ candidacyId }) => candidacyId)).not.toContain(byNobody.candidacyId);
  });
});
