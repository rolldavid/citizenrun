import { deadlineChangedRow, deadlineReminderRow, elections, filingTracks } from '@citizenrun/db';
import {
  getTestDb,
  insertDeclaration,
  insertElection,
  insertFilingTrack,
  insertJurisdiction,
  insertNotification,
  insertOffice,
  insertUser,
} from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { loadDeadlineEmailFacts } from './email-data.ts';

const CLOSES_ON = '2027-04-01';
const NOW = new Date('2027-03-18T16:00:00.000Z');

// A partisan office in New York's zone with one election whose `party_primary` and `independent`
// tracks both close on CLOSES_ON, at different confidences.
async function partisanOffice() {
  const db = getTestDb();
  const jurisdiction = await insertJurisdiction(db, { timezone: 'America/New_York' });
  const office = await insertOffice(db, { jurisdictionId: jurisdiction.id, partisan: true });
  const election = await insertElection(db, {
    officeId: office.id,
    electionDate: '2027-11-02',
    filingDeadline: CLOSES_ON,
    filingDeadlineTime: '17:00',
  });
  await insertFilingTrack(db, {
    electionId: election.id,
    track: 'party_primary',
    closesOn: CLOSES_ON,
    closesTime: '17:00',
    confidence: 'high',
    sourceUrl: 'https://elections.example.test/primary',
  });
  await insertFilingTrack(db, {
    electionId: election.id,
    track: 'independent',
    closesOn: CLOSES_ON,
    closesTime: '17:00',
    confidence: 'low',
    sourceUrl: null,
  });
  return { office, election };
}

async function reminderFor(
  userId: string,
  officeId: string,
  electionId: string,
  declarationId: string | null,
  closesOn: string = CLOSES_ON,
  unsettled = false,
): Promise<string> {
  const row = await insertNotification(getTestDb(), {
    userId,
    ...deadlineReminderRow({
      electionId,
      officeId,
      declarationId,
      days: 14,
      threshold: 14,
      closesOn,
      closesTime: unsettled ? null : '17:00',
      ...(unsettled ? { unsettled } : {}),
    }),
  });
  return row.id;
}

