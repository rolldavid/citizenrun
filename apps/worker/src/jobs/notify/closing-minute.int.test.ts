import {
  deadlineReminderRow,
  declarations,
  elections,
  filingTracks,
  notifications,
} from '@citizenrun/db';
import {
  getTestDb,
  insertDeclaration,
  insertElection,
  insertFilingTrack,
  insertFollow,
  insertJurisdiction,
  insertNotification,
  insertOffice,
  insertPushToken,
  insertUser,
} from '@citizenrun/db/testing';
import { filingWindowState } from '@citizenrun/shared';
import type * as Shared from '@citizenrun/shared';
import type { JobPayload } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { eq, sql } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';
import { CaptureMailer } from '../../testing/fakes/mailer.ts';
import { FakePush } from '../../testing/fakes/push.ts';
import { peekQueue, runJob } from '../../testing/job.ts';
import { notifyDeadlines } from './deadlines.ts';
import { notifyEmail } from './email.ts';
import { notifyPush } from './push.ts';

// "Filing closes" is told until the closing minute at the office and not after it, by the rule every
// page shows (filingWindowState): when the reminder is chosen, and again when it is sent.

vi.mock('@citizenrun/shared', async (importOriginal) => {
  const real = await importOriginal<typeof Shared>();
  const contacts = {
    supportEmail: 'support@example.test',
    postalAddress: 'Fixture Address, Fixture City, ZZ 00000',
  };
  return { ...real, BRAND: { ...real.BRAND, contacts: { ...real.BRAND.contacts, ...contacts } } };
});

const NEW_YORK = 'America/New_York';
const LOS_ANGELES = 'America/Los_Angeles';
const DAY = '2027-01-04';

type Track = { track: string; closesOn: string; closesTime: string | null };

/** Someone who runs for an office, with a device awake at every instant used here. */
async function scene(
  input: { zone?: string; line?: string | null; partisan?: boolean; tracks?: Track[] } = {},
) {
  const db = getTestDb();
  await db.execute(sql`insert into state_rules (state) values ('ZZ') on conflict do nothing`);
  const jurisdiction = await insertJurisdiction(db, {
    name: 'Fixture County',
    state: 'ZZ',
    timezone: input.zone ?? NEW_YORK,
  });
  const office = await insertOffice(db, {
    jurisdictionId: jurisdiction.id,
    partisan: input.partisan ?? false,
  });
  const election = await insertElection(db, { officeId: office.id, electionDate: '2028-11-07' });
  const tracks = input.tracks ?? [{ track: 'nonpartisan', closesOn: DAY, closesTime: '17:00' }];
  for (const track of tracks) {
    await insertFilingTrack(db, { electionId: election.id, opensOn: null, ...track });
  }
  await db.execute(
    sql`update offices o set next_election_id = e.id, next_filing_deadline = e.filing_deadline
        from elections e where o.id = ${office.id}::uuid and e.id = ${election.id}::uuid`,
  );
  const user = await insertUser(db, {
    notificationSettings: { deadline_reminder: { push: true, email: true } },
  });
  await insertPushToken(db, { userId: user.id, timezone: 'Pacific/Honolulu' });
  const run = await insertDeclaration(db, {
    userId: user.id,
    officeId: office.id,
    electionId: election.id,
    ballotLine: input.line ?? null,
    nameInAlerts: true,
  });
  return { office, election, user, run };
}

type Scene = Awaited<ReturnType<typeof scene>>;

/** A reminder written the day before and still waiting. */
async function waiting(s: Scene, closesOn = DAY, closesTime: string | null = '17:00') {
  const row = await insertNotification(getTestDb(), {
    userId: s.user.id,
    ...deadlineReminderRow({
      electionId: s.election.id,
      officeId: s.office.id,
      declarationId: s.run.id,
      days: 1,
      threshold: 3,
      closesOn,
      closesTime,
    }),
  });
  return row.id;
}

/** The one reminder of a day that is not settled, still waiting. */
async function waitingUnsettled(s: Scene, first: string) {
  const row = await insertNotification(getTestDb(), {
    userId: s.user.id,
    ...deadlineReminderRow({
      electionId: s.election.id,
      officeId: s.office.id,
      declarationId: s.run.id,
      days: 1,
      threshold: 1,
      closesOn: first,
      closesTime: null,
      unsettled: true,
    }),
  });
  return row.id;
}

