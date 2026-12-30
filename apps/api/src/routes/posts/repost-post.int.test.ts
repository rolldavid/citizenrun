import { comments, moderationFlags, posts } from '@citizenrun/db';
import {
  insertBlock,
  insertOfficeShare,
  insertPost,
  insertRateCounter,
  insertRepost,
  insertUser,
  withFeedOpen,
} from '@citizenrun/db/testing';
import {
  ERROR_CODES,
  ErrorEnvelopeSchema,
  JOB_PAYLOADS,
  LIMITS,
  PostViewSchema,
} from '@citizenrun/shared';
import type { ErrorCode, JobName, PostView } from '@citizenrun/shared';
import { marker } from '@citizenrun/shared/testing';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flagsOf } from '../../deps.ts';
import { FIXTURE_THREAT } from '../../services/moderation/__fixtures__/keyword-lists.fixtures.ts';
import { insertRepostInTx } from '../../services/posts/repost.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { signIn } from '../../testing/auth.ts';
import { queuedJobs } from '../../testing/jobs.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';

// What the app does with the feed open; feed-closed.int.test.ts holds what it does without.
withFeedOpen();

vi.mock('../../services/moderation/keyword-lists/index.ts', async () => {
  const fixtures = await import('../../services/moderation/__fixtures__/keyword-lists.fixtures.ts');
  return { KEYWORD_LISTS: fixtures.FIXTURE_KEYWORD_LISTS };
});

// E-POST-07: TEST-api-POST and INV-30 for POST /v1/posts/:id/repost.
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UNKNOWN_ID = '00000000-0000-7000-8000-00000000ffff';
// post.create: 10 a minute per user.
const POSTS_PER_MINUTE = 10;
const JOBS: readonly JobName[] = ['notify.event', 'moderate.text', 'moderate.release'];

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  // Five seconds into a minute, so no case crosses a minute window.
  const at = testApp.deps.clock.now();
  testApp.deps.clock.set(
    new Date(Math.floor(at.getTime() / MINUTE_MS) * MINUTE_MS + 5 * SECOND_MS),
  );
});

function now(): Date {
  return testApp.deps.clock.now();
}

function ago(ms: number): Date {
  return new Date(now().getTime() - ms);
}

/** A finished user `ageMs` old at the clock's time, signed in by bearer unless told otherwise. */
async function member(
  ageMs: number = 30 * DAY_MS,
  overrides: Parameters<typeof insertUser>[1] = {},
  kind: 'bearer' | 'cookie' = 'bearer',
): Promise<{ userId: string; auth: TestAuth }> {
  const createdAt = ago(ageMs);
  const row = await insertUser(testApp.deps.db, {
    createdAt,
    onboardedAt: createdAt,
    ...overrides,
  });
  return { userId: row.id, auth: await signIn(testApp.deps.db, row, kind) };
}

/** A live post by an established author of its own. */
async function original(overrides: Parameters<typeof insertPost>[1] = {}) {
  const author = await insertUser(testApp.deps.db, { createdAt: ago(30 * DAY_MS) });
  return insertPost(testApp.deps.db, { authorId: author.id, ...overrides });
}

