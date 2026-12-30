import { newId } from '@citizenrun/shared';
import type { JobName } from '@citizenrun/shared';
import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db, Tx } from '../client.ts';
import type { Enqueue } from '../queue/enqueue.ts';
import { adminActions } from '../schema/moderation.ts';
import {
  roomBackfills,
  roomJoinIntents,
  roomMembers,
  roomSanctions,
  roomSeats,
  rooms,
} from '../schema/rooms.ts';
import { follows } from '../schema/social.ts';
import {
  captureOsEvents,
  getTestDb,
  insertBlock,
  insertOffice,
  insertPerson,
  insertRoomMessageRow,
  insertUser,
} from '../testing/index.ts';
import type { OsEventCapture } from '../testing/index.ts';
import { enterDiscussion } from './enter.ts';
import { backfillStatus, pauseBackfill, resumeBackfill, startBackfill } from './fill-admin.ts';
import type { BackfillStatus } from './fill-admin.ts';
import { FILL_STEP_PEOPLE, fillFirst, fillStep, stopFill } from './fill.ts';
import type { FillCounters } from './fill.ts';
import { sweepJoinIntents } from './intents.ts';
import { leaveDiscussion } from './leave.ts';
import type { DiscussionSubjectRef } from './subjects.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-12-29T12:00:00.000Z');

const db = (): Db => getTestDb();
let adminId = '';
let queued: JobName[] = [];
let events: OsEventCapture | undefined;

const enqueue: Enqueue = (name) => {
  queued.push(name);
  return Promise.resolve(null);
};
const admin = (now = NOW) => ({ adminId, now, enqueue });
const inTx = <T>(work: (tx: Tx) => Promise<T>): Promise<T> => db().transaction(work);

beforeEach(async () => {
  queued = [];
  adminId = (await insertUser(db(), { role: 'admin' })).id;
});

afterEach(async () => {
  await events?.stop();
  events = undefined;
});

async function user(overrides: Parameters<typeof insertUser>[1] = {}): Promise<string> {
  return (await insertUser(db(), overrides)).id;
}

/** Older follows, as they were written before there were discussions. */
async function follow(
  target: DiscussionSubjectRef | { kind: 'user'; id: string },
  userIds: readonly string[],
  from = new Date(NOW.getTime() - 100 * DAY_MS),
): Promise<void> {
  await db()
    .insert(follows)
    .values(
      userIds.map((followerId, index) => ({
        followerId,
        targetType: target.kind,
        targetId: target.id,
        createdAt: new Date(from.getTime() + index * 1000),
      })),
    );
}

async function office(): Promise<DiscussionSubjectRef> {
  return { kind: 'office', id: (await insertOffice(db())).id };
}

async function membersOf(subject: DiscussionSubjectRef) {
  return db()
    .select({
      userId: roomMembers.userId,
      status: roomMembers.status,
      entry: roomMembers.entry,
      epoch: roomMembers.epoch,
      read: roomMembers.lastReadPosition,
    })
    .from(roomMembers)
    .innerJoin(rooms, eq(rooms.id, roomMembers.roomId))
    .where(eq(rooms.subjectId, subject.id))
    .orderBy(roomMembers.userId);
}

async function start(mode: 'dry' | 'run', now = NOW): Promise<void> {
  expect(await inTx((tx) => startBackfill(tx, admin(now), mode))).toMatchObject({
    id: expect.any(String) as string,
  });
}

/** Steps until the run has ended, or as many as asked for. */
async function steps(most = Number.POSITIVE_INFINITY): Promise<string> {
  let state = 'more';
  for (let n = 0; n < most && state === 'more'; n += 1) {
    state = (await fillStep(db(), NOW)).state;
  }
  return state;
}

async function latest(): Promise<BackfillStatus> {
  const { latest: run } = await backfillStatus(db(), NOW);
  if (run === null) {
    throw new Error('There is no run.');
  }
  return run;
}

async function count(): Promise<FillCounters> {
  await start('dry');
  expect(await steps()).toBe('done');
  return (await latest()).counters;
}

async function fill(): Promise<FillCounters> {
  await start('run');
  expect(await steps()).toBe('done');
  return (await latest()).counters;
}

