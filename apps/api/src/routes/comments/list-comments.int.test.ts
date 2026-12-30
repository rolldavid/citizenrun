import {
  insertBlock,
  insertComment,
  insertPost,
  insertRateCounter,
  insertRepost,
  insertUser,
  withFeedOpen,
} from '@citizenrun/db/testing';
import { CommentViewPageSchema, ERROR_CODES, ErrorEnvelopeSchema } from '@citizenrun/shared';
import type { CommentViewPage, ErrorCode } from '@citizenrun/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';

// What the app does with the feed open; feed-closed.int.test.ts holds what it does without.
withFeedOpen();

// E-CMT-01: TEST-api-CMT for GET /v1/posts/:id/comments.
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const DAY_MS = 24 * 60 * MINUTE_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UNKNOWN_ID = '00000000-0000-7000-8000-00000000ffff';
// social.publicRead: 300 a minute per user.
const PUBLIC_READS_PER_MINUTE = 300;

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  const now = testApp.deps.clock.now();
  testApp.deps.clock.set(
    new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS + 5 * SECOND_MS),
  );
});

type Member = { id: string; auth: TestAuth };

/** A finished user, 30 days old unless told otherwise, signed in by bearer. */
async function member(overrides: Parameters<typeof insertUser>[1] = {}): Promise<Member> {
  const row = await insertUser(testApp.deps.db, overrides);
  return { id: row.id, auth: await signIn(testApp.deps.db, row, 'bearer') };
}

function list(postId: string, options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.get(`/v1/posts/${postId}/comments`, options);
}

async function page(postId: string, options: TestRequestOptions = {}): Promise<CommentViewPage> {
  const response = await list(postId, options);
  expect(response.status).toBe(200);
  return CommentViewPageSchema.parse(await response.json());
}

async function expectEnvelope(response: TestResponse, code: ErrorCode): Promise<void> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  const body: unknown = await response.json();
  expect(ErrorEnvelopeSchema.safeParse(body).success).toBe(true);
  expect(body).toMatchObject({ error: { code, message: ERROR_CODES[code].message } });
}

function ids(result: CommentViewPage): string[] {
  return result.items.map((item) => item.id);
}

function sorted(values: readonly string[]): string[] {
  return [...values].sort();
}

