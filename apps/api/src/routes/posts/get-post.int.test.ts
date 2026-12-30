import { postMedia, posts } from '@citizenrun/db';
import {
  FIXTURE_BLURHASH,
  insertBlock,
  insertLike,
  insertOffice,
  insertPost,
  insertPostMedia,
  insertPostTag,
  insertRateCounter,
  insertRepost,
  insertUser,
  withFeedOpen,
} from '@citizenrun/db/testing';
import { ERROR_CODES, ErrorEnvelopeSchema, PostViewSchema } from '@citizenrun/shared';
import type { ErrorCode, PostView } from '@citizenrun/shared';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';

// What the app does with the feed open; feed-closed.int.test.ts holds what it does without.
withFeedOpen();

// E-POST-02: TEST-api-POST and TEST-posts for GET /v1/posts/:id.
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UNKNOWN_ID = '00000000-0000-7000-8000-00000000ffff';
// social.publicRead: 300 a minute per user.
const PUBLIC_READS_PER_MINUTE = 300;
const HIDDEN_STATUSES = ['processing', 'held', 'removed', 'failed'] as const;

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
): Promise<{ userId: string; auth: TestAuth }> {
  const row = await insertUser(testApp.deps.db, overrides);
  return { userId: row.id, auth: await signIn(testApp.deps.db, row, 'bearer') };
}