async function enter(
  subject: DiscussionSubjectRef,
  userId: string,
  source: 'follow' | 'discuss' = 'discuss',
  rejoinEpoch?: number,
) {
  const results = await inTx((tx) =>
    enterDiscussion(tx, {
      subject,
      userIds: [userId],
      source,
      ...(rejoinEpoch === undefined ? {} : { rejoinEpoch }),
      joinsOpen: true,
      now: NOW,
    }),
  );
  const result = results?.get(userId);
  if (result === undefined) {
    throw new Error('Nothing became of the join.');
  }
  return result;
}

async function leave(subject: DiscussionSubjectRef, userId: string): Promise<void> {
  const [room] = await db().select().from(rooms).where(eq(rooms.subjectId, subject.id));
  await inTx((tx) => leaveDiscussion(tx, { roomId: room?.id ?? '', userId, epoch: 1, now: NOW }));
}

describe('the count before the fill-in', () => {
  it('writes nothing, and the real run then counts the same by the same reasons', async () => {
    const plain = await office();
    const newcomers = [await user(), await user(), await user()];
    await follow(plain, newcomers);

    // A discussion with somebody in it, somebody who left, somebody banned and one more to come.
    const known = await office();
    const [inside, gone, banned] = [await user(), await user(), await user()];
    const { roomId } = await enter(known, inside);
    await enter(known, gone);
    await leave(known, gone);
    await db()
      .insert(roomSanctions)
      .values({ id: newId(), roomId: roomId ?? '', userId: banned, kind: 'ban', reason: 'spam' });
    const suspended = await user({ status: 'suspended', suspendedAt: NOW });
    await follow(known, [inside, gone, banned, suspended, newcomers[0] ?? '']);

    // The owner of a page and a follower who was blocked since; one the other way round.
    const owner = await user();
    const person = await insertPerson(db(), { claimedBy: owner });
    const [blocked, blocker, fan] = [await user(), await user(), await user()];
    await insertBlock(db(), { blockerId: owner, blockedId: blocked });
    await insertBlock(db(), { blockerId: blocker, blockedId: owner });
    await follow({ kind: 'person', id: person.id }, [blocked, blocker, fan]);
    // Who follows only the account has not asked for the chat of its page.
    await follow({ kind: 'user', id: owner }, [await user()]);

    const retired = await insertPerson(db(), { retiredAt: NOW });
    await follow({ kind: 'person', id: retired.id }, [await user()]);
    const full = await office();
    const held = await enter(full, await user());
    await db()
      .update(roomSeats)
      .set({ memberLimit: 2 })
      .where(eq(roomSeats.roomId, held.roomId ?? ''));
    await follow(full, [await user(), await user()]);

    const tables = async () => ({
      members: await db().select().from(roomMembers).orderBy(roomMembers.ref),
      rooms: await db().select().from(rooms).orderBy(rooms.id),
      seats: await db().select().from(roomSeats).orderBy(roomSeats.roomId),
      waiting: await db().select().from(roomJoinIntents),
    });
    const before = await tables();
    const counted = await count();
    expect(await tables()).toEqual(before);
    expect(counted).toEqual({
      subjects: 5,
      follows: 14,
      joins: 6,
      rooms: 4,
      largestRoom: 3,
      alreadyIn: 1,
      left: 1,
      refused: 1,
      closed: 1,
      inactive: 1,
      blocked: 2,
      roomFull: 1,
      personFull: 0,
      people: 12,
      peopleOverLimit: 0,
    });
    expect((await latest()).largest).toEqual(plain);

    expect(await fill()).toEqual(counted);
    expect((await latest()).largest).toEqual(plain);
    // A second run finds everybody in place.
    const again = await fill();
    expect(again).toMatchObject({ joins: 0, rooms: 0, alreadyIn: counted.alreadyIn + 6 });
  });
});

