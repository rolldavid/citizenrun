import {
  comments,
  feedEvents,
  feedSnapshots,
  likes,
  postTags,
  posts,
  uploads,
  users,
} from '@citizenrun/db';
import {
  idAt,
  insertComment,
  insertConversation,
  insertLike,
  insertMessage,
  insertNotification,
  insertOffice,
  insertOfficeShare,
  insertPerson,
  insertPost,
  insertPostMedia,
  insertPostTag,
  insertRepost,
  insertUpload,
  insertUser,
  putTestObject,
  setFeedOpen,
} from '@citizenrun/db/testing';
import {
  CommentViewPageSchema,
  ERROR_CODES,
  FeedPageSchema,
  LandingHighlightsSchema,
  ListMessagesResponseSchema,
  MeSchema,
  NotificationsPageSchema,
  PostViewSchema,
  PostViewPageSchema,
  SharePreviewSchema,
  UserProfileSchema,
  apiFetch,
  configureApiClient,
  encodeFeedCursor,
  newId,
} from '@citizenrun/shared';
import type { ErrorCode, FeedPage } from '@citizenrun/shared';
import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestApp } from '../testing/app.ts';
import type { TestApp } from '../testing/app.ts';
import { signIn } from '../testing/auth.ts';
import type { TestAuth, TestResponse } from '../testing/request.ts';

// The app without the feed (D-1176), as it ships: nothing new of a post is taken, nothing of one is
// shown to anyone but its author, taking back stays open, and every answer is one an installed app
// can read. The suites of the endpoints themselves run with the feed open.

const DAY_MS = 86_400_000;
const PHOTO = { kind: 'photo', contentType: 'image/jpeg', size: 500_000 } as const;
const NEUTRAL = 'This post is not available.';

let testApp: TestApp;
let nextHost = 1;

beforeEach(async () => {
  testApp = await createTestApp();
});

afterEach(() => {
  setFeedOpen(null);
  vi.unstubAllGlobals();
});

function db() {
  return testApp.deps.db;
}

/** Every request comes from its own address (TEST-NET-2), so no case meets a limit by address. */
function freshIp(): string {
  const ip = `198.51.100.${String(nextHost)}`;
  nextHost = (nextHost % 254) + 1;
  return ip;
}

type Member = { id: string; handle: string; name: string; auth: TestAuth; cookie: TestAuth };

async function member(): Promise<Member> {
  const createdAt = new Date(testApp.deps.clock.now().getTime() - 60 * DAY_MS);
  const row = await insertUser(db(), { createdAt, onboardedAt: createdAt });
  return {
    id: row.id,
    handle: row.handle ?? '',
    name: row.name ?? '',
    auth: await signIn(db(), row, 'bearer'),
    cookie: await signIn(db(), row, 'cookie'),
  };
}

function get(path: string, auth: TestAuth | null = null): Promise<TestResponse> {
  return testApp.request.get(path, { auth, ip: freshIp() });
}

function post(path: string, auth: TestAuth, body?: unknown): Promise<TestResponse> {
  return testApp.request.post(path, {
    auth,
    ip: freshIp(),
    ...(body === undefined ? {} : { body }),
  });
}

function del(path: string, auth: TestAuth): Promise<TestResponse> {
  return testApp.request.delete(path, { auth, ip: freshIp() });
}

async function refused(response: TestResponse, code: ErrorCode): Promise<void> {
  const body = await response.json<{ error: { code: string } }>();
  expect(body.error.code).toBe(code);
  expect(response.status).toBe(ERROR_CODES[code].status);
}

async function ok(response: TestResponse): Promise<unknown> {
  const text = await response.text();
  expect(response.status, text).toBe(200);
  return JSON.parse(text);
}

async function countOf(table: 'posts' | 'comments' | 'likes' | 'uploads'): Promise<number> {
  const [row] = await db().execute<{ n: number }>(
    sql`select count(*)::int as n from ${sql.identifier(table)}`,
    'objects',
  );
  return row?.n ?? -1;
}

