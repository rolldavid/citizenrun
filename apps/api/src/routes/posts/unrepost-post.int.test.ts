import { posts } from '@citizenrun/db';
import {
  insertPost,
  insertRateCounter,
  insertRepost,
  insertUser,
  itWithFeedOpen,
} from '@citizenrun/db/testing';
import {
  ERROR_CODES,
  ErrorEnvelopeSchema,
  PostViewSchema,
  UnrepostPostResponseSchema,
} from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { signIn } from '../../testing/auth.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-POST-08: TEST-api-POST and INV-30 for DELETE /v1/posts/:id/repost.
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const DAY_MS = 24 * 60 * MINUTE_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UNKNOWN_ID = '00000000-0000-7000-8000-00000000ffff';
// post.delete: 30 a minute per user.
const DELETES_PER_MINUTE = 30;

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

function repost(id: string, auth: TestAuth): Promise<TestResponse> {
  return testApp.request.post(`/v1/posts/${id}/repost`, { body: {}, auth });
}

function unrepost(id: string, options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.delete(`/v1/posts/${id}/repost`, options);
}

async function expectEnvelope(response: TestResponse, code: ErrorCode): Promise<void> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  const body: unknown = await response.json();
  expect(ErrorEnvelopeSchema.safeParse(body).success).toBe(true);
  expect(body).toMatchObject({ error: { code, message: ERROR_CODES[code].message } });
}

async function expectUndone(response: TestResponse, repostCount: number): Promise<void> {
  expect(response.status).toBe(200);
  expect(UnrepostPostResponseSchema.parse(await response.json())).toEqual({
    reposted: false,
    repostCount,
  });
}

async function counters(id: string): Promise<{ plain: number; ranked: number }> {
  const [row] = await testApp.deps.db
    .select({ plain: posts.repostCount, ranked: posts.rankedRepostCount })
    .from(posts)
    .where(eq(posts.id, id));
  if (row === undefined) {
    throw new Error('The post is gone.');
  }
  return row;
}

async function repostsBy(userId: string) {
  return testApp.deps.db.select().from(posts).where(eq(posts.authorId, userId));
}

/** A live original and the viewer's live repost of it, made through E-POST-07. */
async function reposted(ageMs: number = 30 * DAY_MS) {
  const original = await insertPost(testApp.deps.db);
  const viewer = await member(ageMs);
  const response = await repost(original.id, viewer.auth);
  expect(response.status).toBe(201);
  const view = PostViewSchema.parse(await response.json());
  return { original, viewer, repostId: view.id };
}

