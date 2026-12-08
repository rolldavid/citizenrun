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
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { FakeAi } from '../../testing/fakes/ai.ts';
import { peekQueue, runJob } from '../../testing/job.ts';
import { moderateRelease } from './release.ts';
import { moderateText } from './text.ts';

// J-moderate.release: the ten-second fallback of a new account's text, on factory rows.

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

function released(): unknown[] {
  return captureLogs()
    .lines.filter((line) => line.parsed.event === 'moderate.released')
    .map((line) => line.parsed.kind);
}

describe('J-moderate.release', () => {
  it('a release after a verdict does nothing', async () => {
    const author = await insertUser(getTestDb(), { newAccount: true });
    const post = await insertPost(getTestDb());
    const comment = await insertComment(getTestDb(), {
      postId: post.id,
      authorId: author.id,
      status: 'pending',
    });
    await runJob(
      moderateText,
      { kind: 'comment', targetId: comment.id, reason: 'new_account' },
      { ai: new FakeAi({ defaultOutcome: 'hold:violence' }) },
    );
    expect(await commentRow(comment.id)).toMatchObject({ status: 'held', aiScreenStatus: 'ok' });

    const result = await runJob(moderateRelease, { kind: 'comment', targetId: comment.id });
    expect(result.outcome).toBe('completed');
    expect(await commentRow(comment.id)).toMatchObject({ status: 'held', aiScreenStatus: 'ok' });
    expect((await postRow(post.id)).commentCount).toBe(0);
    expect(released()).toEqual([]);
  });

  it('a release with no verdict publishes', async () => {
    const author = await insertUser(getTestDb(), {
      newAccount: true,
      bio: 'Fixture bio',
      bioHeld: true,
    });
    const target = await insertPost(getTestDb());
    const comment = await insertComment(getTestDb(), {
      postId: target.id,
      authorId: author.id,
      status: 'pending',
    });
    const caption = await insertPost(getTestDb(), {
      authorId: author.id,
      status: 'processing',
    });
    await insertPostMedia(getTestDb(), { postId: caption.id });

    for (const payload of [
      { kind: 'comment', targetId: comment.id },
      { kind: 'caption', targetId: caption.id },
      { kind: 'bio', targetId: author.id },
    ] as const) {
      expect((await runJob(moderateRelease, payload)).outcome, payload.kind).toBe('completed');
    }

    expect(await commentRow(comment.id)).toMatchObject({ status: 'live', aiScreenStatus: 'error' });
    // A new account's comment counts, but not in the ranked counter.
    expect(await postRow(target.id)).toMatchObject({ commentCount: 1, rankedCommentCount: 0 });
    expect(await postRow(caption.id)).toMatchObject({ status: 'live', aiScreenStatus: 'error' });
    expect(await userRow(author.id)).toMatchObject({ bioHeld: false, bioAiScreenStatus: 'error' });
    expect((await peekQueue('notify.event')).map((job) => job.data)).toEqual([
      { event: 'comment_live', commentId: comment.id },
      { event: 'post_live', postId: caption.id },
    ]);
    expect(released()).toEqual(['comment', 'caption', 'bio']);

    // The same payloads again change nothing.
    await runJob(moderateRelease, { kind: 'comment', targetId: comment.id });
    expect((await postRow(target.id)).commentCount).toBe(1);
    expect(await peekQueue('notify.event')).toHaveLength(2);
  });

  it('is idempotent', async () => {
    const author = await insertUser(getTestDb(), { newAccount: true });
    const post = await insertPost(getTestDb());
    const comment = await insertComment(getTestDb(), {
      postId: post.id,
      authorId: author.id,
      status: 'pending',
    });
    const payload = { kind: 'comment', targetId: comment.id } as const;
    expect((await runJob(moderateRelease, payload)).outcome).toBe('completed');
    const row = await commentRow(comment.id);
    const target = await postRow(post.id);
    const notices = await peekQueue('notify.event');
    expect((await runJob(moderateRelease, payload)).outcome).toBe('completed');
    expect(row).toMatchObject({ status: 'live' });
    expect(await commentRow(comment.id)).toEqual(row);
    expect(await postRow(post.id)).toEqual(target);
    expect(await peekQueue('notify.event')).toHaveLength(notices.length);
    expect(released()).toEqual(['comment']);
  });

  it('keyword items are never released', async () => {
    const author = await insertUser(getTestDb(), {
      newAccount: true,
      bio: 'Fixture bio',
      bioHeld: true,
    });
    const comment = await insertComment(getTestDb(), { authorId: author.id, status: 'pending' });
    const caption = await insertPost(getTestDb(), { authorId: author.id, status: 'processing' });
    await insertPostMedia(getTestDb(), { postId: caption.id });
    await insertModerationFlag(getTestDb(), {
      targetType: 'comment',
      targetId: comment.id,
      field: null,
    });
    await insertModerationFlag(getTestDb(), { targetType: 'post', targetId: caption.id });
    await insertModerationFlag(getTestDb(), {
      targetType: 'user',
      targetId: author.id,
      field: 'bio',
    });

    for (const payload of [
      { kind: 'comment', targetId: comment.id },
      { kind: 'caption', targetId: caption.id },
      { kind: 'bio', targetId: author.id },
    ] as const) {
      expect((await runJob(moderateRelease, payload)).outcome, payload.kind).toBe('completed');
    }

    expect(await commentRow(comment.id)).toMatchObject({ status: 'pending', aiScreenStatus: null });
    expect(await postRow(caption.id)).toMatchObject({ status: 'processing', aiScreenStatus: null });
    expect(await userRow(author.id)).toMatchObject({ bioHeld: true, bioAiScreenStatus: null });
    expect(await peekQueue('notify.event')).toEqual([]);
    expect(released()).toEqual([]);
  });
});
