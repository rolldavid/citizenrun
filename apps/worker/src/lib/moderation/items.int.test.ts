import { createEnqueue, moderationFlags, posts, users } from '@citizenrun/db';
import type { Enqueue, PostRow } from '@citizenrun/db';
import {
  createTestBoss,
  getTestDb,
  insertComment,
  insertModerationFlag,
  insertPost,
  insertRepost,
  insertUser,
} from '@citizenrun/db/testing';
import { eq } from 'drizzle-orm';
import type { PgBoss } from 'pg-boss';
import { afterAll, describe, expect, it } from 'vitest';
import { peekQueue } from '../../testing/job.ts';
import {
  captionToHeld,
  commentToHeld,
  commentToLive,
  hasOpenHold,
  insertAiRow,
  loadScreenItem,
  releaseBio,
  resolveOpenHolds,
} from './items.ts';

// The text items' moves against the test database (CTL-61, CTL-62, T-posts counters).

let boss: PgBoss | null = null;

afterAll(async () => {
  await boss?.stop({ graceful: false });
});

async function enqueue(): Promise<Enqueue> {
  boss ??= await createTestBoss();
  return createEnqueue(boss);
}

async function postRow(id: string): Promise<PostRow> {
  const [row] = await getTestDb().select().from(posts).where(eq(posts.id, id));
  if (row === undefined) {
    throw new Error('no such post');
  }
  return row;
}

function counts(post: PostRow): [number, number] {
  return [post.commentCount, post.rankedCommentCount];
}

async function commentStatus(id: string): Promise<string | undefined> {
  const item = await loadScreenItem(getTestDb(), 'comment', id, false);
  return item?.kind === 'comment' ? item.status : undefined;
}

