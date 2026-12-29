import { currentDeadline, loadReminderElections, notifications, offices } from '@citizenrun/db';
import {
  captureLogs,
  getTestDb,
  insertBookmark,
  insertDeclaration,
  insertElection,
  insertFilingTrack,
  insertFollow,
  insertJurisdiction,
  insertOffice,
  insertUser,
} from '@citizenrun/db/testing';
import type { DeclarationOverrides, UserOverrides } from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import { FakeClock, eachZone } from '@citizenrun/shared/testing';
import { asc, eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { peekPriorities, peekQueue, runJob } from '../../testing/job.ts';
import { addDays, notifyDeadlines } from './deadlines.ts';

// TEST-notify-deadlines and TEST-notify-rules' deadline reminders.

const CLOSES_ON = '2027-04-01';
const SOURCE_URL = 'https://elections.example.test/fixture-county/filing';
const EMAIL_ON = { deadline_reminder: { push: true, email: true } };

type Target = {
  type: string;
  id: string;
  office_id: string;
  declaration_id: string | null;
  days: number;
  threshold: number;
  closes_on: string;
  closes_time: string | null;
};

type Reminder = { id: string; userId: string; dedupeKey: string | null; target: Target };

/** The instant at which `d` whole days are left before `date` in New York (16:05 UTC). */
function at(d: number, date: string = CLOSES_ON): string {
  return `${addDays(date, -d)}T16:05:00.000Z`;
}

async function run(instant: string) {
  const result = await runJob(notifyDeadlines, {}, { clock: new FakeClock(instant) });
  expect(result.outcome, String(result.error)).toBe('completed');
  return result;
}

async function remindersOf(userId?: string): Promise<Reminder[]> {
  const rows = await getTestDb()
    .select({
      id: notifications.id,
      userId: notifications.userId,
      type: notifications.type,
      dedupeKey: notifications.dedupeKey,
      target: notifications.target,
    })
    .from(notifications)
    .orderBy(asc(notifications.createdAt), asc(notifications.id));
  return rows
    .filter((row) => row.type === 'deadline_reminder')
    .filter((row) => userId === undefined || row.userId === userId)
    .map((row) => ({
      id: row.id,
      userId: row.userId,
      dedupeKey: row.dedupeKey,
      target: row.target as Target,
    }));
}

async function queuedFor(
  name: 'notify.push' | 'notify.email',
  notificationIds: readonly string[],
): Promise<unknown[]> {
  const ids = new Set(notificationIds);
  return (await peekQueue(name))
    .map((job) => job.data)
    .filter((data) => {
      const id = (data as { notificationId?: unknown }).notificationId;
      return typeof id === 'string' && ids.has(id);
    });
}

function batchLines(): Record<string, unknown>[] {
  return captureLogs()
    .lines.filter((line) => line.parsed.event === 'notify.deadlines.batch')
    .map((line) => line.parsed);
}

// The state the fixture county is in has a row in state_rules, as every real state does.
async function addFixtureState(): Promise<void> {
  await getTestDb().execute(
    sql`insert into state_rules (state) values ('ZZ') on conflict do nothing`,
  );
}

type TrackSpec = {
  track?: string;
  closesOn: string;
  closesTime?: string | null;
};

type ElectionSpec = {
  kind?: string;
  party?: string | null;
  /** 2027-11-02 unless given. */
  electionDate?: string;
  retired?: boolean;
  tracks: readonly TrackSpec[];
};

type OfficeSpec = {
  partisan?: boolean;
  placeholder?: boolean;
  retired?: boolean;
  /** The last day of the office's government. */
  endedOn?: string;
  elections?: readonly ElectionSpec[];
  /** The index in `elections` of the office's next election (default 0). */
  next?: number;
};

type Fixture = {
  officeId: string;
  slug: string;
  electionIds: string[];
};

// An office of `Fixture County` (state ZZ, New York's zone) with its elections and tracks; its
// next election and headline deadline set as the loader sets them.
async function fixtureOffice(spec: OfficeSpec = {}): Promise<Fixture> {
  const db = getTestDb();
  await addFixtureState();
  const jurisdiction = await insertJurisdiction(db, {
    name: 'Fixture County',
    state: 'ZZ',
    timezone: 'America/New_York',
    endedOn: spec.endedOn ?? null,
  });
  const office = await insertOffice(db, {
    jurisdictionId: jurisdiction.id,
    partisan: spec.partisan ?? false,
    placeholder: spec.placeholder ?? false,
  });
  const electionSpecs = spec.elections ?? [
    { tracks: [{ track: 'nonpartisan', closesOn: CLOSES_ON, closesTime: '17:00' }] },
  ];
  const electionIds: string[] = [];
  for (const electionSpec of electionSpecs) {
    const election = await insertElection(db, {
      officeId: office.id,
      kind: electionSpec.kind ?? 'general',
      party: electionSpec.party ?? null,
      electionDate: electionSpec.electionDate ?? '2027-11-02',
    });
    for (const track of electionSpec.tracks) {
      await insertFilingTrack(db, {
        electionId: election.id,
        track: track.track ?? 'nonpartisan',
        closesOn: track.closesOn,
        closesTime: track.closesTime ?? null,
        confidence: 'high',
        sourceUrl: SOURCE_URL,
      });
    }
    if (electionSpec.retired === true) {
      await db.execute(
        sql`update elections set retired_at = now() where id = ${election.id}::uuid`,
      );
    }
    electionIds.push(election.id);
  }
  const next = electionIds[spec.next ?? 0] ?? null;
  await db.execute(
    sql`update offices o
        set next_election_id = e.id, next_filing_deadline = e.filing_deadline
        from elections e
        where o.id = ${office.id}::uuid and e.id = ${next}::uuid`,
  );
  if (spec.retired === true) {
    await db.update(offices).set({ retiredAt: new Date() }).where(eq(offices.id, office.id));
  }
  return { officeId: office.id, slug: office.slug, electionIds };
}

async function declarer(
  fixture: Fixture,
  overrides: DeclarationOverrides = {},
  user: UserOverrides = {},
): Promise<{ userId: string; declarationId: string }> {
  const db = getTestDb();
  const row = await insertUser(db, { notificationSettings: EMAIL_ON, ...user });
  const declaration = await insertDeclaration(db, {
    userId: row.id,
    officeId: fixture.officeId,
    ...overrides,
  });
  return { userId: row.id, declarationId: declaration.id };
}

async function follower(fixture: Fixture, user: UserOverrides = {}): Promise<string> {
  const db = getTestDb();
  const row = await insertUser(db, { notificationSettings: EMAIL_ON, ...user });
  await insertFollow(db, { followerId: row.id, targetId: fixture.officeId });
  return row.id;
}

function summary(reminders: readonly Reminder[]) {
  return reminders.map((row) => ({
    election: row.target.id,
    closesOn: row.target.closes_on,
    days: row.target.days,
    threshold: row.target.threshold,
  }));
}

describe('J-notify.deadlines', () => {
  it('the five days', async () => {
    const expected = new Map<number, number>([
      [30, 30],
      [29, 30],
      [28, 30],
      [14, 14],
      [13, 14],
      [12, 14],
      [7, 7],
      [6, 7],
      [5, 7],
      [3, 3],
      [2, 3],
      [1, 1],
      [0, 1],
    ]);
    for (let d = 31; d >= -1; d -= 1) {
      // Fresh data for each day: an earlier day's reminder never stands in for this one.
      const fixture = await fixtureOffice();
      const { userId, declarationId } = await declarer(fixture);
      await run(at(d));
      const rows = await remindersOf(userId);
      const threshold = expected.get(d);
      if (threshold === undefined) {
        expect(rows, `d ${String(d)}`).toEqual([]);
        continue;
      }
      expect(rows, `d ${String(d)}`).toHaveLength(1);
      expect(rows[0]?.target, `d ${String(d)}`).toEqual({
        type: 'election',
        id: fixture.electionIds[0],
        office_id: fixture.officeId,
        declaration_id: declarationId,
        days: d,
        threshold,
        closes_on: CLOSES_ON,
        closes_time: '17:00',
      });
      expect(rows[0]?.dedupeKey).toBe(
        `deadline:${fixture.electionIds[0] ?? ''}:filing:${CLOSES_ON}:${String(threshold)}`,
      );
    }
  });

  it('once each', async () => {
    const fixture = await fixtureOffice();
    const { userId } = await declarer(fixture);
    await run(at(14));
    await run(at(14).replace('16:05', '20:30'));

    const rows = await remindersOf(userId);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.dedupeKey).toBe(
      `deadline:${fixture.electionIds[0] ?? ''}:filing:${CLOSES_ON}:14`,
    );
    const ids = rows.map((row) => row.id);
    expect(await queuedFor('notify.push', ids)).toEqual([
      { kind: 'notification', notificationId: ids[0], sessionIds: null },
    ]);
    expect(await queuedFor('notify.email', ids)).toEqual([
      { template: 'deadline_reminder', notificationId: ids[0] },
    ]);
  });

  // A retry of the same job, after a run that committed, writes and queues nothing more.
  it('is idempotent', async () => {
    const fixture = await fixtureOffice();
    const { userId } = await declarer(fixture);
    const job = { id: newId(), createdOn: new Date(at(14)) };
    const clock = new FakeClock(at(14));
    const first = await runJob(notifyDeadlines, {}, { clock, job: { ...job, retryCount: 0 } });
    const second = await runJob(notifyDeadlines, {}, { clock, job: { ...job, retryCount: 1 } });

    expect(first.outcome).toBe('completed');
    expect(second.outcome).toBe('completed');
    const rows = await remindersOf(userId);
    expect(rows).toHaveLength(1);
    const ids = rows.map((row) => row.id);
    expect(await queuedFor('notify.push', ids)).toHaveLength(1);
    expect(await peekPriorities('notify.push')).toEqual([1]);
    expect(await queuedFor('notify.email', ids)).toHaveLength(1);
  });

  it('late or missed runs', async () => {
    const fixture = await fixtureOffice();
    const { userId } = await declarer(fixture);
    for (const d of [10, 9, 8]) {
      await run(at(d));
    }
    expect(await remindersOf(userId)).toEqual([]);

    // No run on the day of d 7: the run a day later sends the 7-day reminder.
    await run(at(6));
    expect(summary(await remindersOf(userId))).toEqual([
      { election: fixture.electionIds[0], closesOn: CLOSES_ON, days: 6, threshold: 7 },
    ]);

    // A fresh office first reminded at d 4 is beyond the two days of catch-up.
    const fresh = await fixtureOffice();
    const late = await declarer(fresh);
    await run(at(4));
    expect(await remindersOf(late.userId)).toEqual([]);
  });

  it('the 1-day reminder on deadline day', async () => {
    const fixture = await fixtureOffice();
    const { userId } = await declarer(fixture);
    await run(at(0));
    expect(summary(await remindersOf(userId))).toEqual([
      { election: fixture.electionIds[0], closesOn: CLOSES_ON, days: 0, threshold: 1 },
    ]);
  });

  it('declared and followed only', async () => {
    const fixture = await fixtureOffice();
    const saver = await insertUser(getTestDb(), { notificationSettings: EMAIL_ON });
    await insertBookmark(getTestDb(), { userId: saver.id, officeId: fixture.officeId });
    const followerId = await follower(fixture);

    await run(at(14));

    expect(await remindersOf(saver.id)).toEqual([]);
    const rows = await remindersOf(followerId);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.target).toEqual(
      expect.objectContaining({ declaration_id: null, days: 14, threshold: 14 }),
    );
  });

  it('one office declared and followed by one user gives one reminder', async () => {
    const fixture = await fixtureOffice();
    const { userId, declarationId } = await declarer(fixture);
    await insertFollow(getTestDb(), { followerId: userId, targetId: fixture.officeId });

    await run(at(14));

    const rows = await remindersOf(userId);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.target.declaration_id).toBe(declarationId);
  });

  it('the ballot line chooses the track', async () => {
    // A Democratic primary closing 2027-04-01; a general election whose incumbent track closes
    // 2027-05-25, its independent track 2027-06-01 and its write-in track 2027-06-15. The office's
    // next election is the general.
    const fixture = await fixtureOffice({
      partisan: true,
      elections: [
        {
          kind: 'primary',
          party: 'democratic',
          tracks: [{ track: 'party_primary', closesOn: '2027-04-01', closesTime: '17:00' }],
        },
        {
          kind: 'general',
          tracks: [
            { track: 'incumbent', closesOn: '2027-05-25' },
            { track: 'independent', closesOn: '2027-06-01', closesTime: '12:00' },
            { track: 'write_in', closesOn: '2027-06-15' },
          ],
        },
      ],
      next: 1,
    });
    const [primary, general] = fixture.electionIds;
    const democrat = await declarer(fixture, { ballotLine: 'party:democratic' });
    const independent = await declarer(fixture, { ballotLine: 'independent' });
    const writeIn = await declarer(fixture, { ballotLine: 'write_in' });
    const undecided = await declarer(fixture, { ballotLine: null });

    await run(at(14, '2027-04-01'));
    expect(summary(await remindersOf(democrat.userId))).toEqual([
      { election: primary, closesOn: '2027-04-01', days: 14, threshold: 14 },
    ]);
    for (const other of [independent, writeIn, undecided]) {
      expect(await remindersOf(other.userId)).toEqual([]);
    }

    // On 2027-05-18: the independent track at 14 days, with the incumbent track beside it at 7.
    await run(at(14, '2027-06-01'));
    expect(summary(await remindersOf(independent.userId))).toEqual(
      expect.arrayContaining([
        { election: general, closesOn: '2027-06-01', days: 14, threshold: 14 },
        { election: general, closesOn: '2027-05-25', days: 7, threshold: 7 },
      ]),
    );
    expect(await remindersOf(independent.userId)).toHaveLength(2);
    // A null line on a partisan office: every track of the next election.
    expect(summary(await remindersOf(undecided.userId))).toEqual(
      expect.arrayContaining([
        { election: general, closesOn: '2027-05-25', days: 7, threshold: 7 },
        { election: general, closesOn: '2027-06-01', days: 14, threshold: 14 },
        { election: general, closesOn: '2027-06-15', days: 28, threshold: 30 },
      ]),
    );
    expect(await remindersOf(undecided.userId)).toHaveLength(3);

    // The write-in runner, on the same day: the write-in track (28 days, the 30-day reminder) and
    // the incumbent track beside it; never the independent track.
    expect(summary(await remindersOf(writeIn.userId))).toEqual(
      expect.arrayContaining([
        { election: general, closesOn: '2027-05-25', days: 7, threshold: 7 },
        { election: general, closesOn: '2027-06-15', days: 28, threshold: 30 },
      ]),
    );
    expect(await remindersOf(writeIn.userId)).toHaveLength(2);
    // The primary's runner is never reminded of the general's tracks.
    for (const row of summary(await remindersOf(democrat.userId))) {
      expect(row.election).toBe(primary);
    }
  });

  it('two tracks that close on different days each give their own reminder', async () => {
    // An undecided runner of a partisan office: both tracks are the runner's.
    const fixture = await fixtureOffice({
      partisan: true,
      elections: [
        {
          tracks: [
            { track: 'independent', closesOn: '2027-04-01' },
            { track: 'write_in', closesOn: '2027-04-02' },
          ],
        },
      ],
    });
    const [election] = fixture.electionIds;
    const { userId } = await declarer(fixture, { ballotLine: null });
    const first = { election, closesOn: '2027-04-01', days: 13, threshold: 14 };
    const second = { election, closesOn: '2027-04-02', days: 14, threshold: 14 };

    // One run in which both are due at the same threshold.
    await run(at(13, '2027-04-01'));
    const rows = await remindersOf(userId);
    expect(summary(rows)).toHaveLength(2);
    expect(summary(rows)).toEqual(expect.arrayContaining([first, second]));
    const ids = rows.map((row) => row.id);
    expect(await queuedFor('notify.push', ids)).toHaveLength(2);
    expect(await queuedFor('notify.email', ids)).toHaveLength(2);

    // The day after, inside the catch-up, neither is sent again.
    await run(at(12, '2027-04-01'));
    expect(await remindersOf(userId)).toHaveLength(2);
  });

  it("two tracks that close on one day give one reminder with the runner's own closing time", async () => {
    const fixture = await fixtureOffice({
      partisan: true,
      elections: [
        {
          tracks: [
            { track: 'incumbent', closesOn: CLOSES_ON, closesTime: '12:00' },
            { track: 'independent', closesOn: CLOSES_ON, closesTime: '17:00' },
          ],
        },
      ],
    });
    const { userId } = await declarer(fixture, { ballotLine: 'independent' });
    await run(at(14));
    const rows = await remindersOf(userId);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.target.closes_time).toBe('17:00');
    expect(
      await queuedFor(
        'notify.push',
        rows.map((row) => row.id),
      ),
    ).toHaveLength(1);
  });

  it('a deadline that moved is counted down anew', async () => {
    const fixture = await fixtureOffice();
    const [election] = fixture.electionIds;
    const { userId } = await declarer(fixture);
    const followerId = await follower(fixture);
    await run(at(14));

    const moved = '2027-04-08';
    await getTestDb().execute(
      sql`update filing_tracks set closes_on = ${moved}::date where election_id = ${election}::uuid`,
    );
    await getTestDb().execute(
      sql`update elections set filing_deadline = ${moved}::date where id = ${election}::uuid`,
    );
    await getTestDb().execute(
      sql`update offices set next_filing_deadline = ${moved}::date
          where id = ${fixture.officeId}::uuid`,
    );
    await run(at(14, moved));
    for (const id of [userId, followerId]) {
      expect(summary(await remindersOf(id))).toEqual([
        { election, closesOn: CLOSES_ON, days: 14, threshold: 14 },
        { election, closesOn: moved, days: 14, threshold: 14 },
      ]);
    }
  });

  it('every line but write-in selects the only nonpartisan track of a top-two election', async () => {
    // D-959: a partisan office whose general carries only a nonpartisan track.
    const fixture = await fixtureOffice({
      partisan: true,
      elections: [
        {
          kind: 'general',
          tracks: [{ track: 'nonpartisan', closesOn: CLOSES_ON, closesTime: '17:00' }],
        },
      ],
    });
    const [general] = fixture.electionIds;
    const independent = await declarer(fixture, { ballotLine: 'independent' });
    const party = await declarer(fixture, {
      ballotLine: 'party:democratic',
      electionId: general ?? null,
    });
    const undecided = await declarer(fixture, { ballotLine: null });
    const writeIn = await declarer(fixture, { ballotLine: 'write_in' });

    await run(at(14));
    for (const runner of [independent, party, undecided]) {
      expect(summary(await remindersOf(runner.userId))).toEqual([
        { election: general, closesOn: CLOSES_ON, days: 14, threshold: 14 },
      ]);
    }
    expect(await remindersOf(writeIn.userId)).toEqual([]);
  });

  it('a stored election that is retired or past gives way to the one the line selects', async () => {
    const fixture = await fixtureOffice({
      partisan: true,
      elections: [
        { kind: 'general', electionDate: '2025-11-04', tracks: [] },
        {
          kind: 'general',
          electionDate: '2027-11-09',
          retired: true,
          tracks: [{ track: 'independent', closesOn: CLOSES_ON }],
        },
        { kind: 'general', tracks: [{ track: 'independent', closesOn: CLOSES_ON }] },
      ],
      next: 2,
    });
    const [past, retired, open] = fixture.electionIds;
    const runners = [
      await declarer(fixture, { ballotLine: 'independent', electionId: past ?? null }),
      await declarer(fixture, { ballotLine: 'independent', electionId: retired ?? null }),
      await declarer(fixture, { ballotLine: null, electionId: retired ?? null }),
    ];

    await run(at(14));
    for (const runner of runners) {
      expect(summary(await remindersOf(runner.userId))).toEqual([
        { election: open, closesOn: CLOSES_ON, days: 14, threshold: 14 },
      ]);
    }
  });

  it("a follower who declared gets no reminder of another track's headline day", async () => {
    // The headline is the primary's day; the runner's own track closes a day later, so the two
    // reminders would not share a key.
    const fixture = await fixtureOffice({
      partisan: true,
      elections: [
        {
          tracks: [
            { track: 'party_primary', closesOn: '2027-04-01' },
            { track: 'independent', closesOn: '2027-04-02' },
          ],
        },
      ],
    });
    const { userId, declarationId } = await declarer(fixture, { ballotLine: 'independent' });
    await insertFollow(getTestDb(), { followerId: userId, targetId: fixture.officeId });
    const followerId = await follower(fixture);

    await run(at(14, '2027-04-02'));

    const rows = await remindersOf(userId);
    expect(summary(rows)).toEqual([
      { election: fixture.electionIds[0], closesOn: '2027-04-02', days: 14, threshold: 14 },
    ]);
    expect(rows[0]?.target.declaration_id).toBe(declarationId);
    expect(summary(await remindersOf(followerId))).toEqual([
      { election: fixture.electionIds[0], closesOn: '2027-04-01', days: 13, threshold: 14 },
    ]);
  });

  it('a followed office counts to the headline deadline', async () => {
    // The election's headline is its earliest track: the incumbent track closing 2027-03-25 at
    // 12:00. The nonpartisan track closes later, on 2027-04-01 at 17:00.
    const fixture = await fixtureOffice({
      elections: [
        {
          tracks: [
            { track: 'incumbent', closesOn: '2027-03-25', closesTime: '12:00' },
            { track: 'nonpartisan', closesOn: CLOSES_ON, closesTime: '17:00' },
          ],
        },
      ],
    });
    const followerId = await follower(fixture);
    await run(at(7, '2027-03-25'));
    expect((await remindersOf(followerId)).map((row) => row.target)).toEqual([
      {
        type: 'election',
        id: fixture.electionIds[0],
        office_id: fixture.officeId,
        declaration_id: null,
        days: 7,
        threshold: 7,
        closes_on: '2027-03-25',
        closes_time: '12:00',
      },
    ]);
  });

  const dispute = (
    electionId: string | undefined,
    values: { track?: string; field?: string; computed: string; scraped: string },
  ) =>
    getTestDb().execute(
      sql`update elections set deadline_conflict = jsonb_build_array(jsonb_build_object(
            'track', ${values.track ?? 'nonpartisan'}::text,
            'field', ${values.field ?? 'closes_on'}::text,
            'computed', jsonb_build_object('value', ${values.computed}::text),
            'scraped', jsonb_build_object('value', ${values.scraped}::text)))
          where id = ${electionId ?? null}::uuid`,
    );

  it('a day two sources give differently is told once, to runners only, and no day with it', async () => {
    const fixture = await fixtureOffice();
    const [electionId] = fixture.electionIds;
    const { userId } = await declarer(fixture);
    const followerId = await follower(fixture);
    // The first of the days is ten days before the stored one.
    const first = addDays(CLOSES_ON, -10);
    await dispute(electionId, { computed: CLOSES_ON, scraped: first });
    await run(at(31, first));
    expect(await remindersOf(userId)).toEqual([]);
    for (const d of [30, 14, 7, 3, 1, 0, -1]) {
      await run(at(d, first));
    }
    const rows = await remindersOf(userId);
    expect(rows.map((row) => row.target)).toEqual([
      expect.objectContaining({ closes_on: first, closes_time: null, unsettled: true }),
    ]);
    const ids = rows.map((row) => row.id);
    expect(await queuedFor('notify.push', ids)).toHaveLength(1);
    expect(await queuedFor('notify.email', ids)).toHaveLength(1);
    expect(await remindersOf(followerId)).toEqual([]);
    // A reminder written before the sources differed is not sent either.
    const now = (await loadReminderElections(getTestDb(), fixture.electionIds)).get(
      electionId ?? '',
    );
    const stored = { closesOn: CLOSES_ON, closesTime: '17:00' };
    expect(now).toMatchObject({ filingDeadline: null, tracks: [{ closesOn: null }] });
    expect(currentDeadline(now, stored, null, addDays(CLOSES_ON, -7))).toBeNull();
  });

  it('is told while the first day is near, though the stored one is months away', async () => {
    const fixture = await fixtureOffice();
    const { userId } = await declarer(fixture);
    const first = addDays(CLOSES_ON, -60);
    await dispute(fixture.electionIds[0], { computed: CLOSES_ON, scraped: first });
    await run(at(20, first));
    expect((await remindersOf(userId)).map((row) => row.target.closes_on)).toEqual([first]);
  });

  it('a disputed hour leaves the day, without it', async () => {
    const fixture = await fixtureOffice();
    const { userId } = await declarer(fixture);
    const followerId = await follower(fixture);
    await dispute(fixture.electionIds[0], {
      field: 'closes_time',
      computed: '17:00',
      scraped: '12:00',
    });
    await run(at(7));
    for (const id of [userId, followerId]) {
      expect((await remindersOf(id)).map((row) => row.target)).toMatchObject([
        { closes_on: CLOSES_ON, closes_time: null },
      ]);
    }
  });

  it('a dispute about the write-in deadline leaves the reminders of the normal day', async () => {
    const fixture = await fixtureOffice({
      elections: [
        {
          tracks: [
            { track: 'nonpartisan', closesOn: CLOSES_ON, closesTime: '17:00' },
            { track: 'write_in', closesOn: CLOSES_ON, closesTime: '17:00' },
          ],
        },
      ],
    });
    const { userId } = await declarer(fixture);
    const followerId = await follower(fixture);
    await dispute(fixture.electionIds[0], {
      track: 'write_in',
      computed: CLOSES_ON,
      scraped: addDays(CLOSES_ON, 5),
    });
    await run(at(7));
    for (const id of [userId, followerId]) {
      const [target, ...more] = (await remindersOf(id)).map((row) => row.target);
      expect(target).toMatchObject({ closes_on: CLOSES_ON, closes_time: '17:00', threshold: 7 });
      expect(target).not.toHaveProperty('unsettled');
      expect(more).toEqual([]);
    }
  });

  const PARTISAN = {
    partisan: true,
    elections: [
      {
        kind: 'primary',
        party: 'democratic',
        tracks: [
          { track: 'party_primary', closesOn: CLOSES_ON, closesTime: '17:00' },
          { track: 'write_in', closesOn: CLOSES_ON, closesTime: '17:00' },
        ],
      },
    ],
  };

  it('a write-in track that is sure of a disputed day names it to nobody', async () => {
    const fixture = await fixtureOffice(PARTISAN);
    const [electionId = ''] = fixture.electionIds;
    const { userId } = await declarer(fixture, { ballotLine: null });
    const { userId: partyId } = await declarer(fixture, { ballotLine: 'party:democratic' });
    const followerId = await follower(fixture);
    await dispute(electionId, {
      track: 'party_primary',
      computed: CLOSES_ON,
      scraped: addDays(CLOSES_ON, 5),
    });
    for (const d of [30, 14, 7, 3, 1]) {
      await run(at(d));
    }
    for (const id of [userId, partyId]) {
      expect((await remindersOf(id)).map((row) => row.target)).toEqual([
        expect.objectContaining({ closes_on: CLOSES_ON, closes_time: null, unsettled: true }),
      ]);
    }
    expect(await remindersOf(followerId)).toEqual([]);
    // A follower's reminder written before the sources differed names the day no more.
    const now = (await loadReminderElections(getTestDb(), [electionId])).get(electionId);
    const stored = { closesOn: CLOSES_ON, closesTime: '17:00' };
    expect(currentDeadline(now, stored, null, addDays(CLOSES_ON, -7))).toBeNull();
  });

  it('a dispute about the write-in day is not told to a run that has another track', async () => {
    const fixture = await fixtureOffice(PARTISAN);
    const { userId } = await declarer(fixture, { ballotLine: null });
    await dispute(fixture.electionIds[0], {
      track: 'write_in',
      computed: CLOSES_ON,
      scraped: addDays(CLOSES_ON, 5),
    });
    await run(at(7));
    const [target, ...more] = (await remindersOf(userId)).map((row) => row.target);
    expect(target).toMatchObject({ closes_on: CLOSES_ON, closes_time: '17:00', threshold: 7 });
    expect(target).not.toHaveProperty('unsettled');
    expect(more).toEqual([]);
  });

  it('an office with the write-in track alone is reminded of by it', async () => {
    const fixture = await fixtureOffice({
      partisan: true,
      elections: [{ tracks: [{ track: 'write_in', closesOn: CLOSES_ON, closesTime: '17:00' }] }],
    });
    const { userId } = await declarer(fixture, { ballotLine: null });
    const followerId = await follower(fixture);
    await run(at(7));
    for (const id of [userId, followerId]) {
      expect((await remindersOf(id)).map((row) => row.target)).toMatchObject([
        { closes_on: CLOSES_ON, closes_time: '17:00', threshold: 7 },
      ]);
    }
  });

  it('a later track keeps its own date', async () => {
    const fixture = await fixtureOffice({
      elections: [
        {
          tracks: [
            { track: 'incumbent', closesOn: '2027-03-25', closesTime: '12:00' },
            { track: 'nonpartisan', closesOn: CLOSES_ON, closesTime: '17:00' },
          ],
        },
      ],
    });
    const { userId } = await declarer(fixture);
    // 2027-03-18: the nonpartisan track at 14 days, the incumbent track beside it at 7.
    await run(at(14));
    const rows = await remindersOf(userId);
    const fourteen = rows.find((row) => row.target.threshold === 14);
    expect(fourteen?.target.closes_on).toBe(CLOSES_ON);
    expect(fourteen?.target.closes_time).toBe('17:00');
    expect(rows.find((row) => row.target.threshold === 7)?.target.closes_on).toBe('2027-03-25');
  });

  it('email only for a declared office at 14 and 3 days with the opt-in on', async () => {
    const fixture = await fixtureOffice();
    const optedIn = await declarer(fixture);
    const notOpted = await declarer(fixture, {}, { notificationSettings: {} });
    const followerId = await follower(fixture);

    for (const d of [30, 14, 7, 3, 1]) {
      await run(at(d));
    }

    const own = await remindersOf(optedIn.userId);
    expect(own.map((row) => row.target.threshold)).toEqual([30, 14, 7, 3, 1]);
    const emailed = own.filter((row) => [14, 3].includes(row.target.threshold));
    expect(
      await queuedFor(
        'notify.email',
        own.map((row) => row.id),
      ),
    ).toEqual(emailed.map((row) => ({ template: 'deadline_reminder', notificationId: row.id })));
    const others = [...(await remindersOf(notOpted.userId)), ...(await remindersOf(followerId))];
    expect(others).toHaveLength(10);
    expect(
      await queuedFor(
        'notify.email',
        others.map((row) => row.id),
      ),
    ).toEqual([]);
    // Every reminder is pushed while the push setting is on.
    expect(
      await queuedFor(
        'notify.push',
        [...own, ...others].map((row) => row.id),
      ),
    ).toHaveLength(15);
  });

  it('the push setting stops the push job', async () => {
    const fixture = await fixtureOffice();
    const { userId } = await declarer(
      fixture,
      {},
      { notificationSettings: { deadline_reminder: { push: false } } },
    );
    await run(at(14));
    const rows = await remindersOf(userId);
    expect(rows).toHaveLength(1);
    expect(
      await queuedFor(
        'notify.push',
        rows.map((row) => row.id),
      ),
    ).toEqual([]);
  });

  it('retired, placeholder and ended are skipped', async () => {
    const retiredOffice = await fixtureOffice({ retired: true });
    const placeholder = await fixtureOffice({ placeholder: true });
    const retiredElection = await fixtureOffice({
      elections: [
        {
          retired: true,
          tracks: [{ track: 'nonpartisan', closesOn: CLOSES_ON, closesTime: '17:00' }],
        },
      ],
    });
    const users: string[] = [];
    for (const fixture of [retiredOffice, placeholder, retiredElection]) {
      users.push((await declarer(fixture)).userId, await follower(fixture));
    }
    const live = await fixtureOffice();
    users.push((await declarer(live, { endedAt: new Date('2027-03-01T00:00:00.000Z') })).userId);
    const open = await declarer(live);

    await run(at(14));

    for (const userId of users) {
      expect(await remindersOf(userId)).toEqual([]);
    }
    // The open declaration on the same office is reminded.
    expect(await remindersOf(open.userId)).toHaveLength(1);
  });

  it('an election after the last day of its government has no reminder, and one on it has', async () => {
    // The fixture elections are held on 2027-11-02.
    const before = await fixtureOffice({ endedOn: '2027-11-01' });
    const on = await fixtureOffice({ endedOn: '2027-11-02' });
    const gone = [
      (await declarer(before)).userId,
      (await declarer(before, { electionId: null })).userId,
      await follower(before),
    ];
    const reminded = [
      (await declarer(on)).userId,
      (await declarer(on, { electionId: null })).userId,
      await follower(on),
    ];

    await run(at(14));

    for (const userId of gone) {
      expect(await remindersOf(userId)).toEqual([]);
    }
    for (const userId of reminded) {
      expect(await remindersOf(userId)).toHaveLength(1);
    }
  });

  it('inactive users are skipped', async () => {
    const fixture = await fixtureOffice();
    const suspended = {
      status: 'suspended',
      suspendedAt: new Date('2027-03-01T00:00:00.000Z'),
      suspendedReason: 'spam',
    } as const;
    const declared = await declarer(fixture, {}, suspended);
    const followed = await follower(fixture, suspended);
    const active = await follower(fixture);

    await run(at(14));

    expect(await remindersOf(declared.userId)).toEqual([]);
    expect(await remindersOf(followed)).toEqual([]);
    expect(await remindersOf(active)).toHaveLength(1);
  });

  it('both zones give the same rows', async () => {
    const results: unknown[] = [];
    await eachZone(async () => {
      const fixture = await fixtureOffice();
      const { userId } = await declarer(fixture);
      const followerId = await follower(fixture);
      await run(at(14));
      results.push({
        declared: (await remindersOf(userId)).map((row) => ({
          ...row.target,
          id: null,
          office_id: null,
          declaration_id: null,
        })),
        followed: (await remindersOf(followerId)).map((row) => ({
          ...row.target,
          id: null,
          office_id: null,
        })),
      });
    });
    expect(results).toHaveLength(2);
    expect(results[1]).toEqual(results[0]);
    expect(results[0]).toEqual({
      declared: [
        {
          type: 'election',
          id: null,
          office_id: null,
          declaration_id: null,
          days: 14,
          threshold: 14,
          closes_on: CLOSES_ON,
          closes_time: '17:00',
        },
      ],
      followed: [
        {
          type: 'election',
          id: null,
          office_id: null,
          declaration_id: null,
          days: 14,
          threshold: 14,
          closes_on: CLOSES_ON,
          closes_time: '17:00',
        },
      ],
    });
  });

  it('a large run commits in batches', async () => {
    const fixture = await fixtureOffice();
    // 1,500 followers with the push off, so the run queues no push job.
    await getTestDb().execute(
      sql`with made as (
            insert into users (id, notification_settings)
            select gen_random_uuid(), '{"deadline_reminder":{"push":false}}'::jsonb
            from generate_series(1, 1500)
            returning id)
          insert into follows (follower_id, target_type, target_id)
          select id, 'office', ${fixture.officeId}::uuid from made`,
    );

    await run(at(14));

    expect(await remindersOf()).toHaveLength(1500);
    expect(
      batchLines()
        .filter((line) => line['kind'] === 'followed')
        .map((line) => [line['pairs'], line['inserted']]),
    ).toEqual([
      [1000, 1000],
      [500, 500],
    ]);
    const done = captureLogs().lines.find((line) => line.parsed.event === 'notify.deadlines.done');
    expect(done?.parsed).toEqual(
      expect.objectContaining({
        declaredPairs: 0,
        followedPairs: 1500,
        inserted: 1500,
        emailJobs: 0,
      }),
    );
  });
});
