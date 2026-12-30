import { comments, likes, postMedia, postTags, posts, reports } from '@citizenrun/db';
import {
  insertComment,
  insertLike,
  insertPost,
  insertPostMedia,
  insertPostTag,
  insertRateCounter,
  insertReport,
  insertRepost,
  insertUpload,
  insertUser,
  itWithFeedOpen,
} from '@citizenrun/db/testing';
import { ERROR_CODES, ErrorEnvelopeSchema, JOB_PAYLOADS } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { queuedJobs } from '../../testing/jobs.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-POST-03: TEST-api-POST for DELETE /v1/posts/:id.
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

async function member(
  overrides: Parameters<typeof insertUser>[1] = {},
  kind: 'bearer' | 'cookie' = 'bearer',
): Promise<{ userId: string; auth: TestAuth }> {
  const row = await insertUser(testApp.deps.db, overrides);
  return { userId: row.id, auth: await signIn(testApp.deps.db, row, kind) };
}

function remove(id: string, options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.delete(`/v1/posts/${id}`, options);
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

async function exists(id: string): Promise<boolean> {
  const rows = await testApp.deps.db.select({ id: posts.id }).from(posts).where(eq(posts.id, id));
  return rows.length === 1;
}

async function counters(id: string) {
  const [row] = await testApp.deps.db
    .select({ reposts: posts.repostCount, ranked: posts.rankedRepostCount })
    .from(posts)
    .where(eq(posts.id, id));
  return row;
}

describe('DELETE /v1/posts/:id', () => {
  it('ok', async () => {
    const { userId, auth } = await member();
    const post = await insertPost(testApp.deps.db, { authorId: userId });
    const response = await remove(post.id, { auth });
    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
    expect(await exists(post.id)).toBe(false);
  });

  it('rejects invalid input', async () => {
    const { auth } = await member();
    const text = await expectEnvelope(await remove('not-a-uuid', { auth }), 'invalid_request');
    expect(JSON.parse(text)).toMatchObject({ error: { fields: { id: expect.any(String) } } });
  });

  itWithFeedOpen('envelope on every error', async () => {
    await expectEnvelope(await remove(UNKNOWN_ID), 'unauthenticated');
    const { auth } = await member();
    await expectEnvelope(await remove('not-a-uuid', { auth }), 'invalid_request');
    await expectEnvelope(await remove(UNKNOWN_ID, { auth }), 'not_found');
    const other = await insertPost(testApp.deps.db);
    await expectEnvelope(await remove(other.id, { auth }), 'forbidden');
  });

  it('requires a session', async () => {
    const { userId } = await member();
    const post = await insertPost(testApp.deps.db, { authorId: userId });
    await expectEnvelope(await remove(post.id), 'unauthenticated');
    const row = await insertUser(testApp.deps.db);
    const now = testApp.deps.clock.now();
    const expired = await signIn(testApp.deps.db, row, 'bearer', {
      authenticatedAt: new Date(now.getTime() - 100 * DAY_MS),
      expiresAt: new Date(now.getTime() - MINUTE_MS),
    });
    await expectEnvelope(await remove(post.id, { auth: expired }), 'unauthenticated');
    expect(await exists(post.id)).toBe(true);
  });

  it('checks origin on cookie writes', async () => {
    const { userId, auth } = await member({}, 'cookie');
    const post = await insertPost(testApp.deps.db, { authorId: userId });
    await expectEnvelope(await remove(post.id, { auth, origin: null }), 'origin_rejected');
    await expectEnvelope(
      await remove(post.id, { auth, origin: 'https://evil.example.test' }),
      'origin_rejected',
    );
    await expectEnvelope(await remove(post.id, { auth, client: 'ios/1.4.0' }), 'origin_rejected');
    expect(await exists(post.id)).toBe(true);
    expect((await remove(post.id, { auth })).status).toBe(204);
    const bearer = await member();
    const second = await insertPost(testApp.deps.db, { authorId: bearer.userId });
    expect((await remove(second.id, { auth: bearer.auth, origin: null })).status).toBe(204);
  });

  it('suspended accounts cannot write', async () => {
    const { userId, auth } = await member({
      status: 'suspended',
      suspendedAt: testApp.deps.clock.now(),
      suspendedReason: 'other',
    });
    const post = await insertPost(testApp.deps.db, { authorId: userId });
    await expectEnvelope(await remove(post.id, { auth }), 'account_suspended');
    expect(await exists(post.id)).toBe(true);
  });

  it('rate-limited', async () => {
    const { userId, auth } = await member();
    const post = await insertPost(testApp.deps.db, { authorId: userId });
    const now = testApp.deps.clock.now();
    const windowStart = new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${userId}:post_del:1m`,
      windowStart,
      count: DELETES_PER_MINUTE,
    });
    const response = await remove(post.id, { auth });
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + MINUTE_MS - now.getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
    expect(await exists(post.id)).toBe(true);
  });

  itWithFeedOpen('hides what the viewer may not see', async () => {
    const { auth } = await member();
    const held = await insertPost(testApp.deps.db, { status: 'held' });
    const unknown = await expectEnvelope(await remove(UNKNOWN_ID, { auth }), 'not_found');
    expect(await expectEnvelope(await remove(held.id, { auth }), 'not_found')).toBe(unknown);
    expect(await exists(held.id)).toBe(true);
  });

  it('the author deletes a live post and its media, likes, comments and tags go', async () => {
    const db = testApp.deps.db;
    const { userId, auth } = await member();
    const post = await insertPost(db, { authorId: userId });
    await insertPostMedia(db, { postId: post.id });
    await insertPostTag(db, { postId: post.id });
    await insertLike(db, { postId: post.id });
    await insertComment(db, { postId: post.id });
    const repost = await insertRepost(db, { original: post });
    expect((await remove(post.id, { auth })).status).toBe(204);
    expect(await exists(post.id)).toBe(false);
    expect(await exists(repost.id)).toBe(false);
    expect(await db.select().from(postMedia).where(eq(postMedia.postId, post.id))).toHaveLength(0);
    expect(await db.select().from(postTags).where(eq(postTags.postId, post.id))).toHaveLength(0);
    expect(await db.select().from(likes).where(eq(likes.postId, post.id))).toHaveLength(0);
    expect(await db.select().from(comments).where(eq(comments.postId, post.id))).toHaveLength(0);
  });

  it("deleting one's live repost lowers the original's repost and ranked repost counts", async () => {
    const db = testApp.deps.db;
    const { userId, auth } = await member();
    const original = await insertPost(db);
    const repost = await insertRepost(db, { original, authorId: userId });
    // A second, new account's repost counts in the plain counter only.
    const fresh = await insertUser(db, { newAccount: true });
    await insertRepost(db, { original, authorId: fresh.id });
    expect(await counters(original.id)).toEqual({ reposts: 2, ranked: 1 });
    expect((await remove(repost.id, { auth })).status).toBe(204);
    expect(await counters(original.id)).toEqual({ reposts: 1, ranked: 0 });
  });

  it("deleting one's held repost moves no counter", async () => {
    const db = testApp.deps.db;
    const { userId, auth } = await member();
    const original = await insertPost(db);
    const repost = await insertRepost(db, { original, authorId: userId, status: 'held' });
    expect((await remove(repost.id, { auth })).status).toBe(204);
    expect(await counters(original.id)).toEqual({ reposts: 0, ranked: 0 });
  });

  itWithFeedOpen("another user's visible post is 403", async () => {
    const { auth } = await member();
    const post = await insertPost(testApp.deps.db);
    await expectEnvelope(await remove(post.id, { auth }), 'forbidden');
    expect(await exists(post.id)).toBe(true);
  });

  itWithFeedOpen('a stranger to a held post gets 404', async () => {
    const { auth } = await member();
    const post = await insertPost(testApp.deps.db, { status: 'held' });
    await expectEnvelope(await remove(post.id, { auth }), 'not_found');
    expect(await exists(post.id)).toBe(true);
  });

  it('the cleanup job holds ids only', async () => {
    const db = testApp.deps.db;
    const { userId, auth } = await member();
    const post = await insertPost(db, { authorId: userId });
    const now = testApp.deps.clock.now();
    const first = await insertUpload(db, { userId, purpose: 'post', consumedAt: now });
    const second = await insertUpload(db, { userId, purpose: 'post', consumedAt: now });
    await insertPostMedia(db, { postId: post.id, uploadId: first.id, position: 0 });
    await insertPostMedia(db, { postId: post.id, uploadId: second.id, position: 1 });
    expect((await remove(post.id, { auth })).status).toBe(204);
    const jobs = await queuedJobs(db, 'uploads.cleanup');
    expect(jobs).toHaveLength(1);
    const data = JOB_PAYLOADS['uploads.cleanup'].parse(jobs[0]?.data);
    expect(data).toEqual({
      scope: 'post',
      postId: post.id,
      uploadIds: expect.arrayContaining([first.id, second.id]),
    });
    expect(Object.keys(jobs[0]?.data ?? {}).sort()).toEqual(['postId', 'scope', 'uploadIds']);
    expect(JSON.stringify(jobs[0]?.data)).not.toContain('posts/');
  });

  it('a post with no media enqueues no cleanup', async () => {
    const { userId, auth } = await member();
    const post = await insertPost(testApp.deps.db, { authorId: userId });
    expect((await remove(post.id, { auth })).status).toBe(204);
    expect(await queuedJobs(testApp.deps.db, 'uploads.cleanup')).toHaveLength(0);
  });

  it('a repeat after success is 404', async () => {
    const { userId, auth } = await member();
    const post = await insertPost(testApp.deps.db, { authorId: userId });
    expect((await remove(post.id, { auth })).status).toBe(204);
    await expectEnvelope(await remove(post.id, { auth }), 'not_found');
  });

  it('reports about the post stay', async () => {
    const { userId, auth } = await member();
    const post = await insertPost(testApp.deps.db, { authorId: userId });
    const report = await insertReport(testApp.deps.db, { targetType: 'post', targetId: post.id });
    expect((await remove(post.id, { auth })).status).toBe(204);
    const rows = await testApp.deps.db.select().from(reports).where(eq(reports.id, report.id));
    expect(rows).toHaveLength(1);
  });

  it('the author deletes their own held and failed posts', async () => {
    const { userId, auth } = await member();
    for (const status of ['held', 'failed', 'processing'] as const) {
      const post = await insertPost(testApp.deps.db, { authorId: userId, status });
      expect((await remove(post.id, { auth })).status).toBe(204);
      expect(await exists(post.id)).toBe(false);
    }
  });
});