function get(id: string, options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.get(`/v1/posts/${id}`, options);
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

async function viewOf(id: string, options: TestRequestOptions = {}): Promise<PostView> {
  const response = await get(id, options);
  expect(response.status).toBe(200);
  return PostViewSchema.parse(await response.json());
}

describe('GET /v1/posts/:id', () => {
  it('ok', async () => {
    const post = await insertPost(testApp.deps.db);
    await insertPostMedia(testApp.deps.db, { postId: post.id });
    const { auth } = await member();
    const view = await viewOf(post.id, { auth });
    expect(view).toMatchObject({
      id: post.id,
      kind: 'post',
      status: 'live',
      caption: post.caption,
      mediaCount: 1,
      viewer: { liked: false, reposted: false, isAuthor: false },
    });
    expect(view.media).toHaveLength(1);
  });

  it('rejects invalid input', async () => {
    const text = await expectEnvelope(await get('not-a-uuid'), 'invalid_request');
    expect(JSON.parse(text)).toMatchObject({ error: { fields: { id: expect.any(String) } } });
  });

  it('envelope on every error', async () => {
    await expectEnvelope(await get('not-a-uuid'), 'invalid_request');
    await expectEnvelope(await get(UNKNOWN_ID), 'not_found');
  });

  it('allows logged-out reads', async () => {
    const post = await insertPost(testApp.deps.db);
    const view = await viewOf(post.id);
    expect(view.viewer).toEqual({ liked: false, reposted: false, isAuthor: false });
    expect(view.author.viewer).toEqual({ following: false });
  });

  it('hides what the viewer may not see', async () => {
    const { userId, auth } = await member();
    const held = await insertPost(testApp.deps.db, { status: 'held' });
    const blocker = await insertUser(testApp.deps.db);
    await insertBlock(testApp.deps.db, { blockerId: blocker.id, blockedId: userId });
    const blocked = await insertPost(testApp.deps.db, { authorId: blocker.id });
    const unknown = await expectEnvelope(await get(UNKNOWN_ID, { auth }), 'not_found');
    expect(await expectEnvelope(await get(held.id, { auth }), 'not_found')).toBe(unknown);
    expect(await expectEnvelope(await get(blocked.id, { auth }), 'not_found')).toBe(unknown);
  });

  it('rate-limited', async () => {
    const post = await insertPost(testApp.deps.db);
    const { userId, auth } = await member();
    const now = testApp.deps.clock.now();
    const windowStart = new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${userId}:pub_read:1m`,
      windowStart,
      count: PUBLIC_READS_PER_MINUTE,
    });
    const response = await get(post.id, { auth });
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + MINUTE_MS - now.getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
  });

  it('logged out reads a live post and gets 404 for processing, held, removed and failed posts', async () => {
    const live = await insertPost(testApp.deps.db);
    expect((await viewOf(live.id)).status).toBe('live');
    for (const status of HIDDEN_STATUSES) {
      const post = await insertPost(testApp.deps.db, { status });
      await expectEnvelope(await get(post.id), 'not_found');
    }
  });

  it('the author reads each of their states', async () => {
    const { userId, auth } = await member();
    const stranger = await member();
    for (const status of ['processing', 'held', 'live', 'failed'] as const) {
      const post = await insertPost(testApp.deps.db, { authorId: userId, status });
      const view = await viewOf(post.id, { auth });
      expect(view.status).toBe(status);
      expect(view.viewer.isAuthor).toBe(true);
      if (status !== 'live') {
        await expectEnvelope(await get(post.id, { auth: stranger.auth }), 'not_found');
      }
    }
    const removed = await insertPost(testApp.deps.db, { authorId: userId, status: 'removed' });
    await insertPostMedia(testApp.deps.db, { postId: removed.id });
    await insertPostTag(testApp.deps.db, { postId: removed.id });
    const view = await viewOf(removed.id, { auth });
    expect(view).toMatchObject({
      status: 'removed',
      media: [],
      tags: [],
      caption: removed.caption,
    });
    const text = JSON.stringify(view);
    expect(text).not.toContain('posts/');
    await expectEnvelope(await get(removed.id, { auth: stranger.auth }), 'not_found');
  });

  it('a post by a suspended author is 404', async () => {
    const author = await insertUser(testApp.deps.db, {
      status: 'suspended',
      suspendedAt: testApp.deps.clock.now(),
      suspendedReason: 'other',
    });
    const post = await insertPost(testApp.deps.db, { authorId: author.id });
    const { auth } = await member();
    await expectEnvelope(await get(post.id, { auth }), 'not_found');
    await expectEnvelope(await get(post.id), 'not_found');
  });

  it('a blocked pair is 404 both ways', async () => {
    const { userId, auth } = await member();
    const blocker = await insertUser(testApp.deps.db);
    await insertBlock(testApp.deps.db, { blockerId: blocker.id, blockedId: userId });
    const blocked = await insertUser(testApp.deps.db);
    await insertBlock(testApp.deps.db, { blockerId: userId, blockedId: blocked.id });
    for (const author of [blocker, blocked]) {
      const post = await insertPost(testApp.deps.db, { authorId: author.id });
      await expectEnvelope(await get(post.id, { auth }), 'not_found');
      // Logged out, the same post is shown.
      expect((await viewOf(post.id)).id).toBe(post.id);
    }
  });

  it('a repost whose original was removed or held is 404', async () => {
    const { auth } = await member();
    for (const status of ['removed', 'held'] as const) {
      const original = await insertPost(testApp.deps.db, { status });
      const repost = await insertRepost(testApp.deps.db, { original });
      await expectEnvelope(await get(repost.id, { auth }), 'not_found');
    }
  });

  it('a repost answers with its original and an office share with its office', async () => {
    const { userId, auth } = await member();
    const original = await insertPost(testApp.deps.db);
    await insertLike(testApp.deps.db, { userId, postId: original.id });
    const repost = await insertRepost(testApp.deps.db, { original });
    const view = await viewOf(repost.id, { auth });
    expect(view).toMatchObject({
      kind: 'repost',
      media: [],
      counts: { likes: 1, comments: 0, reposts: 1 },
      viewer: { liked: true },
    });
    expect(view.repostOf?.id).toBe(original.id);
    const office = await insertOffice(testApp.deps.db);
    const share = await insertPost(testApp.deps.db, { sharedOfficeId: office.id });
    const shared = await viewOf(share.id, { auth });
    expect(shared.kind).toBe('office_share');
    expect(shared.sharedOffice?.id).toBe(office.id);
  });

  it('media lists finished rows only', async () => {
    const post = await insertPost(testApp.deps.db);
    const finished = await insertPostMedia(testApp.deps.db, { postId: post.id });
    await insertPostMedia(testApp.deps.db, { postId: post.id, unfinished: true });
    const view = await viewOf(post.id);
    expect(view.media.map((item) => item.id)).toEqual([finished.id]);
    expect(view.mediaCount).toBe(2);
  });

  it('a finished photo is { id, kind, display, description } with a 320-wide thumbnail', async () => {
    const { userId, auth } = await member();
    const post = await insertPost(testApp.deps.db, { authorId: userId, status: 'processing' });
    const media = await insertPostMedia(testApp.deps.db, { postId: post.id, unfinished: true });
    expect((await viewOf(post.id, { auth })).media).toEqual([]);
    await expectEnvelope(await get(post.id), 'not_found');
    // As J-media.process writes them: the sizes and the BlurHash, then the post goes live.
    await testApp.deps.db
      .update(postMedia)
      .set({ width: 1080, height: 1350, blurhash: FIXTURE_BLURHASH })
      .where(eq(postMedia.id, media.id));
    await testApp.deps.db.update(posts).set({ status: 'live' }).where(eq(posts.id, post.id));
    const view = await viewOf(post.id);
    const [item] = view.media;
    expect(Object.keys(item ?? {}).sort()).toEqual(['description', 'display', 'id', 'kind']);
    expect(item?.description).toBeNull();
    expect(item?.id).toBe(media.id);
    expect(item?.kind).toBe('image');
    expect(item?.display.thumb?.width).toBe(320);
    expect(item?.display.thumb?.height).toBe(400);
    expect(JSON.stringify(view)).not.toContain('incoming/');
  });

  it("a repost answers kind repost with repostOf and the original's counts", async () => {
    const original = await insertPost(testApp.deps.db);
    const reposter = await member();
    const response = await testApp.request.post(`/v1/posts/${original.id}/repost`, {
      auth: reposter.auth,
      body: { note: 'Worth a read.' },
    });
    expect(response.status).toBe(201);
    const made = PostViewSchema.parse(await response.json());
    const { userId, auth } = await member();
    await insertLike(testApp.deps.db, { userId, postId: original.id });
    const view = await viewOf(made.id, { auth });
    expect(view).toMatchObject({
      id: made.id,
      kind: 'repost',
      caption: 'Worth a read.',
      media: [],
      counts: { likes: 1, comments: 0, reposts: 1 },
      viewer: { liked: true, reposted: false, isAuthor: false },
      sharedOffice: null,
    });
    expect(view.author.id).toBe(reposter.userId);
    expect(view.repostOf).toMatchObject({
      id: original.id,
      kind: 'post',
      repostOf: null,
      counts: { likes: 1, comments: 0, reposts: 1 },
    });
    // The reposter sees the original as reposted.
    const own = await viewOf(original.id, { auth: reposter.auth });
    expect(own.viewer.reposted).toBe(true);
  });

  it('a logged-out reader sees a live repost', async () => {
    const original = await insertPost(testApp.deps.db);
    const reposter = await member();
    const response = await testApp.request.post(`/v1/posts/${original.id}/repost`, {
      auth: reposter.auth,
      body: {},
    });
    const made = PostViewSchema.parse(await response.json());
    const view = await viewOf(made.id);
    expect(view).toMatchObject({ id: made.id, kind: 'repost', status: 'live' });
    expect(view.repostOf?.id).toBe(original.id);
    expect(view.viewer).toEqual({ liked: false, reposted: false, isAuthor: false });
  });

  it('a repost whose original became held answers 404', async () => {
    const original = await insertPost(testApp.deps.db);
    const reposter = await member();
    const response = await testApp.request.post(`/v1/posts/${original.id}/repost`, {
      auth: reposter.auth,
      body: {},
    });
    const made = PostViewSchema.parse(await response.json());
    const { auth } = await member();
    expect((await viewOf(made.id, { auth })).id).toBe(made.id);
    await testApp.deps.db.update(posts).set({ status: 'held' }).where(eq(posts.id, original.id));
    await expectEnvelope(await get(made.id, { auth }), 'not_found');
    await expectEnvelope(await get(made.id), 'not_found');
  });
});
