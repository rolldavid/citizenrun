import {
  EARLY_MEDIA_MAX_AGE_MS,
  UPLOAD_SETTLED_MS,
  earlyMedia,
  moderationFlags,
  postMedia,
  posts,
  uploads,
} from '@citizenrun/db';
import type { EarlyMediaRow, UploadRow } from '@citizenrun/db';
import {
  idAt,
  insertMediaHashBlock,
  insertPost,
  insertUpload,
  insertUser,
  withFeedOpen,
} from '@citizenrun/db/testing';
import {
  DAILY_UPLOAD_QUOTA,
  ERROR_CODES,
  ErrorEnvelopeSchema,
  JOB_PAYLOADS,
  PostViewSchema,
  newId,
} from '@citizenrun/shared';
import type { ErrorCode, PostView } from '@citizenrun/shared';
import { postMediaKeys } from '@citizenrun/shared/storage';
import { asc, eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flagsOf } from '../../deps.ts';
import { FIXTURE_THREAT } from '../../services/moderation/__fixtures__/keyword-lists.fixtures.ts';
import { checkUploadQuota } from '../../services/uploads/quota.ts';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { queuedJobs } from '../../testing/jobs.ts';
import type { TestAuth, TestResponse } from '../../testing/request.ts';

// What the app does with the feed open; feed-closed.int.test.ts holds what it does without.
withFeedOpen();

vi.mock('../../services/moderation/keyword-lists/index.ts', async () => {
  const fixtures = await import('../../services/moderation/__fixtures__/keyword-lists.fixtures.ts');
  return { KEYWORD_LISTS: fixtures.FIXTURE_KEYWORD_LISTS };
});

// E-UPL-02 and E-UPL-03, and what E-POST-01 takes over of a file that was finished before it.
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const SHA = 'a'.repeat(64);

type Member = { userId: string; createdAt: Date; auth: TestAuth };

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  const at = testApp.deps.clock.now();
  testApp.deps.clock.set(new Date(Math.floor(at.getTime() / MINUTE_MS) * MINUTE_MS + 5000));
});

const now = (): Date => testApp.deps.clock.now();

async function member(ageMs = 30 * DAY_MS): Promise<Member> {
  const createdAt = new Date(now().getTime() - ageMs);
  const row = await insertUser(testApp.deps.db, { createdAt, onboardedAt: createdAt });
  return { userId: row.id, createdAt, auth: await signIn(testApp.deps.db, row, 'bearer') };
}

function fileOf(user: Member, overrides: Partial<UploadRow> = {}): Promise<UploadRow> {
  return insertUpload(testApp.deps.db, {
    userId: user.userId,
    purpose: 'post',
    createdAt: now(),
    ...overrides,
  });
}

const ready = (id: string, postId: unknown, auth: TestAuth): Promise<TestResponse> =>
  testApp.request.post(`/v1/uploads/${id}/ready`, { auth, body: { postId } });
const discard = (id: string, auth: TestAuth): Promise<TestResponse> =>
  testApp.request.delete(`/v1/uploads/${id}`, { auth });

async function expectError(response: TestResponse, code: ErrorCode): Promise<void> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  const body: unknown = JSON.parse(await response.text());
  expect(ErrorEnvelopeSchema.parse(body).error.code).toBe(code);
}

/** The early row of a file, `clean` with a result unless told otherwise. */
async function early(
  upload: UploadRow,
  postId: string,
  overrides: Partial<EarlyMediaRow> = {},
): Promise<EarlyMediaRow> {
  const [row] = await testApp.deps.db
    .insert(earlyMedia)
    .values({
      uploadId: upload.id,
      postId,
      mediaId: newId(),
      status: 'clean',
      width: 1080,
      height: 1350,
      blurhash: 'LEHV6nWB2yk8pyo0adR*.7kCMdnj',
      nsfwScore: 0.25,
      nsflScore: 0.125,
      originalSha256: SHA,
      sha256: 'b'.repeat(64),
      dhash: 0x0f0f0f0f0f0f0f0fn,
      ...overrides,
    })
    .returning();
  if (row === undefined) {
    throw new Error('no early row');
  }
  return row;
}

