import {
  OLDER_APP,
  declarations,
  deadlineReminderRow,
  governmentEndsRow,
  insertNotificationRows,
  notifications,
  offices,
  publicDeclarationRow,
  users,
} from '@citizenrun/db';
import type { Db, NotificationRowInput, Tx } from '@citizenrun/db';
import {
  getTestDb,
  idAt,
  insertDeclaration,
  insertElection,
  insertFilingTrack,
  insertJurisdiction,
  insertNotification,
  insertOffice,
  insertUser,
  setFeedOpen,
} from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import { eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { selectGroupPage } from './groups.ts';
import { countUnreadNotifications } from './unread.ts';

// countUnreadNotifications: E-ME-01 step 4, E-NOTIF-02 step 3 (D-435, D-801).
// No row here is a vote's or a total's, so no switch is asked.
const SWITCHES = { isOn: () => Promise.resolve(false) };
const NOW = new Date('2027-03-10T12:00:00.000Z');
const READ_AT = new Date('2027-01-15T12:00:00.000Z');

/** A user with 3 unread and 2 read rows, and another user with 4 unread rows. */
async function counted() {
  const db = getTestDb();
  const user = await insertUser(db);
  const other = await insertUser(db);
  const unread = [];
  for (let index = 0; index < 3; index += 1) {
    unread.push(await insertNotification(db, { userId: user.id, type: 'follow', target: null }));
  }
  for (let index = 0; index < 2; index += 1) {
    await insertNotification(db, {
      userId: user.id,
      type: 'follow',
      target: null,
      readAt: READ_AT,
    });
  }
  for (let index = 0; index < 4; index += 1) {
    await insertNotification(db, { userId: other.id, type: 'follow', target: null });
  }
  return { db, user, other, unread };
}

async function writeRow(db: Db, userId: string, row: NotificationRowInput): Promise<void> {
  await db.transaction((tx) => insertNotificationRows(tx, [{ ...row, id: newId(), userId }]));
}

/** A viewer with one unread public_declaration row and one unread reminder of the same office. */
async function declared() {
  const db = getTestDb();
  const viewer = await insertUser(db);
  const declarer = await insertUser(db);
  const jurisdiction = await insertJurisdiction(db, { timezone: 'America/Chicago' });
  const seat = await insertOffice(db, { jurisdictionId: jurisdiction.id });
  const election = await insertElection(db, { officeId: seat.id, electionDate: '2027-11-02' });
  const declaration = await insertDeclaration(db, {
    userId: declarer.id,
    officeId: seat.id,
    public: true,
  });
  await writeRow(
    db,
    viewer.id,
    publicDeclarationRow({
      declarationId: declaration.id,
      officeId: seat.id,
      declarerId: declarer.id,
    }),
  );
  await writeRow(
    db,
    viewer.id,
    deadlineReminderRow({
      electionId: election.id,
      officeId: seat.id,
      declarationId: null,
      days: 14,
      threshold: 14,
      closesOn: '2027-06-01',
      closesTime: null,
    }),
  );
  return { db, viewer, declarer, seat, declaration };
}

describe('a reminder of a day that is not settled', () => {
  const NEWER = { hasChats: true };
  const day = (value: string) => new Date(`${value}T18:00:00.000Z`);

  /** A follower with three unread reminders of one election: of its day, of another, and an unsettled one. */
  async function reminded() {
    const db = getTestDb();
    const viewer = await insertUser(db);
    const seat = await insertOffice(db);
    const election = await insertElection(db, {
      officeId: seat.id,
      electionDate: '2027-11-02',
      filingDeadline: '2027-05-27',
    });
    await insertFilingTrack(db, {
      electionId: election.id,
      track: 'nonpartisan',
      opensOn: null,
      closesOn: '2027-05-27',
    });
    const about = {
      electionId: election.id,
      officeId: seat.id,
      declarationId: null,
      days: 14,
      closesTime: null,
    } as const;
    const ids: string[] = [];
    for (const [index, row] of (
      [
        { closesOn: '2027-05-27', threshold: 30 },
        { closesOn: '2027-05-27', threshold: 14 },
        { closesOn: '2027-05-25', threshold: 14, unsettled: true },
      ] as const
    ).entries()) {
      const id = idAt(new Date(Date.parse('2027-05-15T18:00:00.000Z') + index));
      ids.push(id);
      await db.transaction((tx) =>
        insertNotificationRows(tx, [
          { ...deadlineReminderRow({ ...about, ...row }), id, userId: viewer.id },
        ]),
      );
    }
    const dispute = (on: boolean) =>
      db.execute(
        sql`update elections set deadline_conflict = case when ${on}::boolean
                then jsonb_build_array(jsonb_build_object(
                  'track', 'nonpartisan', 'field', 'closes_on',
                  'computed', jsonb_build_object('value', '2027-05-27'),
                  'scraped', jsonb_build_object('value', '2027-05-25'))) end
            where id = ${election.id}::uuid`,
      );
    await dispute(true);
    /** How many rows the list has and how many of them the badge counts, on a day. */
    const seen = async (value: string, reader = NEWER) => {
      const now = day(value);
      const page = await selectGroupPage(db, viewer.id, null, 20, now, SWITCHES, reader);
      return [
        page.groups.length,
        await countUnreadNotifications(db, viewer.id, SWITCHES, now, reader),
      ];
    };
    return { db, ids, election, dispute, seen };
  }

  it('is one row for its election, until the last of the days has passed', async () => {
    const { seen } = await reminded();
    expect(await seen('2027-05-20')).toEqual([1, 1]);
    expect(await seen('2027-05-27')).toEqual([1, 1]);
    expect(await seen('2027-05-28')).toEqual([0, 0]);
  });

  it('is neither listed nor counted for an app that has no words for it', async () => {
    const { seen } = await reminded();
    expect(await seen('2027-05-20', OLDER_APP)).toEqual([0, 0]);
  });

  it('no longer counts once the one row that is listed was read', async () => {
    const { db, ids, seen } = await reminded();
    await db
      .update(notifications)
      .set({ readAt: day('2027-05-16') })
      .where(eq(notifications.id, ids[2] ?? ''));
    expect(await seen('2027-05-20')).toEqual([1, 0]);
  });

  it('names the day again once it is settled, and counts nothing where no day is left', async () => {
    const { db, election, dispute, seen } = await reminded();
    await dispute(false);
    expect(await seen('2027-05-20')).toEqual([3, 3]);
    await db.execute(
      sql`update elections set filing_deadline = null where id = ${election.id}::uuid`,
    );
    await db.execute(
      sql`update filing_tracks set closes_on = null where election_id = ${election.id}::uuid`,
    );
    // The two that named a day stand as they were written.
    expect(await seen('2027-05-20')).toEqual([2, 2]);
  });
});

describe('countUnreadNotifications', () => {
  it("counts the user's unread rows", async () => {
    const { db, user, other } = await counted();
    expect(await countUnreadNotifications(db, user.id, SWITCHES, NOW)).toBe(3);
    expect(await countUnreadNotifications(db, other.id, SWITCHES, NOW)).toBe(4);
    const nobody = await insertUser(db);
    expect(await countUnreadNotifications(db, nobody.id, SWITCHES, NOW)).toBe(0);
  });

  it('stops counting at a thousand', async () => {
    const db = getTestDb();
    const user = await insertUser(db);
    await db.execute(
      sql`insert into notifications (id, user_id, type, target)
          select gen_random_uuid(), ${user.id}::uuid, 'follow', null
          from generate_series(1, 1005)`,
    );
    expect(await countUnreadNotifications(db, user.id, SWITCHES, NOW)).toBe(1000);
  });

  it('counts inside a transaction', async () => {
    const { db, user, unread } = await counted();
    const first = unread[0];
    if (first === undefined) {
      throw new Error('No unread row was written.');
    }
    const inside = await db.transaction(async (tx) => {
      await tx.update(notifications).set({ readAt: READ_AT }).where(eq(notifications.id, first.id));
      return countUnreadNotifications(tx, user.id, SWITCHES, NOW);
    });
    expect(inside).toBe(2);
    expect(await countUnreadNotifications(db, user.id, SWITCHES, NOW)).toBe(2);
  });

  it('a like is counted while the feed is open, and not with it closed', async () => {
    const { db, user } = await counted();
    await insertNotification(db, { userId: user.id, type: 'like', target: null });
    expect(await countUnreadNotifications(db, user.id, SWITCHES, NOW)).toBe(3);
    setFeedOpen(true);
    try {
      expect(await countUnreadNotifications(db, user.id, SWITCHES, NOW)).toBe(4);
    } finally {
      setFeedOpen(null);
    }
  });

  it('an admin alert is never counted', async () => {
    const db = getTestDb();
    const admin = await insertUser(db, { role: 'admin' });
    await insertNotification(db, { userId: admin.id, type: 'admin_alert', target: null });
    await insertNotification(db, { userId: admin.id, type: 'follow', target: null });
    expect(await countUnreadNotifications(db, admin.id, SWITCHES, NOW)).toBe(1);
  });

  it('counts the rows Activity lists', async () => {
    const { db, viewer } = await declared();
    expect(await countUnreadNotifications(db, viewer.id, SWITCHES, NOW)).toBe(2);
  });

  it('a public declaration that has ended, gone private or been hidden is not counted', async () => {
    for (const change of [
      { endedAt: READ_AT },
      { isPublic: false },
      { hiddenAt: READ_AT },
    ] as const) {
      const { db, viewer, declaration } = await declared();
      await db.update(declarations).set(change).where(eq(declarations.id, declaration.id));
      // The reminder of the same office still counts; the declaration row no longer does.
      expect(await countUnreadNotifications(db, viewer.id, SWITCHES, NOW)).toBe(1);
    }
  });

  it('a public declaration whose declarer is not active is not counted', async () => {
    const { db, viewer, declarer } = await declared();
    await db
      .update(users)
      .set({ status: 'suspended', suspendedAt: READ_AT })
      .where(eq(users.id, declarer.id));
    expect(await countUnreadNotifications(db, viewer.id, SWITCHES, NOW)).toBe(1);
  });

  it('a row of a retired office is not counted', async () => {
    const { db, viewer, seat } = await declared();
    await db.update(offices).set({ retiredAt: READ_AT }).where(eq(offices.id, seat.id));
    expect(await countUnreadNotifications(db, viewer.id, SWITCHES, NOW)).toBe(0);
  });

  it('the end of a government counts while a source states its day, whatever its office', async () => {
    const db = getTestDb();
    const viewer = await insertUser(db);
    const place = await insertJurisdiction(db);
    const seat = await insertOffice(db, { jurisdictionId: place.id, retiredAt: READ_AT });
    const run = await insertDeclaration(db, { userId: viewer.id, officeId: seat.id });
    await writeRow(
      db,
      viewer.id,
      governmentEndsRow({ declarationId: run.id, officeId: seat.id, bundleId: newId() }),
    );
    const endOn = (day: string | null, meta: Record<string, unknown>) =>
      db.execute(
        sql`update jurisdictions set ended_on = ${day}::date, field_meta = ${JSON.stringify(meta)}::jsonb
            where id = ${place.id}::uuid`,
      );
    expect(await countUnreadNotifications(db, viewer.id, SWITCHES, NOW)).toBe(0);
    await endOn('2027-12-31', {});
    expect(await countUnreadNotifications(db, viewer.id, SWITCHES, NOW)).toBe(0);
    await endOn('2027-12-31', { ended_on: { source_url: 'https://laws.example.test/order' } });
    expect(await countUnreadNotifications(db, viewer.id, SWITCHES, NOW)).toBe(1);
  });

  it('a row with a malformed target is not counted and does not fail the count', async () => {
    const db = getTestDb();
    const viewer = await insertUser(db);
    await insertNotification(db, {
      userId: viewer.id,
      type: 'deadline_reminder',
      target: { type: 'election', id: 'not-a-uuid', office_id: 'not-a-uuid' },
    });
    await insertNotification(db, { userId: viewer.id, type: 'follow', target: null });
    expect(await countUnreadNotifications(db, viewer.id, SWITCHES, NOW)).toBe(1);
  });

  it('uses the unread index', async () => {
    const { db, user } = await counted();
    const plan = await db.transaction(async (tx) => {
      await tx.execute(sql`set local enable_seqscan = off`);
      const lines: string[] = [];
      // A database whose every statement is explained: the count's one statement gives its plan.
      const explaining = {
        execute: async (query: Parameters<Tx['execute']>[0]) => {
          const rows = await tx.execute<Record<string, string>>(sql`explain ${query}`, 'objects');
          lines.push(...rows.map((row) => Object.values(row).join(' ')));
          return [{ n: 0 }];
        },
      } as unknown as Tx; // only execute is called
      await countUnreadNotifications(explaining, user.id, SWITCHES, NOW);
      return lines.join('\n');
    });
    expect(plan).toContain('notifications_unread');
  });
});
