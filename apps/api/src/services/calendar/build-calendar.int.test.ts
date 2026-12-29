import { randomUUID } from 'node:crypto';
import {
  elections,
  financeReportDeadlines,
  filingTracks,
  follows,
  jurisdictions,
  offices,
} from '@citizenrun/db';
import type { NewFinanceReportDeadlineRow } from '@citizenrun/db';
import {
  insertDeclaration,
  insertElection,
  insertFilingTrack,
  insertFollow,
  insertJurisdiction,
  insertOffice,
  insertUser,
} from '@citizenrun/db/testing';
import { createI18n } from '@citizenrun/shared';
import type { BuildCalendarInput } from '@citizenrun/shared/calendar';
import { FakeClock, eachZone, marker } from '@citizenrun/shared/testing';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { civicReadContextOf } from '../civic/loaders.ts';
import { insertBallotShape } from '../run/__fixtures__/ballot-shapes.fixtures.ts';
import type { DeclarationRow } from '../run/own-declaration.ts';
import { CALENDAR_FOLLOWED_OFFICES_MAX, buildCalendarBody } from './build-calendar.ts';
import { uidHost } from './calendar-token.ts';
import { calendarEtag } from './etag.ts';

// TEST-calendar over the database: L-ics fed from declarations, offices, elections and tracks.
const NOW = new Date('2027-01-10T15:00:00.000Z');
const MINUTE_MS = 60_000;
const ELECTION_DATE = '2099-11-03';
const SOURCE = 'https://example.test/fixture-source';
const HEADLINE_SOURCE = 'https://example.test/fixture-headline-source';

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp({ clock: new FakeClock(NOW) });
});

// The English t as L-ics takes it: the typed t accepts catalog keys only; L-ics passes plain strings.
const englishT = createI18n({ lng: 'en' }).getFixedT('en') as unknown as BuildCalendarInput['t'];
const confirmLine = englishT('common:confirmBeforeFiling');

type TrackDates = {
  opensOn?: string | null;
  closesOn?: string;
  closesTime?: string | null;
  petitionDue?: string | null;
};

/** A nonpartisan office in an Eastern-time jurisdiction with one election and its nonpartisan track, and a declaration of it. */
async function nonpartisanDeclaration(track: TrackDates = {}): Promise<{
  declaration: DeclarationRow;
  slug: string;
  trackId: string;
}> {
  const { db } = testApp.deps;
  const ctx = { now: NOW };
  const jurisdiction = await insertJurisdiction(db, { timezone: 'America/New_York' });
  const office = await insertOffice(db, { jurisdictionId: jurisdiction.id, partisan: false });
  const election = await insertElection(
    db,
    { officeId: office.id, kind: 'general', party: null, electionDate: ELECTION_DATE },
    ctx,
  );
  const row = await insertFilingTrack(
    db,
    {
      electionId: election.id,
      track: 'nonpartisan',
      opensOn: track.opensOn === undefined ? '2027-02-15' : track.opensOn,
      closesOn: track.closesOn ?? '2027-03-05',
      closesTime: track.closesTime === undefined ? '12:00' : track.closesTime,
      petitionDue: track.petitionDue === undefined ? '2027-03-01' : track.petitionDue,
    },
    ctx,
  );
  const declaration = await insertDeclaration(db, { officeId: office.id }, ctx);
  return { declaration, slug: office.slug, trackId: row.id };
}

async function bodyOf(
  declarations: readonly DeclarationRow[],
  followerId: string | null = null,
): Promise<string> {
  const { deps } = testApp;
  const { body } = await buildCalendarBody(deps.db, {
    declarations,
    followerId,
    locale: 'en',
    publicUrl: deps.env.PUBLIC_URL,
    appName: 'Fixture App',
    now: deps.clock.now(),
    ctx: civicReadContextOf(deps),
  });
  return body;
}

/** The body with folded lines joined back. */
const unfold = (body: string): string => body.replace(/\r\n[ \t]/g, '');