describe('the text items', () => {
  it('a pending comment goes live with its counters', async () => {
    const send = await enqueue();
    const post = await insertPost(getTestDb());
    const established = await insertUser(getTestDb());
    const young = await insertUser(getTestDb(), { newAccount: true });
    const old = await insertComment(getTestDb(), {
      postId: post.id,
      authorId: established.id,
      status: 'pending',
    });
    const fresh = await insertComment(getTestDb(), {
      postId: post.id,
      authorId: young.id,
      status: 'pending',
    });

    expect(await getTestDb().transaction((tx) => commentToLive(tx, old.id, send))).toBe(true);
    expect(counts(await postRow(post.id))).toEqual([1, 1]);
    // Under 7 days old: the plain counter only.
    expect(await getTestDb().transaction((tx) => commentToLive(tx, fresh.id, send))).toBe(true);
    expect(counts(await postRow(post.id))).toEqual([2, 1]);
    expect((await peekQueue('notify.event')).map((job) => job.data)).toEqual([
      { event: 'comment_live', commentId: old.id },
      { event: 'comment_live', commentId: fresh.id },
    ]);

    // A second call changes nothing.
    expect(await getTestDb().transaction((tx) => commentToLive(tx, old.id, send))).toBe(false);
    expect(counts(await postRow(post.id))).toEqual([2, 1]);
    expect(await peekQueue('notify.event')).toHaveLength(2);
  });

  it('a live comment held loses its counts', async () => {
    const post = await insertPost(getTestDb());
    const comment = await insertComment(getTestDb(), { postId: post.id });
    expect(counts(await postRow(post.id))).toEqual([1, 1]);

    expect(await getTestDb().transaction((tx) => commentToHeld(tx, comment.id))).toBe(true);
    expect(await commentStatus(comment.id)).toBe('held');
    expect(counts(await postRow(post.id))).toEqual([0, 0]);
    // Held already: nothing moves again.
    expect(await getTestDb().transaction((tx) => commentToHeld(tx, comment.id))).toBe(false);
    expect(counts(await postRow(post.id))).toEqual([0, 0]);
  });

  it('a pending comment held changes no count', async () => {
    const post = await insertPost(getTestDb());
    await insertComment(getTestDb(), { postId: post.id });
    const pending = await insertComment(getTestDb(), { postId: post.id, status: 'pending' });

    expect(await getTestDb().transaction((tx) => commentToHeld(tx, pending.id))).toBe(true);
    expect(await commentStatus(pending.id)).toBe('held');
    expect(counts(await postRow(post.id))).toEqual([1, 1]);
  });

  it('a held comment is not set live by a job', async () => {
    const send = await enqueue();
    const post = await insertPost(getTestDb());
    const held = await insertComment(getTestDb(), { postId: post.id, status: 'held' });

    expect(await getTestDb().transaction((tx) => commentToLive(tx, held.id, send))).toBe(false);
    expect(await commentStatus(held.id)).toBe('held');
    expect(counts(await postRow(post.id))).toEqual([0, 0]);
    expect(await peekQueue('notify.event')).toEqual([]);
  });

  it("a live repost held lowers the original's counters", async () => {
    const original = await insertPost(getTestDb());
    const repost = await insertRepost(getTestDb(), { original });
    const before = await postRow(original.id);
    expect([before.repostCount, before.rankedRepostCount]).toEqual([1, 1]);

    expect(await getTestDb().transaction((tx) => captionToHeld(tx, repost.id))).toBe(true);
    expect((await postRow(repost.id)).status).toBe('held');
    const after = await postRow(original.id);
    expect([after.repostCount, after.rankedRepostCount]).toEqual([0, 0]);

    // A processing post is held with no counter to move; a removed one is left alone.
    const processing = await insertPost(getTestDb(), { status: 'processing' });
    expect(await getTestDb().transaction((tx) => captionToHeld(tx, processing.id))).toBe(true);
    expect((await postRow(processing.id)).status).toBe('held');
    const removed = await insertPost(getTestDb(), { status: 'removed' });
    expect(await getTestDb().transaction((tx) => captionToHeld(tx, removed.id))).toBe(false);
    expect((await postRow(removed.id)).status).toBe('removed');
  });

  it('a bio is released only with no open hold flag', async () => {
    const user = await insertUser(getTestDb(), { bio: 'Fixture bio', bioHeld: true });
    const target = { targetType: 'user', targetId: user.id, field: 'bio' } as const;
    const now = new Date();
    await getTestDb().transaction((tx) =>
      insertAiRow(tx, target, { decision: 'hold', category: 'threat', reason: 'fixture' }, now),
    );
    // A flag on the avatar does not hold the bio.
    await insertModerationFlag(getTestDb(), {
      targetType: 'user',
      targetId: user.id,
      field: 'avatar',
      source: 'image',
      label: 'nsfl',
    });
    expect(await hasOpenHold(getTestDb(), target)).toBe(true);
    expect(await getTestDb().transaction((tx) => releaseBio(tx, user.id))).toBe(false);

    await getTestDb()
      .update(moderationFlags)
      .set({ resolvedAt: now, resolution: 'released' })
      .where(eq(moderationFlags.source, 'ai'));
    expect(await hasOpenHold(getTestDb(), target)).toBe(false);
    expect(await getTestDb().transaction((tx) => releaseBio(tx, user.id))).toBe(true);
    const [row] = await getTestDb().select().from(users).where(eq(users.id, user.id));
    expect(row?.bioHeld).toBe(false);
  });

  it('resolves only the open holds of one source on one target', async () => {
    const post = await insertPost(getTestDb(), { status: 'processing' });
    const caption = { targetType: 'post', targetId: post.id, field: 'caption' } as const;
    const keyword = await insertModerationFlag(getTestDb(), {
      targetType: 'post',
      targetId: post.id,
    });
    const reports = await insertModerationFlag(getTestDb(), {
      targetType: 'post',
      targetId: post.id,
      source: 'reports',
    });
    const now = new Date('2027-03-15T12:00:00.000Z');
    expect(
      await getTestDb().transaction((tx) => resolveOpenHolds(tx, caption, 'keyword', now)),
    ).toBe(1);
    const rows = await getTestDb().select().from(moderationFlags);
    const byId = new Map(rows.map((row) => [row.id, row]));
    expect(byId.get(keyword.id)).toMatchObject({ resolvedAt: now, resolution: 'released' });
    expect(byId.get(reports.id)).toMatchObject({ resolvedAt: null, resolution: null });
    expect(await hasOpenHold(getTestDb(), caption, 'keyword')).toBe(false);
    expect(await hasOpenHold(getTestDb(), caption)).toBe(true);
  });
});
