import { moderationFlags, postMedia, postTags, posts, uploads } from '@citizenrun/db';
import {
  idAt,
  insertBlock,
  insertFollow,
  insertOffice,
  insertPerson,
  insertPost,
  insertRateCounter,
  insertUpload,
  insertUser,
  withFeedOpen,
} from '@citizenrun/db/testing';
import type { UploadRow } from '@citizenrun/db';
import {
  ERROR_CODES,
  ErrorEnvelopeSchema,
  JOB_PAYLOADS,
  LIMITS,
  PostViewSchema,
} from '@citizenrun/shared';
import type { ErrorCode, JobName, PostView, SlideDesign } from '@citizenrun/shared';
import { marker, slideDesign, slideSticker } from '@citizenrun/shared/testing';
import { asc, eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flagsOf } from '../../deps.ts';
import { FIXTURE_THREAT } from '../../services/moderation/__fixtures__/keyword-lists.fixtures.ts';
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

// E-POST-01: TEST-api-POST, TEST-posts, TEST-upload-policy and CTL-49 for POST /v1/posts.
const PATH = '/v1/posts';
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UNKNOWN_ID = '00000000-0000-7000-8000-00000000ffff';
// post.create: 10 a minute per user.
const POSTS_PER_MINUTE = 10;
const MEDIA_JOBS: readonly JobName[] = ['media.process.image', 'media.process.video'];
const SCREEN_JOBS: readonly JobName[] = ['moderate.text', 'moderate.release'];

type Envelope = { error: { code: string; message: string; fields: Record<string, string> } };
type Body = {
  id: string;
  caption?: string | null;
  media: { uploadKey: string; slide?: SlideDesign | null }[];
  tags?: { targetType: 'office' | 'person' | 'user'; targetId: string }[];
  [key: string]: unknown;
};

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

/** An unconsumed post upload of the user: a JPEG photo unless told otherwise. */
function postUpload(userId: string, overrides: Partial<UploadRow> = {}): Promise<UploadRow> {
  return insertUpload(testApp.deps.db, { userId, purpose: 'post', ...overrides });
}

function videoUpload(userId: string): Promise<UploadRow> {
  return postUpload(userId, { kind: 'video', contentType: 'video/mp4' });
}

async function photos(userId: string, count: number): Promise<UploadRow[]> {
  const rows: UploadRow[] = [];
  for (let index = 0; index < count; index += 1) {
    rows.push(await postUpload(userId));
  }
  return rows;
}

function bodyOf(rows: readonly UploadRow[], extra: Partial<Body> = {}): Body {
  return { id: idAt(now()), media: rows.map((row) => ({ uploadKey: row.key })), ...extra };
}

function create(body: unknown, options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.post(PATH, { body, ...options });
}

async function expectEnvelope(response: TestResponse, code: ErrorCode): Promise<Envelope> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  expect(response.headers.get('cache-control')).toBe('no-store');
  const body = JSON.parse(await response.text()) as Envelope; // checked against the schema below
  expect(ErrorEnvelopeSchema.safeParse(body).success).toBe(true);
  expect(body.error.code).toBe(code);
  expect(body.error.message).toBe(ERROR_CODES[code].message);
  return body;
}

async function expectPost(response: TestResponse, status: 200 | 201): Promise<PostView> {
  expect(response.status).toBe(status);
  return PostViewSchema.parse(await response.json());
}

async function postRows(authorId?: string) {
  const query = testApp.deps.db.select().from(posts);
  return authorId === undefined ? query : query.where(eq(posts.authorId, authorId));
}

async function mediaRows(postId: string) {
  return testApp.deps.db
    .select()
    .from(postMedia)
    .where(eq(postMedia.postId, postId))
    .orderBy(asc(postMedia.position));
}

async function uploadRow(id: string): Promise<UploadRow | undefined> {
  const [row] = await testApp.deps.db.select().from(uploads).where(eq(uploads.id, id));
  return row;
}

async function jobs(name: JobName) {
  return queuedJobs(testApp.deps.db, name);
}

async function closeSwitch(key: string): Promise<void> {
  await testApp.deps.db.execute(sql`update app_flags set enabled = false where key = ${key}`);
  flagsOf(testApp.deps).invalidate();
}