const count = (body: string, text: string): number => body.split(text).length - 1;

/** The unfolded lines of the event of `kind` of a declaration. */
function eventOf(body: string, declarationId: string, kind: string): string[] {
  const host = uidHost(testApp.deps.env.PUBLIC_URL);
  const events = unfold(body).split('BEGIN:VEVENT').slice(1);
  const found = events.find((event) => event.includes(`UID:${declarationId}-${kind}@${host}\r\n`));
  if (found === undefined) {
    throw new Error(`no ${kind} event`);
  }
  return found.split('\r\n');
}

function lineOf(lines: readonly string[], name: string): string {
  const found = lines.find((line) => line.startsWith(name));
  if (found === undefined) {
    throw new Error(`no ${name} line`);
  }
  return found;
}

const sequenceOf = (lines: readonly string[]): number =>
  Number(lineOf(lines, 'SEQUENCE:').slice('SEQUENCE:'.length));

/** Stamps the office row as a load or the scoring does when it changes. */
async function changedAt(officeId: string, at: Date): Promise<void> {
  await testApp.deps.db
    .update(offices)
    .set({ updatedAt: at, changedAt: at })
    .where(eq(offices.id, officeId));
}

const compact = (date: string): string => date.replaceAll('-', '');

describe('buildCalendarBody', () => {
  it('all-day dates in any zone', async () => {
    const { declaration } = await nonpartisanDeclaration();
    await eachZone(async () => {
      const body = await bodyOf([declaration]);
      expect(eventOf(body, declaration.id, 'deadline')).toContain('DTSTART;VALUE=DATE:20270305');
      expect(eventOf(body, declaration.id, 'opens')).toContain('DTSTART;VALUE=DATE:20270215');
      expect(eventOf(body, declaration.id, 'petition')).toContain('DTSTART;VALUE=DATE:20270301');
      expect(eventOf(body, declaration.id, 'election')).toContain('DTSTART;VALUE=DATE:20991103');
    });
  });

  it('no zone anywhere', async () => {
    const { declaration } = await nonpartisanDeclaration();
    await eachZone(async () => {
      const body = unfold(await bodyOf([declaration]));
      expect(body).not.toContain('VTIMEZONE');
      expect(body).not.toContain('TZID');
    });
  });

  it('the four events', async () => {
    const { declaration } = await nonpartisanDeclaration();
    const { declaration: noPetition } = await nonpartisanDeclaration({ petitionDue: null });
    await eachZone(async () => {
      const body = unfold(await bodyOf([declaration]));
      expect(count(body, 'BEGIN:VEVENT')).toBe(4);
      for (const kind of ['opens', 'deadline', 'petition', 'election']) {
        expect(eventOf(body, declaration.id, kind).length).toBeGreaterThan(0);
      }
      const without = unfold(await bodyOf([noPetition]));
      expect(count(without, 'BEGIN:VEVENT')).toBe(3);
      expect(without).not.toContain(`${noPetition.id}-petition@`);
    });
  });

  it('stable ids and sequence', async () => {
    const { declaration, trackId } = await nonpartisanDeclaration();
    const host = uidHost(testApp.deps.env.PUBLIC_URL);
    await changedAt(declaration.officeId, NOW);
    const first = await bodyOf([declaration]);
    const before = eventOf(first, declaration.id, 'deadline');
    expect(before).toContain(`UID:${declaration.id}-deadline@${host}`);
    expect(before).toContain('LAST-MODIFIED:20270110T150000Z');

    // A new check of the same date changes nothing a calendar shows.
    await testApp.deps.db
      .update(filingTracks)
      .set({ checkedAt: sql`${filingTracks.checkedAt} + interval '60 seconds'` })
      .where(eq(filingTracks.id, trackId));
    expect(await bodyOf([declaration])).toBe(first);

    await changedAt(declaration.officeId, new Date(NOW.getTime() + MINUTE_MS));
    const after = eventOf(await bodyOf([declaration]), declaration.id, 'deadline');
    expect(after).toContain(`UID:${declaration.id}-deadline@${host}`);
    expect(sequenceOf(after)).toBe(sequenceOf(before) + 1);
    expect(after).toContain('LAST-MODIFIED:20270110T150100Z');
  });

  it('the sequence rises when the deadline passes to an election checked longer ago', async () => {
    const { declaration, trackId } = await nonpartisanDeclaration({
      opensOn: null,
      closesOn: '2027-01-20',
      petitionDue: null,
    });
    const { db } = testApp.deps;
    const later = await insertElection(
      db,
      { officeId: declaration.officeId, kind: 'general', party: null, electionDate: '2099-12-01' },
      { now: NOW },
    );
    await insertFilingTrack(
      db,
      {
        electionId: later.id,
        track: 'nonpartisan',
        opensOn: null,
        closesOn: '2027-04-20',
        checkedAt: new Date('2027-01-08T00:00:00.000Z'),
      },
      { now: NOW },
    );
    await db
      .update(filingTracks)
      .set({ checkedAt: new Date('2027-01-20T11:00:00.000Z') })
      .where(eq(filingTracks.id, trackId));
    await changedAt(declaration.officeId, NOW);
    const near = eventOf(await bodyOf([declaration]), declaration.id, 'deadline');
    expect(near).toContain('DTSTART;VALUE=DATE:20270120');
    // The nightly scoring moves the office to its next election and stamps the row.
    const scoredAt = new Date('2027-01-21T11:10:00.000Z');
    await db
      .update(offices)
      .set({ nextElectionId: later.id, updatedAt: scoredAt })
      .where(eq(offices.id, declaration.officeId));
    testApp.deps.clock.set(new Date('2027-01-21T12:00:00.000Z'));
    const moved = eventOf(await bodyOf([declaration]), declaration.id, 'deadline');
    expect(moved).toContain('DTSTART;VALUE=DATE:20270420');
    expect(sequenceOf(moved)).toBeGreaterThan(sequenceOf(near));
  });

  it('the sequence rises at the midnight after an election day, when nothing is written', async () => {
    const { declaration } = await nonpartisanDeclaration();
    const { db } = testApp.deps;
    await insertElection(
      db,
      { officeId: declaration.officeId, kind: 'special', party: null, electionDate: '2027-01-12' },
      { now: NOW },
    );
    await changedAt(declaration.officeId, NOW);
    const electionAt = async (instant: string) => {
      testApp.deps.clock.set(new Date(instant));
      return eventOf(await bodyOf([declaration]), declaration.id, 'election');
    };
    // New York: 04:59 UTC is the election day still, 05:00 UTC the day after.
    const before = await electionAt('2027-01-13T04:59:00.000Z');
    expect(before).toContain('DTSTART;VALUE=DATE:20270112');
    const after = await electionAt('2027-01-13T05:00:00.000Z');
    expect(after).toContain('DTSTART;VALUE=DATE:20991103');
    expect(sequenceOf(after)).toBeGreaterThan(sequenceOf(before));
    expect(after).toContain('LAST-MODIFIED:20270113T050000Z');
    // It then stays until something changes.
    expect(await electionAt('2027-01-25T00:00:00.000Z')).toEqual(after);
  });

  it('the sequence does not fall when the newest checked track is gone', async () => {
    const { declaration, trackId } = await nonpartisanDeclaration();
    await changedAt(declaration.officeId, NOW);
    const before = eventOf(await bodyOf([declaration]), declaration.id, 'election');
    await testApp.deps.db.delete(filingTracks).where(eq(filingTracks.id, trackId));
    const after = eventOf(await bodyOf([declaration]), declaration.id, 'election');
    expect(sequenceOf(after)).toBe(sequenceOf(before));
  });

  it('source and caution', async () => {
    const { declaration, slug } = await nonpartisanDeclaration();
    const { declaration: noTime } = await nonpartisanDeclaration({ closesTime: null });
    const officePage = `${testApp.deps.env.PUBLIC_URL}/office/${slug}`;
    await eachZone(async () => {
      const body = await bodyOf([declaration, noTime]);
      const deadline = eventOf(body, declaration.id, 'deadline');
      expect(lineOf(deadline, 'URL')).toMatch(/[;:]https:\/\/example\.test\/fixture-source$/);
      expect(lineOf(deadline, 'DESCRIPTION')).toBe(
        `DESCRIPTION:Closes at 12:00 noon Eastern.\\n${SOURCE}\\n${confirmLine}`,
      );
      // The election date has no proof of its own: the office page stands in for the source.
      const election = eventOf(body, declaration.id, 'election');
      expect(lineOf(election, 'URL').endsWith(officePage)).toBe(true);
      expect(lineOf(election, 'DESCRIPTION')).toContain(officePage);
      expect(lineOf(eventOf(body, noTime.id, 'deadline'), 'DESCRIPTION')).toBe(
        `DESCRIPTION:Closing time not known yet.\\n${SOURCE}\\n${confirmLine}`,
      );
      for (const kind of ['opens', 'deadline', 'petition', 'election']) {
        const description = lineOf(eventOf(body, declaration.id, kind), 'DESCRIPTION');
        expect(description).toContain(confirmLine);
        expect(description).toContain(kind === 'election' ? officePage : SOURCE);
      }
    });
  });

  it("the hour of an office with no zone of its own is said in its state's", async () => {
    const { db } = testApp.deps;
    const { declaration } = await nonpartisanDeclaration();
    const [office] = await db.select().from(offices).where(eq(offices.id, declaration.officeId));
    if (office === undefined) throw new Error('no office');
    await db
      .update(jurisdictions)
      .set({ state: 'HI', timezone: null })
      .where(eq(jurisdictions.id, office.jurisdictionId));
    const lines = eventOf(await bodyOf([declaration]), declaration.id, 'deadline');
    expect(lineOf(lines, 'DESCRIPTION')).toContain('12:00 noon Hawaii');
  });

  it('the track or the election', async () => {
    const { db } = testApp.deps;
    const shape = await insertBallotShape(db, 'PARTY_PRIMARIES', testApp.deps.clock);
    const partisan = await insertDeclaration(
      db,
      { officeId: shape.officeId, ballotLine: null },
      { now: NOW },
    );
    const empty = await insertBallotShape(db, 'NO_ELECTION', testApp.deps.clock);
    const noElection = await insertDeclaration(
      db,
      { officeId: empty.officeId, ballotLine: null },
      { now: NOW },
    );
    const [election] = await db.execute<{
      filing_deadline: string;
      election_date: string;
    }>(
      sql`select filing_deadline::text, election_date::text from elections
          where id = ${shape.elections.dem1 ?? null}::uuid`,
      'objects',
    );
    if (election === undefined) {
      throw new Error('no election');
    }
    await eachZone(async () => {
      const body = await bodyOf([partisan]);
      expect(eventOf(body, partisan.id, 'deadline')).toContain(
        `DTSTART;VALUE=DATE:${compact(election.filing_deadline)}`,
      );
      expect(eventOf(body, partisan.id, 'election')).toContain(
        `DTSTART;VALUE=DATE:${compact(election.election_date)}`,
      );
      const none = unfold(await bodyOf([noElection]));
      expect(none).not.toContain('BEGIN:VEVENT');
      expect(none).toContain('BEGIN:VCALENDAR');
    });
  });

  it('a closing day two sources give differently has no entry', async () => {
    const { declaration, trackId } = await nonpartisanDeclaration();
    const { db } = testApp.deps;
    const uids = async () =>
      unfold(await bodyOf([declaration]))
        .split('\r\n')
        .filter((line) => line.startsWith('UID:'))
        .map((line) => line.slice(`UID:${declaration.id}-`.length).split('@')[0]);
    expect(await uids()).toContain('deadline');
    const dispute = (track: string) =>
      db.execute(
        sql`update elections set deadline_conflict = jsonb_build_array(jsonb_build_object(
                'track', ${track}::text, 'field', 'closes_on',
                'computed', jsonb_build_object('value', '2027-03-05', 'rule_citation', 'Fixture Code 1-2'),
                'scraped', jsonb_build_object('value', '2027-03-08')))
            where id = (select election_id from filing_tracks where id = ${trackId}::uuid)`,
      );
    // A dispute about another track takes no entry away.
    await dispute('write_in');
    expect(await uids()).toContain('deadline');
    await dispute('nonpartisan');
    const kinds = await uids();
    expect(kinds).not.toContain('deadline');
    expect(kinds).toEqual(expect.arrayContaining(['opens', 'petition', 'election']));
  });

  it('nothing private', async () => {
    const { db } = testApp.deps;
    const party = marker().toLowerCase();
    const jurisdiction = await insertJurisdiction(db, { timezone: 'America/New_York' });
    const office = await insertOffice(db, { jurisdictionId: jurisdiction.id, partisan: true });
    const primary = await insertElection(
      db,
      { officeId: office.id, kind: 'primary', party, electionDate: ELECTION_DATE },
      { now: NOW },
    );
    await insertFilingTrack(
      db,
      { electionId: primary.id, track: 'party_primary', opensOn: null, closesOn: '2027-03-05' },
      { now: NOW },
    );
    const declaration = await insertDeclaration(
      db,
      {
        officeId: office.id,
        ballotLine: `party:${party}`,
        planState: { steps: { check_eligibility: { done: true, done_at: null } } },
      },
      { now: NOW },
    );
    await eachZone(async () => {
      const body = await bodyOf([declaration]);
      // The line selects the primary's track: the events are there, the line and party are not.
      expect(eventOf(body, declaration.id, 'deadline')).toContain('DTSTART;VALUE=DATE:20270305');
      expect(body.toLowerCase()).not.toContain(party);
      expect(unfold(body).toLowerCase()).not.toContain(party);
      expect(unfold(body)).not.toContain('party:');
      expect(unfold(body)).not.toContain('check_eligibility');
    });
  });

  it('the body does not change by itself', async () => {
    const { declaration } = await nonpartisanDeclaration();
    const first = await bodyOf([declaration]);
    testApp.deps.clock.set(new Date(NOW.getTime() + MINUTE_MS));
    const second = await bodyOf([declaration]);
    expect(calendarEtag(second)).toBe(calendarEtag(first));
  });

  it('headline dates when there is no track', async () => {
    const { db } = testApp.deps;
    const shape = await insertBallotShape(db, 'PARTY_PRIMARIES', testApp.deps.clock);
    const dem1 = shape.elections.dem1 ?? null;
    // The headline track of the Democratic primary gets a source of its own.
    await db
      .update(filingTracks)
      .set({ sourceUrl: HEADLINE_SOURCE })
      .where(sql`${filingTracks.electionId} = ${dem1}::uuid`);
    const declaration = await insertDeclaration(
      db,
      { officeId: shape.officeId, ballotLine: null },
      { now: NOW },
    );
    const [election] = await db.execute<{ filing_deadline: string }>(
      sql`select filing_deadline::text from elections where id = ${dem1}::uuid`,
      'objects',
    );
    if (election === undefined) {
      throw new Error('no election');
    }
    await eachZone(async () => {
      const deadline = eventOf(await bodyOf([declaration]), declaration.id, 'deadline');
      expect(deadline).toContain(`DTSTART;VALUE=DATE:${compact(election.filing_deadline)}`);
      expect(lineOf(deadline, 'URL').endsWith(HEADLINE_SOURCE)).toBe(true);
      expect(lineOf(deadline, 'DESCRIPTION')).toContain('Closes at 12:00 noon Central.');
      expect(lineOf(deadline, 'DESCRIPTION')).toContain(HEADLINE_SOURCE);
    });
  });
});

