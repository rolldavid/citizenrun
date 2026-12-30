import { likes, posts } from '@citizenrun/db';
import {
  insertBlock,
  insertPost,
  insertRateCounter,
  insertRepost,
  insertUser,
  withFeedOpen,
} from '@citizenrun/db/testing';
import {
  ERROR_CODES,
  ErrorEnvelopeSchema,
  LIMITS,
  LikePostResponseSchema,
  PostViewSchema,
} from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { and, eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { queuedJobs } from '../../testing/jobs.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';

// What the app does with the feed open; feed-closed.int.test.ts holds what it does without.
withFeedOpen();

// E-POST-04: TEST-api-POST and INV-30 for POST /v1/posts/:id/like.
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UNKNOWN_ID = '00000000-0000-7000-8000-00000000ffff';
// like.write: 120 a minute per user.
const LIKES_PER_MINUTE = 120;

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  const at = testApp.deps.clock.now();
  testApp.deps.clock.set(
    new Date(Math.floor(at.getTime() / MINUTE_MS) * MINUTE_MS + 5 * SECOND_MS),
  );
});

function now(): Date {
  return testApp.deps.clock.now();
}

/** A finished user `ageMs` old at the clock's time, signed in by bearer unless told otherwise. */
async function member(
  ageMs: number = 30 * DAY_MS,
  overrides: Parameters<typeof insertUser>[1] = {},
  kind: 'bearer' | 'cookie' = 'bearer',
): Promise<{ userId: string; auth: TestAuth }> {
  const createdAt = new Date(now().getTime() - ageMs);
  const row = await insertUser(testApp.deps.db, {
    createdAt,
    onboardedAt: createdAt,
    ...overrides,
  });
  return { userId: row.id, auth: await signIn(testApp.deps.db, row, kind) };
}

function like(id: string, options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.post(`/v1/posts/${id}/like`, options);
}

async function expectEnvelope(response: TestResponse, code: ErrorCode): Promise<string> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  const text = await response.text();
  const body: unknown = JSON.parse(text);
  expect(ErrorEnvelopeSchema.safeParse(body).success).toBe(true);
  expect(body).toMatchObject({ error: { code, message: ERROR_CODES[code].message } });
  return text;
}

async function expectLiked(response: TestResponse, likeCount: number): Promise<void> {
  expect(response.status).toBe(200);
  expect(LikePostResponseSchema.parse(await response.json())).toEqual({ liked: true, likeCount });
}

async function counters(id: string) {
  const [row] = await testApp.deps.db
    .select({ likes: posts.likeCount, ranked: posts.rankedLikeCount })
    .from(posts)
    .where(eq(posts.id, id));
  return row;
}

async function likeRows(userId: string, postId?: string) {
  return testApp.deps.db
    .select()
    .from(likes)
    .where(
      postId === undefined
        ? eq(likes.userId, userId)
        : and(eq(likes.userId, userId), eq(likes.postId, postId)),
    );
}