/** The client of an installed app, which every generated operation asks through, signed in as `viewer`, against the test app; what it asked. */
function installedApp(viewer: Member): { readonly asked: string[] } {
  const asked: string[] = [];
  if (viewer.auth.kind !== 'bearer') {
    throw new Error('A phone sends a bearer token.');
  }
  const { token } = viewer.auth;
  vi.stubGlobal('fetch', (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init);
    request.headers.set('x-real-ip', freshIp());
    asked.push(`${request.method} ${new URL(request.url).pathname}`);
    return testApp.app.request(request);
  });
  configureApiClient({
    origin: testApp.deps.env.PUBLIC_URL,
    clientHeader: 'ios/1.4.0',
    getAuthorization: () => `Bearer ${token}`,
    credentials: 'omit',
    onUnauthorized: () => {
      throw new Error('The session ended.');
    },
    onUpgradeRequired: () => {
      throw new Error('The app was told to update.');
    },
  });
  return { asked };
}

/** Reads a list as the app does: the next page is asked for as long as an answer names one. */
async function readToEnd(path: string): Promise<{ items: unknown[]; requests: number }> {
  const items: unknown[] = [];
  let cursor: string | undefined;
  let requests = 0;
  do {
    const next = cursor === undefined ? '' : `&cursor=${encodeURIComponent(cursor)}`;
    const answer = await apiFetch<{ items: unknown[]; nextCursor: string | null }>(
      `${path}${next}`,
      { method: 'GET' },
    );
    requests += 1;
    items.push(...answer.items);
    cursor = answer.nextCursor ?? undefined;
  } while (cursor !== undefined && requests < 5);
  return { items, requests };
}

