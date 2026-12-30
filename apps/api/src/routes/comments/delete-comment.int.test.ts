import { comments, posts } from '@citizenrun/db';
import {
  insertBlock,
  insertComment,
  insertPost,
  insertRateCounter,
  insertUser,
  itWithFeedOpen,
} from '@citizenrun/db/testing';
import { ERROR_CODES, ErrorEnvelopeSchema } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { eq, or } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-CMT-03: TEST-api-CMT for DELETE /v1/comments/:id.
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const DAY_MS = 24 * 60 * MINUTE_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UNKNOWN_ID = '00000000-0000-7000-8000-00000000ffff';
// comment.delete: 30 a minute per user.
const DELETES_PER_MINUTE = 30;

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  const now = testApp.deps.clock.now();
  testApp.deps.clock.set(
    new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS + 5 * SECOND_MS),
  );
});

type Member = { id: string; auth: TestAuth };

async function member(
  ageMs: number = 30 * DAY_MS,
  overrides: Parameters<typeof insertUser>[1] = {},
  kind: 'bearer' | 'cookie' = 'bearer',
): Promise<Member> {
  const createdAt = new Date(testApp.deps.clock.now().getTime() - ageMs);
  const row = await insertUser(testApp.deps.db, {
    createdAt,
    onboardedAt: createdAt,
    ...overrides,
  });
  return { id: row.id, auth: await signIn(testApp.deps.db, row, kind) };
}

function remove(commentId: string, options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.delete(`/v1/comments/${commentId}`, options);
}

async function expectEnvelope(response: TestResponse, code: ErrorCode): Promise<void> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  const body: unknown = await response.json();
  expect(ErrorEnvelopeSchema.safeParse(body).success).toBe(true);
  expect(body).toMatchObject({ error: { code, message: ERROR_CODES[code].message } });
}

async function exists(commentId: string): Promise<boolean> {
  const rows = await testApp.deps.db
    .select({ id: comments.id })
    .from(comments)
    .where(eq(comments.id, commentId));
  return rows.length > 0;
}

async function counters(postId: string) {
  const [row] = await testApp.deps.db
    .select({ plain: posts.commentCount, ranked: posts.rankedCommentCount })
    .from(posts)
    .where(eq(posts.id, postId));
  return row;
}

