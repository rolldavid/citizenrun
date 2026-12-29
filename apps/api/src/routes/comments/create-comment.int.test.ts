import { comments, moderationFlags, posts } from '@citizenrun/db';
import {
  insertBlock,
  insertComment,
  insertPost,
  insertRateCounter,
  insertRepost,
  insertUser,
  makeComment,
  withFeedOpen,
} from '@citizenrun/db/testing';
import { CommentViewSchema, ERROR_CODES, ErrorEnvelopeSchema, LIMITS } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FIXTURE_SLUR } from '../../services/moderation/__fixtures__/keyword-lists.fixtures.ts';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { queuedJobs } from '../../testing/jobs.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';

// What the app does with the feed open; feed-closed.int.test.ts holds what it does without.
withFeedOpen();

vi.mock('../../services/moderation/keyword-lists/index.ts', async () => {
  const fixtures = await import('../../services/moderation/__fixtures__/keyword-lists.fixtures.ts');
  return { KEYWORD_LISTS: fixtures.FIXTURE_KEYWORD_LISTS };
});

// E-CMT-02: TEST-api-CMT, CTL-44 and CTL-62 for POST /v1/posts/:id/comments.
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UNKNOWN_ID = '00000000-0000-7000-8000-00000000ffff';
// comment.create: 20 a minute per user.
const COMMENTS_PER_MINUTE = 20;

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  const now = testApp.deps.clock.now();
  testApp.deps.clock.set(
    new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS + 5 * SECOND_MS),
  );
});

type Member = { id: string; auth: TestAuth };

/** A finished user `ageMs` old at the clock's time, signed in by bearer unless told otherwise. */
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

function send(postId: string, options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.post(`/v1/posts/${postId}/comments`, options);
}

async function expectEnvelope(response: TestResponse, code: ErrorCode): Promise<void> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  expect(response.headers.get('cache-control')).toBe('no-store');
  const body: unknown = await response.json();
  expect(ErrorEnvelopeSchema.safeParse(body).success).toBe(true);
  expect(body).toMatchObject({ error: { code, message: ERROR_CODES[code].message } });
}

async function fieldsOf(response: TestResponse): Promise<Record<string, string>> {
  expect(response.status).toBe(400);
  const body: { error: { code: string; fields: Record<string, string> } } = await response.json();
  expect(body.error.code).toBe('invalid_request');
  return body.error.fields;
}

async function commentRows(authorId: string) {
  return testApp.deps.db.select().from(comments).where(eq(comments.authorId, authorId));
}

async function counters(postId: string) {
  const [row] = await testApp.deps.db
    .select({ plain: posts.commentCount, ranked: posts.rankedCommentCount })
    .from(posts)
    .where(eq(posts.id, postId));
  return row;
}

/** The jobs of a queue whose payload names `id` as commentId or targetId. */
async function jobsFor(name: 'notify.event' | 'moderate.text' | 'moderate.release', id: string) {
  const jobs = await queuedJobs(testApp.deps.db, name);
  return jobs.filter((job) => JSON.stringify(job.data).includes(id));
}

/** `count` earlier comments by the user, the oldest at `oldest`, a second apart. */
async function priorComments(authorId: string, count: number, oldest: Date): Promise<void> {
  const post = await insertPost(testApp.deps.db);
  await testApp.deps.db.insert(comments).values(
    Array.from({ length: count }, (_, index) =>
      makeComment({
        postId: post.id,
        authorId,
        status: 'pending',
        createdAt: new Date(oldest.getTime() + index * SECOND_MS),
      }),
    ),
  );
}