describe('GET /v1/posts/:id/comments', () => {
  it('ok', async () => {
    const viewer = await member();
    const post = await insertPost(testApp.deps.db);
    const comment = await insertComment(testApp.deps.db, { postId: post.id });
    const result = await page(post.id, { auth: viewer.auth });
    expect(result.nextCursor).toBeNull();
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      id: comment.id,
      postId: post.id,
      parentId: null,
      body: comment.body,
      status: 'live',
      replyCount: 0,
      replies: [],
      viewer: { canDelete: false },
    });
    expect(result.items[0]?.author.id).toBe(comment.authorId);
  });

  it('rejects invalid input', async () => {
    const post = await insertPost(testApp.deps.db);
    const cases: [string, Record<string, string>, string][] = [
      ['not-a-uuid', {}, 'id'],
      [post.id, { limit: '0' }, 'limit'],
      [post.id, { limit: '51' }, 'limit'],
      [post.id, { limit: 'many' }, 'limit'],
    ];
    for (const [id, query, field] of cases) {
      const response = await list(id, { query });
      expect(response.status).toBe(400);
      const body: { error: { code: string; fields: Record<string, string> } } =
        await response.json();
      expect(body.error.code).toBe('invalid_request');
      expect(Object.keys(body.error.fields)).toContain(field);
    }
  });

  it('envelope on every error', async () => {
    const post = await insertPost(testApp.deps.db);
    await expectEnvelope(await list('not-a-uuid'), 'invalid_request');
    await expectEnvelope(await list(UNKNOWN_ID), 'not_found');
    await expectEnvelope(await list(post.id, { query: { cursor: 'garbage!' } }), 'invalid_cursor');
  });

  it('allows logged-out reads', async () => {
    const post = await insertPost(testApp.deps.db);
    await insertComment(testApp.deps.db, { postId: post.id });
    const result = await page(post.id);
    expect(result.items).toHaveLength(1);
    for (const item of result.items) {
      expect(item.viewer.canDelete).toBe(false);
      expect(item.author.viewer.following).toBe(false);
    }
  });

  it('hides what the viewer may not see', async () => {
    const viewer = await member();
    const held = await insertPost(testApp.deps.db, { status: 'held' });
    const removed = await insertPost(testApp.deps.db, { status: 'removed' });
    const blocker = await member();
    const blockedPost = await insertPost(testApp.deps.db, { authorId: blocker.id });
    await insertBlock(testApp.deps.db, { blockerId: blocker.id, blockedId: viewer.id });
    const missing = await (await list(UNKNOWN_ID, { auth: viewer.auth })).text();
    for (const postId of [held.id, removed.id, blockedPost.id]) {
      const response = await list(postId, { auth: viewer.auth });
      expect(response.status).toBe(404);
      expect(await response.text()).toBe(missing);
    }
  });

  it('rate-limited', async () => {
    const viewer = await member();
    const post = await insertPost(testApp.deps.db);
    const now = testApp.deps.clock.now();
    const windowStart = new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${viewer.id}:pub_read:1m`,
      windowStart,
      count: PUBLIC_READS_PER_MINUTE,
    });
    const response = await list(post.id, { auth: viewer.auth });
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + MINUTE_MS - now.getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
  });

  it('pages with cursors', async () => {
    const post = await insertPost(testApp.deps.db);
    const made: string[] = [];
    for (let index = 0; index < 45; index += 1) {
      made.push((await insertComment(testApp.deps.db, { postId: post.id })).id);
    }
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const result: CommentViewPage = await page(post.id, {
        query: cursor === null ? {} : { cursor },
      });
      seen.push(...ids(result));
      cursor = result.nextCursor;
      pages += 1;
    } while (cursor !== null);
    expect(pages).toBe(3);
    expect(seen).toEqual(sorted(made));
    const first = await page(post.id);
    const decoded = Buffer.from(first.nextCursor ?? '', 'base64url').toString('utf8');
    const tampered = Buffer.from(decoded.replace(/"id":"/u, '"id":"x'), 'utf8').toString(
      'base64url',
    );
    await expectEnvelope(await list(post.id, { query: { cursor: tampered } }), 'invalid_cursor');
  });

  it('no query per item', async () => {
    const one = await insertPost(testApp.deps.db);
    const twenty = await insertPost(testApp.deps.db);
    for (const [post, count] of [
      [one, 1],
      [twenty, 20],
    ] as const) {
      for (let index = 0; index < count; index += 1) {
        const top = await insertComment(testApp.deps.db, { postId: post.id });
        await insertComment(testApp.deps.db, { postId: post.id, parentId: top.id });
      }
    }
    expect((await page(one.id)).items).toHaveLength(1);
    const forOne = testApp.statementCount();
    expect((await page(twenty.id)).items).toHaveLength(20);
    expect(testApp.statementCount()).toBe(forOne);
  });

  it('logged out reads live comments of a live post', async () => {
    const post = await insertPost(testApp.deps.db);
    const live = await insertComment(testApp.deps.db, { postId: post.id });
    await insertComment(testApp.deps.db, { postId: post.id, status: 'pending' });
    await insertComment(testApp.deps.db, { postId: post.id, status: 'held' });
    await insertComment(testApp.deps.db, { postId: post.id, status: 'removed' });
    const result = await page(post.id);
    expect(ids(result)).toEqual([live.id]);
  });

  it('a pending comment is visible to its author only', async () => {
    const author = await member();
    const other = await member();
    const post = await insertPost(testApp.deps.db);
    const pending = await insertComment(testApp.deps.db, {
      postId: post.id,
      authorId: author.id,
      status: 'pending',
    });
    const own = await page(post.id, { auth: author.auth });
    expect(own.items.map((item) => [item.id, item.status])).toEqual([[pending.id, 'pending']]);
    expect((await page(post.id, { auth: other.auth })).items).toHaveLength(0);
    expect((await page(post.id)).items).toHaveLength(0);
  });

  it('a held comment is visible to its author only', async () => {
    const author = await member();
    const other = await member();
    const post = await insertPost(testApp.deps.db);
    const held = await insertComment(testApp.deps.db, {
      postId: post.id,
      authorId: author.id,
      status: 'held',
    });
    const own = await page(post.id, { auth: author.auth });
    expect(own.items.map((item) => [item.id, item.status])).toEqual([[held.id, 'held']]);
    expect((await page(post.id, { auth: other.auth })).items).toHaveLength(0);
    expect((await page(post.id)).items).toHaveLength(0);
  });

  it("a blocked pair's comments are absent, inside replies and replyCount too", async () => {
    for (const direction of ['viewer blocks', 'viewer is blocked'] as const) {
      const viewer = await member();
      const other = await member();
      const third = await member();
      if (direction === 'viewer blocks') {
        await insertBlock(testApp.deps.db, { blockerId: viewer.id, blockedId: other.id });
      } else {
        await insertBlock(testApp.deps.db, { blockerId: other.id, blockedId: viewer.id });
      }
      const post = await insertPost(testApp.deps.db, { authorId: third.id });
      const top = await insertComment(testApp.deps.db, { postId: post.id, authorId: third.id });
      await insertComment(testApp.deps.db, {
        postId: post.id,
        authorId: other.id,
        parentId: top.id,
      });
      const visibleReply = await insertComment(testApp.deps.db, {
        postId: post.id,
        authorId: third.id,
        parentId: top.id,
      });
      await insertComment(testApp.deps.db, { postId: post.id, authorId: other.id });

      const seen = await page(post.id, { auth: viewer.auth });
      expect(ids(seen)).toEqual([top.id]);
      expect(seen.items[0]?.replyCount).toBe(1);
      expect(seen.items[0]?.replies.map((reply) => reply.id)).toEqual([visibleReply.id]);

      const loggedOut = await page(post.id);
      expect(loggedOut.items).toHaveLength(2);
      expect(loggedOut.items.find((item) => item.id === top.id)?.replyCount).toBe(2);
    }
  });

  it('a comment by a suspended author is absent', async () => {
    const suspended = await insertUser(testApp.deps.db, {
      status: 'suspended',
      suspendedAt: testApp.deps.clock.now(),
      suspendedReason: 'other',
    });
    const post = await insertPost(testApp.deps.db);
    const live = await insertComment(testApp.deps.db, { postId: post.id });
    await insertComment(testApp.deps.db, { postId: post.id, authorId: suspended.id });
    await insertComment(testApp.deps.db, {
      postId: post.id,
      authorId: suspended.id,
      parentId: live.id,
    });
    const result = await page(post.id);
    expect(ids(result)).toEqual([live.id]);
    expect(result.items[0]?.replyCount).toBe(0);
    expect(result.items[0]?.replies).toEqual([]);
  });

  it("comments of a repost id are the original's", async () => {
    const original = await insertPost(testApp.deps.db);
    const repost = await insertRepost(testApp.deps.db, { original });
    const comment = await insertComment(testApp.deps.db, { postId: original.id });
    const result = await page(repost.id);
    expect(ids(result)).toEqual([comment.id]);
    expect(result.items[0]?.postId).toBe(original.id);
  });

  it('two previews oldest first and the full count', async () => {
    const post = await insertPost(testApp.deps.db);
    const top = await insertComment(testApp.deps.db, { postId: post.id });
    const replies: string[] = [];
    for (let index = 0; index < 3; index += 1) {
      replies.push(
        (await insertComment(testApp.deps.db, { postId: post.id, parentId: top.id })).id,
      );
    }
    const result = await page(post.id);
    expect(ids(result)).toEqual([top.id]);
    const [item] = result.items;
    expect(item?.replyCount).toBe(3);
    expect(item?.replies.map((reply) => reply.id)).toEqual(sorted(replies).slice(0, 2));
    for (const reply of item?.replies ?? []) {
      expect(reply).toMatchObject({ parentId: top.id, replyCount: 0, replies: [] });
    }
  });

  it("canDelete for the comment's author and the post's author only", async () => {
    const postAuthor = await member();
    const commenter = await member();
    const other = await member();
    const post = await insertPost(testApp.deps.db, { authorId: postAuthor.id });
    const top = await insertComment(testApp.deps.db, {
      postId: post.id,
      authorId: commenter.id,
    });
    await insertComment(testApp.deps.db, {
      postId: post.id,
      authorId: other.id,
      parentId: top.id,
    });
    const flags = async (auth: TestAuth | null) => {
      const [item] = (await page(post.id, { auth })).items;
      return [item?.viewer.canDelete, item?.replies[0]?.viewer.canDelete];
    };
    expect(await flags(commenter.auth)).toEqual([true, false]);
    expect(await flags(postAuthor.auth)).toEqual([true, true]);
    expect(await flags(other.auth)).toEqual([false, true]);
    expect(await flags(null)).toEqual([false, false]);
  });

  it('oldest first, paged by id', async () => {
    const post = await insertPost(testApp.deps.db);
    const now = testApp.deps.clock.now();
    const made: string[] = [];
    // Inserted newest first: the order is the id's, not the insert's.
    for (let index = 0; index < 5; index += 1) {
      const createdAt = new Date(now.getTime() - DAY_MS + (5 - index) * MINUTE_MS);
      made.push((await insertComment(testApp.deps.db, { postId: post.id, createdAt })).id);
    }
    const first = await page(post.id, { query: { limit: '3' } });
    expect(ids(first)).toEqual(sorted(made).slice(0, 3));
    expect(first.nextCursor).not.toBeNull();
    const second = await page(post.id, { query: { limit: '3', cursor: first.nextCursor ?? '' } });
    expect(ids(second)).toEqual(sorted(made).slice(3));
    expect(second.nextCursor).toBeNull();
    expect(sorted(made)).toEqual([...made].reverse());
  });
});