async function earlyRow(uploadId: string): Promise<EarlyMediaRow | undefined> {
  const [row] = await testApp.deps.db
    .select()
    .from(earlyMedia)
    .where(eq(earlyMedia.uploadId, uploadId));
  return row;
}

async function post(
  user: Member,
  id: string,
  files: readonly UploadRow[],
  caption: string | null = null,
): Promise<PostView> {
  const response = await testApp.request.post('/v1/posts', {
    auth: user.auth,
    body: { id, caption, media: files.map((file) => ({ uploadKey: file.key })) },
  });
  expect(response.status).toBe(201);
  return PostViewSchema.parse(await response.json());
}

function mediaOf(postId: string) {
  return testApp.deps.db
    .select()
    .from(postMedia)
    .where(eq(postMedia.postId, postId))
    .orderBy(asc(postMedia.position));
}

async function jobs(name: Parameters<typeof queuedJobs>[1]): Promise<unknown[]> {
  return (await queuedJobs(testApp.deps.db, name)).map((job) => job.data);
}

describe('E-UPL-02', () => {
  it('fixes the medium and queues the work once, behind the work of posts', async () => {
    const user = await member();
    const photo = await fileOf(user);
    const video = await fileOf(user, { kind: 'video', contentType: 'video/mp4' });
    const postId = idAt(now());
    expect((await ready(photo.id, postId, user.auth)).status).toBe(204);
    expect((await ready(video.id, postId, user.auth)).status).toBe(204);
    const first = await earlyRow(photo.id);
    expect(first).toMatchObject({ postId, status: 'waiting', claim: null, width: null });
    expect((await ready(photo.id, postId.toUpperCase(), user.auth)).status).toBe(204);
    expect(await earlyRow(photo.id)).toEqual(first);

    expect(await jobs('media.process.image')).toEqual([{ target: 'upload', uploadId: photo.id }]);
    expect(await jobs('media.process.video')).toEqual([{ target: 'upload', uploadId: video.id }]);
    const rows = await testApp.deps.db.execute<{ priority: number }>(
      sql`select priority from pgboss.job where name like 'media.process.%'`,
      'objects',
    );
    expect(rows.map((row) => row.priority)).toEqual([-1, -1]);
  });

  it('takes only an unused post upload of the viewer', async () => {
    const user = await member();
    const other = await member();
    const postId = idAt(now());
    await expectError(await ready((await fileOf(other)).id, postId, user.auth), 'not_found');
    await expectError(await ready(newId(), postId, user.auth), 'not_found');
    await expectError(
      await ready((await fileOf(user, { purpose: 'avatar' })).id, postId, user.auth),
      'not_found',
    );
    for (const used of [
      { consumedAt: now() },
      { objectDeletedAt: now() },
      { discardedAt: now() },
    ]) {
      await expectError(
        await ready((await fileOf(user, used)).id, postId, user.auth),
        'upload_invalid',
      );
    }
    expect(await jobs('media.process.image')).toEqual([]);
  });

  it('refuses a post id that is used, out of its window or not the first one named', async () => {
    const user = await member();
    const file = await fileOf(user);
    const existing = await insertPost(testApp.deps.db, { authorId: user.userId });
    await expectError(
      await ready(file.id, idAt(new Date(now().getTime() - 25 * HOUR_MS)), user.auth),
      'id_out_of_window',
    );
    await expectError(await ready(file.id, 'no id', user.auth), 'invalid_request');
    testApp.deps.clock.set(new Date(Math.max(now().getTime(), existing.createdAt.getTime())));
    await expectError(await ready(file.id, existing.id, user.auth), 'id_conflict');
    expect((await ready(file.id, idAt(now()), user.auth)).status).toBe(204);
    await expectError(await ready(file.id, newId(), user.auth), 'id_conflict');
    expect(await jobs('media.process.image')).toHaveLength(1);
  });

  it('an old file is left to its post', async () => {
    const user = await member();
    const file = await fileOf(user, {
      createdAt: new Date(now().getTime() - EARLY_MEDIA_MAX_AGE_MS),
    });
    expect((await ready(file.id, idAt(now()), user.auth)).status).toBe(204);
    expect(await earlyRow(file.id)).toBeUndefined();
    expect(await jobs('media.process.image')).toEqual([]);
  });

  it('does nothing while posting or uploads are paused', async () => {
    const user = await member();
    const file = await fileOf(user);
    for (const [key, code] of [
      ['posting_open', 'posting_paused'],
      ['uploads_open', 'uploads_paused'],
    ] as const) {
      await testApp.deps.db.execute(
        sql`update app_flags set enabled = (key <> ${key}) where key in ('posting_open', 'uploads_open')`,
      );
      flagsOf(testApp.deps).invalidate();
      await expectError(await ready(file.id, idAt(now()), user.auth), code);
    }
    expect(await earlyRow(file.id)).toBeUndefined();
  });
});

