import { comments, messages, posts, users } from '@citizenrun/db';
import type { CommentRow, PostRow, UserRow } from '@citizenrun/db';
import {
  captureLogs,
  captureOsEvents,
  getTestDb,
  insertComment,
  insertConversation,
  insertMessage,
  insertModerationFlag,
  insertPost,
  insertPostMedia,
  insertRepost,
  insertUser,
} from '@citizenrun/db/testing';
import { FakeClock, slideDesign } from '@citizenrun/shared/testing';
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

  it('a slide with no caption and no verdict is settled as a caption is', async () => {
    const clock = new FakeClock();
    const author = await insertUser(getTestDb(), { newAccount: true });
    const post = await insertPost(getTestDb(), {
      authorId: author.id,
      status: 'processing',
      caption: null,
      createdAt: ago(clock, 121 * SECOND_MS),
    });
    await insertPostMedia(getTestDb(), { postId: post.id, slide: slideDesign('Words') });
    await sweep(clock);
    expect(await postRow(post.id)).toMatchObject({ status: 'live', aiScreenStatus: 'error' });
  });

  it('a keyword repost stuck in processing ends held with no counter moved', async () => {
    const clock = new FakeClock();
    const original = await insertPost(getTestDb());
    // A new account's note: its text gate is still closed, so the sweep sets `error` first.
    const author = await insertUser(getTestDb(), { newAccount: true });
    const repost = await insertRepost(getTestDb(), {
      original,
      authorId: author.id,
      status: 'processing',
      caption: 'Fixture note.',
      createdAt: ago(clock, 3 * MINUTE_MS),
    });
    await insertModerationFlag(getTestDb(), { targetType: 'post', targetId: repost.id });

    await sweep(clock);

    expect(await postRow(repost.id)).toMatchObject({ status: 'held', aiScreenStatus: 'error' });
    const counted = await postRow(original.id);
    expect([counted.repostCount, counted.rankedRepostCount]).toEqual([0, 0]);
    expect(await peekQueue('notify.event')).toEqual([]);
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
    // A reported profile of an account being deleted waits for its report, not for the screening.
    const leaving = await insertUser(getTestDb(), {
      bio: 'Fixture bio',
      bioHeld: true,
      status: 'deleting',
      deletionRequestedAt: clock.now(),
    });

    await sweep(clock);

    expect((await userRow(free.id)).bioHeld).toBe(false);
    expect((await userRow(flagged.id)).bioHeld).toBe(true);
    expect((await userRow(screened.id)).bioHeld).toBe(true);
    expect((await userRow(leaving.id)).bioHeld).toBe(true);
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

describe('J-moderate.sweep, message photos', () => {
  async function messageStatus(id: string): Promise<string | undefined> {
    const [row] = await getTestDb()
      .select({ status: messages.status })
      .from(messages)
      .where(eq(messages.id, id));
    return row?.status;
  }

  async function photo(
    clock: FakeClock,
    conversation: { id: string; userA: string },
    ageMs: number,
    status: 'processing' | 'sent' | 'blocked' = 'processing',
  ): Promise<string> {
    const message = await insertMessage(getTestDb(), {
      conversationId: conversation.id,
      senderId: conversation.userA,
      photo: true,
      status,
      createdAt: ago(clock, ageMs),
    });
    return message.id;
  }

  async function sweepWithEvents(clock: FakeClock) {
    const capture = await captureOsEvents(getTestDb());
    try {
      await sweep(clock);
      await capture.flush();
      return [...capture.events];
    } finally {
      await capture.stop();
    }
  }

  it('a photo processing for 31 minutes is blocked and its sender told', async () => {
    const clock = new FakeClock();
    const conversation = await insertConversation(getTestDb());
    const stuck = await photo(clock, conversation, 31 * MINUTE_MS);

    const events = await sweepWithEvents(clock);

    expect(await messageStatus(stuck)).toBe('blocked');
    expect(events).toEqual([{ u: conversation.userA, t: 'message', c: conversation.id, m: stuck }]);
    expect(
      captureLogs()
        .lines.filter((line) => line.parsed.event === 'moderate.sweep.done')
        .map((line) => line.parsed['photos']),
    ).toEqual([1]);
  });

  it('one processing for 29 minutes is left alone', async () => {
    const clock = new FakeClock();
    const conversation = await insertConversation(getTestDb());
    const waiting = await photo(clock, conversation, 29 * MINUTE_MS);

    const events = await sweepWithEvents(clock);

    expect(await messageStatus(waiting)).toBe('processing');
    expect(events).toEqual([]);
  });

  it('a sent or blocked message is never touched', async () => {
    const clock = new FakeClock();
    const conversation = await insertConversation(getTestDb());
    const sent = await photo(clock, conversation, 90 * MINUTE_MS, 'sent');
    const blocked = await photo(clock, conversation, 90 * MINUTE_MS, 'blocked');
    const text = await insertMessage(getTestDb(), {
      conversationId: conversation.id,
      senderId: conversation.userA,
      createdAt: ago(clock, 90 * MINUTE_MS),
    });

    const events = await sweepWithEvents(clock);

    expect(await messageStatus(sent)).toBe('sent');
    expect(await messageStatus(blocked)).toBe('blocked');
    expect(await messageStatus(text.id)).toBe('sent');
    expect(events).toEqual([]);
  });

  it('21 stuck photos in one run raise one stuck_items alert', async () => {
    const clock = new FakeClock();
    const conversation = await insertConversation(getTestDb());
    for (let index = 0; index < 21; index += 1) {
      await photo(clock, conversation, (31 + index) * MINUTE_MS);
    }

    const events = await sweepWithEvents(clock);

    expect(events).toHaveLength(21);
    const alerts = await peekQueue('ops.alert');
    expect(alerts.map((job) => job.data)).toEqual([
      { kind: 'stuck_items', values: { what: 'moderation', count: 21 } },
    ]);
  });
});