describe('DELETE /v1/comments/:id', () => {
  it('ok', async () => {
    const viewer = await member();
    const comment = await insertComment(testApp.deps.db, { authorId: viewer.id });
    const response = await remove(comment.id, { auth: viewer.auth });
    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
    expect(await exists(comment.id)).toBe(false);
  });

  it('rejects invalid input', async () => {
    const viewer = await member();
    const response = await remove('not-a-uuid', { auth: viewer.auth });
    expect(response.status).toBe(400);
    const body: { error: { code: string; fields: Record<string, string> } } = await response.json();
    expect(body.error.code).toBe('invalid_request');
    expect(body.error.fields).toHaveProperty('id');
  });

  itWithFeedOpen('envelope on every error', async () => {
    const viewer = await member();
    const comment = await insertComment(testApp.deps.db);
    await expectEnvelope(await remove(comment.id), 'unauthenticated');
    await expectEnvelope(await remove('not-a-uuid', { auth: viewer.auth }), 'invalid_request');
    await expectEnvelope(await remove(UNKNOWN_ID, { auth: viewer.auth }), 'not_found');
    await expectEnvelope(await remove(comment.id, { auth: viewer.auth }), 'forbidden');
  });

  it('requires a session', async () => {
    const comment = await insertComment(testApp.deps.db);
    await expectEnvelope(await remove(comment.id), 'unauthenticated');
    const now = testApp.deps.clock.now();
    const row = await insertUser(testApp.deps.db);
    const expired = await signIn(testApp.deps.db, row, 'bearer', {
      authenticatedAt: new Date(now.getTime() - 100 * DAY_MS),
      expiresAt: new Date(now.getTime() - MINUTE_MS),
    });
    await expectEnvelope(await remove(comment.id, { auth: expired }), 'unauthenticated');
    expect(await exists(comment.id)).toBe(true);
  });

  it('checks origin on cookie writes', async () => {
    const viewer = await member(30 * DAY_MS, {}, 'cookie');
    const comment = await insertComment(testApp.deps.db, { authorId: viewer.id });
    await expectEnvelope(
      await remove(comment.id, { auth: viewer.auth, origin: null }),
      'origin_rejected',
    );
    await expectEnvelope(
      await remove(comment.id, { auth: viewer.auth, origin: 'https://evil.example.test' }),
      'origin_rejected',
    );
    await expectEnvelope(
      await remove(comment.id, { auth: viewer.auth, client: 'ios/1.4.0' }),
      'origin_rejected',
    );
    expect(await exists(comment.id)).toBe(true);
    expect((await remove(comment.id, { auth: viewer.auth })).status).toBe(204);
    const bearer = await member();
    const second = await insertComment(testApp.deps.db, { authorId: bearer.id });
    expect((await remove(second.id, { auth: bearer.auth, origin: null })).status).toBe(204);
  });

  itWithFeedOpen('suspended accounts cannot write', async () => {
    const viewer = await member(30 * DAY_MS, {
      status: 'suspended',
      suspendedAt: testApp.deps.clock.now(),
      suspendedReason: 'other',
    });
    const comment = await insertComment(testApp.deps.db, { authorId: viewer.id });
    await expectEnvelope(await remove(comment.id, { auth: viewer.auth }), 'account_suspended');
    expect(await exists(comment.id)).toBe(true);
    const read = await testApp.request.get(`/v1/comments/${comment.id}/replies`, {
      auth: viewer.auth,
    });
    expect(read.status).toBe(200);
  });

  itWithFeedOpen('hides what the viewer may not see', async () => {
    const viewer = await member();
    const blocker = await member();
    await insertBlock(testApp.deps.db, { blockerId: blocker.id, blockedId: viewer.id });
    const missing = await (await remove(UNKNOWN_ID, { auth: viewer.auth })).text();
    const hidden = [
      await insertComment(testApp.deps.db, { status: 'pending' }),
      await insertComment(testApp.deps.db, { status: 'held' }),
      await insertComment(testApp.deps.db, { status: 'removed' }),
      await insertComment(testApp.deps.db, { authorId: blocker.id }),
    ];
    for (const comment of hidden) {
      const response = await remove(comment.id, { auth: viewer.auth });
      expect(response.status).toBe(404);
      expect(await response.text()).toBe(missing);
      expect(await exists(comment.id)).toBe(true);
    }
  });

  it('rate-limited', async () => {
    const viewer = await member();
    const comment = await insertComment(testApp.deps.db, { authorId: viewer.id });
    const now = testApp.deps.clock.now();
    const windowStart = new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${viewer.id}:comment_del:1m`,
      windowStart,
      count: DELETES_PER_MINUTE,
    });
    const response = await remove(comment.id, { auth: viewer.auth });
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + MINUTE_MS - now.getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
    expect(await exists(comment.id)).toBe(true);
  });

  it('the author deletes their comment', async () => {
    const viewer = await member();
    const post = await insertPost(testApp.deps.db);
    const comment = await insertComment(testApp.deps.db, { postId: post.id, authorId: viewer.id });
    const pending = await insertComment(testApp.deps.db, {
      postId: post.id,
      authorId: viewer.id,
      status: 'held',
    });
    expect((await remove(comment.id, { auth: viewer.auth })).status).toBe(204);
    expect((await remove(pending.id, { auth: viewer.auth })).status).toBe(204);
    expect(await exists(comment.id)).toBe(false);
    expect(await exists(pending.id)).toBe(false);
    expect(await counters(post.id)).toEqual({ plain: 0, ranked: 0 });
  });

  it("the post's author deletes another user's comment on their post", async () => {
    const owner = await member();
    const blocked = await member();
    const post = await insertPost(testApp.deps.db, { authorId: owner.id });
    const comment = await insertComment(testApp.deps.db, { postId: post.id });
    const fromBlocked = await insertComment(testApp.deps.db, {
      postId: post.id,
      authorId: blocked.id,
    });
    await insertBlock(testApp.deps.db, { blockerId: owner.id, blockedId: blocked.id });
    expect((await remove(comment.id, { auth: owner.auth })).status).toBe(204);
    expect((await remove(fromBlocked.id, { auth: owner.auth })).status).toBe(204);
    expect(await counters(post.id)).toEqual({ plain: 0, ranked: 0 });
  });

  itWithFeedOpen('a third user gets 403', async () => {
    const third = await member();
    const comment = await insertComment(testApp.deps.db);
    await expectEnvelope(await remove(comment.id, { auth: third.auth }), 'forbidden');
    expect(await exists(comment.id)).toBe(true);
  });

  itWithFeedOpen('a comment the viewer cannot see is 404', async () => {
    const viewer = await member();
    const other = await member();
    await insertBlock(testApp.deps.db, { blockerId: viewer.id, blockedId: other.id });
    for (const comment of [
      await insertComment(testApp.deps.db, { authorId: other.id }),
      await insertComment(testApp.deps.db, { status: 'pending' }),
      await insertComment(testApp.deps.db, { authorId: viewer.id, status: 'removed' }),
    ]) {
      await expectEnvelope(await remove(comment.id, { auth: viewer.auth }), 'not_found');
      expect(await exists(comment.id)).toBe(true);
    }
  });

  it('deleting a top-level comment removes its replies and lowers the counter by every live row', async () => {
    const viewer = await member();
    const post = await insertPost(testApp.deps.db);
    const other = await insertComment(testApp.deps.db, { postId: post.id });
    const top = await insertComment(testApp.deps.db, { postId: post.id, authorId: viewer.id });
    const replies = [
      await insertComment(testApp.deps.db, { postId: post.id, parentId: top.id }),
      await insertComment(testApp.deps.db, { postId: post.id, parentId: top.id }),
      await insertComment(testApp.deps.db, {
        postId: post.id,
        parentId: top.id,
        status: 'pending',
      }),
    ];
    expect(await counters(post.id)).toEqual({ plain: 4, ranked: 4 });
    expect((await remove(top.id, { auth: viewer.auth })).status).toBe(204);
    const left = await testApp.deps.db
      .select({ id: comments.id })
      .from(comments)
      .where(or(eq(comments.postId, post.id), eq(comments.parentId, top.id)));
    expect(left.map((row) => row.id)).toEqual([other.id]);
    for (const reply of replies) {
      expect(await exists(reply.id)).toBe(false);
    }
    expect(await counters(post.id)).toEqual({ plain: 1, ranked: 1 });
  });

  it('deleting a pending comment leaves the counter unchanged', async () => {
    const viewer = await member();
    const post = await insertPost(testApp.deps.db);
    await insertComment(testApp.deps.db, { postId: post.id });
    const pending = await insertComment(testApp.deps.db, {
      postId: post.id,
      authorId: viewer.id,
      status: 'pending',
    });
    expect(await counters(post.id)).toEqual({ plain: 1, ranked: 1 });
    expect((await remove(pending.id, { auth: viewer.auth })).status).toBe(204);
    expect(await counters(post.id)).toEqual({ plain: 1, ranked: 1 });
  });

  it("the ranked counter falls only for an established commenter's live rows", async () => {
    const owner = await member();
    const fresh = await member(3 * DAY_MS);
    const post = await insertPost(testApp.deps.db, { authorId: owner.id });
    const established = await insertComment(testApp.deps.db, { postId: post.id });
    const newcomer = await insertComment(testApp.deps.db, { postId: post.id, authorId: fresh.id });
    expect(await counters(post.id)).toEqual({ plain: 2, ranked: 1 });
    expect((await remove(newcomer.id, { auth: owner.auth })).status).toBe(204);
    expect(await counters(post.id)).toEqual({ plain: 1, ranked: 1 });
    expect((await remove(established.id, { auth: owner.auth })).status).toBe(204);
    expect(await counters(post.id)).toEqual({ plain: 0, ranked: 0 });
  });

  it('a repeat after success is 404', async () => {
    const viewer = await member();
    const post = await insertPost(testApp.deps.db);
    const comment = await insertComment(testApp.deps.db, { postId: post.id, authorId: viewer.id });
    expect((await remove(comment.id, { auth: viewer.auth })).status).toBe(204);
    await expectEnvelope(await remove(comment.id, { auth: viewer.auth }), 'not_found');
    expect(await counters(post.id)).toEqual({ plain: 0, ranked: 0 });
  });
});