describe('E-UPL-03', () => {
  it('deletes the file now and once more when its ticket is over', async () => {
    const user = await member();
    const file = await fileOf(user);
    expect((await discard(file.id, user.auth)).status).toBe(204);
    expect((await discard(file.id, user.auth)).status).toBe(204);
    const rows = await testApp.deps.db.execute<{ data: unknown; wait: number }>(
      sql`select data, extract(epoch from start_after - ${file.createdAt.toISOString()}::timestamptz)::float8 as wait
          from pgboss.job where name = 'uploads.cleanup' order by start_after`,
      'objects',
    );
    expect(rows.map((row) => row.data)).toEqual([
      { scope: 'upload', uploadId: file.id },
      { scope: 'upload', uploadId: file.id },
    ]);
    expect(rows[1]?.wait).toBeCloseTo(UPLOAD_SETTLED_MS / 1000, 0);
    // No post can use it, and it is not processed any more.
    const response = await testApp.request.post('/v1/posts', {
      auth: user.auth,
      body: { id: idAt(now()), media: [{ uploadKey: file.key }] },
    });
    await expectError(response, 'upload_invalid');
    await expectError(await ready(file.id, idAt(now()), user.auth), 'upload_invalid');
  });

  it('refuses a file that is in a post, and knows no file of another user', async () => {
    const user = await member();
    const other = await member();
    await expectError(
      await discard((await fileOf(user, { consumedAt: now() })).id, user.auth),
      'upload_invalid',
    );
    const theirs = await fileOf(other);
    await expectError(await discard(theirs.id, user.auth), 'not_found');
    await expectError(
      await discard((await fileOf(user, { purpose: 'avatar' })).id, user.auth),
      'not_found',
    );
    const [row] = await testApp.deps.db.select().from(uploads).where(eq(uploads.id, theirs.id));
    expect(row?.discardedAt).toBeNull();
    expect(await jobs('uploads.cleanup')).toEqual([]);
  });

  it('gives the place in the count back, a day of places at most, and never the bytes', async () => {
    const user = await member(DAY_MS);
    const { videos, bytes } = DAILY_UPLOAD_QUOTA.newAccount;
    const video = { kind: 'video', contentType: 'video/mp4', declaredBytes: 1 } as const;
    const quota = (size = 1) =>
      checkUploadQuota(
        testApp.deps.db,
        { userId: user.userId, createdAt: user.createdAt },
        { kind: 'video', size },
        now(),
      );
    const files: UploadRow[] = [];
    for (let index = 0; index < videos; index += 1) {
      files.push(await fileOf(user, video));
    }
    expect((await quota()).ok).toBe(false);
    for (const file of files) {
      expect((await discard(file.id, user.auth)).status).toBe(204);
    }
    expect((await quota()).ok).toBe(true);
    expect((await quota(bytes - videos)).ok).toBe(true);
    expect((await quota(bytes - videos + 1)).ok).toBe(false);
    // A second day's worth thrown away gives nothing back.
    for (let index = 0; index < videos; index += 1) {
      await fileOf(user, { ...video, discardedAt: now() });
    }
    expect((await quota()).ok).toBe(false);
  });
});