describe('without the feed', () => {
  it('takes no new post, repost, share, comment or like, and no file for a post', async () => {
    const viewer = await member();
    const original = await insertPost(db());
    const office = await insertOffice(db());
    const upload = await insertUpload(db(), { userId: viewer.id, purpose: 'post' });
    // The switches of the database open nothing.
    await db().execute(
      sql`update app_flags set enabled = true where key in ('posting_open', 'shares_open')`,
    );
    const before = await Promise.all(
      (['posts', 'comments', 'likes', 'uploads'] as const).map(countOf),
    );

    const id = idAt(testApp.deps.clock.now());
    await refused(
      await post('/v1/posts', viewer.auth, {
        id,
        caption: 'Fixture caption.',
        media: [{ uploadKey: upload.key }],
      }),
      'posting_paused',
    );
    await refused(
      await post('/v1/shares', viewer.auth, { id, type: 'office', key: office.id }),
      'posting_paused',
    );
    await refused(
      await post(`/v1/posts/${original.id}/comments`, viewer.auth, { body: 'Fixture comment.' }),
      'posting_paused',
    );
    await refused(await post(`/v1/posts/${original.id}/like`, viewer.auth), 'posting_paused');
    await refused(await post(`/v1/posts/${original.id}/repost`, viewer.auth, {}), 'posting_paused');
    await refused(await post(`/v1/offices/${office.id}/share`, viewer.auth, {}), 'posting_paused');
    await refused(
      await post('/v1/uploads', viewer.auth, { ...PHOTO, purpose: 'post' }),
      'uploads_paused',
    );
    // The answer is the same for a post nobody has.
    await refused(await post(`/v1/posts/${newId()}/like`, viewer.auth), 'posting_paused');
    // And for a new post or share under an id somebody else's post has.
    const takenId = idAt(testApp.deps.clock.now());
    await insertPost(db(), { id: takenId });
    before[0] = (before[0] ?? 0) + 1;
    for (const [path, body] of [
      ['/v1/posts', { caption: 'Fixture caption.', media: [{ uploadKey: upload.key }] }],
      ['/v1/shares', { type: 'office', key: office.id }],
    ] as const) {
      const answers = new Set<string>();
      for (const at of [takenId, id]) {
        const response = await post(path, viewer.auth, { ...body, id: at });
        expect(response.status).toBe(403);
        answers.add((await response.text()).replaceAll(/"requestId":"[^"]*"/g, ''));
      }
      expect(answers.size, path).toBe(1);
      expect([...answers][0]).toContain('posting_paused');
    }

    expect(
      await Promise.all((['posts', 'comments', 'likes', 'uploads'] as const).map(countOf)),
    ).toEqual(before);
  });

  it('still takes a profile photo and a photo of a message', async () => {
    const viewer = await member();
    const other = await member();
    const conversation = await insertConversation(db(), { users: [viewer.id, other.id] });
    expect((await post('/v1/uploads', viewer.auth, { ...PHOTO, purpose: 'avatar' })).status).toBe(
      201,
    );
    expect(
      (
        await post('/v1/uploads', viewer.auth, {
          ...PHOTO,
          purpose: 'message',
          conversationId: conversation.id,
        })
      ).status,
    ).toBe(201);
  });

  it('answers a post that was taken before to the one who sends it again', async () => {
    const viewer = await member();
    const upload = await insertUpload(db(), { userId: viewer.id, purpose: 'post' });
    const body = {
      id: idAt(testApp.deps.clock.now()),
      caption: 'Fixture caption.',
      media: [{ uploadKey: upload.key }],
    };
    setFeedOpen(true);
    expect((await post('/v1/posts', viewer.auth, body)).status).toBe(201);
    setFeedOpen(null);
    const again = PostViewSchema.parse(await ok(await post('/v1/posts', viewer.auth, body)));
    expect(again.id).toBe(body.id);
  });

  it('lets everyone take back what is theirs', async () => {
    const author = await member();
    const viewer = await member();
    const original = await insertPost(db(), { authorId: author.id });
    const own = await insertPost(db(), { authorId: viewer.id });
    await insertRepost(db(), { authorId: viewer.id, original });
    await insertLike(db(), { userId: viewer.id, postId: original.id });
    await insertPostTag(db(), {
      postId: original.id,
      targetType: 'user',
      targetId: viewer.id,
    });
    const comment = await insertComment(db(), { postId: original.id, authorId: viewer.id });
    const upload = await insertUpload(db(), { userId: viewer.id, purpose: 'post' });

    expect((await del(`/v1/posts/${original.id}/like`, viewer.auth)).status).toBe(200);
    expect((await del(`/v1/posts/${original.id}/repost`, viewer.auth)).status).toBe(200);
    expect((await del(`/v1/posts/${original.id}/tags/me`, viewer.auth)).status).toBe(204);
    expect((await del(`/v1/comments/${comment.id}`, viewer.auth)).status).toBe(204);
    expect((await del(`/v1/posts/${own.id}`, viewer.auth)).status).toBe(204);
    expect((await del(`/v1/uploads/${upload.id}`, viewer.auth)).status).toBe(204);

    expect(await db().select().from(likes)).toEqual([]);
    expect(await db().select().from(postTags)).toEqual([]);
    const kept = await db().select({ id: posts.id }).from(posts).where(eq(posts.status, 'live'));
    expect(kept).toEqual([{ id: original.id }]);
    const [row] = await db().select().from(comments).where(eq(comments.id, comment.id));
    expect(row?.status).not.toBe('live');
    // Another's post stays another's.
    expect((await del(`/v1/posts/${original.id}`, viewer.auth)).status).toBe(404);
    expect(await db().select().from(uploads).where(eq(uploads.id, upload.id))).not.toMatchObject([
      { status: 'pending' },
    ]);
  });

  it('answers a call on a post or a comment of somebody else as one on an id that never was', async () => {
    const author = await member();
    const viewer = await member();
    const live = await insertPost(db(), { authorId: author.id });
    const repost = await insertRepost(db(), { original: live, authorId: author.id });
    const comment = await insertComment(db(), { postId: live.id, authorId: author.id });
    const calls: [string, (id: string) => Promise<TestResponse>][] = [
      ['unlike', (id) => del(`/v1/posts/${id}/like`, viewer.auth)],
      ['unrepost', (id) => del(`/v1/posts/${id}/repost`, viewer.auth)],
      ['untag', (id) => del(`/v1/posts/${id}/tags/me`, viewer.auth)],
      ['delete a post', (id) => del(`/v1/posts/${id}`, viewer.auth)],
      ['delete a comment', (id) => del(`/v1/comments/${id}`, viewer.auth)],
      [
        'report a post',
        (id) =>
          post('/v1/reports', viewer.auth, { targetType: 'post', targetId: id, reason: 'spam' }),
      ],
      [
        'report a comment',
        (id) =>
          post('/v1/reports', viewer.auth, { targetType: 'comment', targetId: id, reason: 'spam' }),
      ],
    ];
    for (const [name, call] of calls) {
      const bodies = new Set<string>();
      for (const id of [live.id, repost.id, comment.id, newId()]) {
        const response = await call(id);
        expect(response.status, name).toBe(404);
        bodies.add((await response.text()).replaceAll(/"requestId":"[^"]*"/g, ''));
      }
      expect(bodies.size, name).toBe(1);
    }
    expect(await countOf('posts')).toBe(2);
    expect(await countOf('comments')).toBe(1);
    // Its own author may still report no one but somebody else: a comment on the author's post.
    const reply = await insertComment(db(), { postId: live.id });
    const reported = await post('/v1/reports', author.auth, {
      targetType: 'comment',
      targetId: reply.id,
      reason: 'harassment',
    });
    expect(reported.status).toBe(201);
    // And deletes it.
    expect((await del(`/v1/comments/${reply.id}`, author.auth)).status).toBe(204);
  });

  it('takes a like back through a repost, and a tag of the person the viewer owns', async () => {
    const viewer = await member();
    const original = await insertPost(db());
    const repost = await insertRepost(db(), { original });
    await insertLike(db(), { userId: viewer.id, postId: original.id });
    expect((await del(`/v1/posts/${repost.id}/like`, viewer.auth)).status).toBe(200);
    expect(await countOf('likes')).toBe(0);
    // Nothing is left to take back, so the post is not there any more.
    expect((await del(`/v1/posts/${repost.id}/like`, viewer.auth)).status).toBe(404);

    const person = await insertPerson(db(), { claimedBy: viewer.id });
    await insertPostTag(db(), {
      postId: original.id,
      targetType: 'person',
      targetId: person.id,
    });
    expect((await del(`/v1/posts/${original.id}/tags/me`, viewer.auth)).status).toBe(204);
    expect(await db().select().from(postTags)).toEqual([]);
    expect((await del(`/v1/posts/${original.id}/tags/me`, viewer.auth)).status).toBe(404);
  });

  it('answers the feed empty and at its end, for the first page and for a later one', async () => {
    const viewer = await member();
    await insertPost(db());
    const first = FeedPageSchema.parse(await ok(await get('/v1/feed', viewer.auth)));
    expect(first).toMatchObject({ items: [], nextCursor: null, endOfFeed: true });

    const snapshotId = newId();
    const cursor = encodeFeedCursor({ s: snapshotId, o: 20 });
    const later = FeedPageSchema.parse(
      await ok(await get(`/v1/feed?cursor=${encodeURIComponent(cursor)}`, viewer.auth)),
    );
    expect(later).toMatchObject({ items: [], nextCursor: null, endOfFeed: true, snapshotId });
    expect(await db().select().from(feedSnapshots)).toEqual([]);

    expect(
      await ok(
        await post('/v1/feed/events', viewer.auth, {
          sessionId: newId(),
          events: [{ snapshotId, position: 0, itemKey: `post:${newId()}`, event: 'open' }],
        }),
      ),
    ).toEqual({ accepted: 0, dropped: 1 });
    expect(await db().select().from(feedEvents)).toEqual([]);
    expect(await ok(await get('/v1/suggestions', viewer.auth))).toEqual({
      items: [],
      nextCursor: null,
    });
  });

  it('an installed app reads every list of posts with one question and is done', async () => {
    const author = await member();
    const viewer = await member();
    const office = await insertOffice(db());
    const person = await insertPerson(db());
    for (let count = 0; count < 3; count += 1) {
      const live = await insertPost(db(), { authorId: author.id });
      await insertPostTag(db(), { postId: live.id, targetType: 'office', targetId: office.id });
      await insertPostTag(db(), { postId: live.id, targetType: 'person', targetId: person.id });
    }
    const app = installedApp(viewer);
    const one = { items: [], requests: 1 };
    // With pages of one, an open feed would name a next page each time.
    expect(await readToEnd('/v1/feed?limit=5')).toEqual(one);
    expect(await readToEnd(`/v1/users/${author.handle}/posts?limit=1`)).toEqual(one);
    expect(await readToEnd(`/v1/offices/${office.id}/posts?limit=1`)).toEqual(one);
    expect(await readToEnd(`/v1/people/${person.id}/posts?limit=1`)).toEqual(one);
    expect(await readToEnd('/v1/suggestions?limit=3')).toEqual(one);
    expect(app.asked).toEqual([
      'GET /v1/feed',
      `GET /v1/users/${author.handle}/posts`,
      `GET /v1/offices/${office.id}/posts`,
      `GET /v1/people/${person.id}/posts`,
      'GET /v1/suggestions',
    ]);
    // A pull to refresh asks once more and gets the same answer, and a page of a feed read before
    // the end of the feed ends it instead of failing with a snapshot that is over.
    const feed = (query: string) => apiFetch<FeedPage>(`/v1/feed?${query}`, { method: 'GET' });
    expect((await feed('refresh=1')).items).toEqual([]);
    const old = encodeFeedCursor({ s: newId(), o: 5 });
    expect(await feed(`cursor=${encodeURIComponent(old)}`)).toMatchObject({
      nextCursor: null,
      endOfFeed: true,
    });
    // The events it still holds are taken, so it does not send them again.
    const batch = {
      sessionId: newId(),
      events: [{ snapshotId: newId(), position: 0, itemKey: `post:${newId()}`, event: 'open' }],
    };
    const events = { method: 'POST', body: JSON.stringify(batch) };
    const headers = { 'Content-Type': 'application/json' };
    expect(await apiFetch('/v1/feed/events', { ...events, headers })).toEqual({
      accepted: 0,
      dropped: 1,
    });
  });

  it('an installed app that opens an old post is told not found, which it does not ask again', async () => {
    const viewer = await member();
    const live = await insertPost(db());
    installedApp(viewer);
    for (const path of [`/v1/posts/${live.id}`, `/v1/posts/${live.id}/comments`]) {
      await expect(apiFetch(path, { method: 'GET' })).rejects.toMatchObject({
        code: 'not_found',
        status: 404,
      });
    }
  });

  it('shows a post in no list, and to its author alone', async () => {
    const author = await member();
    const viewer = await member();
    const office = await insertOffice(db());
    const person = await insertPerson(db());
    const live = await insertPost(db(), { authorId: author.id, caption: 'Fixture marker words.' });
    await insertPostMedia(db(), { postId: live.id });
    await insertPostTag(db(), { postId: live.id, targetType: 'office', targetId: office.id });
    await insertPostTag(db(), { postId: live.id, targetType: 'person', targetId: person.id });
    const share = await insertOfficeShare(db(), { authorId: author.id, officeId: office.id });
    await insertComment(db(), { postId: live.id, authorId: viewer.id });
    const repost = await insertRepost(db(), { authorId: author.id, original: live });

    for (const auth of [null, viewer.auth, author.auth]) {
      for (const path of [
        `/v1/offices/${office.id}/posts`,
        `/v1/people/${person.id}/posts`,
        '/v1/explore',
        '/v1/landing',
      ]) {
        const text = JSON.stringify(await ok(await get(path, auth)));
        expect(text, path).not.toContain(live.id);
        expect(text, path).not.toContain('Fixture marker words.');
        expect(text, path).not.toContain('"type":"post"');
      }
    }
    LandingHighlightsSchema.parse(await ok(await get('/v1/landing')));
    // A place that is not there is still not found.
    expect((await get(`/v1/offices/${newId()}/posts`)).status).toBe(404);
    expect((await get(`/v1/people/${newId()}/posts`)).status).toBe(404);

    const grid = `/v1/users/${author.handle}/posts`;
    for (const auth of [null, viewer.auth]) {
      expect(await ok(await get(grid, auth))).toEqual({ items: [], nextCursor: null });
      const profile = UserProfileSchema.parse(
        await ok(await get(`/v1/users/${author.handle}`, auth)),
      );
      expect(profile.counts.posts).toBe(0);
      expect((await get(`/v1/posts/${live.id}`, auth)).status).toBe(404);
      expect((await get(`/v1/posts/${live.id}/comments`, auth)).status).toBe(404);
    }

    const own = PostViewPageSchema.parse(await ok(await get(grid, author.auth)));
    expect(own.items.map((item) => item.id).sort()).toEqual([live.id, share.id].sort());
    const self = UserProfileSchema.parse(
      await ok(await get(`/v1/users/${author.handle}`, author.auth)),
    );
    expect(self.counts.posts).toBe(2);
    PostViewSchema.parse(await ok(await get(`/v1/posts/${live.id}`, author.auth)));
    const thread = CommentViewPageSchema.parse(
      await ok(await get(`/v1/posts/${live.id}/comments`, author.auth)),
    );
    expect(thread.items).toHaveLength(1);
    // A repost would show another's post.
    expect((await get(`/v1/posts/${repost.id}`, author.auth)).status).toBe(404);
  });

  it('keeps a message that shared a post, without the post, and takes no other', async () => {
    const viewer = await member();
    const other = await member();
    const shared = await insertPost(db());
    const office = await insertOffice(db());
    const conversation = await insertConversation(db(), { users: [viewer.id, other.id] });
    await insertMessage(db(), {
      conversationId: conversation.id,
      senderId: other.id,
      shared: { type: 'post', id: shared.id },
    });
    const path = `/v1/conversations/${conversation.id}/messages`;
    const page = ListMessagesResponseSchema.parse(await ok(await get(path, viewer.auth)));
    expect(page.items.map((item) => item.shared)).toEqual([{ type: 'post', post: null }]);

    const id = () => idAt(testApp.deps.clock.now());
    await refused(
      await post(path, viewer.auth, { id: id(), shared: { type: 'post', id: shared.id } }),
      'shared_item_unavailable',
    );
    expect(
      (await post(path, viewer.auth, { id: id(), shared: { type: 'office', id: office.id } }))
        .status,
    ).toBe(201);
    expect((await post(path, viewer.auth, { id: id(), body: 'Fixture words.' })).status).toBe(201);
  });

  it('lists and counts no notice about a post, and every other one', async () => {
    const viewer = await member();
    const actor = await member();
    const own = await insertPost(db(), { authorId: viewer.id });
    const comment = await insertComment(db(), { postId: own.id, authorId: actor.id });
    const base = { userId: viewer.id, actorId: actor.id };
    const ofComment = { type: 'comment', id: comment.id, post_id: own.id };
    for (const row of [
      { ...base, type: 'like', target: { type: 'post', id: own.id } },
      { ...base, type: 'tag', target: { type: 'post', id: own.id } },
      { ...base, type: 'repost', target: { type: 'post', id: own.id } },
      { ...base, type: 'comment', target: ofComment },
      { ...base, type: 'reply', target: ofComment },
      {
        userId: viewer.id,
        type: 'account_notice',
        target: {
          type: 'user',
          id: viewer.id,
          notice: 'post_failed',
          subject_type: 'post',
          subject_id: own.id,
        },
      },
      { ...base, type: 'follow', target: { type: 'user', id: viewer.id } },
    ] as const) {
      await insertNotification(db(), row);
    }
    const page = NotificationsPageSchema.parse(
      await ok(await get('/v1/notifications', viewer.auth)),
    );
    expect([...page.pinned, ...page.items].map((item) => item.type)).toEqual(['follow']);
    const me = MeSchema.parse(await ok(await get('/v1/me', viewer.auth)));
    expect(me.unreadNotifications).toBe(1);
    expect(me.flags.postingOpen).toEqual({ enabled: false, message: null });
    expect(me.flags.sharesOpen).toEqual({ enabled: false, message: null });
    expect(me.flags.uploadsOpen.enabled).toBe(true);

    setFeedOpen(true);
    const open = MeSchema.parse(await ok(await get('/v1/me', viewer.auth)));
    expect(open.unreadNotifications).toBe(7);
  });

  it('still draws the card of a share, which names no earlier one', async () => {
    const viewer = await member();
    const office = await insertOffice(db());
    await insertOfficeShare(db(), { authorId: viewer.id, officeId: office.id });
    for (const auth of [null, viewer.auth]) {
      const preview = SharePreviewSchema.parse(
        await ok(await get(`/v1/shares/preview?type=office&key=${office.id}`, auth)),
      );
      expect(preview).toMatchObject({
        shared: { type: 'office', key: office.id, state: 'ok' },
        refusal: null,
        earlier: null,
        open: false,
      });
    }
  });

  it('answers every address of a post with one page that says nothing of it', async () => {
    const author = await member();
    const live = await insertPost(db(), { authorId: author.id, caption: 'Fixture marker words.' });
    await insertPostMedia(db(), { postId: live.id });
    const removed = await insertPost(db(), { status: 'removed' });
    const repost = await insertRepost(db(), { original: live });

    const bodies = new Set<string>();
    for (const id of [live.id, removed.id, repost.id, newId(), 'not-a-uuid']) {
      const response = await get(`/p/${id}`);
      expect(response.status, id).toBe(410);
      expect(response.headers.get('x-robots-tag')).toBe('noindex');
      expect(response.headers.get('content-type')).toContain('text/html');
      const html = (await response.text()).replaceAll(/nonce="[^"]*"/g, '');
      expect(html).toContain(`<title>${NEUTRAL} |`);
      expect(html).toContain('noindex');
      expect(html).not.toContain('Fixture marker words.');
      expect(html).not.toContain(author.handle);
      expect(html).not.toContain(author.name);
      expect(html).not.toContain('og:image" content="https://app.example.test/og/post');
      bodies.add(html);
    }
    expect(bodies.size).toBe(1);
    expect((await get(`/p/${live.id}`, author.cookie)).status).toBe(410);
    // The same address with a slash at its end is the same page.
    for (const id of [live.id, newId()]) {
      const response = await get(`/p/${id}/`);
      expect(response.status).toBe(410);
      expect(response.headers.get('x-robots-tag')).toBe('noindex');
      bodies.add((await response.text()).replaceAll(/nonce="[^"]*"/g, ''));
    }
    expect(bodies.size).toBe(1);
  });

  it('serves no preview and no file of a post, and still every other picture', async () => {
    const author = await member();
    const live = await insertPost(db(), { authorId: author.id });
    const media = await insertPostMedia(db(), { postId: live.id, withObject: true });
    expect((await get(`/og/post/${live.id}.png`)).status).toBe(404);
    expect((await get(`/m/${media.objectKey}`)).status).toBe(404);

    const avatar = `avatars/${author.id}/${newId()}/320.jpg`;
    await putTestObject('media', avatar, new TextEncoder().encode('fixture'), 'image/jpeg');
    await db().update(users).set({ avatarKey: avatar }).where(eq(users.id, author.id));
    expect((await get(`/m/${avatar}`)).status).toBe(302);

    setFeedOpen(true);
    expect((await get(`/m/${media.objectKey}`)).status).toBe(302);
  });
});
