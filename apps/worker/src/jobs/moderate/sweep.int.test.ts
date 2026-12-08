import { comments, posts, users } from '@citizenrun/db';
import type { CommentRow, PostRow, UserRow } from '@citizenrun/db';
import {
  captureLogs,
  getTestDb,
  insertComment,
  insertModerationFlag,
  insertPost,
  insertPostMedia,
  insertUser,
} from '@citizenrun/db/testing';
import { FakeClock } from '@citizenrun/shared/testing';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { peekQueue, runJob } from '../../testing/job.ts';
import { moderateSweep } from './sweep.ts';

// J-moderate.sweep: each rule just inside and outside its age, on rows dated in the past.

const SECOND_MS = 1_000;
const MINUTE_MS = 60 * SECOND_MS;

function ago(clock: FakeClock, ms: number): Date {
  return new Date(clock.now().getTime() - ms);
}

async function commentRow(id: string): Promise<CommentRow> {
  const [row] = await getTestDb().select().from(comments).where(eq(comments.id, id));
  if (row === undefined) {
    throw new Error('no such comment');
  }
  return row;
}

async function postRow(id: string): Promise<PostRow> {
  const [row] = await getTestDb().select().from(posts).where(eq(posts.id, id));
  if (row === undefined) {
    throw new Error('no such post');
  }
  return row;
}

async function userRow(id: string): Promise<UserRow> {
  const [row] = await getTestDb().select().from(users).where(eq(users.id, id));
  if (row === undefined) {
    throw new Error('no such user');
  }
  return row;
}

function sweepCounts(): Record<string, unknown>[] {
  return captureLogs()
    .lines.filter((line) => line.parsed.event === 'moderate.sweep.done')
    .map((line) => ({
      comments: line.parsed.comments,
      posts: line.parsed.posts,
      failedPosts: line.parsed.failedPosts,
      bios: line.parsed.bios,
    }));
}

async function sweep(clock: FakeClock): Promise<void> {
  expect((await runJob(moderateSweep, {}, { clock })).outcome).toBe('completed');
}

async function pendingComment(
  clock: FakeClock,
  ageMs: number,
  author?: UserRow,
): Promise<CommentRow> {
  return insertComment(getTestDb(), {
    status: 'pending',
    createdAt: ago(clock, ageMs),
    ...(author === undefined ? {} : { authorId: author.id }),
  });
}