describe('E-POST-01 with files that were finished before it', () => {
  it('one clean photo is live in the answer', async () => {
    const user = await member();
    const file = await fileOf(user);
    const id = idAt(now());
    const row = await early(file, id);
    const view = await post(user, id, [file]);
    expect(view.status).toBe('live');
    const keys = postMediaKeys(id, row.mediaId, 'image');
    expect(view.media).toMatchObject([
      { id: row.mediaId, display: { key: keys.object, width: 1080, height: 1350 } },
    ]);
    expect(await mediaOf(id)).toMatchObject([
      {
        id: row.mediaId,
        uploadId: file.id,
        objectKey: keys.object,
        thumbKey: keys.thumb,
        nsfwScore: 0.25,
        nsflScore: 0.125,
        originalSha256: SHA,
        dhash: 0x0f0f0f0f0f0f0f0fn,
      },
    ]);
    // One notice, and the usual job, which deletes the original.
    expect(await jobs('notify.event')).toEqual([{ event: 'post_live', postId: id }]);
    expect(await jobs('media.process.image')).toEqual([
      { target: 'post_media', mediaId: row.mediaId },
    ]);
    expect(await jobs('uploads.cleanup')).toEqual([]);
    // A repeat answers the same post and decides nothing again.
    const repeat = await testApp.request.post('/v1/posts', {
      auth: user.auth,
      body: { id, media: [{ uploadKey: file.key }] },
    });
    expect(repeat.status).toBe(200);
    expect(await jobs('notify.event')).toHaveLength(1);
  });

  it('a clean video is live in the answer', async () => {
    const user = await member();
    const file = await fileOf(user, { kind: 'video', contentType: 'video/mp4' });
    const id = idAt(now());
    const row = await early(file, id, { durationMs: 4000 });
    const view = await post(user, id, [file]);
    expect(view.status).toBe('live');
    const keys = postMediaKeys(id, row.mediaId, 'video');
    expect(await mediaOf(id)).toMatchObject([
      { kind: 'video', durationMs: 4000, objectKey: keys.object, posterKey: keys.poster },
    ]);
    expect(await jobs('media.process.video')).toEqual([
      { target: 'post_media', mediaId: row.mediaId },
    ]);
  });

  it('ten photos with one not clean wait for that one', async () => {
    const user = await member();
    const id = idAt(now());
    const files: UploadRow[] = [];
    for (let index = 0; index < 10; index += 1) {
      const file = await fileOf(user);
      files.push(file);
      await early(file, id, index === 4 ? { status: 'left' } : {});
    }
    expect((await post(user, id, files)).status).toBe('processing');
    const media = await mediaOf(id);
    expect(media.map((row) => row.width !== null)).toEqual(files.map((_, index) => index !== 4));
    expect(await jobs('notify.event')).toEqual([]);
    expect(await jobs('media.process.image')).toHaveLength(10);
  });

  it('a file not begun is called off, and one that is running goes on', async () => {
    const user = await member();
    const id = idAt(now());
    const waiting = await fileOf(user);
    const running = await fileOf(user);
    const kept = await early(waiting, id, { status: 'waiting' });
    await early(running, id, { status: 'running', claim: newId(), beatAt: now() });
    expect((await post(user, id, [waiting, running])).status).toBe('processing');
    expect((await earlyRow(waiting.id))?.status).toBe('left');
    expect((await earlyRow(running.id))?.status).toBe('running');
    expect((await mediaOf(id))[0]?.id).toBe(kept.mediaId);
  });

  it('a result for another post, or one too old, is not used, and its files go', async () => {
    const user = await member();
    const id = idAt(now());
    const other = await fileOf(user);
    const old = await fileOf(user, {
      createdAt: new Date(now().getTime() - EARLY_MEDIA_MAX_AGE_MS),
    });
    const rows = [await early(other, newId()), await early(old, id)];
    expect((await post(user, id, [other, old])).status).toBe('processing');
    const media = await mediaOf(id);
    expect(media.map((row) => row.width)).toEqual([null, null]);
    for (const row of rows) {
      expect(media.map((medium) => medium.id)).not.toContain(row.mediaId);
      expect((await earlyRow(row.uploadId))?.status).toBe('left');
    }
    expect(await jobs('uploads.cleanup')).toEqual(
      expect.arrayContaining([other, old].map((file) => ({ scope: 'upload', uploadId: file.id }))),
    );
  });

  it("another user's finished file is no use to anybody else", async () => {
    const user = await member();
    const owner = await member();
    const id = idAt(now());
    const theirs = await fileOf(owner);
    await early(theirs, id);
    const response = await testApp.request.post('/v1/posts', {
      auth: user.auth,
      body: { id, media: [{ uploadKey: theirs.key }] },
    });
    await expectError(response, 'upload_invalid');
    // A post of that id with a file of one's own takes nothing of it.
    expect((await post(user, id, [await fileOf(user)])).status).toBe('processing');
    expect((await earlyRow(theirs.id))?.status).toBe('clean');
  });

  it('a file block-listed since its check goes the usual way', async () => {
    const user = await member();
    for (const block of [{ sha256: SHA }, { dhash: 0x0f0f0f0f0f0f0f0en }]) {
      const id = newId();
      const file = await fileOf(user);
      testApp.deps.clock.set(new Date());
      await early(file, id, 'dhash' in block ? { originalSha256: 'c'.repeat(64) } : { dhash: -1n });
      await insertMediaHashBlock(testApp.deps.db, block);
      expect((await post(user, id, [file])).status).toBe('processing');
      expect((await mediaOf(id))[0]?.width).toBeNull();
    }
  });

  it("a new account's caption still waits for its screening", async () => {
    const user = await member(DAY_MS);
    await testApp.deps.db.execute(
      sql`update app_flags set enabled = true where key = 'ai_screening_on'`,
    );
    flagsOf(testApp.deps).invalidate();
    const id = idAt(now());
    const file = await fileOf(user);
    await early(file, id);
    expect((await post(user, id, [file], 'Words of a new account')).status).toBe('processing');
    expect((await mediaOf(id))[0]?.width).toBe(1080);
    expect(await jobs('moderate.text')).toEqual([
      { kind: 'caption', targetId: id, reason: 'new_account' },
    ]);
    expect(await jobs('notify.event')).toEqual([]);
  });

  it('a caption on a keyword list is held, never live', async () => {
    const user = await member();
    const id = idAt(now());
    const file = await fileOf(user);
    await early(file, id);
    expect((await post(user, id, [file], FIXTURE_THREAT)).status).toBe('held');
    const flags = await testApp.deps.db
      .select()
      .from(moderationFlags)
      .where(eq(moderationFlags.targetId, id));
    expect(flags).toMatchObject([{ source: 'keyword', verdict: 'hold', resolvedAt: null }]);
    expect(await jobs('notify.event')).toEqual([]);
    const [row] = await testApp.deps.db.select().from(posts).where(eq(posts.id, id));
    expect(row?.status).toBe('held');
  });

  it('every job sent has a payload its queue accepts', async () => {
    const user = await member();
    const file = await fileOf(user);
    await ready(file.id, idAt(now()), user.auth);
    for (const data of await jobs('media.process.image')) {
      expect(JOB_PAYLOADS['media.process.image'].safeParse(data).success).toBe(true);
    }
  });
});