describe('POST /v1/posts/:id/like', () => {
  it('ok', async () => {
    const post = await insertPost(testApp.deps.db);
    const { userId, auth } = await member();
    await expectLiked(await like(post.id, { auth }), 1);
    const [row] = await likeRows(userId, post.id);
    expect(row?.createdAt.toISOString()).toBe(now().toISOString());
  });

  it('rejects invalid input', async () => {
    const { auth } = await member();
    const text = await expectEnvelope(await like('not-a-uuid', { auth }), 'invalid_request');
    expect(JSON.parse(text)).toMatchObject({ error: { fields: { id: expect.any(String) } } });
  });

  it('envelope on every error', async () => {
    await expectEnvelope(await like(UNKNOWN_ID), 'unauthenticated');
    const { auth } = await member();
    await expectEnvelope(await like('not-a-uuid', { auth }), 'invalid_request');
    await expectEnvelope(await like(UNKNOWN_ID, { auth }), 'not_found');
  });

  it('requires a session', async () => {
    const post = await insertPost(testApp.deps.db);
    await expectEnvelope(await like(post.id), 'unauthenticated');
    const row = await insertUser(testApp.deps.db);
    const expired = await signIn(testApp.deps.db, row, 'bearer', {
      authenticatedAt: new Date(now().getTime() - 100 * DAY_MS),
      expiresAt: new Date(now().getTime() - MINUTE_MS),
    });
    await expectEnvelope(await like(post.id, { auth: expired }), 'unauthenticated');
    expect(await counters(post.id)).toEqual({ likes: 0, ranked: 0 });
  });

  it('needs finished onboarding', async () => {
    const post = await insertPost(testApp.deps.db);
    const { userId, auth } = await member(30 * DAY_MS, {
      onboardingStep: 'issues',
      onboardedAt: null,
    });
    await expectEnvelope(await like(post.id, { auth }), 'onboarding_incomplete');
    expect(await likeRows(userId)).toHaveLength(0);
  });

  it('checks origin on cookie writes', async () => {
    const post = await insertPost(testApp.deps.db);
    const { userId, auth } = await member(30 * DAY_MS, {}, 'cookie');
    await expectEnvelope(await like(post.id, { auth, origin: null }), 'origin_rejected');
    await expectEnvelope(
      await like(post.id, { auth, origin: 'https://evil.example.test' }),
      'origin_rejected',
    );
    await expectEnvelope(await like(post.id, { auth, client: 'ios/1.4.0' }), 'origin_rejected');
    expect(await likeRows(userId)).toHaveLength(0);
    await expectLiked(await like(post.id, { auth }), 1);
    const bearer = await member();
    await expectLiked(await like(post.id, { auth: bearer.auth, origin: null }), 2);
  });

  it('suspended accounts cannot write', async () => {
    const post = await insertPost(testApp.deps.db);
    const { userId, auth } = await member(30 * DAY_MS, {
      status: 'suspended',
      suspendedAt: now(),
      suspendedReason: 'other',
    });
    await expectEnvelope(await like(post.id, { auth }), 'account_suspended');
    expect(await likeRows(userId)).toHaveLength(0);
    expect((await testApp.request.get(`/v1/posts/${post.id}`, { auth })).status).toBe(200);
  });

  it('rate-limited', async () => {
    const post = await insertPost(testApp.deps.db);
    const { userId, auth } = await member();
    const windowStart = new Date(Math.floor(now().getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${userId}:like:1m`,
      windowStart,
      count: LIKES_PER_MINUTE,
    });
    const response = await like(post.id, { auth });
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + MINUTE_MS - now().getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
    expect(await likeRows(userId)).toHaveLength(0);
  });

  it('repeat is safe', async () => {
    const post = await insertPost(testApp.deps.db);
    const { userId, auth } = await member();
    for (let call = 0; call < 3; call += 1) {
      await expectLiked(await like(post.id, { auth }), 1);
    }
    expect(await likeRows(userId)).toHaveLength(1);
    expect(await counters(post.id)).toEqual({ likes: 1, ranked: 1 });
  });

  it('hides what the viewer may not see', async () => {
    const { userId, auth } = await member();
    const held = await insertPost(testApp.deps.db, { status: 'held' });
    const blocker = await insertUser(testApp.deps.db);
    await insertBlock(testApp.deps.db, { blockerId: blocker.id, blockedId: userId });
    const blocked = await insertPost(testApp.deps.db, { authorId: blocker.id });
    const unknown = await expectEnvelope(await like(UNKNOWN_ID, { auth }), 'not_found');
    expect(await expectEnvelope(await like(held.id, { auth }), 'not_found')).toBe(unknown);
    expect(await expectEnvelope(await like(blocked.id, { auth }), 'not_found')).toBe(unknown);
    expect(await likeRows(userId)).toHaveLength(0);
  });

  it('repeat like leaves the count unchanged', async () => {
    const post = await insertPost(testApp.deps.db);
    const { userId, auth } = await member();
    await expectLiked(await like(post.id, { auth }), 1);
    await expectLiked(await like(post.id, { auth }), 1);
    expect(await likeRows(userId)).toHaveLength(1);
    expect((await counters(post.id))?.likes).toBe(1);
    const jobs = await queuedJobs(testApp.deps.db, 'notify.event');
    expect(jobs.map((job) => job.data)).toEqual([
      { event: 'like', postId: post.id, actorId: userId },
    ]);
  });

  it("liking a repost moves the original's counter and liked on both", async () => {
    const original = await insertPost(testApp.deps.db);
    const repost = await insertRepost(testApp.deps.db, { original });
    const { userId, auth } = await member();
    await expectLiked(await like(repost.id, { auth }), 1);
    expect(await counters(original.id)).toEqual({ likes: 1, ranked: 1 });
    expect(await counters(repost.id)).toEqual({ likes: 0, ranked: 0 });
    expect(await likeRows(userId, original.id)).toHaveLength(1);
    for (const id of [original.id, repost.id]) {
      const response = await testApp.request.get(`/v1/posts/${id}`, { auth });
      const view = PostViewSchema.parse(await response.json());
      expect(view.viewer.liked).toBe(true);
      expect(view.counts.likes).toBe(1);
    }
    // The original's author is told, not the reposter.
    expect((await queuedJobs(testApp.deps.db, 'notify.event')).map((job) => job.data)).toEqual([
      { event: 'like', postId: original.id, actorId: userId },
    ]);
    // Liking the original next is a repeat.
    await expectLiked(await like(original.id, { auth }), 1);
  });

  it("a 3-day-old account's like raises like_count but not ranked_like_count", async () => {
    const post = await insertPost(testApp.deps.db);
    const { auth } = await member(3 * DAY_MS);
    await expectLiked(await like(post.id, { auth }), 1);
    expect(await counters(post.id)).toEqual({ likes: 1, ranked: 0 });
    const established = await member(7 * DAY_MS);
    await expectLiked(await like(post.id, { auth: established.auth }), 2);
    expect(await counters(post.id)).toEqual({ likes: 2, ranked: 1 });
  });

  it('the 1,001st like in 24 hours is 429', async () => {
    const post = await insertPost(testApp.deps.db);
    const { userId, auth } = await member();
    const author = await insertUser(testApp.deps.db);
    const oldest = new Date(now().getTime() - 23 * HOUR_MS);
    await testApp.deps.db.execute(
      sql`with p as (
            insert into posts (id, author_id, kind, status, created_at)
            select gen_random_uuid(), ${author.id}, 'post', 'live', ${oldest.toISOString()}::timestamptz
            from generate_series(1, ${LIMITS.likesPerDay})
            returning id
          )
          insert into likes (user_id, post_id, created_at)
          select ${userId}, id, ${oldest.toISOString()}::timestamptz from p`,
    );
    const response = await like(post.id, { auth });
    await expectEnvelope(response, 'daily_limit_reached');
    expect(response.headers.get('retry-after')).toBe(String(HOUR_MS / SECOND_MS));
    expect(await likeRows(userId, post.id)).toHaveLength(0);
    expect(await counters(post.id)).toEqual({ likes: 0, ranked: 0 });
  });

  it('a blocked pair is 404', async () => {
    const { userId, auth } = await member();
    const blocker = await insertUser(testApp.deps.db);
    await insertBlock(testApp.deps.db, { blockerId: blocker.id, blockedId: userId });
    const blocked = await insertUser(testApp.deps.db);
    await insertBlock(testApp.deps.db, { blockerId: userId, blockedId: blocked.id });
    for (const author of [blocker, blocked]) {
      const post = await insertPost(testApp.deps.db, { authorId: author.id });
      await expectEnvelope(await like(post.id, { auth }), 'not_found');
      expect(await counters(post.id)).toEqual({ likes: 0, ranked: 0 });
    }
    // A repost of a blocked author's post is hidden too.
    const hidden = await insertPost(testApp.deps.db, { authorId: blocker.id });
    const repost = await insertRepost(testApp.deps.db, { original: hidden });
    await expectEnvelope(await like(repost.id, { auth }), 'not_found');
  });

  it("liking one's own post sends no notification", async () => {
    const { userId, auth } = await member();
    const post = await insertPost(testApp.deps.db, { authorId: userId });
    await expectLiked(await like(post.id, { auth }), 1);
    expect(await queuedJobs(testApp.deps.db, 'notify.event')).toHaveLength(0);
  });

  it('a held post is 404', async () => {
    const { userId, auth } = await member();
    const held = await insertPost(testApp.deps.db, { status: 'held' });
    await expectEnvelope(await like(held.id, { auth }), 'not_found');
    // The author cannot like their own held post either: it is not visible yet.
    const own = await insertPost(testApp.deps.db, { authorId: userId, status: 'held' });
    await expectEnvelope(await like(own.id, { auth }), 'not_found');
  });
});