const STATED = {
  election_date: {
    source_url: SOURCE,
    quote: 'Fixture election day.',
    confidence: 'medium',
    checked_at: '2027-01-02T00:00:00.000Z',
  },
};

const EXPECTED = {
  election_date: {
    ...STATED.election_date,
    confidence: 'low',
    derived: { rule: 'result_cycle', inputs: ['fixture-result'] },
  },
};

/** An office with one election, which `userId` follows. */
async function followedOffice(
  userId: string,
  election: { electionDate?: string; fieldMeta?: Record<string, unknown> } = {},
): Promise<{ officeId: string; electionId: string; jurisdictionId: string }> {
  const { db } = testApp.deps;
  const jurisdiction = await insertJurisdiction(db, { timezone: 'America/New_York' });
  const office = await insertOffice(db, { jurisdictionId: jurisdiction.id, partisan: false });
  const row = await insertElection(
    db,
    {
      officeId: office.id,
      kind: 'general',
      party: null,
      electionDate: election.electionDate ?? '2027-05-04',
      fieldMeta: election.fieldMeta ?? STATED,
    },
    { now: NOW },
  );
  await insertFollow(
    db,
    { followerId: userId, targetType: 'office', targetId: office.id },
    { now: NOW },
  );
  return { officeId: office.id, electionId: row.id, jurisdictionId: jurisdiction.id };
}

