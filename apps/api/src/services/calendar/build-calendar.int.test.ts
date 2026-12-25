import { filingTracks, offices } from '@citizenrun/db';
import {
  insertDeclaration,
  insertElection,
  insertFilingTrack,
  insertJurisdiction,
  insertOffice,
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
import { buildCalendarBody } from './build-calendar.ts';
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

async function bodyOf(declarations: readonly DeclarationRow[]): Promise<string> {
  const { deps } = testApp;
  const { body } = await buildCalendarBody(deps.db, {
    declarations,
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
