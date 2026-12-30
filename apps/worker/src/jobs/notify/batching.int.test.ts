import { createEnqueue, notifications } from '@citizenrun/db';
import {
  createTestBoss,
  getTestDb,
  insertComment,
  insertDeclaration,
  insertFollow,
  insertJurisdiction,
  insertLike,
  insertNotification,
  insertOffice,
  insertPost,
  insertPushToken,
  insertUser,
  withFeedOpen,
} from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { asc, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { JobContext } from '../../context.ts';
import { FakePush } from '../../testing/fakes/push.ts';
import { peekPriorities, peekQueue, runJob } from '../../testing/job.ts';
import { PUSH_DEBOUNCE_SECONDS, enqueuePushFor, pushDebounceKey } from './batching.ts';
import { notifyEvent } from './event.ts';
import { notifyPush } from './push.ts';

// TEST-notify-batching with `public_declaration`, and with likes and comments (D-238). The clock is
// earlier than any build date, so rows stamped at the real time stay inside the 24-hour group read.

const NOW = '2026-03-02T18:00:00.000Z';
const SLOT_MS = PUSH_DEBOUNCE_SECONDS * 1000;
// pg-boss puts a next-slot job one second past the boundary; the database clock may lag a little.
const SLOT_TOLERANCE_MS = 3000;
const PUSH_OFF = { public_declaration: { push: false, email: false } };

function clock(): FakeClock {
  return new FakeClock(NOW);
}

type Scenario = {
  officeId: string;
  officeTitle: string;
  followerId: string;
  ctx: JobContext;
};

async function office(): Promise<{ id: string; title: string }> {
  const db = getTestDb();
  const jurisdiction = await insertJurisdiction(db, {
    name: 'Fixture County',
    state: 'ZZ',
    timezone: 'America/Chicago',
  });
  const row = await insertOffice(db, { jurisdictionId: jurisdiction.id });
  return { id: row.id, title: row.title };
}

// A declarer whose own switch is off, so the only rows and push jobs are the follower's.
async function declare(officeId: string, handle: string): Promise<JobContext> {
  const db = getTestDb();
  const declarer = await insertUser(db, { handle, notificationSettings: PUSH_OFF });
  const declaration = await insertDeclaration(db, {
    userId: declarer.id,
    officeId,
    public: true,
    announcedAt: null,
  });
  const result = await runJob(
    notifyEvent,
    { event: 'public_declaration', declarationId: declaration.id },
    { clock: clock() },
  );
  expect(result.outcome, String(result.error)).toBe('completed');
  return result.ctx;
}

// Follower F of office O, with a device in Chicago (noon: awake), and three declarations by
// @test_a, @test_b and @test_c, in that order.
async function threeDeclarations(
  followerSettings: Record<string, unknown> = {},
): Promise<Scenario> {
  const db = getTestDb();
  const { id: officeId, title: officeTitle } = await office();
  const follower = await insertUser(db, { notificationSettings: followerSettings });
  await insertFollow(db, { followerId: follower.id, targetType: 'office', targetId: officeId });
  await insertPushToken(db, { userId: follower.id, timezone: 'America/Chicago' });
  await declare(officeId, 'test_a');
  await declare(officeId, 'test_b');
  const ctx = await declare(officeId, 'test_c');
  return { officeId, officeTitle, followerId: follower.id, ctx };
}

async function followerJobs(followerId: string) {
  return (await peekQueue('notify.push')).filter(
    (job) => job.singletonKey === pushDebounceKey(followerId, 'public_declaration'),
  );
}

async function rowsOf(userId: string) {
  return getTestDb()
    .select({
      id: notifications.id,
      actorId: notifications.actorId,
      pushedAt: notifications.pushedAt,
    })
    .from(notifications)
    .where(eq(notifications.userId, userId))
    .orderBy(asc(notifications.id));
}

// The two queued group jobs: the one that starts now, then the next slot's.
async function nowAndNext(followerId: string) {
  const jobs = await followerJobs(followerId);
  expect(jobs).toHaveLength(2);
  const sorted = [...jobs].sort((a, b) => a.startAfter.getTime() - b.startAfter.getTime());
  const [first, next] = sorted;
  if (first === undefined || next === undefined) {
    throw new Error('Two push jobs were expected.');
  }
  return { first, next };
}

async function runPush(data: unknown, push: FakePush) {
  const result = await runJob(notifyPush, data as Parameters<typeof notifyPush.handle>[0], {
    clock: clock(),
    push,
  });
  expect(result.outcome, String(result.error)).toBe('completed');
  return result;
}

describe('push batching', () => {
  it('three declarations in one slot make one push now and one next slot', async () => {
    const { followerId } = await threeDeclarations();
    // Every push job is the follower's: the declarers' own pushes are off.
    const all = await peekQueue('notify.push');
    expect(all).toHaveLength(2);
    const { first, next } = await nowAndNext(followerId);
    const data = {
      kind: 'group',
      userId: followerId,
      type: 'public_declaration',
      sessionIds: null,
    };
    expect(first.data).toEqual(data);
    expect(next.data).toEqual(data);
    expect(first.singletonKey).toBe(`${followerId}:public_declaration`);
    expect(next.singletonKey).toBe(`${followerId}:public_declaration`);
    // The slots are the database's clock: the first is due now, the second at the next boundary.
    expect(first.startAfter.getTime()).toBeLessThanOrEqual(Date.now() + SLOT_TOLERANCE_MS);
    expect(next.startAfter.getTime()).toBeGreaterThan(first.startAfter.getTime());
    expect(next.startAfter.getTime() % SLOT_MS).toBeLessThan(SLOT_TOLERANCE_MS);
    expect(next.startAfter.getTime() - first.startAfter.getTime()).toBeLessThanOrEqual(
      SLOT_MS + SLOT_TOLERANCE_MS,
    );
  });

  it('the first push carries every unpushed row', async () => {
    const { followerId, officeTitle } = await threeDeclarations();
    const { first, next } = await nowAndNext(followerId);
    const push = new FakePush();
    await runPush(first.data, push);
    expect(push.messages.map((message) => message.body)).toEqual([
      `@test_c and 2 other people say they're running for ${officeTitle}. Not verified.`,
    ]);
    const rows = await rowsOf(followerId);
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(row.pushedAt?.toISOString()).toBe(NOW);
    }
    const later = new FakePush();
    await runPush(next.data, later);
    expect(later.messages).toEqual([]);
  });

  it("a declaration after the push goes in the next slot's push", async () => {
    const { followerId, officeId, officeTitle } = await threeDeclarations();
    const { first, next } = await nowAndNext(followerId);
    await runPush(first.data, new FakePush());
    const pushedBefore = (await rowsOf(followerId)).map((row) => row.id);

    await declare(officeId, 'test_d');
    // Both slots are taken: the new row waits for the next slot's job.
    expect(await followerJobs(followerId)).toHaveLength(2);
    const push = new FakePush();
    await runPush(next.data, push);
    expect(push.messages.map((message) => message.body)).toEqual([
      `@test_d says they're running for ${officeTitle}. Not verified.`,
    ]);
    const rows = await rowsOf(followerId);
    expect(rows).toHaveLength(4);
    const newRow = rows.find((row) => !pushedBefore.includes(row.id));
    expect(newRow?.pushedAt?.toISOString()).toBe(NOW);
    expect(push.messages[0]?.data.nid).toBe(newRow?.id);
  });

  it('a reminder in the same window pushes separately', async () => {
    const { followerId, officeId, officeTitle, ctx } = await threeDeclarations();
    const db = getTestDb();
    const reminder = await insertNotification(db, {
      userId: followerId,
      type: 'deadline_reminder',
      createdAt: new Date(NOW),
      dedupeKey: 'deadline:fixture:filing:2026-03-16:14',
      target: {
        type: 'election',
        id: newId(),
        office_id: officeId,
        declaration_id: null,
        days: 14,
        threshold: 14,
        closes_on: '2026-03-16',
        closes_time: null,
      },
    });
    await db.transaction(async (tx) => {
      await enqueuePushFor(ctx.enqueue, tx, {
        id: reminder.id,
        userId: followerId,
        type: 'deadline_reminder',
      });
    });
    const own = (await peekQueue('notify.push')).filter(
      (job) => (job.data as { notificationId?: string }).notificationId === reminder.id,
    );
    expect(own).toHaveLength(1);
    expect(own[0]?.data).toEqual({
      kind: 'notification',
      notificationId: reminder.id,
      sessionIds: null,
    });
    expect(own[0]?.singletonKey).toBeNull();
    // The group jobs are untouched.
    expect(await followerJobs(followerId)).toHaveLength(2);

    const push = new FakePush();
    await runPush(own[0]?.data, push);
    expect(push.messages).toHaveLength(1);
    expect(push.messages[0]?.title).toBe(officeTitle);
    expect(push.messages[0]?.data).toEqual({
      url: expect.stringMatching(/^\/office\//) as unknown,
      nid: reminder.id,
      t: 'deadline_reminder',
    });
  });

  it('the switch turned off stops the row and the push', async () => {
    const db = getTestDb();
    const { id: officeId } = await office();
    const follower = await insertUser(db, { notificationSettings: PUSH_OFF });
    await insertFollow(db, { followerId: follower.id, targetType: 'office', targetId: officeId });
    await insertPushToken(db, { userId: follower.id });
    await declare(officeId, 'test_a');
    expect(await rowsOf(follower.id)).toEqual([]);
    expect(await peekQueue('notify.push')).toEqual([]);
  });
});

describe('push batching of likes', () => {
  withFeedOpen();

  // The author of one post with a device in Chicago (noon: awake).
  async function author() {
    const db = getTestDb();
    const user = await insertUser(db);
    await insertPushToken(db, { userId: user.id, timezone: 'America/Chicago' });
    const post = await insertPost(db, { authorId: user.id });
    return { userId: user.id, postId: post.id };
  }

  async function like(postId: string, handle: string): Promise<void> {
    const db = getTestDb();
    const actor = await insertUser(db, { handle });
    await insertLike(db, { userId: actor.id, postId });
    const result = await runJob(
      notifyEvent,
      { event: 'like', postId, actorId: actor.id },
      { clock: clock() },
    );
    expect(result.outcome, String(result.error)).toBe('completed');
  }

  async function jobsOf(userId: string, type: 'like' | 'comment') {
    return (await peekQueue('notify.push')).filter(
      (job) => job.singletonKey === pushDebounceKey(userId, type),
    );
  }

  // The job due now and the next slot's, if any.
  async function slots(userId: string, type: 'like' | 'comment') {
    const jobs = [...(await jobsOf(userId, type))].sort(
      (a, b) => a.startAfter.getTime() - b.startAfter.getTime(),
    );
    const [now, next] = jobs;
    if (now === undefined) {
      throw new Error('A push job was expected.');
    }
    return { now, next, count: jobs.length };
  }

  it('three likes within 10 minutes queue one push job', async () => {
    const { userId, postId } = await author();
    await like(postId, 'test_a');
    await like(postId, 'test_b');
    await like(postId, 'test_c');
    // One job a slot under the key `<user id>:like`: the one due now, and at most the next slot's.
    const { now, next, count } = await slots(userId, 'like');
    expect(count).toBeLessThanOrEqual(2);
    expect(now.singletonKey).toBe(`${userId}:like`);
    expect(now.data).toEqual({ kind: 'group', userId, type: 'like', sessionIds: null });
    expect(now.startAfter.getTime()).toBeLessThanOrEqual(Date.now() + SLOT_TOLERANCE_MS);
    if (next !== undefined) {
      expect(next.startAfter.getTime() - now.startAfter.getTime()).toBeLessThanOrEqual(
        SLOT_MS + SLOT_TOLERANCE_MS,
      );
    }
    const push = new FakePush();
    await runPush(now.data, push);
    expect(push.messages.map((message) => message.body)).toEqual([
      '@test_c and 2 other people liked your post.',
    ]);
    expect(push.messages[0]?.collapseId).toBe('n:like');
  });

  it('a like 16 minutes after the first push queues a second push', async () => {
    const { userId, postId } = await author();
    await like(postId, 'test_a');
    await like(postId, 'test_b');
    const first = await slots(userId, 'like');
    const push = new FakePush();
    await runPush(first.now.data, push);
    expect(push.messages).toHaveLength(1);

    // The next like falls in a later slot: it is carried by that slot's job, alone.
    await like(postId, 'test_d');
    const { next } = await slots(userId, 'like');
    expect(next).toBeDefined();
    await runPush(next?.data, push);
    expect(push.messages.map((message) => message.body)).toEqual([
      '@test_b and 1 other person liked your post.',
      '@test_d liked your post.',
    ]);
  });

  it('a comment in the same window is a separate type and pushes separately', async () => {
    const { userId, postId } = await author();
    await like(postId, 'test_a');
    const db = getTestDb();
    const commenter = await insertUser(db, { handle: 'test_e' });
    const comment = await insertComment(db, { postId, authorId: commenter.id });
    const result = await runJob(
      notifyEvent,
      { event: 'comment_live', commentId: comment.id },
      { clock: clock() },
    );
    expect(result.outcome, String(result.error)).toBe('completed');
    const likes = await slots(userId, 'like');
    const comments = await slots(userId, 'comment');
    expect(comments.now.singletonKey).toBe(`${userId}:comment`);
    const push = new FakePush();
    await runPush(likes.now.data, push);
    await runPush(comments.now.data, push);
    expect(push.messages.map((message) => [message.data.t, message.body])).toEqual([
      ['like', '@test_a liked your post.'],
      ['comment', '@test_e commented on your post.'],
    ]);
  });
});

describe('which push goes first', () => {
  it.each([
    ['deadline_reminder', 1],
    ['deadline_changed', 1],
    ['claim_decision', 0],
    ['help_offer', 0],
    ['room_reply', 0],
    ['group_invited', 0],
    ['new_filing', -1],
    ['new_registration', -1],
    ['candidacy_changed', -1],
    ['new_vote', -1],
    ['new_money', -1],
    ['result_certified', -1],
    ['holder_changed', -1],
  ] as const)('%s has the priority %i', async (type, priority) => {
    const user = await insertUser(getTestDb());
    const enqueue = createEnqueue(await createTestBoss());
    await getTestDb().transaction((tx) =>
      enqueuePushFor(enqueue, tx, { id: newId(), userId: user.id, type }),
    );
    expect(await peekPriorities('notify.push')).toEqual([priority]);
  });
});

// The same slots with a type that is told without the feed.
describe('push batching of follows', () => {
  async function followed(): Promise<string> {
    const db = getTestDb();
    const user = await insertUser(db);
    await insertPushToken(db, { userId: user.id, timezone: 'America/Chicago' });
    return user.id;
  }

  async function follow(targetId: string, handle: string): Promise<void> {
    const db = getTestDb();
    const follower = await insertUser(db, { handle });
    await insertFollow(db, { followerId: follower.id, targetType: 'user', targetId });
    const result = await runJob(
      notifyEvent,
      { event: 'follow', followerId: follower.id, targetType: 'user', targetId },
      { clock: clock() },
    );
    expect(result.outcome, String(result.error)).toBe('completed');
  }

  // The job due now and the next slot's, if any.
  async function slots(userId: string) {
    const jobs = (await peekQueue('notify.push'))
      .filter((job) => job.singletonKey === pushDebounceKey(userId, 'follow'))
      .sort((a, b) => a.startAfter.getTime() - b.startAfter.getTime());
    const [now, next] = jobs;
    if (now === undefined) {
      throw new Error('A push job was expected.');
    }
    return { now, next, count: jobs.length };
  }

  it('three follows within 10 minutes queue one push job', async () => {
    const userId = await followed();
    await follow(userId, 'test_a');
    await follow(userId, 'test_b');
    await follow(userId, 'test_c');
    const { now, next, count } = await slots(userId);
    expect(count).toBeLessThanOrEqual(2);
    expect(now.singletonKey).toBe(`${userId}:follow`);
    expect(now.data).toEqual({ kind: 'group', userId, type: 'follow', sessionIds: null });
    expect(now.startAfter.getTime()).toBeLessThanOrEqual(Date.now() + SLOT_TOLERANCE_MS);
    if (next !== undefined) {
      expect(next.startAfter.getTime() - now.startAfter.getTime()).toBeLessThanOrEqual(
        SLOT_MS + SLOT_TOLERANCE_MS,
      );
    }
    const push = new FakePush();
    await runPush(now.data, push);
    expect(push.messages.map((message) => message.body)).toEqual([
      '@test_c and 2 other people followed you.',
    ]);
    expect(push.messages[0]?.collapseId).toBe('n:follow');
  });

  it('a follow after the first push goes alone in the push of the next slot', async () => {
    const userId = await followed();
    await follow(userId, 'test_a');
    await follow(userId, 'test_b');
    const first = await slots(userId);
    const push = new FakePush();
    await runPush(first.now.data, push);
    expect(push.messages).toHaveLength(1);

    await follow(userId, 'test_d');
    const { next } = await slots(userId);
    expect(next).toBeDefined();
    await runPush(next?.data, push);
    expect(push.messages.map((message) => message.body)).toEqual([
      '@test_b and 1 other person followed you.',
      '@test_d followed you.',
    ]);
  });
});