describe('the fill-in', () => {
  it('adds each one quietly: no notice, no event, and nothing new to read', async () => {
    const subject = await office();
    const author = await user();
    const { roomId } = await enter(subject, author);
    await insertRoomMessageRow(db(), { roomId: roomId ?? '', senderId: author });
    const follower = await user();
    await follow(subject, [follower]);
    await count();
    queued = [];
    events = await captureOsEvents(db());
    await fill();
    await events.flush();
    expect(events.events).toEqual([]);
    expect(queued).toEqual(['rooms.fill']);
    expect((await membersOf(subject)).find(({ userId }) => userId === follower)).toEqual({
      userId: follower,
      status: 'active',
      entry: 'fill_in',
      epoch: 1,
      read: 1,
    });
  });

  it('goes through a page in steps, the oldest follow first, and over a pause and a failure', async () => {
    const subject = await office();
    const followers: string[] = [];
    for (let n = 0; n < FILL_STEP_PEOPLE + 3; n += 1) {
      followers.push(await user());
    }
    await follow(subject, followers);
    // Two of one instant, on both sides of the end of a step.
    await db()
      .update(follows)
      .set({ createdAt: new Date(NOW.getTime() - 100 * DAY_MS + (FILL_STEP_PEOPLE - 1) * 1000) })
      .where(eq(follows.followerId, followers[FILL_STEP_PEOPLE] ?? ''));
    await count();

    await start('run');
    expect(await steps(1)).toBe('more');
    const first = await membersOf(subject);
    expect(first).toHaveLength(FILL_STEP_PEOPLE);
    const oldest = new Set(followers.slice(0, FILL_STEP_PEOPLE - 1));
    expect(first.filter(({ userId }) => oldest.has(userId))).toHaveLength(oldest.size);

    expect(await inTx((tx) => pauseBackfill(tx, admin()))).toBe('paused');
    expect(await steps()).toBe('idle');
    expect(await membersOf(subject)).toHaveLength(FILL_STEP_PEOPLE);
    expect(await inTx((tx) => pauseBackfill(tx, admin()))).toBe('not_running');
    expect(await inTx((tx) => startBackfill(tx, admin(), 'dry'))).toBe('busy');
    expect(await inTx((tx) => resumeBackfill(tx, admin()))).toBe('resumed');
    expect(await inTx((tx) => resumeBackfill(tx, admin()))).toBe('not_stopped');

    await stopFill(db(), { status: 'failed', now: NOW });
    expect(await latest()).toMatchObject({ status: 'failed', finishedAt: null });
    expect(await inTx((tx) => resumeBackfill(tx, admin()))).toBe('resumed');
    expect(await steps()).toBe('done');
    const all = await membersOf(subject);
    expect(all).toHaveLength(followers.length);
    expect(all.every(({ epoch }) => epoch === 1)).toBe(true);
    expect((await latest()).counters).toMatchObject({
      subjects: 1,
      follows: followers.length,
      joins: followers.length,
      rooms: 1,
      largestRoom: followers.length,
    });
  });

  it('two jobs at once do each step once', async () => {
    const pages = [await office(), await office(), await office()];
    const follower = await user();
    for (const page of pages) {
      await follow(page, [follower]);
    }
    await count();
    await start('run');
    await Promise.all([steps(), steps()]);
    expect((await latest()).counters).toMatchObject({ subjects: 3, follows: 3, joins: 3 });
    expect(await db().select().from(roomMembers)).toHaveLength(3);
  });

  it('nothing of a step stays when it fails', async () => {
    const subject = await office();
    await follow(subject, [await user()]);
    await count();
    await start('run');
    await db().execute(sql`alter table room_seats add constraint fixture check (active_count < 1)`);
    try {
      await expect(fillStep(db(), NOW)).rejects.toThrow();
    } finally {
      await db().execute(sql`alter table room_seats drop constraint fixture`);
    }
    expect(await db().select().from(rooms)).toEqual([]);
    expect((await latest()).counters.follows).toBe(0);
    expect(await steps()).toBe('done');
    expect(await membersOf(subject)).toHaveLength(1);
  });

  // Whatever somebody does while the run is on its way, they end as they last chose.
  describe('beside what people do meanwhile', () => {
    it('who leaves after the run came to them stays out, also when a later run comes', async () => {
      const subject = await office();
      const follower = await user();
      await follow(subject, [follower]);
      await count();
      await fill();
      await leave(subject, follower);
      expect(await fill()).toMatchObject({ joins: 0, left: 1 });
      expect(await membersOf(subject)).toMatchObject([{ status: 'left', epoch: 1 }]);
    });

    it('who joins and leaves before the run comes to them stays out', async () => {
      const subject = await office();
      const follower = await user();
      await follow(subject, [follower]);
      await count();
      await start('run');
      await enter(subject, follower, 'follow');
      await leave(subject, follower);
      expect(await steps()).toBe('done');
      expect(await membersOf(subject)).toMatchObject([
        { status: 'left', entry: 'follow', epoch: 1 },
      ]);
    });

    it('who leaves and comes back is in, whichever of the two the run comes after', async () => {
      const subject = await office();
      const [early, late] = [await user(), await user()];
      await follow(subject, [early, late]);
      await count();
      for (const follower of [early, late]) {
        await enter(subject, follower, 'follow');
        await leave(subject, follower);
      }
      expect((await enter(subject, early, 'discuss', 1)).state).toBe('joined');
      await fill();
      expect((await enter(subject, late, 'discuss', 1)).state).toBe('joined');
      expect(await membersOf(subject)).toMatchObject([
        { status: 'active', entry: 'discuss', epoch: 2 },
        { status: 'active', entry: 'discuss', epoch: 2 },
      ]);
    });

    it('who unfollows before the run comes is not added; who does it after stays in the chat', async () => {
      const [before, after] = [await office(), await office()];
      const follower = await user();
      await follow(before, [follower]);
      await follow(after, [follower]);
      await count();
      await start('run');
      await db().delete(follows).where(eq(follows.targetId, before.id));
      await steps();
      await db().delete(follows).where(eq(follows.targetId, after.id));
      expect(await membersOf(before)).toEqual([]);
      expect(await membersOf(after)).toMatchObject([{ status: 'active' }]);
    });

    it('who follows again before or after the run is in once', async () => {
      const subject = await office();
      const [early, late] = [await user(), await user()];
      await follow(subject, [early, late]);
      await count();
      expect((await enter(subject, early, 'follow')).entered).toBe(true);
      expect(await fill()).toMatchObject({ joins: 1, alreadyIn: 1 });
      expect((await enter(subject, late, 'follow')).entered).toBe(false);
      expect((await membersOf(subject)).map(({ epoch }) => epoch)).toEqual([1, 1]);
      const [seats] = await db().select().from(roomSeats);
      expect(seats?.activeCount).toBe(2);
    });

    it('who comes and leaves while the run waits at the door for them stays out', async () => {
      const subject = await office();
      const follower = await user();
      await follow(subject, [follower]);
      const { roomId } = await enter(subject, await user());
      await count();
      await start('run');
      const waiting = await inTx(async (tx) => {
        await enterDiscussion(tx, {
          subject,
          userIds: [follower],
          source: 'follow',
          joinsOpen: true,
          now: NOW,
        });
        await leaveDiscussion(tx, { roomId: roomId ?? '', userId: follower, epoch: 1, now: NOW });
        // The run sees neither of the two yet, and waits for the seats.
        const running = steps();
        await expect
          .poll(async () => {
            const [row] = await db().execute<{ waiters: number }>(
              sql`select count(*)::int as waiters from pg_stat_activity
                  where datname = current_database() and wait_event_type = 'Lock'`,
              'objects',
            );
            return row?.waiters;
          })
          .toBe(1);
        return { running };
      });
      expect(await waiting.running).toBe('done');
      const mine = (await membersOf(subject)).filter(({ userId }) => userId === follower);
      expect(mine).toMatchObject([{ status: 'left', epoch: 1 }]);
      expect((await latest()).counters).toMatchObject({ joins: 0, left: 1 });
    });
  });
});

