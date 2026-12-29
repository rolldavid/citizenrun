import { postTags } from '@citizenrun/db';
import {
  insertBlock,
  insertPerson,
  insertPost,
  insertPostTag,
  insertRateCounter,
  insertUser,
  itWithFeedOpen,
} from '@citizenrun/db/testing';
import { ERROR_CODES, ErrorEnvelopeSchema, PostViewSchema } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-POST-06: TEST-api-POST and TEST-posts `tags` for DELETE /v1/posts/:id/tags/me.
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

function untag(id: string, options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.delete(`/v1/posts/${id}/tags/me`, options);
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

async function expectGone(response: TestResponse): Promise<void> {
  expect(response.status).toBe(204);
  expect(await response.text()).toBe('');
}

async function tagsOf(postId: string) {
  return testApp.deps.db.select().from(postTags).where(eq(postTags.postId, postId));
}

/** A live post tagging the user. */
async function taggedPost(userId: string, overrides: Parameters<typeof insertPost>[1] = {}) {
  const post = await insertPost(testApp.deps.db, overrides);
  await insertPostTag(testApp.deps.db, { postId: post.id, targetType: 'user', targetId: userId });
  return post;
}

describe('DELETE /v1/posts/:id/tags/me', () => {
  it('ok', async () => {
    const { userId, auth } = await member();
    const post = await taggedPost(userId);
    await expectGone(await untag(post.id, { auth }));
    expect(await tagsOf(post.id)).toHaveLength(0);
  });

  it('rejects invalid input', async () => {
    const { auth } = await member();
    const text = await expectEnvelope(await untag('not-a-uuid', { auth }), 'invalid_request');
    expect(JSON.parse(text)).toMatchObject({ error: { fields: { id: expect.any(String) } } });
  });

  it('envelope on every error', async () => {
    await expectEnvelope(await untag(UNKNOWN_ID), 'unauthenticated');
    const { auth } = await member();
    await expectEnvelope(await untag('not-a-uuid', { auth }), 'invalid_request');
    await expectEnvelope(await untag(UNKNOWN_ID, { auth }), 'not_found');
  });

  it('requires a session', async () => {
    const { userId } = await member();
    const post = await taggedPost(userId);
    await expectEnvelope(await untag(post.id), 'unauthenticated');
    const now = testApp.deps.clock.now();
    const expired = await signIn(testApp.deps.db, { id: userId }, 'bearer', {
      authenticatedAt: new Date(now.getTime() - 100 * DAY_MS),
      expiresAt: new Date(now.getTime() - MINUTE_MS),
    });
    await expectEnvelope(await untag(post.id, { auth: expired }), 'unauthenticated');
    expect(await tagsOf(post.id)).toHaveLength(1);
  });

  it('checks origin on cookie writes', async () => {
    const { userId, auth } = await member({}, 'cookie');
    const post = await taggedPost(userId);
    await expectEnvelope(await untag(post.id, { auth, origin: null }), 'origin_rejected');
    await expectEnvelope(
      await untag(post.id, { auth, origin: 'https://evil.example.test' }),
      'origin_rejected',
    );
    await expectEnvelope(await untag(post.id, { auth, client: 'ios/1.4.0' }), 'origin_rejected');
    expect(await tagsOf(post.id)).toHaveLength(1);
    await expectGone(await untag(post.id, { auth }));
    const bearer = await member();
    const second = await taggedPost(bearer.userId);
    await expectGone(await untag(second.id, { auth: bearer.auth, origin: null }));
    expect(await tagsOf(second.id)).toHaveLength(0);
  });

  it('suspended accounts cannot write', async () => {
    const { userId, auth } = await member({
      status: 'suspended',
      suspendedAt: testApp.deps.clock.now(),
      suspendedReason: 'other',
    });
    const post = await taggedPost(userId);
    await expectEnvelope(await untag(post.id, { auth }), 'account_suspended');
    expect(await tagsOf(post.id)).toHaveLength(1);
  });

  it('rate-limited', async () => {
    const { userId, auth } = await member();
    const post = await taggedPost(userId);
    const now = testApp.deps.clock.now();
    const windowStart = new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${userId}:post_del:1m`,
      windowStart,
      count: DELETES_PER_MINUTE,
    });
    const response = await untag(post.id, { auth });
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + MINUTE_MS - now.getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
    expect(await tagsOf(post.id)).toHaveLength(1);
  });

  itWithFeedOpen('repeat is safe', async () => {
    const { userId, auth } = await member();
    const post = await taggedPost(userId);
    for (let call = 0; call < 3; call += 1) {
      await expectGone(await untag(post.id, { auth }));
    }
    expect(await tagsOf(post.id)).toHaveLength(0);
  });

  it('hides what the viewer may not see', async () => {
    const { userId, auth } = await member();
    const held = await taggedPost(userId, { status: 'held' });
    const unknown = await expectEnvelope(await untag(UNKNOWN_ID, { auth }), 'not_found');
    expect(await expectEnvelope(await untag(held.id, { auth }), 'not_found')).toBe(unknown);
    expect(await tagsOf(held.id)).toHaveLength(1);
  });

  itWithFeedOpen('a tagged user removes their tag and the post leaves their tag list', async () => {
    const { userId, auth } = await member();
    const post = await taggedPost(userId);
    const before = PostViewSchema.parse(
      await (await testApp.request.get(`/v1/posts/${post.id}`, { auth })).json(),
    );
    expect(before.tags.map((tag) => tag.id)).toEqual([userId]);
    await expectGone(await untag(post.id, { auth }));
    const after = PostViewSchema.parse(
      await (await testApp.request.get(`/v1/posts/${post.id}`, { auth })).json(),
    );
    expect(after.tags).toEqual([]);
  });

  it('a claimed owner removes a tag of their person', async () => {
    const { userId, auth } = await member();
    const person = await insertPerson(testApp.deps.db, { claimedBy: userId });
    const post = await insertPost(testApp.deps.db);
    await insertPostTag(testApp.deps.db, {
      postId: post.id,
      targetType: 'person',
      targetId: person.id,
    });
    await expectGone(await untag(post.id, { auth }));
    expect(await tagsOf(post.id)).toHaveLength(0);
  });

  it("another user's tag is untouched", async () => {
    const { userId, auth } = await member();
    const other = await insertUser(testApp.deps.db);
    const unclaimed = await insertPerson(testApp.deps.db);
    const theirs = await insertPerson(testApp.deps.db, { claimedBy: other.id });
    const post = await taggedPost(userId);
    for (const [targetType, targetId] of [
      ['user', other.id],
      ['person', unclaimed.id],
      ['person', theirs.id],
    ] as const) {
      await insertPostTag(testApp.deps.db, { postId: post.id, targetType, targetId });
    }
    await expectGone(await untag(post.id, { auth }));
    const left = await tagsOf(post.id);
    expect(left.map((tag) => tag.targetId).sort()).toEqual(
      [other.id, unclaimed.id, theirs.id].sort(),
    );
  });

  itWithFeedOpen('a repeat is 204', async () => {
    const { userId, auth } = await member();
    const post = await taggedPost(userId);
    await expectGone(await untag(post.id, { auth }));
    await expectGone(await untag(post.id, { auth }));
    // A post that never tagged the viewer answers 204 too.
    const untagged = await insertPost(testApp.deps.db);
    await expectGone(await untag(untagged.id, { auth }));
  });

  it('a post the viewer cannot see is 404', async () => {
    const { userId, auth } = await member();
    const blocker = await insertUser(testApp.deps.db);
    await insertBlock(testApp.deps.db, { blockerId: blocker.id, blockedId: userId });
    const blocked = await taggedPost(userId, { authorId: blocker.id });
    await expectEnvelope(await untag(blocked.id, { auth }), 'not_found');
    const removed = await taggedPost(userId, { status: 'removed' });
    await expectEnvelope(await untag(removed.id, { auth }), 'not_found');
    expect(await tagsOf(blocked.id)).toHaveLength(1);
    expect(await tagsOf(removed.id)).toHaveLength(1);
  });

  it('the author removes their own tag on their own held post', async () => {
    const { userId, auth } = await member();
    const post = await taggedPost(userId, { authorId: userId, status: 'held' });
    await expectGone(await untag(post.id, { auth }));
    expect(await tagsOf(post.id)).toHaveLength(0);
  });
});