describe('J-moderate.sweep', () => {
  it('pending comments at two minutes', async () => {
    const clock = new FakeClock();
    const fresh = await pendingComment(clock, 119 * SECOND_MS);
    const stale = await pendingComment(clock, 121 * SECOND_MS);
    const keyword = await pendingComment(clock, 121 * SECOND_MS);
    await insertModerationFlag(getTestDb(), {
      targetType: 'comment',
      targetId: keyword.id,
      field: null,
    });
    const suspended = await insertUser(getTestDb(), {
      status: 'suspended',
      suspendedAt: ago(clock, MINUTE_MS),
      suspendedReason: 'spam',
    });
    const blocked = await pendingComment(clock, 121 * SECOND_MS, suspended);

    await sweep(clock);

    expect(await commentRow(fresh.id)).toMatchObject({ status: 'pending', aiScreenStatus: null });
    expect(await commentRow(stale.id)).toMatchObject({ status: 'live', aiScreenStatus: 'error' });
    expect(await commentRow(keyword.id)).toMatchObject({ status: 'held', aiScreenStatus: 'error' });
    expect((await commentRow(blocked.id)).status).toBe('pending');
    expect((await peekQueue('notify.event')).map((job) => job.data)).toEqual([
      { event: 'comment_live', commentId: stale.id },
    ]);
    expect(sweepCounts()).toEqual([{ comments: 2, posts: 0, failedPosts: 0, bios: 0 }]);
  });

  it('processed posts at two minutes', async () => {
    const clock = new FakeClock();
    const author = await insertUser(getTestDb(), { newAccount: true });
    const processing = async (ageMs: number, finished: boolean): Promise<PostRow> => {
      const post = await insertPost(getTestDb(), {
        authorId: author.id,
        status: 'processing',
        createdAt: ago(clock, ageMs),
      });
      await insertPostMedia(getTestDb(), { postId: post.id, unfinished: !finished });
      return post;
    };
    const stale = await processing(121 * SECOND_MS, true);
    const fresh = await processing(119 * SECOND_MS, true);
    const unprocessed = await processing(121 * SECOND_MS, false);

    await sweep(clock);

    expect(await postRow(stale.id)).toMatchObject({ status: 'live', aiScreenStatus: 'error' });
    expect(await postRow(fresh.id)).toMatchObject({ status: 'processing', aiScreenStatus: null });
    expect(await postRow(unprocessed.id)).toMatchObject({
      status: 'processing',
      aiScreenStatus: null,
    });
    expect((await peekQueue('notify.event')).map((job) => job.data)).toEqual([
      { event: 'post_live', postId: stale.id },
    ]);
    expect(sweepCounts()).toEqual([{ comments: 0, posts: 1, failedPosts: 0, bios: 0 }]);
  });

  it('stuck posts at sixty minutes', async () => {
    const clock = new FakeClock();
    const stuck = await insertPost(getTestDb(), {
      status: 'processing',
      createdAt: ago(clock, 61 * MINUTE_MS),
    });
    await insertPostMedia(getTestDb(), { postId: stuck.id, unfinished: true });
    const waiting = await insertPost(getTestDb(), {
      status: 'processing',
      createdAt: ago(clock, 59 * MINUTE_MS),
    });
    await insertPostMedia(getTestDb(), { postId: waiting.id, unfinished: true });

    await sweep(clock);

    expect((await postRow(stuck.id)).status).toBe('failed');
    expect((await postRow(waiting.id)).status).toBe('processing');
    expect((await peekQueue('uploads.cleanup')).map((job) => job.data)).toEqual([
      { scope: 'post', postId: stuck.id, uploadIds: [] },
    ]);
    expect((await peekQueue('notify.event')).map((job) => job.data)).toEqual([
      {
        event: 'account_notice',
        userId: stuck.authorId,
        kind: 'post_failed',
        subjectType: 'post',
        subjectId: stuck.id,
      },
    ]);
    expect(sweepCounts()).toEqual([{ comments: 0, posts: 0, failedPosts: 1, bios: 0 }]);
  });

  it('held bios', async () => {
    const clock = new FakeClock();
    const free = await insertUser(getTestDb(), { bio: 'Fixture bio', bioHeld: true });
    const flagged = await insertUser(getTestDb(), { bio: 'Fixture bio', bioHeld: true });
    await insertModerationFlag(getTestDb(), {
      targetType: 'user',
      targetId: flagged.id,
      field: 'bio',
      source: 'ai',
      label: 'threat',
    });
    const screened = await insertUser(getTestDb(), {
      bio: 'Fixture bio',
      bioHeld: true,
      bioAiScreenStatus: 'ok',
    });

    await sweep(clock);

    expect((await userRow(free.id)).bioHeld).toBe(false);
    expect((await userRow(flagged.id)).bioHeld).toBe(true);
    expect((await userRow(screened.id)).bioHeld).toBe(true);
    expect(sweepCounts()).toEqual([{ comments: 0, posts: 0, failedPosts: 0, bios: 1 }]);
  });

  it('a busy run raises one alert', async () => {
    const clock = new FakeClock();
    const author = await insertUser(getTestDb());
    for (let index = 0; index < 20; index += 1) {
      await pendingComment(clock, 3 * MINUTE_MS, author);
    }
    await sweep(clock);
    expect(await peekQueue('ops.alert')).toEqual([]);

    for (let index = 0; index < 21; index += 1) {
      await pendingComment(clock, 3 * MINUTE_MS, author);
    }
    await sweep(clock);
    const alerts = await peekQueue('ops.alert');
    expect(alerts.map((job) => job.data)).toEqual([
      { kind: 'stuck_items', values: { what: 'moderation', count: 21 } },
    ]);
    expect(alerts[0]?.singletonKey).toBe('stuck_items:moderation');
    expect(sweepCounts().map((counts) => counts.comments)).toEqual([20, 21]);
  });

  it('is idempotent', async () => {
    const clock = new FakeClock();
    const comment = await pendingComment(clock, 3 * MINUTE_MS);
    await sweep(clock);
    const row = await commentRow(comment.id);
    const notices = await peekQueue('notify.event');
    await sweep(clock);
    expect(row.status).toBe('live');
    expect(await commentRow(comment.id)).toEqual(row);
    expect(await peekQueue('notify.event')).toHaveLength(notices.length);
  });

  it('a second run in a row does nothing', async () => {
    const clock = new FakeClock();
    const comment = await pendingComment(clock, 3 * MINUTE_MS);
    const post = await insertPost(getTestDb(), {
      status: 'processing',
      createdAt: ago(clock, 3 * MINUTE_MS),
    });
    const stuck = await insertPost(getTestDb(), {
      status: 'processing',
      createdAt: ago(clock, 90 * MINUTE_MS),
    });
    await insertPostMedia(getTestDb(), { postId: stuck.id, unfinished: true });
    const bio = await insertUser(getTestDb(), { bio: 'Fixture bio', bioHeld: true });

    await sweep(clock);
    const jobs = async (): Promise<number> =>
      (await peekQueue('notify.event')).length + (await peekQueue('uploads.cleanup')).length;
    const queued = await jobs();
    await sweep(clock);

    expect(sweepCounts()).toEqual([
      { comments: 1, posts: 1, failedPosts: 1, bios: 1 },
      { comments: 0, posts: 0, failedPosts: 0, bios: 0 },
    ]);
    expect(await jobs()).toBe(queued);
    expect((await commentRow(comment.id)).status).toBe('live');
    expect((await postRow(post.id)).status).toBe('live');
    expect((await postRow(stuck.id)).status).toBe('failed');
    expect((await userRow(bio.id)).bioHeld).toBe(false);
  });
});