async function pushes(id: string, at: string, client = new FakePush()): Promise<string[]> {
  const payload = { kind: 'notification', notificationId: id, sessionIds: null } as const;
  await runJob(notifyPush, payload, { clock: new FakeClock(at), push: client });
  return client.messages.map((message) => message.body);
}

async function mails(id: string, at: string, mailer = new CaptureMailer()): Promise<string[]> {
  const payload = { template: 'deadline_reminder', notificationId: id } as const;
  await runJob(notifyEmail, payload, { clock: new FakeClock(at), mailer });
  return mailer.sent.map((message) => message.subject);
}

async function chosen(s: Scene, at: string): Promise<unknown[]> {
  await runJob(notifyDeadlines, {}, { clock: new FakeClock(at) });
  const rows = await getTestDb()
    .select({ target: notifications.target })
    .from(notifications)
    .where(eq(notifications.userId, s.user.id));
  return rows.map((row) => row.target);
}

type Case = {
  at: string;
  zone?: string;
  day?: string;
  time?: string | null;
  open: boolean;
};

const CASES: ReadonlyArray<[string, Case]> = [
  ['16:59', { at: '2027-01-04T21:59:00.000Z', open: true }],
  ['17:00', { at: '2027-01-04T22:00:00.000Z', open: false }],
  ['19:00', { at: '2027-01-05T00:00:00.000Z', open: false }],
  ['00:01 the next day', { at: '2027-01-05T05:01:00.000Z', open: false }],
  ['23:59 with no closing hour', { at: '2027-01-05T04:59:00.000Z', time: null, open: true }],
  [
    '00:01 the next day with no closing hour',
    { at: '2027-01-05T05:01:00.000Z', time: null, open: false },
  ],
  [
    '16:59 in Los Angeles, the next day in UTC',
    { at: '2027-01-05T00:59:00.000Z', zone: LOS_ANGELES, open: true },
  ],
  [
    '17:00 in Los Angeles, the next day in UTC',
    { at: '2027-01-05T01:00:00.000Z', zone: LOS_ANGELES, open: false },
  ],
  [
    '16:59 on the day clocks go forward',
    { at: '2027-03-14T20:59:00.000Z', day: '2027-03-14', open: true },
  ],
  [
    '17:00 on the day clocks go forward',
    { at: '2027-03-14T21:00:00.000Z', day: '2027-03-14', open: false },
  ],
  [
    '16:59 on the day clocks go back',
    { at: '2027-11-07T21:59:00.000Z', day: '2027-11-07', open: true },
  ],
  [
    '17:00 on the day clocks go back',
    { at: '2027-11-07T22:00:00.000Z', day: '2027-11-07', open: false },
  ],
];

describe('a day that is not settled', () => {
  // Nine in the morning in the westernmost zone a reader can be in: nobody's quiet hours.
  const DAYTIME = '2027-01-02T19:00:00.000Z';
  const conflict = (s: Scene, scraped: string | null) =>
    getTestDb().execute(
      scraped === null
        ? sql`update elections set deadline_conflict = null where id = ${s.election.id}::uuid`
        : sql`update elections set deadline_conflict = jsonb_build_array(jsonb_build_object(
                'track', 'nonpartisan', 'field', 'closes_on',
                'computed', jsonb_build_object('value', ${DAY}::text),
                'scraped', jsonb_build_object('value', ${scraped}::text)))
              where id = ${s.election.id}::uuid`,
    );

  it('is pushed and mailed without a day while it is not, and not once it is', async () => {
    const s = await scene();
    const id = await waitingUnsettled(s, '2027-01-03');
    await conflict(s, '2027-01-03');
    const [body] = await pushes(id, DAYTIME);
    expect(body).toMatch(/^The filing day for .+ is not settled\. Ask the election office/u);
    expect(body).not.toMatch(/2027|Jan|\bdays?\b \w+ left|today/u);
    expect((await mails(id, DAYTIME))[0]).toMatch(/^The filing day for .+ is not settled$/u);
    const later = await scene();
    const settled = await waitingUnsettled(later, '2027-01-03');
    expect(await pushes(settled, DAYTIME)).toEqual([]);
    expect(await mails(settled, DAYTIME)).toEqual([]);
  });
});