describe('POST /v1/posts/:id/comments', () => {
  it('ok', async () => {
    const viewer = await member();
    const post = await insertPost(testApp.deps.db);
    const response = await send(post.id, { auth: viewer.auth, body: { body: 'Good point' } });
    expect(response.status).toBe(201);
    const view = CommentViewSchema.parse(await response.json());
    expect(view).toMatchObject({
      postId: post.id,
      parentId: null,
      body: 'Good point',
      status: 'live',
      replyCount: 0,
      replies: [],
      viewer: { canDelete: true },
    });
    expect(view.author.id).toBe(viewer.id);
    expect(view.createdAt).toBe(testApp.deps.clock.now().toISOString());
  });

  it('rejects invalid input', async () => {
    const viewer = await member();
    const post = await insertPost(testApp.deps.db);
    const auth = viewer.auth;
    expect(await fieldsOf(await send(post.id, { auth, body: {} }))).toHaveProperty('body');
    expect(await fieldsOf(await send(post.id, { auth, body: { body: 7 } }))).toHaveProperty('body');
    expect(await fieldsOf(await send(post.id, { auth, body: { body: '   ' } }))).toHaveProperty(
      'body',
    );
    expect(
      await fieldsOf(await send(post.id, { auth, body: { body: 'x', parentId: 'nope' } })),
    ).toHaveProperty('parentId');
    expect(await fieldsOf(await send('not-a-uuid', { auth, body: { body: 'x' } }))).toHaveProperty(
      'id',
    );
    const unknownKey = await send(post.id, { auth, body: { body: 'Kept', status: 'held' } });
    expect(unknownKey.status).toBe(201);
    expect((await commentRows(viewer.id)).map((row) => row.status)).toEqual(['live']);
  });

  it('envelope on every error', async () => {
    const viewer = await member();
    const post = await insertPost(testApp.deps.db);
    await expectEnvelope(await send(post.id, { body: { body: 'x' } }), 'unauthenticated');
    await expectEnvelope(await send(post.id, { auth: viewer.auth, body: {} }), 'invalid_request');
    await expectEnvelope(
      await send(UNKNOWN_ID, { auth: viewer.auth, body: { body: 'x' } }),
      'not_found',
    );
    await expectEnvelope(
      await send(post.id, { auth: viewer.auth, body: { body: 'x', parentId: UNKNOWN_ID } }),
      'invalid_parent',
    );
  });

  it('requires a session', async () => {
    const post = await insertPost(testApp.deps.db);
    await expectEnvelope(await send(post.id, { body: { body: 'x' } }), 'unauthenticated');
    const row = await insertUser(testApp.deps.db);
    const now = testApp.deps.clock.now();
    const expired = await signIn(testApp.deps.db, row, 'bearer', {
      authenticatedAt: new Date(now.getTime() - 100 * DAY_MS),
      expiresAt: new Date(now.getTime() - MINUTE_MS),
    });
    await expectEnvelope(
      await send(post.id, { auth: expired, body: { body: 'x' } }),
      'unauthenticated',
    );
    expect(await commentRows(row.id)).toHaveLength(0);
  });

  it('needs finished onboarding', async () => {
    const post = await insertPost(testApp.deps.db);
    const viewer = await member(30 * DAY_MS, { onboardingStep: 'issues', onboardedAt: null });
    await expectEnvelope(
      await send(post.id, { auth: viewer.auth, body: { body: 'x' } }),
      'onboarding_incomplete',
    );
    expect(await commentRows(viewer.id)).toHaveLength(0);
  });

  it('checks origin on cookie writes', async () => {
    const post = await insertPost(testApp.deps.db);
    const viewer = await member(30 * DAY_MS, {}, 'cookie');
    const body = { body: 'From the web' };
    await expectEnvelope(
      await send(post.id, { auth: viewer.auth, body, origin: null }),
      'origin_rejected',
    );
    await expectEnvelope(
      await send(post.id, { auth: viewer.auth, body, origin: 'https://evil.example.test' }),
      'origin_rejected',
    );
    await expectEnvelope(
      await send(post.id, { auth: viewer.auth, body, client: 'ios/1.4.0' }),
      'origin_rejected',
    );
    expect(await commentRows(viewer.id)).toHaveLength(0);
    expect((await send(post.id, { auth: viewer.auth, body })).status).toBe(201);
    const bearer = await member();
    expect((await send(post.id, { auth: bearer.auth, body, origin: null })).status).toBe(201);
  });

  it('suspended accounts cannot write', async () => {
    const post = await insertPost(testApp.deps.db);
    const viewer = await member(30 * DAY_MS, {
      status: 'suspended',
      suspendedAt: testApp.deps.clock.now(),
      suspendedReason: 'other',
    });
    await expectEnvelope(
      await send(post.id, { auth: viewer.auth, body: { body: 'x' } }),
      'account_suspended',
    );
    expect(await commentRows(viewer.id)).toHaveLength(0);
    const read = await testApp.request.get(`/v1/posts/${post.id}/comments`, { auth: viewer.auth });
    expect(read.status).toBe(200);
  });

  it('hides what the viewer may not see', async () => {
    const viewer = await member();
    const blocker = await member();
    await insertBlock(testApp.deps.db, { blockerId: blocker.id, blockedId: viewer.id });
    const body = { body: 'x' };
    const missing = await (await send(UNKNOWN_ID, { auth: viewer.auth, body })).text();
    const targets = [
      await insertPost(testApp.deps.db, { status: 'held' }),
      await insertPost(testApp.deps.db, { status: 'removed' }),
      await insertPost(testApp.deps.db, { status: 'processing' }),
      await insertPost(testApp.deps.db, { authorId: blocker.id }),
    ];
    for (const target of targets) {
      const response = await send(target.id, { auth: viewer.auth, body });
      expect(response.status).toBe(404);
      expect(await response.text()).toBe(missing);
    }
    expect(await commentRows(viewer.id)).toHaveLength(0);
  });

  it('rate-limited', async () => {
    const viewer = await member();
    const post = await insertPost(testApp.deps.db);
    const now = testApp.deps.clock.now();
    const windowStart = new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${viewer.id}:comment:1m`,
      windowStart,
      count: COMMENTS_PER_MINUTE,
    });
    const response = await send(post.id, { auth: viewer.auth, body: { body: 'x' } });
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + MINUTE_MS - now.getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
    expect(await commentRows(viewer.id)).toHaveLength(0);
  });

  it('a comment moves comment_count and raises comment_live', async () => {
    const viewer = await member();
    const post = await insertPost(testApp.deps.db);
    const response = await send(post.id, { auth: viewer.auth, body: { body: 'Agreed' } });
    expect(response.status).toBe(201);
    const view = CommentViewSchema.parse(await response.json());
    expect(view.status).toBe('live');
    expect(await counters(post.id)).toEqual({ plain: 1, ranked: 1 });
    const events = await jobsFor('notify.event', view.id);
    expect(events.map((job) => job.data)).toEqual([{ event: 'comment_live', commentId: view.id }]);
    expect(await jobsFor('moderate.text', view.id)).toHaveLength(0);
    expect(await jobsFor('moderate.release', view.id)).toHaveLength(0);
  });

  it('a reply to a reply is 422 invalid_parent', async () => {
    const viewer = await member();
    const post = await insertPost(testApp.deps.db);
    const top = await insertComment(testApp.deps.db, { postId: post.id });
    const reply = await insertComment(testApp.deps.db, { postId: post.id, parentId: top.id });
    await expectEnvelope(
      await send(post.id, { auth: viewer.auth, body: { body: 'x', parentId: reply.id } }),
      'invalid_parent',
    );
    const ok = await send(post.id, { auth: viewer.auth, body: { body: 'x', parentId: top.id } });
    expect(ok.status).toBe(201);
    expect(CommentViewSchema.parse(await ok.json()).parentId).toBe(top.id);
    expect(await commentRows(viewer.id)).toHaveLength(1);
  });

  it('a parent on another post is 422', async () => {
    const viewer = await member();
    const post = await insertPost(testApp.deps.db);
    const elsewhere = await insertComment(testApp.deps.db);
    await expectEnvelope(
      await send(post.id, { auth: viewer.auth, body: { body: 'x', parentId: elsewhere.id } }),
      'invalid_parent',
    );
    expect(await commentRows(viewer.id)).toHaveLength(0);
  });

  it('a parent the viewer cannot see is 422', async () => {
    const viewer = await member();
    const blocked = await member();
    await insertBlock(testApp.deps.db, { blockerId: viewer.id, blockedId: blocked.id });
    const post = await insertPost(testApp.deps.db);
    const parents = [
      await insertComment(testApp.deps.db, { postId: post.id, authorId: blocked.id }),
      await insertComment(testApp.deps.db, { postId: post.id, status: 'pending' }),
      await insertComment(testApp.deps.db, { postId: post.id, status: 'held' }),
      await insertComment(testApp.deps.db, { postId: post.id, status: 'removed' }),
    ];
    for (const parent of parents) {
      await expectEnvelope(
        await send(post.id, { auth: viewer.auth, body: { body: 'x', parentId: parent.id } }),
        'invalid_parent',
      );
    }
    expect(await commentRows(viewer.id)).toHaveLength(0);
  });

  it("a 3-day-old account's comment is pending, visible to its author only, and moves no counter", async () => {
    const viewer = await member(3 * DAY_MS);
    const other = await member();
    const post = await insertPost(testApp.deps.db);
    const response = await send(post.id, { auth: viewer.auth, body: { body: 'Hello all' } });
    expect(response.status).toBe(201);
    const view = CommentViewSchema.parse(await response.json());
    expect(view.status).toBe('pending');
    expect(await counters(post.id)).toEqual({ plain: 0, ranked: 0 });
    expect(await jobsFor('notify.event', view.id)).toHaveLength(0);
    const screens = await jobsFor('moderate.text', view.id);
    expect(screens.map((job) => job.data)).toEqual([
      { kind: 'comment', targetId: view.id, reason: 'new_account' },
    ]);
    const releases = await jobsFor('moderate.release', view.id);
    expect(releases.map((job) => job.data)).toEqual([{ kind: 'comment', targetId: view.id }]);
    // Both jobs were written by the insert's transaction, the release 10 seconds out.
    const [timing] = await testApp.deps.db.execute<{ delay: number; sameTx: boolean }>(
      sql`select extract(epoch from (r.start_after - r.created_on))::int as delay,
                 (r.created_on = t.created_on) as "sameTx"
          from pgboss.job r, pgboss.job t
          where r.id = ${releases[0]?.id ?? UNKNOWN_ID}::uuid and t.id = ${screens[0]?.id ?? UNKNOWN_ID}::uuid`,
      'objects',
    );
    expect(timing).toEqual({ delay: 10, sameTx: true });

    const own = await testApp.request.get(`/v1/posts/${post.id}/comments`, { auth: viewer.auth });
    expect(JSON.stringify(await own.json())).toContain(view.id);
    const others = await testApp.request.get(`/v1/posts/${post.id}/comments`, {
      auth: other.auth,
    });
    expect(JSON.stringify(await others.json())).not.toContain(view.id);
  });

  it('a keyword comment is pending with a flag and no release', async () => {
    const viewer = await member();
    const post = await insertPost(testApp.deps.db);
    const response = await send(post.id, {
      auth: viewer.auth,
      body: { body: `you are a ${FIXTURE_SLUR}` },
    });
    expect(response.status).toBe(201);
    const view = CommentViewSchema.parse(await response.json());
    expect(view.status).toBe('pending');
    const flags = await testApp.deps.db
      .select()
      .from(moderationFlags)
      .where(eq(moderationFlags.targetId, view.id));
    expect(flags).toHaveLength(1);
    expect(flags[0]).toMatchObject({
      targetType: 'comment',
      field: null,
      source: 'keyword',
      label: 'slurs',
      verdict: 'hold',
    });
    const screens = await jobsFor('moderate.text', view.id);
    expect(screens.map((job) => job.data)).toEqual([
      { kind: 'comment', targetId: view.id, reason: 'keyword' },
    ]);
    expect(await jobsFor('moderate.release', view.id)).toHaveLength(0);
    expect(await counters(post.id)).toEqual({ plain: 0, ranked: 0 });
  });

  it("a new account's link is 422 links_not_allowed", async () => {
    const viewer = await member(3 * DAY_MS);
    const post = await insertPost(testApp.deps.db);
    await expectEnvelope(
      await send(post.id, { auth: viewer.auth, body: { body: 'see example.com' } }),
      'links_not_allowed',
    );
    expect(await commentRows(viewer.id)).toHaveLength(0);
    const established = await member();
    const ok = await send(post.id, { auth: established.auth, body: { body: 'see example.com' } });
    expect(ok.status).toBe(201);
  });

  it('the 31st comment of a new account and the 201st of an established one are 429', async () => {
    const post = await insertPost(testApp.deps.db);
    const now = testApp.deps.clock.now();
    const oldest = new Date(now.getTime() - 23 * HOUR_MS);
    const cases = [
      [3 * DAY_MS, LIMITS.commentsPerDay.newAccount],
      [30 * DAY_MS, LIMITS.commentsPerDay.established],
    ] as const;
    for (const [age, limit] of cases) {
      const viewer = await member(age);
      await priorComments(viewer.id, limit - 1, oldest);
      const last = await send(post.id, { auth: viewer.auth, body: { body: 'one more' } });
      expect(last.status).toBe(201);
      const response = await send(post.id, { auth: viewer.auth, body: { body: 'too many' } });
      await expectEnvelope(response, 'daily_limit_reached');
      const wait = Math.ceil((oldest.getTime() + DAY_MS - now.getTime()) / SECOND_MS);
      expect(response.headers.get('retry-after')).toBe(String(wait));
      expect(await commentRows(viewer.id)).toHaveLength(limit);
    }
  });

  it('a blocked pair is 404', async () => {
    const viewer = await member();
    const author = await member();
    const post = await insertPost(testApp.deps.db, { authorId: author.id });
    await insertBlock(testApp.deps.db, { blockerId: viewer.id, blockedId: author.id });
    await expectEnvelope(
      await send(post.id, { auth: viewer.auth, body: { body: 'x' } }),
      'not_found',
    );
    const other = await member();
    const second = await insertPost(testApp.deps.db, { authorId: other.id });
    await insertBlock(testApp.deps.db, { blockerId: other.id, blockedId: viewer.id });
    await expectEnvelope(
      await send(second.id, { auth: viewer.auth, body: { body: 'x' } }),
      'not_found',
    );
    expect(await commentRows(viewer.id)).toHaveLength(0);
  });

  it('commenting on a repost stores the comment on the original', async () => {
    const viewer = await member();
    const original = await insertPost(testApp.deps.db);
    const repost = await insertRepost(testApp.deps.db, { original });
    const response = await send(repost.id, { auth: viewer.auth, body: { body: 'On the repost' } });
    expect(response.status).toBe(201);
    const view = CommentViewSchema.parse(await response.json());
    expect(view.postId).toBe(original.id);
    expect((await commentRows(viewer.id))[0]?.postId).toBe(original.id);
    expect(await counters(original.id)).toEqual({ plain: 1, ranked: 1 });
    expect(await counters(repost.id)).toEqual({ plain: 0, ranked: 0 });
  });

  it("the viewer's own held post is 404 and their own live post accepts comments", async () => {
    const viewer = await member();
    const held = await insertPost(testApp.deps.db, { authorId: viewer.id, status: 'held' });
    await expectEnvelope(
      await send(held.id, { auth: viewer.auth, body: { body: 'x' } }),
      'not_found',
    );
    const live = await insertPost(testApp.deps.db, { authorId: viewer.id });
    const response = await send(live.id, { auth: viewer.auth, body: { body: 'My own' } });
    expect(response.status).toBe(201);
    expect(CommentViewSchema.parse(await response.json()).viewer.canDelete).toBe(true);
  });

  it('posting_open off is 403 posting_paused', async () => {
    const viewer = await member();
    const post = await insertPost(testApp.deps.db);
    await testApp.deps.db.execute(
      sql`update app_flags set enabled = false where key = 'posting_open'`,
    );
    await expectEnvelope(
      await send(post.id, { auth: viewer.auth, body: { body: 'x' } }),
      'posting_paused',
    );
    expect(await commentRows(viewer.id)).toHaveLength(0);
  });

  it('an author with no consent row can comment', async () => {
    const viewer = await member(3 * DAY_MS);
    const [consents] = await testApp.deps.db.execute<{ n: number }>(
      sql`select count(*)::int as n from user_consents where user_id = ${viewer.id}`,
      'objects',
    );
    expect(consents?.n).toBe(0);
    const post = await insertPost(testApp.deps.db);
    const response = await send(post.id, { auth: viewer.auth, body: { body: 'No consent row' } });
    expect(response.status).toBe(201);
  });

  it('a body over 1,000 code points is 400 too_long', async () => {
    const viewer = await member();
    const post = await insertPost(testApp.deps.db);
    const over = await send(post.id, {
      auth: viewer.auth,
      body: { body: 'a'.repeat(LIMITS.commentChars + 1) },
    });
    expect(await fieldsOf(over)).toEqual({ body: 'too_long' });
    const wide = await send(post.id, {
      auth: viewer.auth,
      body: { body: '\u{1F5F3}'.repeat(LIMITS.commentChars) },
    });
    expect(wide.status).toBe(201);
    expect(await commentRows(viewer.id)).toHaveLength(1);
  });

  it('a body of bidirectional controls only is 400 too_short', async () => {
    const viewer = await member();
    const post = await insertPost(testApp.deps.db);
    const response = await send(post.id, {
      auth: viewer.auth,
      body: { body: '‮⁦' },
    });
    expect(await fieldsOf(response)).toEqual({ body: 'too_short' });
    const kept = await send(post.id, { auth: viewer.auth, body: { body: 'a‮b' } });
    expect(CommentViewSchema.parse(await kept.json()).body).toBe('ab');
  });

  it('the body is never logged', async () => {
    const viewer = await member();
    const post = await insertPost(testApp.deps.db);
    const marker = `comment-marker-${post.id}`;
    const response = await send(post.id, { auth: viewer.auth, body: { body: marker } });
    expect(response.status).toBe(201);
    expect(testApp.logs.length).toBeGreaterThan(0);
    for (const line of testApp.logs) {
      expect(line.raw).not.toContain(marker);
    }
  });
});