describe('who opens their chats while the run is going', () => {
  it('is put first, unless the run has passed the page or they were blocked or have left', async () => {
    const pages = [await office(), await office(), await office()].sort((a, b) =>
      a.id < b.id ? -1 : 1,
    );
    const [passed, next, gone] = pages;
    if (passed === undefined || next === undefined || gone === undefined) {
      throw new Error('There are three pages.');
    }
    const [viewer, other] = [await user(), await user()];
    await follow(passed, [other]);
    await enter(gone, viewer);
    await leave(gone, viewer);
    await count();
    const waiting = () =>
      db()
        .select({ id: roomJoinIntents.subjectId, source: roomJoinIntents.source })
        .from(roomJoinIntents);

    // No run is going, or only a count.
    await follow(next, [viewer]);
    await fillFirst(db(), { userId: viewer, now: NOW });
    await start('dry');
    await fillFirst(db(), { userId: viewer, now: NOW });
    expect(await waiting()).toEqual([]);
    await steps();

    await start('run');
    await steps(1);
    const owner = await user();
    const person = await insertPerson(db(), { claimedBy: owner });
    await insertBlock(db(), { blockerId: owner, blockedId: viewer });
    await follow({ kind: 'person', id: person.id }, [viewer]);
    await follow({ kind: 'user', id: owner }, [other]);
    await follow(gone, [viewer]);
    await fillFirst(db(), { userId: viewer, now: NOW });
    await fillFirst(db(), { userId: viewer, now: NOW });
    expect(await waiting()).toEqual([{ id: next.id, source: 'fill_in' }]);
  });

  it('waits with the run while it is paused, and goes on with it', async () => {
    const [first, subject] = [await office(), await office()];
    const viewer = await user();
    await follow(first, [await user()]);
    await follow(subject, [viewer]);
    await count();
    await start('run');
    await fillFirst(db(), { userId: viewer, now: NOW });
    expect(await inTx((tx) => pauseBackfill(tx, admin()))).toBe('paused');

    expect(await sweepJoinIntents(db(), NOW)).toEqual({
      joined: 0,
      settled: 0,
      waiting: 1,
      added: [],
    });
    expect(await membersOf(subject)).toEqual([]);
    expect(await db().select().from(roomJoinIntents)).toHaveLength(1);

    expect(await inTx((tx) => resumeBackfill(tx, admin()))).toBe('resumed');
    expect(await sweepJoinIntents(db(), new Date(NOW.getTime() + DAY_MS))).toMatchObject({
      joined: 1,
    });
    expect(await membersOf(subject)).toMatchObject([{ userId: viewer, entry: 'fill_in' }]);
  });

  it('is not added to the page of somebody who has blocked them since, or whom they have', async () => {
    const owner = await user();
    const person = await insertPerson(db(), { claimedBy: owner });
    const subject: DiscussionSubjectRef = { kind: 'person', id: person.id };
    const [blocked, blocking, other] = [await user(), await user(), await user()];
    await follow(subject, [blocked, blocking, other]);
    await count();
    await start('run');
    for (const userId of [blocked, blocking, other]) {
      await fillFirst(db(), { userId, now: NOW });
    }
    await insertBlock(db(), { blockerId: owner, blockedId: blocked });
    await insertBlock(db(), { blockerId: blocking, blockedId: owner });

    expect(await sweepJoinIntents(db(), NOW)).toMatchObject({ joined: 1, settled: 2, waiting: 0 });

    expect(await membersOf(subject)).toMatchObject([{ userId: other }]);
    expect(await db().select().from(roomJoinIntents)).toEqual([]);
  });
});