describe('followed offices', () => {
  it('give their next stated election day, and nothing of the reader', async () => {
    const { db } = testApp.deps;
    const user = await insertUser(db, {});
    const { officeId } = await followedOffice(user.id);
    const other = await insertUser(db, {});
    const theirs = await followedOffice(other.id);
    await eachZone(async () => {
      const body = await bodyOf([], user.id);
      const event = eventOf(body, officeId, 'election');
      expect(event).toContain('DTSTART;VALUE=DATE:20270504');
      expect(count(body, 'BEGIN:VEVENT')).toBe(1);
      expect(unfold(body)).not.toContain(theirs.officeId);
      expect(unfold(body)).not.toContain(user.id);
      expect(unfold(body)).not.toContain(user.handle ?? user.id);
    });
    // The same follow gives nothing to a file of one declaration.
    expect(count(await bodyOf([]), 'BEGIN:VEVENT')).toBe(0);
    await db.delete(follows).where(eq(follows.followerId, user.id));
    expect(count(await bodyOf([], user.id), 'BEGIN:VEVENT')).toBe(0);
  });

  it('leave out a day that is past, only expected, unproven, retired or never held', async () => {
    const { db } = testApp.deps;
    const user = await insertUser(db, {});
    await followedOffice(user.id, { electionDate: '2027-01-09' });
    await followedOffice(user.id, { fieldMeta: EXPECTED });
    await followedOffice(user.id, {
      fieldMeta: { election_date: { ...STATED.election_date, confidence: 'low' } },
    });
    await followedOffice(user.id, {
      fieldMeta: {
        election_date: { ...STATED.election_date, derived: EXPECTED.election_date.derived },
      },
    });
    await followedOffice(user.id, { fieldMeta: {} });
    const retired = await followedOffice(user.id);
    await db.update(offices).set({ retiredAt: NOW }).where(eq(offices.id, retired.officeId));
    const dropped = await followedOffice(user.id);
    await db.update(elections).set({ retiredAt: NOW }).where(eq(elections.id, dropped.electionId));
    const ended = await followedOffice(user.id);
    await db
      .update(jurisdictions)
      .set({ endedOn: '2027-03-01' })
      .where(eq(jurisdictions.id, ended.jurisdictionId));
    expect(count(await bodyOf([], user.id), 'BEGIN:VEVENT')).toBe(0);
    // The day itself still counts, in the office's zone.
    const today = await followedOffice(user.id, { electionDate: '2027-01-10' });
    const body = await bodyOf([], user.id);
    expect(count(body, 'BEGIN:VEVENT')).toBe(1);
    expect(eventOf(body, today.officeId, 'election')).toContain('DTSTART;VALUE=DATE:20270110');
  });

  it('a moved day moves the entry, and a runoff takes the place of the election before it', async () => {
    const { db } = testApp.deps;
    const user = await insertUser(db, {});
    const { officeId, electionId } = await followedOffice(user.id);
    await changedAt(officeId, NOW);
    const first = eventOf(await bodyOf([], user.id), officeId, 'election');
    await db
      .update(elections)
      .set({ electionDate: '2027-05-11' })
      .where(eq(elections.id, electionId));
    await changedAt(officeId, new Date(NOW.getTime() + MINUTE_MS));
    const body = await bodyOf([], user.id);
    expect(count(body, 'BEGIN:VEVENT')).toBe(1);
    const moved = eventOf(body, officeId, 'election');
    expect(moved).toContain('DTSTART;VALUE=DATE:20270511');
    expect(sequenceOf(moved)).toBeGreaterThan(sequenceOf(first));

    await insertElection(
      db,
      {
        officeId,
        kind: 'general_runoff',
        party: null,
        electionDate: '2027-06-08',
        fieldMeta: STATED,
      },
      { now: NOW },
    );
    testApp.deps.clock.set(new Date('2027-05-12T12:00:00.000Z'));
    const after = await bodyOf([], user.id);
    expect(count(after, 'BEGIN:VEVENT')).toBe(1);
    const runoff = eventOf(after, officeId, 'election');
    expect(runoff).toContain('DTSTART;VALUE=DATE:20270608');
    expect(sequenceOf(runoff)).toBeGreaterThan(sequenceOf(moved));
  });

  it("an office of the reader's own declaration is not told twice", async () => {
    const { db } = testApp.deps;
    const { declaration } = await nonpartisanDeclaration();
    await db.update(elections).set({ fieldMeta: STATED });
    await insertFollow(
      db,
      { followerId: declaration.userId, targetType: 'office', targetId: declaration.officeId },
      { now: NOW },
    );
    const own = await bodyOf([declaration], declaration.userId);
    expect(count(own, 'SUMMARY:Election day')).toBe(1);
    expect(eventOf(own, declaration.id, 'election')).toContain('DTSTART;VALUE=DATE:20991103');
    // Without an open declaration the follow gives the day.
    const without = await bodyOf([], declaration.userId);
    expect(eventOf(without, declaration.officeId, 'election')).toContain(
      'DTSTART;VALUE=DATE:20991103',
    );
  });

  it('at most the nearest days of a long list', async () => {
    const { db } = testApp.deps;
    const user = await insertUser(db, {});
    const last = await followedOffice(user.id, { electionDate: '2028-05-02' });
    for (let i = 0; i < CALENDAR_FOLLOWED_OFFICES_MAX; i += 1) {
      await followedOffice(user.id);
    }
    const body = await bodyOf([], user.id);
    expect(count(body, 'BEGIN:VEVENT')).toBe(CALENDAR_FOLLOWED_OFFICES_MAX);
    expect(body).not.toContain(last.officeId);
  });
});

