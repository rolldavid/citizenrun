import {
  accountNoticeRow,
  followRow,
  insertNotificationRows,
  likeRow,
  notifications,
  suggestions,
} from '@citizenrun/db';
import type { NotificationRowInput } from '@citizenrun/db';
import {
  getTestDb,
  idAt,
  insertComment,
  insertFollow,
  insertLike,
  insertPost,
  insertPostTag,
  insertPushToken,
  insertRepost,
  insertSessionRow,
  insertUser,
  insertUserAffinity,
  setFeedOpen,
} from '@citizenrun/db/testing';
import type { JobPayload } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { FakePush } from '../../testing/fakes/push.ts';
import { peekQueue, runJob } from '../../testing/job.ts';
import { affinityDecayJob } from '../feed/affinity-decay.ts';
import { suggestionsBuildJob } from '../feed/suggestions-build.ts';
import { notifyEvent } from './event.ts';
import { notifyPush } from './push.ts';

// The jobs without the feed (D-1176), as the app ships: what was queued about a post ends completed
// and tells nobody, a notice written before is not pushed, and the nightly build of the feed rests.
// The suites of the jobs themselves run with the feed open.

const NOW = '2027-03-02T18:00:00.000Z';

type NotifyEvent = JobPayload<'notify.event'>;

afterEach(() => {
  setFeedOpen(null);
});

function db() {
  return getTestDb();
}

async function run(payload: NotifyEvent) {
  const result = await runJob(notifyEvent, payload, { clock: new FakeClock(NOW) });
  expect(result.outcome, String(result.error)).toBe('completed');
  return result.logs.map((line) => line.parsed);
}

async function typesTold(): Promise<string[]> {
  const rows = await db().select({ type: notifications.type }).from(notifications);
  return rows.map((row) => row.type).sort();
}

/** A post whose every kind of news is on its way. */
async function postEvents(): Promise<NotifyEvent[]> {
  const author = await insertUser(db());
  const actor = await insertUser(db());
  const post = await insertPost(db(), { authorId: author.id });
  await insertPostTag(db(), { postId: post.id, targetType: 'user', targetId: actor.id });
  await insertLike(db(), { postId: post.id, userId: actor.id });
  const comment = await insertComment(db(), { postId: post.id, authorId: actor.id });
  const repost = await insertRepost(db(), { original: post, authorId: actor.id });
  const failed = await insertPost(db(), { authorId: author.id, status: 'failed' });
  return [
    { event: 'like', postId: post.id, actorId: actor.id },
    { event: 'comment_live', commentId: comment.id },
    { event: 'repost', repostId: repost.id },
    { event: 'post_live', postId: post.id },
    {
      event: 'account_notice',
      userId: author.id,
      kind: 'post_failed',
      subjectType: 'post',
      subjectId: failed.id,
    },
  ];
}

describe('notices without the feed', () => {
  it('an event about a post ends completed, writes no row and queues no push', async () => {
    for (const payload of await postEvents()) {
      const lines = await run(payload);
      expect(lines, payload.event).toContainEqual(
        expect.objectContaining({ event: 'notify.event.dropped', reason: 'feed_closed' }),
      );
    }
    expect(await typesTold()).toEqual([]);
    expect(await peekQueue('notify.push')).toEqual([]);
  });

  it('the same events write their rows with the feed open', async () => {
    const events = await postEvents();
    setFeedOpen(true);
    for (const payload of events) {
      await run(payload);
    }
    expect(await typesTold()).toEqual(['account_notice', 'comment', 'like', 'repost', 'tag']);
  });

  it('a new follower and a removed post are still told', async () => {
    const followed = await insertUser(db());
    const follower = await insertUser(db());
    await insertFollow(db(), {
      followerId: follower.id,
      targetType: 'user',
      targetId: followed.id,
    });
    await run({
      event: 'follow',
      followerId: follower.id,
      targetType: 'user',
      targetId: followed.id,
    });
    const removed = await insertPost(db(), { authorId: followed.id, status: 'removed' });
    await run({
      event: 'account_notice',
      userId: followed.id,
      kind: 'content_removed',
      subjectType: 'post',
      subjectId: removed.id,
    });
    expect(await typesTold()).toEqual(['account_notice', 'follow']);
  });

  it('a notice of a post written before the end of the feed is not pushed', async () => {
    const user = await insertUser(db());
    await insertPushToken(db(), { userId: user.id, timezone: 'America/Los_Angeles' });
    const actor = await insertUser(db());
    const post = await insertPost(db(), { authorId: user.id });
    const at = new Date(NOW);
    const utcDate = NOW.slice(0, 10);
    const pushedOf = async (row: NotificationRowInput): Promise<number> => {
      const id = idAt(at);
      await db().transaction((tx) => insertNotificationRows(tx, [{ ...row, id, userId: user.id }]));
      const push = new FakePush();
      const result = await runJob(
        notifyPush,
        { kind: 'notification', notificationId: id, sessionIds: null },
        { clock: new FakeClock(NOW), push },
      );
      expect(result.outcome, String(result.error)).toBe('completed');
      return push.messages.length;
    };
    const like = likeRow({ postId: post.id, actorId: actor.id, utcDate });
    const failed = accountNoticeRow({
      recipientId: user.id,
      kind: 'post_failed',
      subjectType: 'post',
      subjectId: post.id,
      utcDate,
    });
    expect(await pushedOf(like)).toBe(0);
    expect(await pushedOf(failed)).toBe(0);
    expect(await pushedOf(followRow({ recipientId: user.id, actorId: actor.id, utcDate }))).toBe(1);
  });
});

describe('the nightly jobs without the feed', () => {
  it('the suggestions are not built, and what is stored stays', async () => {
    const viewer = await insertUser(db());
    const session = await insertSessionRow(db(), { userId: viewer.id });
    await db().execute(
      sql`update sessions set last_seen_at = now() where id = ${session.id}::uuid`,
    );
    const other = await insertUser(db());
    const stored = { userId: viewer.id, targetType: 'user', targetId: other.id, score: 1 };
    await db().insert(suggestions).values(stored);
    const result = await runJob(suggestionsBuildJob, {});
    expect(result.outcome).toBe('completed');
    expect(result.logs.map((line) => line.parsed)).toContainEqual(
      expect.objectContaining({ event: 'suggestions.build.skipped', reason: 'feed_closed' }),
    );
    expect(await db().select().from(suggestions)).toMatchObject([stored]);
  });

  it('the weights of the feed still fade', async () => {
    const user = await insertUser(db());
    await insertUserAffinity(db(), { userId: user.id, kind: 'issue', key: 'schools', weight: 0.5 });
    expect((await runJob(affinityDecayJob, {}, { clock: new FakeClock(NOW) })).outcome).toBe(
      'completed',
    );
    const [row] = await db().execute<{ weight: number }>(
      sql`select weight from user_affinities where user_id = ${user.id}::uuid`,
      'objects',
    );
    expect(row?.weight).toBeCloseTo(0.49, 6);
  });
});