function repost(
  id: string,
  body: unknown,
  options: TestRequestOptions = {},
): Promise<TestResponse> {
  return testApp.request.post(`/v1/posts/${id}/repost`, { body, ...options });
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

async function expectPost(response: TestResponse, status: 200 | 201): Promise<PostView> {
  expect(response.status).toBe(status);
  return PostViewSchema.parse(await response.json());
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

async function rowsOf(authorId: string) {
  return testApp.deps.db.select().from(posts).where(eq(posts.authorId, authorId));
}

async function jobData(name: JobName): Promise<unknown[]> {
  return (await queuedJobs(testApp.deps.db, name)).map((job) => job.data);
}

async function closeSwitch(key: string): Promise<void> {
  await testApp.deps.db.execute(sql`update app_flags set enabled = false where key = ${key}`);
  flagsOf(testApp.deps).invalidate();
}

describe('POST /v1/posts/:id/repost', () => {
  it('ok', async () => {
    const post = await original();
    const { userId, auth } = await member();
    const view = await expectPost(await repost(post.id, {}, { auth }), 201);
    expect(view).toMatchObject({
      kind: 'repost',
      status: 'live',
      caption: null,
      viewer: { isAuthor: true },
      repostOf: { id: post.id },
    });
    expect(view.author.id).toBe(userId);
    const [row] = await rowsOf(userId);
    expect(row?.createdAt.toISOString()).toBe(now().toISOString());
  });

  it('rejects invalid input', async () => {
    const post = await original();
    const { userId, auth } = await member();
    const invalid: [string, unknown, string][] = [
      ['not-a-uuid', {}, 'id'],
      [post.id, { note: 5 }, 'note'],
      [post.id, { note: 'a'.repeat(LIMITS.repostNoteChars + 1) }, 'note'],
    ];
    for (const [id, body, field] of invalid) {
      const text = await expectEnvelope(await repost(id, body, { auth }), 'invalid_request');
      expect(
        Object.keys((JSON.parse(text) as { error: { fields: object } }).error.fields),
      ).toContain(field);
    }
    expect(await rowsOf(userId)).toHaveLength(0);
    // An unknown key is dropped and never stored.
    const view = await expectPost(
      await repost(post.id, { status: 'held', secret: marker() }, { auth }),
      201,
    );
    expect(view.status).toBe('live');
    expect(JSON.stringify(view)).not.toContain('secret');
  });

  it('envelope on every error', async () => {
    await expectEnvelope(await repost(UNKNOWN_ID, {}), 'unauthenticated');
    const { userId, auth } = await member();
    await expectEnvelope(await repost('x', {}, { auth }), 'invalid_request');
    await expectEnvelope(await repost(UNKNOWN_ID, {}, { auth }), 'not_found');
    const own = await insertPost(testApp.deps.db, { authorId: userId });
    await expectEnvelope(await repost(own.id, {}, { auth }), 'repost_not_allowed');
  });

  it('requires a session', async () => {
    const post = await original();
    await expectEnvelope(await repost(post.id, {}), 'unauthenticated');
    const row = await insertUser(testApp.deps.db);
    const expired = await signIn(testApp.deps.db, row, 'bearer', {
      authenticatedAt: ago(100 * DAY_MS),
      expiresAt: ago(MINUTE_MS),
    });
    await expectEnvelope(await repost(post.id, {}, { auth: expired }), 'unauthenticated');
    expect(await counters(post.id)).toEqual({ plain: 0, ranked: 0 });
  });

  it('needs finished onboarding', async () => {
    const post = await original();
    const { userId, auth } = await member(30 * DAY_MS, {
      onboardingStep: 'issues',
      onboardedAt: null,
    });
    await expectEnvelope(await repost(post.id, {}, { auth }), 'onboarding_incomplete');
    expect(await rowsOf(userId)).toHaveLength(0);
  });

  it('checks origin on cookie writes', async () => {
    const post = await original();
    const { userId, auth } = await member(30 * DAY_MS, {}, 'cookie');
    await expectEnvelope(await repost(post.id, {}, { auth, origin: null }), 'origin_rejected');
    await expectEnvelope(
      await repost(post.id, {}, { auth, origin: 'https://evil.example.test' }),
      'origin_rejected',
    );
    await expectEnvelope(
      await repost(post.id, {}, { auth, client: 'ios/1.4.0' }),
      'origin_rejected',
    );
    expect(await rowsOf(userId)).toHaveLength(0);
    await expectPost(await repost(post.id, {}, { auth }), 201);
    const bearer = await member();
    await expectPost(await repost(post.id, {}, { auth: bearer.auth, origin: null }), 201);
    expect(await counters(post.id)).toEqual({ plain: 2, ranked: 2 });
  });

  it('suspended accounts cannot write', async () => {
    const post = await original();
    const { userId, auth } = await member(30 * DAY_MS, {
      status: 'suspended',
      suspendedAt: now(),
      suspendedReason: 'other',
    });
    await expectEnvelope(await repost(post.id, {}, { auth }), 'account_suspended');
    expect(await rowsOf(userId)).toHaveLength(0);
    expect(await counters(post.id)).toEqual({ plain: 0, ranked: 0 });
  });

  it('hides what the viewer may not see', async () => {
    const { userId, auth } = await member();
    const held = await original({ status: 'held' });
    const processing = await insertPost(testApp.deps.db, {
      authorId: userId,
      status: 'processing',
    });
    const unknown = await expectEnvelope(await repost(UNKNOWN_ID, {}, { auth }), 'not_found');
    expect(await expectEnvelope(await repost(held.id, {}, { auth }), 'not_found')).toBe(unknown);
    // The viewer's own processing post is not visible either, so it is missing, not refused.
    expect(await expectEnvelope(await repost(processing.id, {}, { auth }), 'not_found')).toBe(
      unknown,
    );
    expect(await rowsOf(userId)).toHaveLength(1);
  });

  it('rate-limited', async () => {
    const post = await original();
    const { userId, auth } = await member();
    const windowStart = new Date(Math.floor(now().getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${userId}:post:1m`,
      windowStart,
      count: POSTS_PER_MINUTE,
    });
    const response = await repost(post.id, {}, { auth });
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + MINUTE_MS - now().getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
    expect(await rowsOf(userId)).toHaveLength(0);
  });

  it('repeat is safe', async () => {
    const post = await original();
    const { userId, auth } = await member();
    const first = await expectPost(await repost(post.id, {}, { auth }), 201);
    for (let call = 0; call < 2; call += 1) {
      const again = await expectPost(
        await repost(post.id, { note: 'Another note.' }, { auth }),
        200,
      );
      expect(again).toEqual(first);
    }
    expect(await rowsOf(userId)).toHaveLength(1);
    expect(await counters(post.id)).toEqual({ plain: 1, ranked: 1 });
  });

  it('a repost of a post is live and moves both counters for an established reposter', async () => {
    const post = await original();
    const { userId, auth } = await member();
    const view = await expectPost(await repost(post.id, {}, { auth }), 201);
    const [row] = await rowsOf(userId);
    expect(row).toMatchObject({
      id: view.id,
      kind: 'repost',
      repostOf: post.id,
      sharedOfficeId: null,
      status: 'live',
      caption: null,
    });
    expect(await counters(post.id)).toEqual({ plain: 1, ranked: 1 });
    expect(await jobData('notify.event')).toEqual([{ event: 'repost', repostId: view.id }]);
    expect(await jobData('moderate.text')).toEqual([]);
    expect(view.repostOf?.counts.reposts).toBe(1);
  });

  it("a new account's repost moves only repost_count", async () => {
    const post = await original();
    const { auth } = await member(2 * DAY_MS);
    const view = await expectPost(await repost(post.id, {}, { auth }), 201);
    expect(view.status).toBe('live');
    expect(await counters(post.id)).toEqual({ plain: 1, ranked: 0 });
  });

  it('a repost of a repost points at the original', async () => {
    const post = await original();
    const first = await member();
    const r1 = await expectPost(await repost(post.id, {}, { auth: first.auth }), 201);
    const second = await member();
    const r2 = await expectPost(await repost(r1.id, {}, { auth: second.auth }), 201);
    const [row] = await rowsOf(second.userId);
    expect(row?.repostOf).toBe(post.id);
    expect(r2.repostOf?.id).toBe(post.id);
    expect(await counters(post.id)).toEqual({ plain: 2, ranked: 2 });
    expect(await counters(r1.id)).toEqual({ plain: 0, ranked: 0 });
  });

  it('a repeat returns the same row and moves nothing', async () => {
    const post = await original();
    const { userId, auth } = await member();
    const first = await expectPost(await repost(post.id, {}, { auth }), 201);
    const second = await expectPost(await repost(post.id, {}, { auth }), 200);
    expect(second.id).toBe(first.id);
    // By the id of the viewer's own repost too.
    expect((await expectPost(await repost(first.id, {}, { auth }), 200)).id).toBe(first.id);
    expect(await rowsOf(userId)).toHaveLength(1);
    expect(await counters(post.id)).toEqual({ plain: 1, ranked: 1 });
    expect(await jobData('notify.event')).toHaveLength(1);
  });

  it('refusals', async () => {
    const { userId, auth } = await member();
    const own = await insertPost(testApp.deps.db, { authorId: userId });
    await expectEnvelope(await repost(own.id, {}, { auth }), 'repost_not_allowed');
    // Another user's repost of the viewer's own post leads to the same original.
    const theirs = await insertRepost(testApp.deps.db, { original: own });
    await expectEnvelope(await repost(theirs.id, {}, { auth }), 'repost_not_allowed');
    const share = await insertOfficeShare(testApp.deps.db);
    await expectEnvelope(await repost(share.id, {}, { auth }), 'repost_not_allowed');
    // A held original answers as a missing post does, by its own id and through a live repost.
    const unknown = await expectEnvelope(await repost(UNKNOWN_ID, {}, { auth }), 'not_found');
    const live = await original();
    const liveRepost = await insertRepost(testApp.deps.db, { original: live });
    await testApp.deps.db.update(posts).set({ status: 'held' }).where(eq(posts.id, live.id));
    expect(await expectEnvelope(await repost(live.id, {}, { auth }), 'not_found')).toBe(unknown);
    expect(await expectEnvelope(await repost(liveRepost.id, {}, { auth }), 'not_found')).toBe(
      unknown,
    );
    expect(await rowsOf(userId)).toHaveLength(1);
    expect(await jobData('notify.event')).toEqual([]);
  });

  it('a blocked pair answers 404 both ways', async () => {
    const { userId, auth } = await member();
    const blocker = await insertUser(testApp.deps.db);
    await insertBlock(testApp.deps.db, { blockerId: blocker.id, blockedId: userId });
    const blocked = await insertUser(testApp.deps.db);
    await insertBlock(testApp.deps.db, { blockerId: userId, blockedId: blocked.id });
    const unknown = await expectEnvelope(await repost(UNKNOWN_ID, {}, { auth }), 'not_found');
    for (const author of [blocker, blocked]) {
      const post = await insertPost(testApp.deps.db, { authorId: author.id });
      expect(await expectEnvelope(await repost(post.id, {}, { auth }), 'not_found')).toBe(unknown);
      // Through a third user's repost of it as well.
      const relay = await insertRepost(testApp.deps.db, { original: post });
      expect(await expectEnvelope(await repost(relay.id, {}, { auth }), 'not_found')).toBe(unknown);
      expect(await counters(post.id)).toEqual({ plain: 1, ranked: 1 });
    }
    expect(await rowsOf(userId)).toHaveLength(0);
  });

  it('a note of 280 characters is kept and 281 is refused', async () => {
    const post = await original();
    const { userId, auth } = await member();
    const note = '\u{1F5F3}'.repeat(LIMITS.repostNoteChars);
    const view = await expectPost(await repost(post.id, { note }, { auth }), 201);
    expect(view.caption).toBe(note);
    expect((await rowsOf(userId))[0]?.caption).toBe(note);
    const other = await member();
    const text = await expectEnvelope(
      await repost(post.id, { note: 'a'.repeat(LIMITS.repostNoteChars + 1) }, { auth: other.auth }),
      'invalid_request',
    );
    expect(JSON.parse(text)).toMatchObject({ error: { fields: { note: 'too_long' } } });
    expect(await rowsOf(other.userId)).toHaveLength(0);
  });

  it("a new account's note waits for screening", async () => {
    const post = await original();
    const { userId, auth } = await member(2 * DAY_MS);
    const view = await expectPost(await repost(post.id, { note: 'Worth a read.' }, { auth }), 201);
    expect(view.status).toBe('processing');
    expect((await rowsOf(userId))[0]?.status).toBe('processing');
    expect(await counters(post.id)).toEqual({ plain: 0, ranked: 0 });
    expect(await jobData('moderate.text')).toEqual([
      { kind: 'caption', targetId: view.id, reason: 'new_account' },
    ]);
    const release = await testApp.deps.db.execute<{ data: unknown; delay: number }>(
      sql`select data, extract(epoch from start_after - created_on)::float8 as delay
          from pgboss.job where name = 'moderate.release'`,
      'objects',
    );
    expect(release).toHaveLength(1);
    expect(release[0]?.data).toEqual({ kind: 'caption', targetId: view.id });
    expect(release[0]?.delay).toBeCloseTo(10, 0);
    expect(await jobData('notify.event')).toEqual([]);
    // Others do not see it while it waits.
    const stranger = await member();
    await expectEnvelope(
      await testApp.request.get(`/v1/posts/${view.id}`, { auth: stranger.auth }),
      'not_found',
    );
    // A forced rollback after the insert leaves no row and no job.
    const young = await member(2 * DAY_MS);
    const other = await original();
    await expect(
      testApp.deps.db.transaction(async (tx) => {
        await insertRepostInTx(tx, testApp.deps, {
          viewerId: young.userId,
          write: { kind: 'repost', originalId: other.id },
          note: 'Worth a read.',
          keywordList: null,
          needsScreen: true,
          now: now(),
        });
        throw new Error('rollback');
      }),
    ).rejects.toThrow('rollback');
    expect(await rowsOf(young.userId)).toHaveLength(0);
    expect(await jobData('moderate.text')).toHaveLength(1);
    expect(await jobData('moderate.release')).toHaveLength(1);
  });

  it('a keyword note is flagged and not released', async () => {
    const post = await original();
    const { userId, auth } = await member();
    const view = await expectPost(
      await repost(post.id, { note: `well ${FIXTURE_THREAT} then` }, { auth }),
      201,
    );
    expect(view.status).toBe('processing');
    const flags = await testApp.deps.db
      .select()
      .from(moderationFlags)
      .where(eq(moderationFlags.targetId, view.id));
    expect(flags).toHaveLength(1);
    expect(flags[0]).toMatchObject({
      targetType: 'post',
      field: 'caption',
      source: 'keyword',
      label: 'threats',
      verdict: 'hold',
      resolvedAt: null,
    });
    expect(await jobData('moderate.text')).toEqual([
      { kind: 'caption', targetId: view.id, reason: 'keyword' },
    ]);
    expect(await jobData('moderate.release')).toEqual([]);
    expect(await jobData('notify.event')).toEqual([]);
    expect(await counters(post.id)).toEqual({ plain: 0, ranked: 0 });
    expect((await rowsOf(userId))[0]?.status).toBe('processing');
  });

  it('a note needs no screening consent', async () => {
    const post = await original();
    const { auth } = await member();
    const view = await expectPost(await repost(post.id, { note: 'A fine post.' }, { auth }), 201);
    expect(view).toMatchObject({ status: 'live', caption: 'A fine post.' });
    expect(await counters(post.id)).toEqual({ plain: 1, ranked: 1 });
  });

  it("a new account's note with a link is refused", async () => {
    const post = await original();
    const { userId, auth } = await member(2 * DAY_MS);
    await expectEnvelope(
      await repost(post.id, { note: 'see example.com' }, { auth }),
      'links_not_allowed',
    );
    expect(await rowsOf(userId)).toHaveLength(0);
  });

  it('a repost counts toward the daily posts limit', async () => {
    const post = await original();
    const { userId, auth } = await member(2 * DAY_MS);
    const oldest = ago(23 * HOUR_MS);
    for (let index = 0; index < LIMITS.postsPerDay.newAccount; index += 1) {
      await insertPost(testApp.deps.db, {
        authorId: userId,
        createdAt: new Date(oldest.getTime() + index * MINUTE_MS),
      });
    }
    const response = await repost(post.id, {}, { auth });
    await expectEnvelope(response, 'daily_limit_reached');
    expect(response.headers.get('retry-after')).toBe(String(HOUR_MS / SECOND_MS));
    expect(await counters(post.id)).toEqual({ plain: 0, ranked: 0 });
  });

  it('posting paused refuses a repost', async () => {
    const post = await original();
    const { userId, auth } = await member();
    await closeSwitch('posting_open');
    await expectEnvelope(await repost(post.id, {}, { auth }), 'posting_paused');
    expect(await rowsOf(userId)).toHaveLength(0);
  });

  it('likes and comments sent to the repost act on the original', async () => {
    const post = await original();
    const reposter = await member();
    const view = await expectPost(await repost(post.id, {}, { auth: reposter.auth }), 201);
    const { userId, auth } = await member();
    const liked = await testApp.request.post(`/v1/posts/${view.id}/like`, { auth });
    expect(liked.status).toBe(200);
    const [counts] = await testApp.deps.db
      .select({ original: posts.likeCount })
      .from(posts)
      .where(eq(posts.id, post.id));
    expect(counts?.original).toBe(1);
    const commented = await testApp.request.post(`/v1/posts/${view.id}/comments`, {
      auth,
      body: { body: 'Fixture comment.' },
    });
    expect(commented.status).toBe(201);
    const [comment] = await testApp.deps.db
      .select({ postId: comments.postId })
      .from(comments)
      .where(eq(comments.authorId, userId));
    expect(comment?.postId).toBe(post.id);
  });

  it('payloads hold ids only and no log line holds the note', async () => {
    const post = await original();
    const { auth } = await member(2 * DAY_MS);
    const note = `Fixture note ${marker()}`;
    await expectPost(await repost(post.id, { note }, { auth }), 201);
    let count = 0;
    for (const name of JOBS) {
      for (const job of await queuedJobs(testApp.deps.db, name)) {
        count += 1;
        expect(JOB_PAYLOADS[name].safeParse(job.data).success).toBe(true);
        expect(JSON.stringify(job.data)).not.toContain(marker());
      }
    }
    expect(count).toBe(2);
    expect(testApp.logs.map((line) => line.raw).join('\n')).not.toContain(marker());
  });
});
