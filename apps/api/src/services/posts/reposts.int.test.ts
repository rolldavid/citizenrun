import { comments, insertNotificationRows, posts, repostRow } from '@citizenrun/db';
import {
  idAt,
  insertBlock,
  insertFollow,
  insertOffice,
  insertPost,
  insertUser,
  setUserIssues,
  withFeedOpen,
} from '@citizenrun/db/testing';
import {
  ERROR_CODES,
  FeedPageSchema,
  LIMITS,
  NotificationsPageSchema,
  PostViewSchema,
  postItemKey,
} from '@citizenrun/shared';
import type { ErrorCode, FeedPage, PostView } from '@citizenrun/shared';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { signIn } from '../../testing/auth.ts';
import { queuedJobs } from '../../testing/jobs.ts';
import type { TestAuth, TestResponse } from '../../testing/request.ts';

// What the app does with the feed open; feed-closed.int.test.ts holds what it does without.
withFeedOpen();

// TEST-reposts: E-POST-07 to E-POST-09 end to end through the routes (INV-30).
const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
});

function db() {
  return testApp.deps.db;
}

type Member = { id: string; auth: TestAuth };

async function member(ageMs: number = 30 * DAY_MS): Promise<Member> {
  const createdAt = new Date(testApp.deps.clock.now().getTime() - ageMs);
  const row = await insertUser(db(), { createdAt, onboardedAt: createdAt });
  return { id: row.id, auth: await signIn(db(), row, 'bearer') };
}

function repost(id: string, who: Member, note?: string): Promise<TestResponse> {
  return testApp.request.post(`/v1/posts/${id}/repost`, {
    auth: who.auth,
    body: note === undefined ? {} : { note },
  });
}

async function created(response: TestResponse, status: 200 | 201 = 201): Promise<PostView> {
  const text = await response.text();
  expect(response.status, text).toBe(status);
  return PostViewSchema.parse(JSON.parse(text));
}

async function refused(response: TestResponse, code: ErrorCode): Promise<void> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(await response.json()).toMatchObject({ error: { code } });
}

async function counters(id: string): Promise<{ plain: number; ranked: number } | undefined> {
  const [row] = await db()
    .select({ plain: posts.repostCount, ranked: posts.rankedRepostCount })
    .from(posts)
    .where(eq(posts.id, id));
  return row;
}

async function postExists(id: string): Promise<boolean> {
  return (await db().select({ id: posts.id }).from(posts).where(eq(posts.id, id))).length > 0;
}

/** A follower of `followed` with issues, whose next feed build is a fresh one. */
async function follower(followed: string): Promise<Member> {
  const v = await member();
  await setUserIssues(db(), v.id);
  await insertFollow(db(), { followerId: v.id, targetType: 'user', targetId: followed });
  return v;
}

async function feed(v: Member): Promise<FeedPage> {
  const response = await testApp.request.get('/v1/feed', {
    auth: v.auth,
    query: { refresh: '1' },
  });
  const text = await response.text();
  expect(response.status, text).toBe(200);
  return FeedPageSchema.parse(JSON.parse(text));
}

