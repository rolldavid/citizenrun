import { backfillStatus, follows, roomMembers, startBackfill, users } from '@citizenrun/db';
import {
  captureLogs,
  getTestDb,
  insertFollow,
  insertOffice,
  insertUser,
  makeUser,
  noJobs,
} from '@citizenrun/db/testing';
import type { JobName } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { runJob } from '../../testing/job.ts';
import { openJoins } from '../../testing/join-intents.ts';
import { roomsFill } from './fill.ts';

const db = getTestDb;
let clock: FakeClock;
let queued: { name: JobName; startAfter: unknown }[];

beforeEach(async () => {
  await openJoins();
  clock = new FakeClock();
  queued = [];
});

const run = (options: Parameters<typeof runJob>[2] = {}) =>
  runJob(
    roomsFill,
    {},
    {
      clock,
      enqueue: (name, _payload, sent) => {
        queued.push({ name, startAfter: sent?.startAfter });
        return Promise.resolve(null);
      },
      ...options,
    },
  );

/** Followers of one office from before the discussions. */
async function followers(count: number): Promise<string[]> {
  const officeId = (await insertOffice(db())).id;
  const userIds: string[] = [];
  for (let n = 0; n < count; n += 1) {
    const followerId = (await insertUser(db())).id;
    await insertFollow(db(), { followerId, targetType: 'office', targetId: officeId });
    userIds.push(followerId);
  }
  return userIds;
}

async function start(mode: 'dry' | 'run'): Promise<void> {
  const adminId = (await insertUser(db(), { role: 'admin' })).id;
  const admin = { adminId, now: clock.now(), enqueue: noJobs };
  await db().transaction((tx) => startBackfill(tx, admin, mode));
}

const latest = async () => (await backfillStatus(db(), clock.now())).latest;

describe('rooms.fill', () => {
  it('is idempotent', async () => {
    const userIds = await followers(3);
    await start('dry');
    await run();
    expect(await db().select().from(roomMembers)).toEqual([]);
    await start('run');
    await run();
    const members = await db().select().from(roomMembers).orderBy(roomMembers.userId);
    expect(members.map(({ userId }) => userId)).toEqual([...userIds].sort());

    // Nothing is going any more: another job finds nothing to do and queues nothing.
    await run();
    expect(await db().select().from(roomMembers).orderBy(roomMembers.userId)).toEqual(members);
    expect(queued).toEqual([]);
    expect(await latest()).toMatchObject({ mode: 'run', status: 'done', counters: { joins: 3 } });
    const lines = captureLogs().lines.filter((line) => line.parsed.event === 'rooms.fill.done');
    expect(lines.map(({ parsed }) => [parsed['follows'], parsed['more']])).toEqual([
      [3, false],
      [3, false],
    ]);
    expect(userIds.some((id) => JSON.stringify(lines).includes(id))).toBe(false);
  });

  it('rests after five hundred follows and then goes on', async () => {
    const officeId = (await insertOffice(db())).id;
    const people = Array.from({ length: 501 }, () => makeUser());
    await db().insert(users).values(people);
    await db()
      .insert(follows)
      .values(
        people.map(({ id }) => ({ followerId: id, targetType: 'office', targetId: officeId })),
      );
    await start('dry');
    await run();
    expect(queued).toEqual([{ name: 'rooms.fill', startAfter: 1 }]);
    expect(await latest()).toMatchObject({ status: 'running', counters: { follows: 500 } });
    await run();
    expect(queued).toHaveLength(1);
    expect(await latest()).toMatchObject({
      status: 'done',
      counters: { follows: 501, joins: 501, rooms: 1, largestRoom: 501, people: 501 },
    });
  });

  it('stops while joining is closed, and says so', async () => {
    await followers(1);
    await start('dry');
    await run();
    await start('run');
    await db().execute(sql`update app_flags set enabled = false where key = 'room_joins_open'`);
    await run();
    expect(await latest()).toMatchObject({ status: 'paused', counters: { follows: 0 } });
    expect(await db().select().from(roomMembers)).toEqual([]);
    expect(queued).toEqual([]);
  });

  it('counts while joining is closed, and adds nobody', async () => {
    await followers(2);
    await db().execute(sql`update app_flags set enabled = false where key = 'room_joins_open'`);
    await start('dry');
    await run();
    expect(await latest()).toMatchObject({ mode: 'dry', status: 'done', counters: { joins: 2 } });
    expect(await db().select().from(roomMembers)).toEqual([]);
    expect(queued).toEqual([]);
  });

  it('is marked as failed only with its last attempt', async () => {
    await followers(1);
    await start('dry');
    await db().execute(sql`alter table follows rename to follows_away`);
    try {
      expect((await run({ retryCount: 0 })).outcome).toBe('failed');
      expect((await latest())?.status).toBe('running');
      expect((await run({ retryCount: 2 })).outcome).toBe('failed');
      expect((await latest())?.status).toBe('failed');
    } finally {
      await db().execute(sql`alter table follows_away rename to follows`);
    }
  });
});