describe('DELETE /v1/posts/:id/repost', () => {
  itWithFeedOpen('ok', async () => {
    const { original, viewer } = await reposted();
    await expectUndone(await unrepost(original.id, { auth: viewer.auth }), 0);
    expect(await repostsBy(viewer.userId)).toHaveLength(0);
  });

  it('rejects invalid input', async () => {
    const { auth } = await member();
    const response = await unrepost('not-a-uuid', { auth });
    await expectEnvelope(response, 'invalid_request');
  });

  it('envelope on every error', async () => {
    await expectEnvelope(await unrepost(UNKNOWN_ID), 'unauthenticated');
    const { auth } = await member();
    await expectEnvelope(await unrepost('x', { auth }), 'invalid_request');
    await expectEnvelope(await unrepost(UNKNOWN_ID, { auth }), 'not_found');
  });

  itWithFeedOpen('requires a session', async () => {
    const { original, viewer } = await reposted();
    await expectEnvelope(await unrepost(original.id), 'unauthenticated');
    const row = await insertUser(testApp.deps.db);
    const expired = await signIn(testApp.deps.db, row, 'bearer', {
      authenticatedAt: new Date(now().getTime() - 100 * DAY_MS),
      expiresAt: new Date(now().getTime() - MINUTE_MS),
    });
    await expectEnvelope(await unrepost(original.id, { auth: expired }), 'unauthenticated');
    expect(await repostsBy(viewer.userId)).toHaveLength(1);
  });

  it('checks origin on cookie writes', async () => {
    const original = await insertPost(testApp.deps.db);
    const { userId, auth } = await member(30 * DAY_MS, {}, 'cookie');
    await insertRepost(testApp.deps.db, { original, authorId: userId });
    await expectEnvelope(await unrepost(original.id, { auth, origin: null }), 'origin_rejected');
    await expectEnvelope(
      await unrepost(original.id, { auth, origin: 'https://evil.example.test' }),
      'origin_rejected',
    );
    expect(await repostsBy(userId)).toHaveLength(1);
    await expectUndone(await unrepost(original.id, { auth }), 0);
  });

  it('suspended accounts cannot write', async () => {
    const original = await insertPost(testApp.deps.db);
    const { userId, auth } = await member(30 * DAY_MS, {
      status: 'suspended',
      suspendedAt: now(),
      suspendedReason: 'other',
    });
    await insertRepost(testApp.deps.db, { original, authorId: userId });
    await expectEnvelope(await unrepost(original.id, { auth }), 'account_suspended');
    expect(await repostsBy(userId)).toHaveLength(1);
  });

  itWithFeedOpen('rate-limited', async () => {
    const { original, viewer } = await reposted();
    const windowStart = new Date(Math.floor(now().getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${viewer.userId}:post_del:1m`,
      windowStart,
      count: DELETES_PER_MINUTE,
    });
    await expectEnvelope(await unrepost(original.id, { auth: viewer.auth }), 'rate_limited');
    expect(await repostsBy(viewer.userId)).toHaveLength(1);
  });

  itWithFeedOpen('repeat is safe', async () => {
    const { original, viewer } = await reposted();
    for (let call = 0; call < 3; call += 1) {
      await expectUndone(await unrepost(original.id, { auth: viewer.auth }), 0);
    }
    expect(await counters(original.id)).toEqual({ plain: 0, ranked: 0 });
  });

  itWithFeedOpen("undo removes the viewer's repost and lowers both counters", async () => {
    const { original, viewer } = await reposted();
    const other = await insertRepost(testApp.deps.db, { original });
    expect(await counters(original.id)).toEqual({ plain: 2, ranked: 2 });
    await expectUndone(await unrepost(original.id, { auth: viewer.auth }), 1);
    expect(await counters(original.id)).toEqual({ plain: 1, ranked: 1 });
    expect(await repostsBy(viewer.userId)).toHaveLength(0);
    expect(await repostsBy(other.authorId)).toHaveLength(1);
  });

  itWithFeedOpen('undo by the id of the repost works the same', async () => {
    const { original, viewer, repostId } = await reposted(3 * DAY_MS);
    expect(await counters(original.id)).toEqual({ plain: 1, ranked: 0 });
    await expectUndone(await unrepost(repostId, { auth: viewer.auth }), 0);
    expect(await counters(original.id)).toEqual({ plain: 0, ranked: 0 });
    expect(await repostsBy(viewer.userId)).toHaveLength(0);
    // Another user's repost id leads to the same original.
    const again = await repost(original.id, viewer.auth);
    expect(again.status).toBe(201);
    const third = await insertRepost(testApp.deps.db, { original });
    await expectUndone(await unrepost(third.id, { auth: viewer.auth }), 1);
    expect(await repostsBy(viewer.userId)).toHaveLength(0);
  });

  itWithFeedOpen('a repeat returns 200 with the current count', async () => {
    const { original, viewer } = await reposted();
    await insertRepost(testApp.deps.db, { original });
    await expectUndone(await unrepost(original.id, { auth: viewer.auth }), 1);
    await expectUndone(await unrepost(original.id, { auth: viewer.auth }), 1);
    expect(await counters(original.id)).toEqual({ plain: 1, ranked: 1 });
  });

  itWithFeedOpen("another user's repost is untouched", async () => {
    const original = await insertPost(testApp.deps.db);
    const theirs = await insertRepost(testApp.deps.db, { original });
    const { userId, auth } = await member();
    await expectUndone(await unrepost(original.id, { auth }), 1);
    await expectUndone(await unrepost(theirs.id, { auth }), 1);
    expect(await repostsBy(theirs.authorId)).toHaveLength(1);
    expect(await repostsBy(userId)).toHaveLength(0);
    expect(await counters(original.id)).toEqual({ plain: 1, ranked: 1 });
  });

  itWithFeedOpen('undoing a processing repost moves no counter', async () => {
    const original = await insertPost(testApp.deps.db);
    await insertRepost(testApp.deps.db, { original });
    const { userId, auth } = await member(2 * DAY_MS);
    const response = await testApp.request.post(`/v1/posts/${original.id}/repost`, {
      auth,
      body: { note: 'Worth a read.' },
    });
    expect(PostViewSchema.parse(await response.json()).status).toBe('processing');
    expect(await counters(original.id)).toEqual({ plain: 1, ranked: 1 });
    await expectUndone(await unrepost(original.id, { auth }), 1);
    expect(await counters(original.id)).toEqual({ plain: 1, ranked: 1 });
    expect(await repostsBy(userId)).toHaveLength(0);
  });

  it('an unknown id answers 404', async () => {
    const { auth } = await member();
    await expectEnvelope(await unrepost(UNKNOWN_ID, { auth }), 'not_found');
  });
});