describe('loadDeadlineEmailFacts', () => {
  it("loads a reminder's track by the ballot line", async () => {
    const db = getTestDb();
    const { office, election } = await partisanOffice();
    const independent = await insertUser(db);
    const declared = await insertDeclaration(db, {
      userId: independent.id,
      officeId: office.id,
      ballotLine: 'independent',
      nameInAlerts: true,
    });
    const id = await reminderFor(independent.id, office.id, election.id, declared.id);

    const facts = await loadDeadlineEmailFacts(db, id, 'deadline_reminder', NOW);

    expect(facts).toEqual({
      userId: independent.id,
      user: {
        email: independent.email,
        emailStatus: 'ok',
        status: 'active',
        locale: independent.locale,
        notificationSettings: independent.notificationSettings,
      },
      office: { title: office.title, slug: office.slug, timezone: 'America/New_York' },
      declaration: { isOpen: true, isPublic: false, nameInAlerts: true },
      reminder: {
        electionId: election.id,
        closesOn: CLOSES_ON,
        closesTime: '17:00',
        unsettled: false,
      },
      governmentEnd: null,
      track: { confidence: 'low', sourceUrl: null },
    });

    const democrat = await insertUser(db);
    const primary = await insertDeclaration(db, {
      userId: democrat.id,
      officeId: office.id,
      ballotLine: 'party:democratic',
    });
    const primaryId = await reminderFor(democrat.id, office.id, election.id, primary.id);
    const primaryFacts = await loadDeadlineEmailFacts(db, primaryId, 'deadline_reminder', NOW);
    expect(primaryFacts?.track).toEqual({
      confidence: 'high',
      sourceUrl: 'https://elections.example.test/primary',
    });

    // A follower has no declaration: the first track by kind.
    const follower = await insertUser(db);
    const followedId = await reminderFor(follower.id, office.id, election.id, null);
    const followed = await loadDeadlineEmailFacts(db, followedId, 'deadline_reminder', NOW);
    expect(followed?.declaration).toBeNull();
    expect(followed?.track).toEqual({ confidence: 'low', sourceUrl: null });
  });

  it("takes the declarer's own track before the incumbent track closing the same day", async () => {
    const db = getTestDb();
    const { office, election } = await partisanOffice();
    await insertFilingTrack(db, {
      electionId: election.id,
      track: 'incumbent',
      closesOn: CLOSES_ON,
      closesTime: '17:00',
      confidence: 'medium',
      sourceUrl: 'https://elections.example.test/incumbent',
    });
    const user = await insertUser(db);
    const declared = await insertDeclaration(db, {
      userId: user.id,
      officeId: office.id,
      ballotLine: 'party:democratic',
    });
    const id = await reminderFor(user.id, office.id, election.id, declared.id);

    const facts = await loadDeadlineEmailFacts(db, id, 'deadline_reminder', NOW);

    expect(facts?.track).toEqual({
      confidence: 'high',
      sourceUrl: 'https://elections.example.test/primary',
    });
  });

  it("names the track's date and time as they stand when the email is sent", async () => {
    const db = getTestDb();
    const { office, election } = await partisanOffice();
    const user = await insertUser(db);
    const declared = await insertDeclaration(db, {
      userId: user.id,
      officeId: office.id,
      ballotLine: 'independent',
    });
    // Written when the independent track still closed on another day.
    const id = await reminderFor(user.id, office.id, election.id, declared.id, '2027-03-29');
    await db
      .update(filingTracks)
      .set({ closesTime: '12:00' })
      .where(and(eq(filingTracks.electionId, election.id), eq(filingTracks.track, 'independent')));

    const facts = await loadDeadlineEmailFacts(db, id, 'deadline_reminder', NOW);

    expect(facts?.reminder).toEqual({
      electionId: election.id,
      closesOn: CLOSES_ON,
      closesTime: '12:00',
      unsettled: false,
    });
    expect(facts?.track).toEqual({ confidence: 'low', sourceUrl: null });
  });

  it('never gives a day its sources differ on as one to be named', async () => {
    const db = getTestDb();
    const { office, election } = await partisanOffice();
    const user = await insertUser(db);
    const declared = await insertDeclaration(db, {
      userId: user.id,
      officeId: office.id,
      ballotLine: 'independent',
    });
    const settled = await reminderFor(user.id, office.id, election.id, declared.id);
    const open = await reminderFor(user.id, office.id, election.id, declared.id, CLOSES_ON, true);
    const factsOf = (id: string) => loadDeadlineEmailFacts(db, id, 'deadline_reminder', NOW);
    // While every source gives one day, only the reminder of that day is sent.
    expect((await factsOf(settled))?.reminder).toMatchObject({ unsettled: false });
    expect((await factsOf(open))?.reminder).toBeNull();
    const conflict = {
      track: 'independent',
      field: 'closes_on',
      computed: { value: CLOSES_ON, rule_citation: 'Fixture Code 1-2' },
      scraped: {
        value: '2027-04-08',
        source_url: 'https://elections.example.test/calendar',
        quote: null,
        checked_at: '2027-03-01T00:00:00Z',
      },
    };
    await db
      .update(elections)
      .set({ deadlineConflict: [conflict] })
      .where(eq(elections.id, election.id));
    // Now the one that names the day is not sent, and the other says only that it is not settled.
    expect((await factsOf(settled))?.reminder).toBeNull();
    const facts = await factsOf(open);
    expect(facts?.reminder).toMatchObject({ unsettled: true, closesTime: null });
    expect(facts?.track).toBeNull();
  });

  it('holds no reminder when no row states the deadline any more', async () => {
    const db = getTestDb();
    const { office, election } = await partisanOffice();
    const user = await insertUser(db);
    const declared = await insertDeclaration(db, {
      userId: user.id,
      officeId: office.id,
      ballotLine: 'independent',
    });
    const id = await reminderFor(user.id, office.id, election.id, declared.id);
    await db
      .update(filingTracks)
      .set({ closesOn: null, closesTime: null })
      .where(and(eq(filingTracks.electionId, election.id), eq(filingTracks.track, 'independent')));

    const facts = await loadDeadlineEmailFacts(db, id, 'deadline_reminder', NOW);

    expect(facts?.declaration?.isOpen).toBe(true);
    expect(facts?.reminder).toBeNull();
    expect(facts?.track).toBeNull();
  });

  it('reads the declaration a change names, open or ended', async () => {
    const db = getTestDb();
    const { office, election } = await partisanOffice();
    const user = await insertUser(db);
    const declared = await insertDeclaration(db, {
      userId: user.id,
      officeId: office.id,
      public: true,
      endedAt: new Date('2027-03-01T00:00:00.000Z'),
    });
    const row = await insertNotification(db, {
      userId: user.id,
      ...deadlineChangedRow({
        targetType: 'election',
        targetId: election.id,
        officeId: office.id,
        declarationId: declared.id,
        bundleId: null,
        changes: [{ field: 'closes_on', old: '2027-03-30', new: CLOSES_ON, formId: null }],
        utcDate: '2027-03-18',
      }),
    });

    const facts = await loadDeadlineEmailFacts(db, row.id, 'deadline_changed', NOW);

    expect(facts?.declaration).toEqual({ isOpen: false, isPublic: true, nameInAlerts: false });
    expect(facts?.reminder).toBeNull();
    expect(facts?.track).toBeNull();
    expect(facts?.office.slug).toBe(office.slug);
  });

  it('returns null for a missing row or a row of another type', async () => {
    const db = getTestDb();
    const { office, election } = await partisanOffice();
    const user = await insertUser(db);
    const id = await reminderFor(user.id, office.id, election.id, null);

    expect(await loadDeadlineEmailFacts(db, newId(), 'deadline_reminder', NOW)).toBeNull();
    expect(await loadDeadlineEmailFacts(db, id, 'deadline_changed', NOW)).toBeNull();
    expect(await loadDeadlineEmailFacts(db, id, 'deadline_reminder', NOW)).not.toBeNull();
  });
});
