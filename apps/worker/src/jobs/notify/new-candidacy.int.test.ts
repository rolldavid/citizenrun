import { createFlagReader } from '@citizenrun/db';
import {
  getTestDb,
  insertCandidacy,
  insertClaim,
  insertDataBundle,
  insertDeclaration,
  insertElection,
  insertFollow,
  insertJurisdiction,
  insertOffice,
  insertPerson,
  insertReport,
  insertSuppression,
  insertUser,
} from '@citizenrun/db/testing';
import { FakeClock } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { newCandidacyFanout, readFilingSubject, readNewCandidacy } from './new-candidacy.ts';

// The recipients of a new candidacy: `new_filing` and `claim_prompt`.

const NOW = new Date('2027-03-02T15:00:00Z');

function flags() {
  return createFlagReader(getTestDb(), new FakeClock(NOW));
}

async function scene(status = 'filed') {
  const db = getTestDb();
  const jurisdiction = await insertJurisdiction(db, { name: 'Fixture County', state: 'ZZ' });
  const office = await insertOffice(db, { jurisdictionId: jurisdiction.id, state: 'ZZ' });
  const election = await insertElection(db, { officeId: office.id, electionDate: '2027-11-02' });
  const person = await insertPerson(db, { name: 'Fixture Filer' });
  const candidacy = await insertCandidacy(db, {
    personId: person.id,
    electionId: election.id,
    status,
  });
  return { officeId: office.id, personId: person.id, candidacyId: candidacy.id };
}

describe('newCandidacyFanout', () => {
  it('declarers get the prompt, followers and declarers already asked get new_filing', async () => {
    const db = getTestDb();
    const subject = await scene();
    const fan = await insertUser(db);
    await insertFollow(db, {
      followerId: fan.id,
      targetType: 'office',
      targetId: subject.officeId,
    });
    const asked = await insertUser(db);
    await insertDeclaration(db, { userId: asked.id, officeId: subject.officeId });
    // Following and declaring: the prompt only.
    await insertFollow(db, {
      followerId: asked.id,
      targetType: 'office',
      targetId: subject.officeId,
    });
    const claimed: string[] = [];
    for (const status of ['pending', 'approved', 'rejected'] as const) {
      const user = await insertUser(db);
      await insertDeclaration(db, { userId: user.id, officeId: subject.officeId });
      await insertClaim(db, { userId: user.id, personId: subject.personId, status });
      claimed.push(user.id);
    }
    const ended = await insertUser(db);
    await insertDeclaration(db, { userId: ended.id, officeId: subject.officeId, endedAt: NOW });
    const fanout = await newCandidacyFanout(
      db,
      { candidacyId: subject.candidacyId, bundleId: null, now: NOW },
      flags(),
    );
    expect(fanout).toEqual({
      officeId: subject.officeId,
      personId: subject.personId,
      candidacyId: subject.candidacyId,
      claimPrompt: [asked.id],
      newFiling: expect.arrayContaining([fan.id, ...claimed]) as unknown,
    });
    expect(fanout?.newFiling).toHaveLength(4);
  });

  it('with candidate tools off every declarer gets new_filing', async () => {
    const db = getTestDb();
    const subject = await scene();
    const declarer = await insertUser(db);
    await insertDeclaration(db, { userId: declarer.id, officeId: subject.officeId });
    await db.execute(sql`update state_rules set candidate_tools = false where state = 'ZZ'`);
    const fanout = await newCandidacyFanout(
      db,
      { candidacyId: subject.candidacyId, bundleId: null, now: NOW },
      flags(),
    );
    expect(fanout?.claimPrompt).toEqual([]);
    expect(fanout?.newFiling).toEqual([declarer.id]);
  });

  it.each([
    ['filed', 'new_candidacy'],
    ['committee_registered', 'new_registration'],
  ] as const)(
    'a %s candidacy of an election after the last day of its government is no news',
    async (status, event) => {
      const db = getTestDb();
      const subject = await scene(status);
      const input = { candidacyId: subject.candidacyId, now: NOW };
      const endOn = (day: string) =>
        db.execute(
          sql`update jurisdictions set ended_on = ${day}::date
              where id = (select jurisdiction_id from offices where id = ${subject.officeId}::uuid)`,
        );
      await endOn('2027-11-02');
      expect(await readFilingSubject(db, input, event)).toHaveProperty('subject');
      await endOn('2027-11-01');
      expect(await readFilingSubject(db, input, event)).toEqual({ dropped: 'not_notifiable' });
    },
  );

  it('the event no longer holds', async () => {
    const db = getTestDb();
    for (const status of ['committee_registered', 'withdrawn', 'disqualified']) {
      const subject = await scene(status);
      expect(
        await readNewCandidacy(db, { candidacyId: subject.candidacyId, now: NOW }, flags()),
      ).toEqual({ dropped: 'not_notifiable' });
    }
    const reported = await scene();
    await insertReport(db, {
      targetType: 'candidacy',
      targetId: reported.candidacyId,
      status: 'open',
    });
    expect(
      await readNewCandidacy(db, { candidacyId: reported.candidacyId, now: NOW }, flags()),
    ).toEqual({ dropped: 'reported' });
    const takenDown = await scene();
    const [person] = await db.execute<{ key: string }>(
      sql`select source_key as key from people where id = ${takenDown.personId}::uuid`,
      'objects',
    );
    await insertSuppression(db, {
      targetTable: 'people',
      targetKey: person?.key ?? '',
      field: '*',
    });
    expect(
      await readNewCandidacy(db, { candidacyId: takenDown.candidacyId, now: NOW }, flags()),
    ).toEqual({ dropped: 'gone' });
    const reverted = await insertDataBundle(db, { status: 'reverted' });
    const subject = await scene();
    expect(
      await newCandidacyFanout(
        db,
        { candidacyId: subject.candidacyId, bundleId: reverted.id, now: NOW },
        flags(),
      ),
    ).toBeNull();
    expect(
      await readNewCandidacy(
        db,
        { candidacyId: '0190a000-0000-7000-8000-000000000009', now: NOW },
        flags(),
      ),
    ).toEqual({ dropped: 'gone' });
  });
});
