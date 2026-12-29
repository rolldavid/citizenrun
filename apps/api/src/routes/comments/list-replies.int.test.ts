import {
  insertBlock,
  insertComment,
  insertPost,
  insertRateCounter,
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

// E-CMT-04: TEST-api-CMT for GET /v1/comments/:id/replies.
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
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

async function member(overrides: Parameters<typeof insertUser>[1] = {}): Promise<Member> {
  const row = await insertUser(testApp.deps.db, overrides);
  return { id: row.id, auth: await signIn(testApp.deps.db, row, 'bearer') };
}

function list(commentId: string, options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.get(`/v1/comments/${commentId}/replies`, options);
}

async function page(commentId: string, options: TestRequestOptions = {}): Promise<CommentViewPage> {
  const response = await list(commentId, options);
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

/** A live post with a top-level comment and `count` replies; returns the reply ids sorted. */
async function thread(count: number, postOverrides: Parameters<typeof insertPost>[1] = {}) {
  const post = await insertPost(testApp.deps.db, postOverrides);
  const top = await insertComment(testApp.deps.db, { postId: post.id });
  const replies: string[] = [];
  for (let index = 0; index < count; index += 1) {
    replies.push((await insertComment(testApp.deps.db, { postId: post.id, parentId: top.id })).id);
  }
  return { post, top, replies: replies.sort() };
}

async function allPages(commentId: string, limit: string): Promise<CommentViewPage[]> {
  const pages: CommentViewPage[] = [];
  let cursor: string | null = null;
  do {
    const result: CommentViewPage = await page(commentId, {
      query: cursor === null ? { limit } : { limit, cursor },
    });
    pages.push(result);
    cursor = result.nextCursor;
  } while (cursor !== null);
  return pages;
}

describe('GET /v1/comments/:id/replies', () => {
  it('ok', async () => {
    const viewer = await member();
    const { top, replies } = await thread(1);
    const result = await page(top.id, { auth: viewer.auth });
    expect(result.nextCursor).toBeNull();
    expect(result.items.map((item) => item.id)).toEqual(replies);
    expect(result.items[0]).toMatchObject({
      parentId: top.id,
      status: 'live',
      replyCount: 0,
      replies: [],
      viewer: { canDelete: false },
    });
  });

  it('rejects invalid input', async () => {
    const { top } = await thread(1);
    const cases: [string, Record<string, string>, string][] = [
      ['not-a-uuid', {}, 'id'],
      [top.id, { limit: '0' }, 'limit'],
      [top.id, { limit: '51' }, 'limit'],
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
    const { top } = await thread(1);
    await expectEnvelope(await list('not-a-uuid'), 'invalid_request');
    await expectEnvelope(await list(UNKNOWN_ID), 'not_found');
    await expectEnvelope(await list(top.id, { query: { cursor: 'garbage!' } }), 'invalid_cursor');
  });

  it('allows logged-out reads', async () => {
    const { top, replies } = await thread(2);
    const result = await page(top.id);
    expect(result.items.map((item) => item.id)).toEqual(replies);
    for (const item of result.items) {
      expect(item.viewer.canDelete).toBe(false);
      expect(item.author.viewer.following).toBe(false);
    }
  });

  it('hides what the viewer may not see', async () => {
    const viewer = await member();
    const missing = await (await list(UNKNOWN_ID, { auth: viewer.auth })).text();
    const heldPost = await thread(1, { status: 'held' });
    const post = await insertPost(testApp.deps.db);
    const pending = await insertComment(testApp.deps.db, { postId: post.id, status: 'pending' });
    const blocker = await member();
    const blocked = await insertComment(testApp.deps.db, {
      postId: post.id,
      authorId: blocker.id,
    });
    await insertBlock(testApp.deps.db, { blockerId: blocker.id, blockedId: viewer.id });
    for (const id of [heldPost.top.id, pending.id, blocked.id]) {
      const response = await list(id, { auth: viewer.auth });
      expect(response.status).toBe(404);
      expect(await response.text()).toBe(missing);
    }
  });

  it('rate-limited', async () => {
    const viewer = await member();
    const { top } = await thread(1);
    const now = testApp.deps.clock.now();
    const windowStart = new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${viewer.id}:pub_read:1m`,
      windowStart,
      count: PUBLIC_READS_PER_MINUTE,
    });
    const response = await list(top.id, { auth: viewer.auth });
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + MINUTE_MS - now.getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
  });

  it('pages with cursors', async () => {
    const { top, replies } = await thread(7);
    const pages = await allPages(top.id, '3');
    expect(pages).toHaveLength(3);
    expect(pages.flatMap((result) => result.items.map((item) => item.id))).toEqual(replies);
    expect(pages.at(-1)?.nextCursor).toBeNull();
    const decoded = Buffer.from(pages[0]?.nextCursor ?? '', 'base64url').toString('utf8');
    const tampered = Buffer.from(decoded.replace(/"id":"/u, '"id":"x'), 'utf8').toString(
      'base64url',
    );
    await expectEnvelope(await list(top.id, { query: { cursor: tampered } }), 'invalid_cursor');
  });

  it('no query per item', async () => {
    const one = await thread(1);
    const twenty = await thread(20);
    expect((await page(one.top.id)).items).toHaveLength(1);
    const forOne = testApp.statementCount();
    expect((await page(twenty.top.id)).items).toHaveLength(20);
    expect(testApp.statementCount()).toBe(forOne);
  });

  it('pages through 30 replies', async () => {
    const { top, replies } = await thread(30);
    const pages = await allPages(top.id, '20');
    expect(pages.map((result) => result.items.length)).toEqual([20, 10]);
    expect(pages.flatMap((result) => result.items.map((item) => item.id))).toEqual(replies);
    const firstPage = await page(top.id);
    expect(firstPage.items).toHaveLength(20);
    expect(firstPage.nextCursor).not.toBeNull();
  });

  it('a reply id is 404', async () => {
    const { replies } = await thread(1);
    await expectEnvelope(await list(replies[0] ?? UNKNOWN_ID), 'not_found');
  });

  it('replies of a blocked user are absent', async () => {
    const viewer = await member();
    const blocked = await member();
    const blocker = await member();
    await insertBlock(testApp.deps.db, { blockerId: viewer.id, blockedId: blocked.id });
    await insertBlock(testApp.deps.db, { blockerId: blocker.id, blockedId: viewer.id });
    const { post, top, replies } = await thread(1);
    for (const author of [blocked, blocker]) {
      await insertComment(testApp.deps.db, {
        postId: post.id,
        authorId: author.id,
        parentId: top.id,
      });
    }
    const seen = await page(top.id, { auth: viewer.auth });
    expect(seen.items.map((item) => item.id)).toEqual(replies);
    expect((await page(top.id)).items).toHaveLength(3);
  });

  it('logged out works for a live post', async () => {
    const { top, replies } = await thread(3);
    const result = await page(top.id);
    expect(result.items.map((item) => item.id)).toEqual(replies);
  });

  it('a parent on a held post is 404 to others', async () => {
    const author = await member();
    const other = await member();
    const post = await insertPost(testApp.deps.db, { authorId: author.id, status: 'held' });
    const top = await insertComment(testApp.deps.db, { postId: post.id, authorId: author.id });
    const reply = await insertComment(testApp.deps.db, {
      postId: post.id,
      authorId: author.id,
      parentId: top.id,
    });
    await expectEnvelope(await list(top.id, { auth: other.auth }), 'not_found');
    await expectEnvelope(await list(top.id), 'not_found');
    const own = await page(top.id, { auth: author.auth });
    expect(own.items.map((item) => item.id)).toEqual([reply.id]);
    expect(own.items[0]?.viewer.canDelete).toBe(true);
  });
});
