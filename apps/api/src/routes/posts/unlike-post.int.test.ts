import { likes, posts } from '@citizenrun/db';
import {
  insertBlock,
  insertLike,
  insertPost,
  insertRateCounter,
  insertRepost,
  insertUser,
  itWithFeedOpen,
} from '@citizenrun/db/testing';
import { ERROR_CODES, ErrorEnvelopeSchema, UnlikePostResponseSchema } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-POST-05: TEST-api-POST and INV-30 for DELETE /v1/posts/:id/like.
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const DAY_MS = 24 * 60 * MINUTE_MS;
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

function unlike(id: string, options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.delete(`/v1/posts/${id}/like`, options);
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

async function expectUnliked(response: TestResponse, likeCount: number): Promise<void> {
  expect(response.status).toBe(200);
  expect(UnlikePostResponseSchema.parse(await response.json())).toEqual({
    liked: false,
    likeCount,
  });
}

async function counters(id: string) {
  const [row] = await testApp.deps.db
    .select({ likes: posts.likeCount, ranked: posts.rankedLikeCount })
    .from(posts)
    .where(eq(posts.id, id));
  return row;
}

async function likeRows(postId: string) {
  return testApp.deps.db.select().from(likes).where(eq(likes.postId, postId));
}

describe('DELETE /v1/posts/:id/like', () => {
  it('ok', async () => {
    const { userId, auth } = await member();
    const post = await insertPost(testApp.deps.db);
    await insertLike(testApp.deps.db, { userId, postId: post.id });
    await expectUnliked(await unlike(post.id, { auth }), 0);
    expect(await likeRows(post.id)).toHaveLength(0);
  });

  it('rejects invalid input', async () => {
    const { auth } = await member();
    const text = await expectEnvelope(await unlike('not-a-uuid', { auth }), 'invalid_request');
    expect(JSON.parse(text)).toMatchObject({ error: { fields: { id: expect.any(String) } } });
  });

  it('envelope on every error', async () => {
    await expectEnvelope(await unlike(UNKNOWN_ID), 'unauthenticated');
    const { auth } = await member();
    await expectEnvelope(await unlike('not-a-uuid', { auth }), 'invalid_request');
    await expectEnvelope(await unlike(UNKNOWN_ID, { auth }), 'not_found');
  });

  it('requires a session', async () => {
    const post = await insertPost(testApp.deps.db);
    const { userId } = await member();
    await insertLike(testApp.deps.db, { userId, postId: post.id });
    await expectEnvelope(await unlike(post.id), 'unauthenticated');
    const row = await insertUser(testApp.deps.db);
    const expired = await signIn(testApp.deps.db, row, 'bearer', {
      authenticatedAt: new Date(now().getTime() - 100 * DAY_MS),
      expiresAt: new Date(now().getTime() - MINUTE_MS),
    });
    await expectEnvelope(await unlike(post.id, { auth: expired }), 'unauthenticated');
    expect(await likeRows(post.id)).toHaveLength(1);
  });

  itWithFeedOpen('checks origin on cookie writes', async () => {
    const post = await insertPost(testApp.deps.db);
    const { userId, auth } = await member(30 * DAY_MS, {}, 'cookie');
    await insertLike(testApp.deps.db, { userId, postId: post.id });
    await expectEnvelope(await unlike(post.id, { auth, origin: null }), 'origin_rejected');
    await expectEnvelope(
      await unlike(post.id, { auth, origin: 'https://evil.example.test' }),
      'origin_rejected',
    );
    await expectEnvelope(await unlike(post.id, { auth, client: 'ios/1.4.0' }), 'origin_rejected');
    expect(await likeRows(post.id)).toHaveLength(1);
    await expectUnliked(await unlike(post.id, { auth }), 0);
    const bearer = await member();
    await expectUnliked(await unlike(post.id, { auth: bearer.auth, origin: null }), 0);
  });

  it('suspended accounts cannot write', async () => {
    const post = await insertPost(testApp.deps.db);
    const { userId, auth } = await member(30 * DAY_MS, {
      status: 'suspended',
      suspendedAt: now(),
      suspendedReason: 'other',
    });
    await insertLike(testApp.deps.db, { userId, postId: post.id });
    await expectEnvelope(await unlike(post.id, { auth }), 'account_suspended');
    expect(await likeRows(post.id)).toHaveLength(1);
  });

  it('rate-limited', async () => {
    const post = await insertPost(testApp.deps.db);
    const { userId, auth } = await member();
    await insertLike(testApp.deps.db, { userId, postId: post.id });
    const windowStart = new Date(Math.floor(now().getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${userId}:like:1m`,
      windowStart,
      count: LIKES_PER_MINUTE,
    });
    const response = await unlike(post.id, { auth });
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + MINUTE_MS - now().getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
    expect(await likeRows(post.id)).toHaveLength(1);
  });

  itWithFeedOpen('repeat is safe', async () => {
    const post = await insertPost(testApp.deps.db);
    const { userId, auth } = await member();
    await insertLike(testApp.deps.db, { userId, postId: post.id });
    await insertLike(testApp.deps.db, { postId: post.id });
    for (let call = 0; call < 3; call += 1) {
      await expectUnliked(await unlike(post.id, { auth }), 1);
    }
    expect(await counters(post.id)).toEqual({ likes: 1, ranked: 1 });
  });

  itWithFeedOpen('hides what the viewer may not see', async () => {
    const { userId, auth } = await member();
    const held = await insertPost(testApp.deps.db, { status: 'held' });
    const blocker = await insertUser(testApp.deps.db);
    await insertBlock(testApp.deps.db, { blockerId: blocker.id, blockedId: userId });
    const blocked = await insertPost(testApp.deps.db, { authorId: blocker.id });
    const unknown = await expectEnvelope(await unlike(UNKNOWN_ID, { auth }), 'not_found');
    expect(await expectEnvelope(await unlike(held.id, { auth }), 'not_found')).toBe(unknown);
    expect(await expectEnvelope(await unlike(blocked.id, { auth }), 'not_found')).toBe(unknown);
  });

  itWithFeedOpen('unlike after like returns 0 and both counters back', async () => {
    const post = await insertPost(testApp.deps.db);
    const { auth } = await member();
    expect((await like(post.id, { auth })).status).toBe(200);
    expect(await counters(post.id)).toEqual({ likes: 1, ranked: 1 });
    await expectUnliked(await unlike(post.id, { auth }), 0);
    expect(await counters(post.id)).toEqual({ likes: 0, ranked: 0 });
    expect(await likeRows(post.id)).toHaveLength(0);
  });

  itWithFeedOpen('a repeat is 200 with the same count', async () => {
    const post = await insertPost(testApp.deps.db);
    await insertLike(testApp.deps.db, { postId: post.id });
    const { auth } = await member();
    await expectUnliked(await unlike(post.id, { auth }), 1);
    await expectUnliked(await unlike(post.id, { auth }), 1);
    expect(await counters(post.id)).toEqual({ likes: 1, ranked: 1 });
  });

  itWithFeedOpen(
    "an unlike of a like made in the account's first week leaves ranked_like_count unchanged",
    async () => {
      const post = await insertPost(testApp.deps.db);
      // An established like keeps the ranked counter above zero, so a wrong take-away would show.
      await insertLike(testApp.deps.db, { postId: post.id });
      const { userId, auth } = await member(3 * DAY_MS);
      expect((await like(post.id, { auth })).status).toBe(200);
      expect(await counters(post.id)).toEqual({ likes: 2, ranked: 1 });
      // Six days later the account is nine days old.
      testApp.deps.clock.advance(6 * DAY_MS);
      const [row] = await testApp.deps.db.select().from(likes).where(eq(likes.userId, userId));
      const later = await signIn(testApp.deps.db, { id: userId }, 'bearer');
      expect(row).toBeDefined();
      await expectUnliked(await unlike(post.id, { auth: later }), 1);
      expect(await counters(post.id)).toEqual({ likes: 1, ranked: 1 });
    },
  );

  it('unliking a repost removes the like of the original', async () => {
    const original = await insertPost(testApp.deps.db);
    const repost = await insertRepost(testApp.deps.db, { original });
    const { userId, auth } = await member();
    await insertLike(testApp.deps.db, { userId, postId: original.id });
    await expectUnliked(await unlike(repost.id, { auth }), 0);
    expect(await counters(original.id)).toEqual({ likes: 0, ranked: 0 });
  });

  it('the author may unlike on their own held post', async () => {
    const { userId, auth } = await member();
    const post = await insertPost(testApp.deps.db, { authorId: userId, status: 'held' });
    await insertLike(testApp.deps.db, { userId, postId: post.id });
    await expectUnliked(await unlike(post.id, { auth }), 0);
    expect(await counters(post.id)).toEqual({ likes: 0, ranked: 0 });
  });
});
