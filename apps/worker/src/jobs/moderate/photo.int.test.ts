import { aiSpend, moderationFlags, postMedia, posts, uploads, users } from '@citizenrun/db';
import type { ModerationFlagRow, PostRow, UserRow } from '@citizenrun/db';
import {
  captureLogs,
  getTestDb,
  getTestObject,
  insertConsent,
  insertModerationFlag,
  insertPost,
  insertPostMedia,
  insertUpload,
  insertUser,
  putTestObject,
} from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import { postMediaKeys } from '@citizenrun/shared/storage';
import { FakeClock } from '@citizenrun/shared/testing';
import { eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { solidJpeg } from '../../lib/media/images.fixtures.ts';
import { avatarUpload, setAvatarColumns } from '../../lib/media/testing/avatar-upload.ts';
import { FakeAi } from '../../testing/fakes/ai.ts';
import type { FakeScreenOutcome } from '../../testing/fakes/ai.ts';
import { FakeClassifier } from '../../testing/fakes/classifier.ts';
import { peekQueue, runJob, runQueued } from '../../testing/job.ts';
import type { RunJobOverrides, RunJobResult } from '../../testing/job.ts';
import { PermanentJobError } from '../types.ts';
import { mediaProcessImage } from '../media/process-image.ts';
import { moderatePhoto } from './photo.ts';

// J-moderate.photo, the AI second look at mid-band photos, on factory rows with the fake
// screening client (TEST-moderate-text's photo cases; TEST-media-photo's second look).

// A 4000 by 3000 photo takes a second or two to encode and process.
const SLOW_MS = 60_000;
const MID_BAND = { nsfw: 0.05, nsfl: 0.5 } as const;

type HeldMedia = { post: PostRow; mediaId: string; uploadId: string };

/**
 * A held post whose one photo is processed (its 1080 output in the media bucket, its original
 * kept) and held by `flag`, with the scores given.
 */
async function heldPhoto(
  flag: { source?: string; label: string; blurred: boolean },
  scores: { nsfw: number | null; nsfl: number | null } = MID_BAND,
  author?: UserRow,
): Promise<HeldMedia> {
  const writer = author ?? (await insertUser(getTestDb()));
  const post = await insertPost(getTestDb(), { authorId: writer.id, status: 'held' });
  const upload = await insertUpload(getTestDb(), {
    userId: writer.id,
    purpose: 'post',
    consumedAt: new Date(),
  });
  await putTestObject('media', upload.key, await solidJpeg(1600, 1200), 'image/jpeg');
  const mediaId = newId();
  const keys = postMediaKeys(post.id, mediaId, 'image');
  await insertPostMedia(getTestDb(), {
    id: mediaId,
    postId: post.id,
    uploadId: upload.id,
    objectKey: keys.object,
    thumbKey: keys.thumb,
    nsfwScore: scores.nsfw,
    nsflScore: scores.nsfl,
  });
  await putTestObject('media', keys.object, await solidJpeg(1080, 810), 'image/jpeg');
  await insertModerationFlag(getTestDb(), {
    targetType: 'post_media',
    targetId: mediaId,
    field: null,
    source: flag.source ?? 'image',
    label: flag.label,
    blurred: flag.blurred,
  });
  return { post, mediaId, uploadId: upload.id };
}

const MID_FLAG = { label: 'nsfl', blurred: false } as const;

function look(held: { mediaId: string }, overrides: RunJobOverrides = {}): Promise<RunJobResult> {
  return runJob(moderatePhoto, { target: 'post_media', mediaId: held.mediaId }, overrides);
}

async function postStatus(id: string): Promise<string | undefined> {
  const [row] = await getTestDb()
    .select({ status: posts.status })
    .from(posts)
    .where(eq(posts.id, id));
  return row?.status;
}

async function flagsOn(targetId: string): Promise<ModerationFlagRow[]> {
  return getTestDb()
    .select()
    .from(moderationFlags)
    .where(eq(moderationFlags.targetId, targetId))
    .orderBy(moderationFlags.createdAt, moderationFlags.id);
}

function events(event: string): Record<string, unknown>[] {
  return captureLogs()
    .lines.filter((line) => line.parsed.event === event)
    .map((line) => line.parsed);
}

describe('J-moderate.photo', () => {
  it('an admin-only item is refused and the AI is never called', async () => {
    const ai = new FakeAi({ defaultOutcome: 'allow' });
    const cases = [
      await heldPhoto({ label: 'nsfw', blurred: true }, { nsfw: 0.6, nsfl: 0.1 }),
      await heldPhoto(
        { source: 'hash', label: 'blocklist_near', blurred: true },
        { nsfw: null, nsfl: null },
      ),
      await heldPhoto({ label: 'classifier_error', blurred: true }, { nsfw: null, nsfl: null }),
      // The flag is the mid band's, but the stored score is the admin band's.
      await heldPhoto(MID_FLAG, { nsfw: 0.05, nsfl: 0.85 }),
    ];
    for (const held of cases) {
      const result = await look(held, { ai });
      expect(result.outcome).toBe('permanent');
      expect(result.error).toBeInstanceOf(PermanentJobError);
      expect(await postStatus(held.post.id)).toBe('held');
    }
    expect(ai.screenRequests).toEqual([]);
    const refused = captureLogs().lines.filter(
      (line) => line.parsed.event === 'moderate.photo_refused',
    );
    expect(refused.map((line) => line.parsed.level)).toEqual(['error', 'error', 'error', 'error']);
    expect(await getTestDb().select().from(aiSpend)).toEqual([]);
  });

  it(
    'the second look sees a small copy',
    async () => {
      const clock = new FakeClock();
      const author = await insertUser(getTestDb());
      const post = await insertPost(getTestDb(), {
        authorId: author.id,
        status: 'processing',
        createdAt: new Date(clock.now().getTime() - 4_000),
      });
      const original = await solidJpeg(4000, 3000);
      const upload = await insertUpload(getTestDb(), {
        userId: author.id,
        purpose: 'post',
        declaredBytes: original.byteLength,
        consumedAt: new Date(clock.now().getTime() - 4_000),
      });
      await putTestObject('media', upload.key, original, 'image/jpeg');
      const mediaId = newId();
      const keys = postMediaKeys(post.id, mediaId, 'image');
      await insertPostMedia(getTestDb(), {
        id: mediaId,
        postId: post.id,
        uploadId: upload.id,
        unfinished: true,
        objectKey: keys.object,
        thumbKey: keys.thumb,
      });
      const classifier = new FakeClassifier();
      classifier.setDefault(MID_BAND);
      const processed = await runJob(
        mediaProcessImage,
        { target: 'post_media', mediaId },
        { clock, classifier },
      );
      expect(processed.outcome).toBe('completed');
      expect(await postStatus(post.id)).toBe('held');
      expect((await flagsOn(mediaId)).map((flag) => [flag.source, flag.label])).toEqual([
        ['image', 'nsfl'],
      ]);

      const ai = new FakeAi({ defaultOutcome: 'hold:violence' });
      const ran = await runQueued({ queues: ['moderate.photo'], ai, clock });
      expect(ran.map((job) => job.outcome)).toEqual(['completed']);
      expect(ai.screenRequests).toEqual([
        { type: 'photo', width: 768, height: 576, byteLength: expect.any(Number) as number },
      ]);
      expect(
        (await flagsOn(mediaId)).map((flag) => [flag.source, flag.label, flag.verdict]),
      ).toEqual([
        ['image', 'nsfl', 'hold'],
        ['ai', 'violence', 'hold'],
      ]);
      expect(await postStatus(post.id)).toBe('held');
      // The original is kept for the admin.
      expect(await getTestObject('media', upload.key)).not.toBeNull();
    },
    SLOW_MS,
  );

  it("allow publishes the post and queues the original's cleanup", async () => {
    const held = await heldPhoto(MID_FLAG);
    const ai = new FakeAi({ defaultOutcome: 'allow' });
    expect((await look(held, { ai })).outcome).toBe('completed');

    const flags = await flagsOn(held.mediaId);
    expect(flags.map((flag) => [flag.source, flag.verdict, flag.resolution])).toEqual([
      ['image', 'hold', 'released'],
      ['ai', 'allow', null],
    ]);
    expect(flags[1]?.resolvedAt).toBeInstanceOf(Date);
    expect(await postStatus(held.post.id)).toBe('live');
    expect((await peekQueue('uploads.cleanup')).map((job) => job.data)).toEqual([
      { scope: 'upload', uploadId: held.uploadId },
    ]);
    expect((await peekQueue('notify.event')).map((job) => job.data)).toEqual([
      { event: 'post_live', postId: held.post.id },
    ]);
    const [spend] = await getTestDb().select().from(aiSpend);
    expect(spend).toMatchObject({
      kind: 'photo_screen',
      targetType: 'post_media',
      targetId: held.mediaId,
      settledAt: expect.any(Date) as Date,
    });

    // A second run finds the image flag resolved and does nothing.
    expect((await look(held, { ai })).outcome).toBe('completed');
    expect(ai.screenRequests).toHaveLength(1);
    expect(await peekQueue('uploads.cleanup')).toHaveLength(1);
  });

  it('is idempotent', async () => {
    const held = await heldPhoto(MID_FLAG);
    const ai = new FakeAi({ defaultOutcome: 'allow' });
    expect((await look(held, { ai })).outcome).toBe('completed');
    const flags = await flagsOn(held.mediaId);
    const spend = await getTestDb().select().from(aiSpend);
    const cleanup = await peekQueue('uploads.cleanup');
    const notices = await peekQueue('notify.event');
    expect((await look(held, { ai })).outcome).toBe('completed');
    expect(ai.screenRequests).toHaveLength(1);
    expect(await postStatus(held.post.id)).toBe('live');
    expect(await flagsOn(held.mediaId)).toEqual(flags);
    expect(await getTestDb().select().from(aiSpend)).toEqual(spend);
    expect(await peekQueue('uploads.cleanup')).toHaveLength(cleanup.length);
    expect(await peekQueue('notify.event')).toHaveLength(notices.length);
  });

  it('hold and every failure leave it held', async () => {
    const cases: [FakeScreenOutcome, string[]][] = [
      ['hold:sexual', ['image', 'ai']],
      ['refusal', ['image']],
      ['timeout', ['image']],
      ['budget_limit', ['image']],
    ];
    for (const [outcome, sources] of cases) {
      const held = await heldPhoto(MID_FLAG);
      expect((await look(held, { ai: new FakeAi({ defaultOutcome: outcome }) })).outcome).toBe(
        'completed',
      );
      expect(await postStatus(held.post.id), outcome).toBe('held');
      const flags = await flagsOn(held.mediaId);
      expect(
        flags.map((flag) => flag.source),
        outcome,
      ).toEqual(sources);
      expect(
        flags.every((flag) => flag.resolvedAt === null),
        outcome,
      ).toBe(true);
    }
    expect(await peekQueue('uploads.cleanup')).toEqual([]);
    const rows = await getTestDb().select().from(aiSpend);
    expect(rows).toHaveLength(4);
    expect(rows.every((row) => row.settledAt !== null)).toBe(true);
  });

  it('no screening client leaves it held', async () => {
    const held = await heldPhoto(MID_FLAG);
    expect((await look(held, { ai: null })).outcome).toBe('completed');
    expect(await postStatus(held.post.id)).toBe('held');
    expect(await getTestDb().select().from(aiSpend)).toEqual([]);
    expect(events('moderate.photo.skipped')).toEqual([
      expect.objectContaining({ target: 'post_media', reason: 'no_client' }),
    ]);
  });

  it('an uploader with no consent row is screened', async () => {
    const without = await insertUser(getTestDb());
    const refused = await insertUser(getTestDb());
    await insertConsent(getTestDb(), {
      userId: refused.id,
      kind: 'ai_screening',
      version: 'fixture-1',
      granted: false,
    });
    const ai = new FakeAi({ defaultOutcome: 'allow' });
    for (const author of [without, refused]) {
      const held = await heldPhoto(MID_FLAG, MID_BAND, author);
      await look(held, { ai });
      expect(await postStatus(held.post.id)).toBe('live');
    }
    expect(ai.screenRequests).toHaveLength(2);
  });

  it("an avatar's allow promotes it", async () => {
    const clock = new FakeClock();
    const previous = await avatarUpload(clock, await solidJpeg(80, 60), {
      createdAt: new Date(clock.now().getTime() - 60_000),
    });
    const user = previous.user;
    const fixture = await avatarUpload(clock, await solidJpeg(1600, 1200), { user });
    await putTestObject('media', fixture.keys.large, await solidJpeg(1080, 1080), 'image/jpeg');
    await putTestObject('media', fixture.keys.small, await solidJpeg(320, 320), 'image/jpeg');
    await setAvatarColumns(user.id, {
      avatarKey: previous.keys.small,
      avatarPendingKey: fixture.keys.small,
    });
    await insertModerationFlag(getTestDb(), {
      targetType: 'user',
      targetId: user.id,
      field: 'avatar',
      source: 'image',
      label: 'nsfl',
    });
    const ai = new FakeAi({ defaultOutcome: 'allow' });

    expect((await runJob(moderatePhoto, fixture.payload, { clock, ai })).outcome).toBe('completed');

    expect(ai.screenRequests).toEqual([
      { type: 'photo', width: 768, height: 768, byteLength: expect.any(Number) as number },
    ]);
    const [row] = await getTestDb().select().from(users).where(eq(users.id, user.id));
    expect(row).toMatchObject({ avatarKey: fixture.keys.small, avatarPendingKey: null });
    expect((await peekQueue('uploads.cleanup')).map((job) => job.data)).toEqual([
      { scope: 'avatar', userId: user.id, uploadId: previous.upload.id },
    ]);
    expect(await getTestObject('media', fixture.upload.key)).toBeNull();
    const [stored] = await getTestDb()
      .select()
      .from(uploads)
      .where(eq(uploads.id, fixture.upload.id));
    expect(stored?.objectDeletedAt).toBeInstanceOf(Date);
    expect(stored?.sha256).toMatch(/^[0-9a-f]{64}$/);
    const [spend] = await getTestDb().select().from(aiSpend);
    expect(spend).toMatchObject({ kind: 'photo_screen', targetType: 'user', targetId: null });
    expect((await flagsOn(user.id)).map((flag) => [flag.source, flag.verdict, flag.field])).toEqual(
      [
        ['image', 'hold', 'avatar'],
        ['ai', 'allow', 'avatar'],
      ],
    );
  });

  it('a superseded avatar is left alone', async () => {
    const clock = new FakeClock();
    const older = await avatarUpload(clock, await solidJpeg(80, 60), {
      createdAt: new Date(clock.now().getTime() - 60_000),
    });
    const newer = await avatarUpload(clock, await solidJpeg(80, 60), { user: older.user });
    await setAvatarColumns(older.user.id, { avatarPendingKey: newer.keys.small });
    await insertModerationFlag(getTestDb(), {
      targetType: 'user',
      targetId: older.user.id,
      field: 'avatar',
      source: 'image',
      label: 'nsfl',
    });
    const ai = new FakeAi({ defaultOutcome: 'allow' });
    expect((await runJob(moderatePhoto, older.payload, { clock, ai })).outcome).toBe('completed');
    expect(ai.screenRequests).toEqual([]);
    const [row] = await getTestDb().select().from(users).where(eq(users.id, older.user.id));
    expect(row).toMatchObject({ avatarPendingKey: newer.keys.small });
    expect((await flagsOn(older.user.id)).map((flag) => flag.resolvedAt)).toEqual([null]);
  });

  it('person photos wait for their milestone', async () => {
    const ai = new FakeAi({ defaultOutcome: 'allow' });
    const result = await runJob(
      moderatePhoto,
      { target: 'person_photo', personId: newId(), uploadId: newId() },
      { ai },
    );
    expect(result.outcome).toBe('completed');
    expect(events('moderate.photo_unsupported')).toEqual([
      expect.objectContaining({ level: 'warn', target: 'person_photo' }),
    ]);
    expect(ai.screenRequests).toEqual([]);
    expect(await getTestDb().select().from(aiSpend)).toEqual([]);
    expect(await getTestDb().select().from(moderationFlags)).toEqual([]);
  });

  it('a bucket error settles the reservation at 0 and is retried', async () => {
    const held = await heldPhoto(MID_FLAG);
    await getTestDb()
      .update(postMedia)
      .set({ objectKey: `${held.post.id}-missing.jpg` })
      .where(eq(postMedia.id, held.mediaId));
    const ai = new FakeAi({ defaultOutcome: 'allow' });
    const result = await look(held, { ai, retryCount: 2 });
    expect(result.outcome).toBe('failed');
    expect(ai.screenRequests).toEqual([]);
    expect(await postStatus(held.post.id)).toBe('held');
    expect(await getTestDb().select().from(aiSpend)).toEqual([
      expect.objectContaining({ costMicroUsd: 0, settledAt: expect.any(Date) as Date }),
    ]);
  });

  it('the switch off leaves it held and sends nothing', async () => {
    const held = await heldPhoto(MID_FLAG);
    const ai = new FakeAi({ defaultOutcome: 'allow' });
    // Off for this test only; the harness restores the flags.
    await getTestDb().execute(
      sql`update app_flags set enabled = false where key = 'ai_screening_on'`,
    );
    expect((await look(held, { ai })).outcome).toBe('completed');
    expect(ai.screenRequests).toEqual([]);
    expect(await postStatus(held.post.id)).toBe('held');
    expect(events('moderate.photo.skipped')).toEqual([
      expect.objectContaining({ reason: 'switch_off' }),
    ]);
  });
});