describe.each(CASES)('a deadline at 17:00, read at %s', (_, input) => {
  const { at, zone = NEW_YORK, day = DAY, time = '17:00', open } = input;
  const make = () =>
    scene({ zone, tracks: [{ track: 'nonpartisan', closesOn: day, closesTime: time }] });

  it('is the shared rule', () => {
    const window = { opensOn: null, closesOn: day, closesTime: time, zone };
    expect(filingWindowState(window, new Date(at)).state === 'open').toBe(open);
  });

  it(open ? 'is pushed and emailed' : 'is neither pushed nor emailed', async () => {
    const s = await make();
    const id = await waiting(s, day, time);
    expect(await pushes(id, at)).toEqual(
      open ? [`Filing for ${s.office.title} closes today.`] : [],
    );
    expect(await mails(id, at)).toEqual(open ? [`Filing for ${s.office.title} closes today`] : []);
  });

  it(open ? 'is chosen once' : 'is not chosen', async () => {
    const s = await make();
    expect(await chosen(s, at)).toHaveLength(open ? 1 : 0);
    expect(await chosen(s, at)).toHaveLength(open ? 1 : 0);
    expect(await peekQueue('notify.push')).toHaveLength(open ? 1 : 0);
  });
});

describe('a reminder of the closing day', () => {
  const NOON_PAST = '2027-01-04T18:00:00.000Z';

  it('follows a closing hour corrected on the same day', async () => {
    const s = await scene();
    const id = await waiting(s);
    const setTime = (closesTime: string) =>
      getTestDb()
        .update(filingTracks)
        .set({ closesTime })
        .where(eq(filingTracks.electionId, s.election.id));
    await setTime('12:00');
    expect(await pushes(id, NOON_PAST)).toEqual([]);
    expect(await mails(id, NOON_PAST)).toEqual([]);
    await setTime('17:00');
    expect(await pushes(id, NOON_PAST)).toHaveLength(1);
    expect(await mails(id, NOON_PAST)).toHaveLength(1);
  });

  it("keeps to the chosen ballot line, never another line's later hour or day", async () => {
    const tracks = [
      { track: 'independent', closesOn: DAY, closesTime: '12:00' },
      { track: 'party_primary', closesOn: DAY, closesTime: '17:00' },
      { track: 'incumbent', closesOn: DAY, closesTime: '18:00' },
      { track: 'write_in', closesOn: '2027-01-20', closesTime: null },
    ];
    const s = await scene({ partisan: true, line: 'independent', tracks });
    const id = await waiting(s, DAY, '12:00');
    expect(await pushes(id, NOON_PAST)).toEqual([]);
    expect(await mails(id, NOON_PAST)).toEqual([]);
    const other = await scene({ partisan: true, line: 'independent', tracks });
    expect(await chosen(other, NOON_PAST)).toEqual([]);
  });

  it('counts to the day of a ballot line chosen since', async () => {
    const tracks = [
      { track: 'independent', closesOn: DAY, closesTime: '12:00' },
      { track: 'write_in', closesOn: '2027-01-20', closesTime: null },
    ];
    const s = await scene({ partisan: true, line: 'independent', tracks });
    const id = await waiting(s, DAY, '12:00');
    await getTestDb().execute(
      sql`update declarations set ballot_line = 'write_in' where id = ${s.run.id}::uuid`,
    );
    expect(await pushes(id, NOON_PAST)).toEqual([
      `Filing for ${s.office.title} closes in 16 days.`,
    ]);
  });

  it.each([
    ['a minute before', '2027-01-04T21:59:00.000Z', '17:00', 60],
    ['half a second before', '2027-01-04T21:59:59.500Z', '17:00', 1],
    ['three hours before', '2027-01-04T19:00:00.000Z', '17:00', 3 * 3600],
    ['two days before', '2027-01-02T22:00:00.000Z', '17:00', 86_400],
    ['the last evening, with no closing hour', '2027-01-05T03:00:00.000Z', null, 2 * 3600],
  ])('is kept by the push service until the closing minute: %s', async (_, at, time, seconds) => {
    const s = await scene({
      tracks: [{ track: 'nonpartisan', closesOn: DAY, closesTime: time }],
    });
    const client = new FakePush();
    expect(await pushes(await waiting(s, DAY, time), at, client)).toHaveLength(1);
    expect(client.messages[0]?.ttl).toBe(seconds);
  });

  it('is kept over the night clocks change', async () => {
    const s = await scene({
      tracks: [{ track: 'nonpartisan', closesOn: '2027-03-14', closesTime: '17:00' }],
    });
    const client = new FakePush();
    // 23:00 the evening before: 18 hours by the wall clock, one of which the night leaves out.
    expect(
      await pushes(await waiting(s, '2027-03-14'), '2027-03-14T04:00:00.000Z', client),
    ).toHaveLength(1);
    expect(client.messages[0]?.ttl).toBe(17 * 3600);
  });

  it('is chosen for a run begun again before the reminder of the first one went out', async () => {
    const s = await scene();
    const at = '2027-01-04T19:00:00.000Z';
    expect(await chosen(s, at)).toHaveLength(1);
    const db = getTestDb();
    await db
      .update(declarations)
      .set({ endedAt: new Date(at) })
      .where(eq(declarations.id, s.run.id));
    const again = await insertDeclaration(db, {
      userId: s.user.id,
      officeId: s.office.id,
      electionId: s.election.id,
      nameInAlerts: true,
    });
    expect(await chosen(s, at)).toHaveLength(2);
    expect(await chosen(s, at)).toHaveLength(2);
    const rows = await db
      .select({ id: notifications.id, target: notifications.target })
      .from(notifications)
      .where(eq(notifications.userId, s.user.id));
    const client = new FakePush();
    for (const row of rows) {
      await pushes(row.id, at, client);
    }
    expect(client.messages).toHaveLength(1);
    expect(rows.map((row) => row.target?.declaration_id)).toEqual(
      expect.arrayContaining([s.run.id, again.id]),
    );
  });

  it('is not sent of an election that was retired', async () => {
    const s = await scene();
    const id = await waiting(s);
    await getTestDb()
      .update(elections)
      .set({ retiredAt: new Date('2027-01-03T00:00:00.000Z') })
      .where(eq(elections.id, s.election.id));
    expect(await pushes(id, NOON_PAST)).toEqual([]);
    expect(await mails(id, NOON_PAST)).toEqual([]);
  });

  it('is not sent on a retry after the closing minute', async () => {
    const s = await scene();
    const id = await waiting(s);
    const client = new FakePush();
    client.failNext();
    expect(await pushes(id, '2027-01-04T21:59:00.000Z', client)).toEqual([]);
    expect(await pushes(id, '2027-01-04T22:00:00.000Z', client)).toEqual([]);
    const mailer = new CaptureMailer();
    mailer.failNext('5xx');
    expect(await mails(id, '2027-01-04T21:59:00.000Z', mailer)).toEqual([]);
    expect(await mails(id, '2027-01-04T22:00:00.000Z', mailer)).toEqual([]);
  });

  it('is not sent after quiet hours that end past the closing minute', async () => {
    const s = await scene({
      tracks: [{ track: 'nonpartisan', closesOn: DAY, closesTime: '12:00' }],
    });
    const id = await waiting(s, DAY, '12:00');
    // 07:00 in Honolulu is noon in New York.
    expect(await pushes(id, '2027-01-04T16:55:00.000Z')).toEqual([]);
    const [job] = await peekQueue('notify.push');
    const client = new FakePush();
    await runJob(notifyPush, job?.data as JobPayload<'notify.push'>, {
      clock: new FakeClock('2027-01-04T18:00:00.000Z'),
      push: client,
    });
    expect(client.messages).toEqual([]);
  });

  it("follows the office's headline hour for someone who follows it", async () => {
    const s = await scene();
    const db = getTestDb();
    const follower = await insertUser(db);
    await insertPushToken(db, { userId: follower.id, timezone: 'Pacific/Honolulu' });
    await insertFollow(db, { followerId: follower.id, targetId: s.office.id });
    const followed = { ...s, user: follower };
    expect(await chosen(followed, '2027-01-04T22:00:00.000Z')).toEqual([]);
    expect(await chosen(followed, '2027-01-04T21:59:00.000Z')).toHaveLength(1);
    const [row] = await db
      .select({ id: notifications.id })
      .from(notifications)
      .where(eq(notifications.userId, follower.id));
    expect(await pushes(row?.id ?? '', '2027-01-04T22:00:00.000Z')).toEqual([]);
    expect(await pushes(row?.id ?? '', '2027-01-04T21:59:00.000Z')).toHaveLength(1);
  });
});