describe("the declaration's own reports", () => {
  /** A report of the declaration's election, as the pipeline writes it. */
  function reportRow(
    state: string,
    level: string,
    dueOn: string,
    overrides: Partial<NewFinanceReportDeadlineRow> = {},
  ): NewFinanceReportDeadlineRow {
    return {
      id: randomUUID(),
      sourceKey: `${state}|${level}|${ELECTION_DATE}|general|fixture_pre_general|${dueOn}`,
      state,
      level,
      officeTypeIds: null,
      electionDate: ELECTION_DATE,
      electionKind: 'general',
      ruleId: 'fixture_pre_general',
      name: 'Fixture pre-general report',
      dueOn,
      periodStart: null,
      periodEnd: null,
      filedWith: 'state_agency',
      agencyName: null,
      citation: 'Fixture Code 1-101',
      sourceUrl: SOURCE,
      quote: null,
      calendarSourceUrl: null,
      calendarAgrees: null,
      fieldMeta: {},
      checkedAt: new Date('2027-01-05T00:00:00.000Z'),
      retiredAt: null,
      ...overrides,
    };
  }

  async function placeOf(officeId: string): Promise<{ state: string; level: string }> {
    const [row] = await testApp.deps.db.execute<{ state: string; level: string }>(
      sql`select o.state::text as state, t.level from offices o
          join office_types t on t.id = o.office_type_id where o.id = ${officeId}::uuid`,
      'objects',
    );
    if (row === undefined) {
      throw new Error('no office');
    }
    return row;
  }

  it('are in the file, and a moved due date moves the entry', async () => {
    const { db } = testApp.deps;
    const { declaration } = await nonpartisanDeclaration();
    const { state, level } = await placeOf(declaration.officeId);
    await changedAt(declaration.officeId, NOW);
    const was = reportRow(state, level, '2099-10-22');
    await db.insert(financeReportDeadlines).values(was);
    const kind = 'report-fixture_pre_general-general-2099';
    const first = eventOf(await bodyOf([declaration]), declaration.id, kind);
    expect(first).toContain('DTSTART;VALUE=DATE:20991022');
    expect(lineOf(first, 'SUMMARY:')).toContain('Fixture pre-general report due');

    // A new read of the same statute changes nothing a calendar shows.
    await db.update(financeReportDeadlines).set({ checkedAt: new Date('2027-01-09T00:00:00Z') });
    expect(eventOf(await bodyOf([declaration]), declaration.id, kind)).toEqual(first);

    // The loader keys a report by its due date: a moved one is a new row beside the retired one.
    await db
      .update(financeReportDeadlines)
      .set({ retiredAt: new Date(NOW.getTime() + MINUTE_MS) })
      .where(eq(financeReportDeadlines.id, was.id));
    await db.insert(financeReportDeadlines).values(reportRow(state, level, '2099-10-25'));
    const body = await bodyOf([declaration]);
    expect(count(body, 'SUMMARY:Fixture pre-general report')).toBe(1);
    const moved = eventOf(body, declaration.id, kind);
    expect(moved).toContain('DTSTART;VALUE=DATE:20991025');
    expect(sequenceOf(moved)).toBe(sequenceOf(first) + 1);
  });

  it("one the agency's own calendar gives differently is no entry", async () => {
    const { db } = testApp.deps;
    const { declaration } = await nonpartisanDeclaration();
    const { state, level } = await placeOf(declaration.officeId);
    await db
      .insert(financeReportDeadlines)
      .values(reportRow(state, level, '2099-10-25', { calendarAgrees: false }));
    expect(await bodyOf([declaration])).not.toContain('SUMMARY:Fixture pre-general report');
  });

  it('two due dates of one rule have two ids', async () => {
    const { db } = testApp.deps;
    const { declaration } = await nonpartisanDeclaration();
    const { state, level } = await placeOf(declaration.officeId);
    await db
      .insert(financeReportDeadlines)
      .values([reportRow(state, level, '2099-10-22'), reportRow(state, level, '2099-10-29')]);
    const uids = unfold(await bodyOf([declaration]))
      .split('\r\n')
      .filter((line) => line.startsWith('UID:'));
    expect(new Set(uids).size).toBe(uids.length);
    expect(uids.filter((line) => line.includes('-report-'))).toHaveLength(2);
  });

  it('an election day that is only expected says so', async () => {
    const { db } = testApp.deps;
    const { declaration } = await nonpartisanDeclaration();
    const said = 'This day is expected. It is not confirmed yet.';
    await db.update(elections).set({ fieldMeta: STATED });
    expect(unfold(await bodyOf([declaration]))).not.toContain(said);
    await db.update(elections).set({ fieldMeta: EXPECTED });
    const event = eventOf(await bodyOf([declaration]), declaration.id, 'election');
    expect(lineOf(event, 'DESCRIPTION')).toContain(said);
  });
});