describe('what an admin does', () => {
  it('a real run needs a count of the last seven days, and each step of an admin is on record', async () => {
    expect(await backfillStatus(db(), NOW)).toEqual({ latest: null, counted: null });
    expect(await inTx((tx) => startBackfill(tx, admin(), 'run'))).toBe('not_counted');
    await count();
    const late = new Date(NOW.getTime() + 7 * DAY_MS);
    expect(await inTx((tx) => startBackfill(tx, admin(late), 'run'))).toBe('not_counted');
    await start('run', new Date(late.getTime() - 1000));
    expect(await inTx((tx) => pauseBackfill(tx, admin()))).toBe('paused');
    expect(await inTx((tx) => resumeBackfill(tx, admin()))).toBe('resumed');
    expect(queued).toEqual(['rooms.fill', 'rooms.fill', 'rooms.fill']);
    const { latest: run, counted } = await backfillStatus(db(), NOW);
    expect(run).toMatchObject({ mode: 'run', status: 'running', stalled: false, largest: null });
    expect(counted).toMatchObject({ mode: 'dry', status: 'done', finishedAt: NOW.toISOString() });
    const actions = await db()
      .select({ action: adminActions.action, target: adminActions.target })
      .from(adminActions)
      .orderBy(adminActions.createdAt, adminActions.id);
    expect(actions).toEqual([
      { action: 'room_backfill.start_dry', target: { type: 'room_backfill', id: counted?.id } },
      { action: 'room_backfill.start_run', target: { type: 'room_backfill', id: run?.id } },
      { action: 'room_backfill.pause', target: { type: 'room_backfill', id: run?.id } },
      { action: 'room_backfill.resume', target: { type: 'room_backfill', id: run?.id } },
    ]);
  });

  it('a run whose job was lost says so and can be given a new one', async () => {
    await start('dry');
    const later = new Date(NOW.getTime() + 10 * 60 * 1000 + 1);
    expect((await backfillStatus(db(), later)).latest?.stalled).toBe(true);
    expect(await inTx((tx) => resumeBackfill(tx, admin()))).toBe('not_stopped');
    expect(await inTx((tx) => resumeBackfill(tx, admin(later)))).toBe('resumed');
    expect(await db().select().from(roomBackfills)).toHaveLength(1);
  });
});