describe('TEST-reposts', () => {
  it('a repost row', async () => {
    const original = await insertPost(db());
    const r = await member();
    const view = await created(await repost(original.id, r, 'n'.repeat(LIMITS.repostNoteChars)));
    expect(view).toMatchObject({ kind: 'repost', status: 'live' });
    expect(view.caption).toHaveLength(LIMITS.repostNoteChars);
    const [row] = await db().select().from(posts).where(eq(posts.id, view.id));
    expect(row).toMatchObject({ kind: 'repost', repostOf: original.id, status: 'live' });
    const other = await member();
    await refused(
      await repost(original.id, other, 'n'.repeat(LIMITS.repostNoteChars + 1)),
      'invalid_request',
    );
    expect(await counters(original.id)).toEqual({ plain: 1, ranked: 1 });
  });

  it('a repost of a repost points at the original', async () => {
    const original = await insertPost(db());
    const first = await created(await repost(original.id, await member()));
    const second = await created(await repost(first.id, await member()));
    expect(second.repostOf?.id).toBe(original.id);
    const [row] = await db().select().from(posts).where(eq(posts.id, second.id));
    expect(row?.repostOf).toBe(original.id);
    expect(await counters(original.id)).toEqual({ plain: 2, ranked: 2 });
  });

  it('one per user per original', async () => {
    const original = await insertPost(db());
    const r = await member();
    const first = await created(await repost(original.id, r));
    expect(await counters(original.id)).toEqual({ plain: 1, ranked: 1 });
    const again = await created(await repost(original.id, r), 200);
    expect(again.id).toBe(first.id);
    expect(await counters(original.id)).toEqual({ plain: 1, ranked: 1 });
    const undo = await testApp.request.delete(`/v1/posts/${original.id}/repost`, { auth: r.auth });
    expect(await undo.json()).toEqual({ reposted: false, repostCount: 0 });
    expect(await postExists(first.id)).toBe(false);
    expect(await counters(original.id)).toEqual({ plain: 0, ranked: 0 });
  });

  it('refusals', async () => {
    const r = await member();
    for (const [blockerId, blockedId] of [
      [r.id, null],
      [null, r.id],
    ] as const) {
      const author = await insertUser(db());
      await insertBlock(db(), {
        blockerId: blockerId ?? author.id,
        blockedId: blockedId ?? author.id,
      });
      const post = await insertPost(db(), { authorId: author.id });
      await refused(await repost(post.id, r), 'not_found');
    }
    for (const status of ['held', 'removed', 'processing', 'failed'] as const) {
      const post = await insertPost(db(), { status });
      await refused(await repost(post.id, r), 'not_found');
    }
    const own = await insertPost(db(), { authorId: r.id });
    await refused(await repost(own.id, r), 'repost_not_allowed');
    expect(await db().select().from(posts).where(eq(posts.authorId, r.id))).toHaveLength(1);
  });

  it('actions reach the original', async () => {
    const original = await insertPost(db());
    const view = await created(await repost(original.id, await member()));
    const actor = await member();
    expect(
      (await testApp.request.post(`/v1/posts/${view.id}/like`, { auth: actor.auth })).status,
    ).toBe(200);
    const comment = await testApp.request.post(`/v1/posts/${view.id}/comments`, {
      auth: actor.auth,
      body: { body: 'Fixture comment.' },
    });
    expect(comment.status).toBe(201);
    const [row] = await db().select().from(posts).where(eq(posts.id, original.id));
    expect(row).toMatchObject({ likeCount: 1, commentCount: 1 });
    const [stored] = await db()
      .select({ postId: comments.postId })
      .from(comments)
      .where(eq(comments.authorId, actor.id));
    expect(stored?.postId).toBe(original.id);
    const reread = PostViewSchema.parse(
      await (await testApp.request.get(`/v1/posts/${view.id}`, { auth: actor.auth })).json(),
    );
    expect(reread.viewer.liked).toBe(true);
    expect(reread.repostOf?.counts).toMatchObject({ likes: 1, comments: 1, reposts: 1 });
  });

  it('removing the original removes its reposts', async () => {
    const author = await member();
    const original = await insertPost(db(), { authorId: author.id });
    const r = await member();
    const view = await created(await repost(original.id, r));
    const deleted = await testApp.request.delete(`/v1/posts/${original.id}`, {
      auth: author.auth,
    });
    expect(deleted.status).toBe(204);
    expect(await postExists(view.id)).toBe(false);

    // A held original hides its repost from others and from a follower's feed.
    const second = await insertPost(db());
    const r2 = await member();
    const shown = await created(await repost(second.id, r2));
    const v = await follower(r2.id);
    const before = await feed(v);
    expect(before.items.map((item) => item.key)).toContain(postItemKey(second.id));
    await db().update(posts).set({ status: 'held' }).where(eq(posts.id, second.id));
    const stranger = await member();
    await refused(
      await testApp.request.get(`/v1/posts/${shown.id}`, { auth: stranger.auth }),
      'not_found',
    );
    testApp.fakes.clock.advance(2 * MINUTE_MS);
    const after = await feed(v);
    expect(after.snapshotId).not.toBe(before.snapshotId);
    expect(after.items.map((item) => item.key)).not.toContain(postItemKey(second.id));
    // The reposter still sees their own row.
    expect((await testApp.request.get(`/v1/posts/${shown.id}`, { auth: r2.auth })).status).toBe(
      200,
    );
  });

  it('office shares', async () => {
    const office = await insertOffice(db());
    const sharer = await member();
    const response = await testApp.request.post(`/v1/offices/${office.id}/share`, {
      auth: sharer.auth,
      body: { note: 'Someone should run.' },
    });
    const share = await created(response);
    const reader = await member();
    const view = PostViewSchema.parse(
      await (await testApp.request.get(`/v1/posts/${share.id}`, { auth: reader.auth })).json(),
    );
    expect(view).toMatchObject({
      id: share.id,
      kind: 'office_share',
      caption: 'Someone should run.',
      repostOf: null,
      sharedOffice: { id: office.id },
    });
    // An office share is shared again with E-POST-09, never reposted (PC3C-21).
    await refused(await repost(share.id, reader), 'repost_not_allowed');
  });

  it('one grouped notification', async () => {
    const author = await member();
    const original = await insertPost(db(), { authorId: author.id });
    const first = await member();
    const second = await member();
    await created(await repost(original.id, first));
    testApp.fakes.clock.advance(MINUTE_MS);
    await created(await repost(original.id, second));
    const events = (await queuedJobs(db(), 'notify.event')).map(
      (job) => job.data as { event: string; repostId: string },
    );
    expect(events.map((event) => event.event)).toEqual(['repost', 'repost']);
    // The rows J-notify.event writes for the two events, through its builder and insert.
    const utcDate = testApp.deps.clock.now().toISOString().slice(0, 10);
    for (const [index, event] of events.entries()) {
      const actorId = index === 0 ? first.id : second.id;
      const at = new Date(testApp.deps.clock.now().getTime() - (events.length - index) * 1000);
      await db().transaction((tx) =>
        insertNotificationRows(tx, [
          {
            ...repostRow({ originalId: original.id, repostId: event.repostId, actorId, utcDate }),
            id: idAt(at),
            userId: author.id,
          },
        ]),
      );
    }
    const response = await testApp.request.get('/v1/notifications', { auth: author.auth });
    expect(response.status).toBe(200);
    const page = NotificationsPageSchema.parse(await response.json());
    const groups = page.items.filter((item) => item.type === 'repost');
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({
      count: 2,
      actorCount: 2,
      post: { id: original.id, kind: 'post' },
    });
    expect(groups[0]?.actors.map((actor) => actor.id)).toEqual([second.id, first.id]);
  });
});