describe('POST /v1/posts', () => {
  it('ok', async () => {
    const { userId, auth } = await member();
    const rows = await photos(userId, 1);
    const body = bodyOf(rows);
    const post = await expectPost(await create(body, { auth }), 201);
    expect(post).toMatchObject({
      id: body.id,
      kind: 'post',
      status: 'processing',
      media: [],
      mediaCount: 1,
      caption: null,
      viewer: { liked: false, reposted: false, isAuthor: true },
    });
    expect(post.author.id).toBe(userId);
  });

  it('rejects invalid input', async () => {
    const { userId, auth } = await member();
    const [row] = await photos(userId, 1);
    if (row === undefined) throw new Error('no upload');
    const media = [{ uploadKey: row.key }];
    const cases: [unknown, string][] = [
      [{ media }, 'id'],
      [{ id: 42, media }, 'id'],
      [{ id: idAt(now()) }, 'media'],
      [{ id: idAt(now()), media: [] }, 'media'],
      [{ id: idAt(now()), media: 'photo' }, 'media'],
      [{ id: idAt(now()), media: [{ uploadKey: 7 }] }, 'media.0.uploadKey'],
      [{ id: idAt(now()), media, caption: 5 }, 'caption'],
      [{ id: idAt(now()), media, caption: 'x'.repeat(LIMITS.captionChars + 1) }, 'caption'],
      [{ id: idAt(now()), media: [...media, ...media] }, 'media.1.uploadKey'],
      [
        { id: idAt(now()), media, tags: [{ targetType: 'party', targetId: UNKNOWN_ID }] },
        'tags.0.targetType',
      ],
      [
        { id: idAt(now()), media, tags: [{ targetType: 'office', targetId: 'x' }] },
        'tags.0.targetId',
      ],
    ];
    for (const [body, field] of cases) {
      // A minute apart, so the per-minute policy never answers first.
      testApp.deps.clock.advance(MINUTE_MS);
      const envelope = await expectEnvelope(await create(body, { auth }), 'invalid_request');
      expect(Object.keys(envelope.error.fields)).toContain(field);
    }
    const malformed = await testApp.app.request(new URL(PATH, testApp.deps.env.PUBLIC_URL), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${auth.token}`,
        'Content-Type': 'application/json',
        'X-OS-Client': 'ios/1.4.0',
      },
      body: '{"id":',
    });
    expect(malformed.status).toBe(400);
    expect(await postRows()).toHaveLength(0);
    // An unknown key is dropped and never stored.
    const body = { ...bodyOf([row]), secret: marker() };
    const post = await expectPost(await create(body, { auth }), 201);
    expect(JSON.stringify(post)).not.toContain('secret');
  });

  it('envelope on every error', async () => {
    await expectEnvelope(await create(bodyOf([])), 'unauthenticated');
    const { userId, auth } = await member();
    await expectEnvelope(await create({ id: 'x', media: [] }, { auth }), 'invalid_request');
    const other = await postUpload((await member()).userId);
    await expectEnvelope(await create(bodyOf([other]), { auth }), 'upload_invalid');
    const [mine] = await photos(userId, 1);
    if (mine === undefined) throw new Error('no upload');
    const tagged = bodyOf([mine], { tags: [{ targetType: 'user', targetId: UNKNOWN_ID }] });
    await expectEnvelope(await create(tagged, { auth }), 'tag_target_not_found');
  });

  it('requires a session', async () => {
    const { userId } = await member();
    const rows = await photos(userId, 1);
    await expectEnvelope(await create(bodyOf(rows)), 'unauthenticated');
    const row = await insertUser(testApp.deps.db);
    const expired = await signIn(testApp.deps.db, row, 'bearer', {
      authenticatedAt: ago(100 * DAY_MS),
      expiresAt: ago(MINUTE_MS),
    });
    await expectEnvelope(await create(bodyOf(rows), { auth: expired }), 'unauthenticated');
    expect(await postRows()).toHaveLength(0);
  });

  it('needs finished onboarding', async () => {
    const { userId, auth } = await member(30 * DAY_MS, {
      onboardingStep: 'issues',
      onboardedAt: null,
    });
    const rows = await photos(userId, 1);
    await expectEnvelope(await create(bodyOf(rows), { auth }), 'onboarding_incomplete');
    expect(await postRows()).toHaveLength(0);
  });

  it('checks origin on cookie writes', async () => {
    const { userId, auth } = await member(30 * DAY_MS, {}, 'cookie');
    const rows = await photos(userId, 1);
    const body = bodyOf(rows);
    await expectEnvelope(await create(body, { auth, origin: null }), 'origin_rejected');
    await expectEnvelope(
      await create(body, { auth, origin: 'https://evil.example.test' }),
      'origin_rejected',
    );
    await expectEnvelope(await create(body, { auth, client: 'ios/1.4.0' }), 'origin_rejected');
    expect(await postRows()).toHaveLength(0);
    await expectPost(await create(body, { auth }), 201);
    const bearer = await member();
    const bearerRows = await photos(bearer.userId, 1);
    await expectPost(await create(bodyOf(bearerRows), { auth: bearer.auth, origin: null }), 201);
  });

  it('suspended accounts cannot write', async () => {
    const { userId, auth } = await member(30 * DAY_MS, {
      status: 'suspended',
      suspendedAt: now(),
      suspendedReason: 'other',
    });
    const rows = await photos(userId, 1);
    await expectEnvelope(await create(bodyOf(rows), { auth }), 'account_suspended');
    expect(await postRows()).toHaveLength(0);
    expect((await uploadRow(rows[0]?.id ?? ''))?.consumedAt).toBeNull();
  });

  it('rate-limited', async () => {
    const { userId, auth } = await member();
    const rows = await photos(userId, 1);
    const windowStart = new Date(Math.floor(now().getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${userId}:post:1m`,
      windowStart,
      count: POSTS_PER_MINUTE,
    });
    const response = await create(bodyOf(rows), { auth });
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + MINUTE_MS - now().getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
    expect(await postRows()).toHaveLength(0);
  });

  it('repeat is safe', async () => {
    const { userId, auth } = await member();
    const rows = await photos(userId, 3);
    const body = bodyOf(rows);
    const first = await expectPost(await create(body, { auth }), 201);
    const second = await expectPost(await create(body, { auth }), 200);
    expect(second).toEqual(first);
    expect(await postRows()).toHaveLength(1);
    expect(await mediaRows(body.id)).toHaveLength(3);
    expect(await jobs('media.process.image')).toHaveLength(3);
  });

  it('three photos create a processing post visible only to the author', async () => {
    const { userId, auth } = await member();
    const rows = await photos(userId, 3);
    const body = bodyOf(rows);
    const post = await expectPost(await create(body, { auth }), 201);
    expect(post).toMatchObject({ status: 'processing', media: [], mediaCount: 3 });
    const own = await testApp.request.get(`${PATH}/${body.id}`, { auth });
    expect(own.status).toBe(200);
    const stranger = await member();
    await expectEnvelope(
      await testApp.request.get(`${PATH}/${body.id}`, { auth: stranger.auth }),
      'not_found',
    );
    await expectEnvelope(await testApp.request.get(`${PATH}/${body.id}`), 'not_found');
  });

  it('a repeat by the author returns the first post and creates nothing', async () => {
    const { userId, auth } = await member();
    const rows = await photos(userId, 3);
    const body = bodyOf(rows);
    const first = await expectPost(await create(body, { auth }), 201);
    const repeat = await expectPost(await create(body, { auth }), 200);
    expect(repeat.id).toBe(first.id);
    expect(await postRows(userId)).toHaveLength(1);
    expect(await mediaRows(body.id)).toHaveLength(3);
    expect(await jobs('media.process.image')).toHaveLength(3);
  });

  it('a repeat answers 200 while posting is paused and at the daily limit', async () => {
    const { userId, auth } = await member(2 * DAY_MS);
    const rows = await photos(userId, 1);
    const body = bodyOf(rows);
    await expectPost(await create(body, { auth }), 201);
    for (let index = 1; index < LIMITS.postsPerDay.newAccount; index += 1) {
      await insertPost(testApp.deps.db, { authorId: userId, createdAt: ago(index * MINUTE_MS) });
    }
    await closeSwitch('posting_open');
    await expectPost(await create(body, { auth }), 200);
  });

  it('the same id from another author is 409 with nothing about the post', async () => {
    const first = await member();
    const body = bodyOf(await photos(first.userId, 1));
    await expectPost(await create(body, { auth: first.auth }), 201);
    const second = await member();
    const secondRows = await photos(second.userId, 1);
    const response = await create(
      { ...body, media: secondRows.map((row) => ({ uploadKey: row.key })) },
      { auth: second.auth },
    );
    const envelope = await expectEnvelope(response, 'id_conflict');
    expect(envelope).toEqual({
      error: { code: 'id_conflict', message: ERROR_CODES.id_conflict.message, fields: {} },
    });
    expect((await uploadRow(secondRows[0]?.id ?? ''))?.consumedAt).toBeNull();
  });

  it('an id 24 hours and 1 second old is 422 id_out_of_window', async () => {
    const { userId, auth } = await member();
    const body = bodyOf(await photos(userId, 1), { id: idAt(ago(DAY_MS + SECOND_MS)) });
    await expectEnvelope(await create(body, { auth }), 'id_out_of_window');
    expect(await postRows()).toHaveLength(0);
  });

  it('an id 5 minutes and 1 second ahead is 422', async () => {
    const { userId, auth } = await member();
    const ahead = new Date(now().getTime() + 5 * MINUTE_MS + SECOND_MS);
    const body = bodyOf(await photos(userId, 1), { id: idAt(ahead) });
    await expectEnvelope(await create(body, { auth }), 'id_out_of_window');
    expect(await postRows()).toHaveLength(0);
  });

  it('a version 4 id is 400', async () => {
    const { userId, auth } = await member();
    const body = bodyOf(await photos(userId, 1), { id: '0f8fad5b-d9cb-469f-a165-70867728950e' });
    const envelope = await expectEnvelope(await create(body, { auth }), 'invalid_request');
    expect(envelope.error.fields).toEqual({ id: 'invalid_format' });
  });

  it('ten photos are accepted and eleven are 400', async () => {
    const { userId, auth } = await member();
    const ten = await photos(userId, LIMITS.photosPerPost);
    const post = await expectPost(await create(bodyOf(ten), { auth }), 201);
    expect(post.mediaCount).toBe(LIMITS.photosPerPost);
    const eleven = await photos(userId, LIMITS.photosPerPost + 1);
    const envelope = await expectEnvelope(
      await create(bodyOf(eleven), { auth }),
      'invalid_request',
    );
    expect(Object.keys(envelope.error.fields)).toContain('media');
  });

  it('a photo with a video and two videos are 422 media_invalid', async () => {
    const { userId, auth } = await member();
    const mixed = [await postUpload(userId), await videoUpload(userId)];
    await expectEnvelope(await create(bodyOf(mixed), { auth }), 'media_invalid');
    const two = [await videoUpload(userId), await videoUpload(userId)];
    await expectEnvelope(await create(bodyOf(two), { auth }), 'media_invalid');
    expect(await postRows()).toHaveLength(0);
    for (const row of [...mixed, ...two]) {
      expect((await uploadRow(row.id))?.consumedAt).toBeNull();
    }
  });

  it('one video creates a video job', async () => {
    const { userId, auth } = await member();
    const video = await videoUpload(userId);
    const body = bodyOf([video]);
    await expectPost(await create(body, { auth }), 201);
    const [media] = await mediaRows(body.id);
    expect(media?.kind).toBe('video');
    const videoJobs = await jobs('media.process.video');
    expect(videoJobs.map((job) => job.data)).toEqual([
      { target: 'post_media', mediaId: media?.id },
    ]);
    expect(await jobs('media.process.image')).toHaveLength(0);
  });

  it("another user's key, an avatar key and a consumed key are 422 upload_invalid", async () => {
    const { userId, auth } = await member();
    const others = await postUpload((await member()).userId);
    const avatar = await insertUpload(testApp.deps.db, { userId });
    const consumed = await postUpload(userId, { consumedAt: ago(HOUR_MS) });
    const deleted = await postUpload(userId, { objectDeletedAt: ago(HOUR_MS) });
    for (const row of [others, avatar, consumed, deleted]) {
      const fresh = await postUpload(userId);
      await expectEnvelope(await create(bodyOf([fresh, row]), { auth }), 'upload_invalid');
      expect((await uploadRow(fresh.id))?.consumedAt).toBeNull();
    }
    expect(await postRows()).toHaveLength(0);
  });

  it('the first valid use sets consumed_at', async () => {
    const { userId, auth } = await member();
    const [row] = await photos(userId, 1);
    if (row === undefined) throw new Error('no upload');
    await expectPost(await create(bodyOf([row]), { auth }), 201);
    expect((await uploadRow(row.id))?.consumedAt?.toISOString()).toBe(now().toISOString());
    // The same key cannot be used by a second post.
    await expectEnvelope(await create(bodyOf([row]), { auth }), 'upload_invalid');
    expect(await postRows()).toHaveLength(1);
  });

  it('two posts racing for one key give one post and one upload_invalid', async () => {
    const { userId, auth } = await member();
    const [row] = await photos(userId, 1);
    if (row === undefined) throw new Error('no upload');
    const responses = await Promise.all([
      create(bodyOf([row]), { auth }),
      create(bodyOf([row], { id: idAt(now()) }), { auth }),
    ]);
    expect(responses.map((response) => response.status).sort()).toEqual([201, 422]);
    expect(await postRows(userId)).toHaveLength(1);
    expect(await jobs('media.process.image')).toHaveLength(1);
  });

  it('six tags are 400', async () => {
    const { userId, auth } = await member();
    const tags = [];
    for (let index = 0; index < LIMITS.tagsPerPost + 1; index += 1) {
      tags.push({
        targetType: 'office' as const,
        targetId: (await insertOffice(testApp.deps.db)).id,
      });
    }
    const envelope = await expectEnvelope(
      await create(bodyOf(await photos(userId, 1), { tags }), { auth }),
      'invalid_request',
    );
    expect(Object.keys(envelope.error.fields)).toContain('tags');
  });

  it('five tags are stored', async () => {
    const { userId, auth } = await member();
    const tags = [];
    for (let index = 0; index < LIMITS.tagsPerPost; index += 1) {
      tags.push({
        targetType: 'office' as const,
        targetId: (await insertOffice(testApp.deps.db)).id,
      });
    }
    const body = bodyOf(await photos(userId, 1), { tags });
    const post = await expectPost(await create(body, { auth }), 201);
    expect(post.tags).toHaveLength(LIMITS.tagsPerPost);
    const stored = await testApp.deps.db
      .select()
      .from(postTags)
      .where(eq(postTags.postId, body.id));
    expect(stored).toHaveLength(LIMITS.tagsPerPost);
    for (const tag of stored) {
      expect(tag.createdAt.toISOString()).toBe(now().toISOString());
    }
  });

  it('tag_policy none refuses a user tag', async () => {
    const { userId, auth } = await member();
    const target = await insertUser(testApp.deps.db, { tagPolicy: 'none' });
    const body = bodyOf(await photos(userId, 1), {
      tags: [{ targetType: 'user', targetId: target.id }],
    });
    await expectEnvelope(await create(body, { auth }), 'tag_not_allowed');
    expect(await postRows()).toHaveLength(0);
  });

  it('a blocked pair cannot tag', async () => {
    const { userId, auth } = await member();
    const blocker = await insertUser(testApp.deps.db);
    await insertBlock(testApp.deps.db, { blockerId: blocker.id, blockedId: userId });
    const blocked = await insertUser(testApp.deps.db);
    await insertBlock(testApp.deps.db, { blockerId: userId, blockedId: blocked.id });
    for (const target of [blocker, blocked]) {
      const body = bodyOf(await photos(userId, 1), {
        tags: [{ targetType: 'user', targetId: target.id }],
      });
      await expectEnvelope(await create(body, { auth }), 'tag_not_allowed');
    }
    expect(await postRows()).toHaveLength(0);
  });

  it('a suspended user cannot be tagged', async () => {
    const { userId, auth } = await member();
    const target = await insertUser(testApp.deps.db, {
      status: 'suspended',
      suspendedAt: now(),
      suspendedReason: 'other',
    });
    const body = bodyOf(await photos(userId, 1), {
      tags: [{ targetType: 'user', targetId: target.id }],
    });
    await expectEnvelope(await create(body, { auth }), 'tag_not_allowed');
  });

  it('following admits only a user who follows the author', async () => {
    const { userId, auth } = await member();
    const target = await insertUser(testApp.deps.db, { tagPolicy: 'following' });
    const tags = [{ targetType: 'user' as const, targetId: target.id }];
    await expectEnvelope(
      await create(bodyOf(await photos(userId, 1), { tags }), { auth }),
      'tag_not_allowed',
    );
    // The author following the target is not enough.
    await insertFollow(testApp.deps.db, {
      followerId: userId,
      targetType: 'user',
      targetId: target.id,
    });
    await expectEnvelope(
      await create(bodyOf(await photos(userId, 1), { tags }), { auth }),
      'tag_not_allowed',
    );
    await insertFollow(testApp.deps.db, {
      followerId: target.id,
      targetType: 'user',
      targetId: userId,
    });
    const post = await expectPost(
      await create(bodyOf(await photos(userId, 1), { tags }), { auth }),
      201,
    );
    expect(post.tags.map((tag) => tag.id)).toEqual([target.id]);
  });

  it('tagging oneself is accepted', async () => {
    const { userId, auth } = await member(30 * DAY_MS, { tagPolicy: 'none' });
    const body = bodyOf(await photos(userId, 1), {
      tags: [{ targetType: 'user', targetId: userId }],
    });
    const post = await expectPost(await create(body, { auth }), 201);
    expect(post.tags).toEqual([
      {
        targetType: 'user',
        id: userId,
        label: expect.any(String),
        slug: null,
        handle: expect.any(String),
      },
    ]);
    // No notification is raised by the write itself.
    expect(await jobs('notify.event')).toHaveLength(0);
  });

  it('a retired office, a merged person and an unknown user are 422 tag_target_not_found', async () => {
    const { userId, auth } = await member();
    const retired = await insertOffice(testApp.deps.db, { retiredAt: ago(DAY_MS) });
    const survivor = await insertPerson(testApp.deps.db);
    const merged = await insertPerson(testApp.deps.db, { mergedInto: survivor.id });
    const rosterOnly = await insertPerson(testApp.deps.db, { rosterOnly: true });
    const targets = [
      { targetType: 'office' as const, targetId: retired.id },
      { targetType: 'person' as const, targetId: merged.id },
      { targetType: 'person' as const, targetId: rosterOnly.id },
      { targetType: 'user' as const, targetId: UNKNOWN_ID },
      { targetType: 'office' as const, targetId: UNKNOWN_ID },
    ];
    for (const tag of targets) {
      const body = bodyOf(await photos(userId, 1), { tags: [tag] });
      await expectEnvelope(await create(body, { auth }), 'tag_target_not_found');
    }
    expect(await postRows()).toHaveLength(0);
  });

  it('a person whose owner blocked the author is 422 tag_not_allowed', async () => {
    const { userId, auth } = await member();
    const owner = await insertUser(testApp.deps.db);
    const person = await insertPerson(testApp.deps.db, { claimedBy: owner.id });
    await insertBlock(testApp.deps.db, { blockerId: owner.id, blockedId: userId });
    const body = bodyOf(await photos(userId, 1), {
      tags: [{ targetType: 'person', targetId: person.id }],
    });
    await expectEnvelope(await create(body, { auth }), 'tag_not_allowed');
  });

  it('a person tag ignores tag_policy', async () => {
    const { userId, auth } = await member();
    const owner = await insertUser(testApp.deps.db, { tagPolicy: 'none' });
    const person = await insertPerson(testApp.deps.db, { claimedBy: owner.id });
    const unclaimed = await insertPerson(testApp.deps.db);
    const body = bodyOf(await photos(userId, 1), {
      tags: [
        { targetType: 'person', targetId: person.id },
        { targetType: 'person', targetId: unclaimed.id },
      ],
    });
    const post = await expectPost(await create(body, { auth }), 201);
    expect(post.tags.map((tag) => tag.id).sort()).toEqual([person.id, unclaimed.id].sort());
  });

  it("a 2-day-old account's link is 422 links_not_allowed", async () => {
    const { userId, auth } = await member(2 * DAY_MS);
    const body = bodyOf(await photos(userId, 1), { caption: 'see example.com' });
    await expectEnvelope(await create(body, { auth }), 'links_not_allowed');
    expect(await postRows()).toHaveLength(0);
  });

  it('the sixth post in 24 hours of a 2-day-old account and the 21st of an established one are 429', async () => {
    const fresh = await member(2 * DAY_MS);
    const oldest = ago(23 * HOUR_MS);
    for (let index = 0; index < LIMITS.postsPerDay.newAccount; index += 1) {
      await insertPost(testApp.deps.db, {
        authorId: fresh.userId,
        createdAt: new Date(oldest.getTime() + index * MINUTE_MS),
      });
    }
    const refused = await create(bodyOf(await photos(fresh.userId, 1)), { auth: fresh.auth });
    await expectEnvelope(refused, 'daily_limit_reached');
    expect(refused.headers.get('retry-after')).toBe(String(HOUR_MS / SECOND_MS));

    const established = await member();
    for (let index = 0; index < LIMITS.postsPerDay.established - 1; index += 1) {
      await insertPost(testApp.deps.db, {
        authorId: established.userId,
        createdAt: new Date(oldest.getTime() + index * MINUTE_MS),
      });
    }
    await expectPost(
      await create(bodyOf(await photos(established.userId, 1)), { auth: established.auth }),
      201,
    );
    await expectEnvelope(
      await create(bodyOf(await photos(established.userId, 1)), { auth: established.auth }),
      'daily_limit_reached',
    );
  });

  it('an author with no consent row can post', async () => {
    const { userId, auth } = await member();
    const withCaption = bodyOf(await photos(userId, 1), { caption: 'A caption' });
    await expectPost(await create(withCaption, { auth }), 201);
    await expectPost(await create(bodyOf(await photos(userId, 1)), { auth }), 201);
  });

  it('posting_open off is 403 posting_paused', async () => {
    const { userId, auth } = await member();
    const rows = await photos(userId, 1);
    await closeSwitch('posting_open');
    await expectEnvelope(await create(bodyOf(rows), { auth }), 'posting_paused');
    expect(await postRows()).toHaveLength(0);
  });

  it('a keyword caption writes a flag and a screen job and no release', async () => {
    const { userId, auth } = await member();
    const body = bodyOf(await photos(userId, 1), { caption: `well ${FIXTURE_THREAT} then` });
    await expectPost(await create(body, { auth }), 201);
    const flags = await testApp.deps.db.select().from(moderationFlags);
    expect(flags).toHaveLength(1);
    expect(flags[0]).toMatchObject({
      targetType: 'post',
      targetId: body.id,
      field: 'caption',
      source: 'keyword',
      label: 'threats',
      verdict: 'hold',
      resolvedAt: null,
    });
    expect((await jobs('moderate.text')).map((job) => job.data)).toEqual([
      { kind: 'caption', targetId: body.id, reason: 'keyword' },
    ]);
    expect(await jobs('moderate.release')).toHaveLength(0);
  });

  it("a new account's caption is screened and released after 10 seconds", async () => {
    const { userId, auth } = await member(2 * DAY_MS);
    const body = bodyOf(await photos(userId, 1), { caption: 'Hello neighbours' });
    await expectPost(await create(body, { auth }), 201);
    expect((await jobs('moderate.text')).map((job) => job.data)).toEqual([
      { kind: 'caption', targetId: body.id, reason: 'new_account' },
    ]);
    const release = await testApp.deps.db.execute<{ data: unknown; delay: number }>(
      sql`select data, extract(epoch from start_after - created_on)::float8 as delay
          from pgboss.job where name = 'moderate.release'`,
      'objects',
    );
    expect(release).toHaveLength(1);
    expect(release[0]?.data).toEqual({ kind: 'caption', targetId: body.id });
    expect(release[0]?.delay).toBeCloseTo(10, 0);
    expect(await testApp.deps.db.select().from(moderationFlags)).toHaveLength(0);
  });

  it("an established account's photos with no keyword queue no screen", async () => {
    const { userId, auth } = await member();
    await expectPost(
      await create(bodyOf(await photos(userId, 2), { caption: 'Hello neighbours' }), { auth }),
      201,
    );
    for (const name of SCREEN_JOBS) {
      expect(await jobs(name)).toHaveLength(0);
    }
    expect(await jobs('media.process.image')).toHaveLength(2);
  });

  /** A body whose photos carry `slides`, in order. */
  function slideBody(rows: readonly UploadRow[], slides: readonly (SlideDesign | null)[]): Body {
    const media = rows.map((row, index) => ({ uploadKey: row.key, slide: slides[index] ?? null }));
    return bodyOf(rows, { media });
  }

  it('slides are stored in order beside photos without one', async () => {
    const { userId, auth } = await member();
    const designs = [slideDesign('First'), null, slideDesign('On a photo', { background: null })];
    const body = slideBody(await photos(userId, 3), designs);
    await expectPost(await create(body, { auth }), 201);
    expect((await mediaRows(body.id)).map((row) => row.slide)).toEqual(designs);
    expect(await jobs('media.process.image')).toHaveLength(3);
    // An established account's words with no keyword wait for nothing, as its captions do.
    expect(await jobs('moderate.text')).toHaveLength(0);
  });

  it('a keyword on a slide holds the post as one in the caption does', async () => {
    const { userId, auth } = await member();
    const hidden = slideDesign(`well ${FIXTURE_THREAT} then`);
    const body = slideBody(await photos(userId, 2), [slideDesign('Hello'), hidden]);
    await expectPost(await create(body, { auth }), 201);
    expect(await testApp.deps.db.select().from(moderationFlags)).toMatchObject([
      { targetId: body.id, field: 'caption', source: 'keyword', label: 'threats', verdict: 'hold' },
    ]);
    expect((await jobs('moderate.text')).map((job) => job.data)).toEqual([
      { kind: 'caption', targetId: body.id, reason: 'keyword' },
    ]);
  });

  it('a slide of nothing but stickers is stored as it was sent', async () => {
    const { userId, auth } = await member();
    const boxes = [
      slideSticker('\u{1F389}', { sticker: 'emoji' }),
      slideSticker('Star', { sticker: 'star', scale: 2.5, rotation: -30 }),
    ];
    const designs = [
      { ...slideDesign('x'), boxes },
      { ...slideDesign('x', { background: null }), boxes },
    ];
    const body = slideBody(await photos(userId, 2), designs);
    await expectPost(await create(body, { auth }), 201);
    expect((await mediaRows(body.id)).map((row) => row.slide)).toEqual(designs);
  });

  it('a keyword on a sticker holds the post, whichever sticker says it', async () => {
    const { userId, auth } = await member();
    for (const sticker of ['vote', 'mention', 'place', 'star'] as const) {
      const boxes = [slideSticker(`well ${FIXTURE_THREAT} then`, { sticker })];
      const body = slideBody(await photos(userId, 1), [{ ...slideDesign('x'), boxes }]);
      await expectPost(await create(body, { auth }), 201);
      const flags = await testApp.deps.db
        .select()
        .from(moderationFlags)
        .where(eq(moderationFlags.targetId, body.id));
      expect(flags, sticker).toMatchObject([
        { field: 'caption', source: 'keyword', label: 'threats', verdict: 'hold' },
      ]);
    }
  });

  it("a new account's slide with no caption is screened", async () => {
    const { userId, auth } = await member(2 * DAY_MS);
    const body = slideBody(await photos(userId, 1), [slideDesign('Hello neighbours')]);
    await expectPost(await create(body, { auth }), 201);
    expect((await jobs('moderate.text')).map((job) => job.data)).toEqual([
      { kind: 'caption', targetId: body.id, reason: 'new_account' },
    ]);
    expect(await jobs('moderate.release')).toHaveLength(1);
  });

  it('a slide on a video is 422 media_invalid and leaves the upload', async () => {
    const { userId, auth } = await member();
    const video = await videoUpload(userId);
    const body = slideBody([video], [slideDesign('Words')]);
    await expectEnvelope(await create(body, { auth }), 'media_invalid');
    expect(await postRows()).toHaveLength(0);
    expect((await uploadRow(video.id))?.consumedAt).toBeNull();
  });

  it('a bad design is 400 and its words reach no log', async () => {
    const { userId, auth } = await member();
    const rows = await photos(userId, 1);
    const words = `Fixture slide ${marker()}`;
    const bad = [
      { ...slideDesign(words), v: 2 },
      { ...slideDesign(words), href: 'https://example.test' },
      { ...slideDesign(words), boxes: [] },
      slideDesign(words, { box: { wrap: 4000 } }),
      { ...slideDesign(words), boxes: [{ ...slideSticker(words), sticker: 'party' }] },
      { ...slideDesign(words), boxes: [slideSticker(words, { sticker: 'emoji' })] },
      slideDesign(words, { box: { tone: 'violet' } }),
      slideDesign('a'.repeat(LIMITS.slideBoxChars + 1)),
    ];
    for (const slide of bad) {
      const body = { id: idAt(now()), media: [{ uploadKey: rows[0]?.key, slide }] };
      await expectEnvelope(await create(body, { auth }), 'invalid_request');
    }
    await expectPost(await create(slideBody(rows, [slideDesign(words)]), { auth }), 201);
    expect(testApp.logs.map((line) => line.raw).join('\n')).not.toContain(marker());
  });

  it('a caption over 2,200 code points is 400 too_long', async () => {
    const { userId, auth } = await member();
    const rows = await photos(userId, 1);
    // An emoji is one code point and two UTF-16 units: 2,200 of them fit.
    const fits = bodyOf(rows, { caption: '\u{1F5F3}'.repeat(LIMITS.captionChars) });
    await expectPost(await create(fits, { auth }), 201);
    const over = bodyOf(await photos(userId, 1), { caption: 'a'.repeat(LIMITS.captionChars + 1) });
    const envelope = await expectEnvelope(await create(over, { auth }), 'invalid_request');
    expect(envelope.error.fields).toEqual({ caption: 'too_long' });
  });

  it('a caption of only spaces is stored as null', async () => {
    const { userId, auth } = await member(2 * DAY_MS);
    const body = bodyOf(await photos(userId, 1), { caption: '   ‮  ' });
    const post = await expectPost(await create(body, { auth }), 201);
    expect(post.caption).toBeNull();
    const [row] = await postRows(userId);
    expect(row?.caption).toBeNull();
    // No text, so nothing to screen even for a new account.
    expect(await jobs('moderate.text')).toHaveLength(0);
  });

  it('the stored rows carry the keys of the layout', async () => {
    const { userId, auth } = await member();
    const body = bodyOf(await photos(userId, 2));
    const response = await create(body, { auth });
    const text = await response.text();
    expect(response.status).toBe(201);
    expect(text).not.toContain('incoming/');
    const images = await mediaRows(body.id);
    expect(images.map((row) => row.position)).toEqual([0, 1]);
    for (const row of images) {
      const prefix = `posts/${body.id}/${row.id}/`;
      expect(row).toMatchObject({
        kind: 'image',
        objectKey: `${prefix}1080.jpg`,
        thumbKey: `${prefix}320.jpg`,
        posterKey: null,
        width: null,
        blurhash: null,
      });
      expect(row.createdAt.toISOString()).toBe(now().toISOString());
    }
    const video = bodyOf([await videoUpload(userId)]);
    expect((await create(video, { auth })).status).toBe(201);
    const [clip] = await mediaRows(video.id);
    const prefix = `posts/${video.id}/${clip?.id ?? ''}/`;
    expect(clip).toMatchObject({
      kind: 'video',
      objectKey: `${prefix}720.mp4`,
      thumbKey: `${prefix}320.jpg`,
      posterKey: `${prefix}poster.jpg`,
    });
    const [stored] = await postRows(userId);
    expect(stored?.createdAt.toISOString()).toBe(now().toISOString());
  });

  it('payloads hold ids only', async () => {
    const { userId, auth } = await member(2 * DAY_MS);
    const caption = `Fixture caption ${marker()}`;
    const rows = await photos(userId, 2);
    const body = bodyOf(rows, { caption });
    await expectPost(await create(body, { auth }), 201);
    const names: JobName[] = [...MEDIA_JOBS, ...SCREEN_JOBS];
    let count = 0;
    for (const name of names) {
      for (const job of await jobs(name)) {
        count += 1;
        expect(JOB_PAYLOADS[name].safeParse(job.data).success).toBe(true);
        const text = JSON.stringify(job.data);
        expect(text).not.toContain(caption);
        expect(text).not.toContain('incoming/');
        expect(text).not.toContain('posts/');
      }
    }
    expect(count).toBe(4);
    // Nor does any log line hold the caption or a key.
    const logged = testApp.logs.map((line) => line.raw).join('\n');
    expect(logged).not.toContain(caption);
    for (const row of rows) {
      expect(logged).not.toContain(row.key);
    }
  });
});
