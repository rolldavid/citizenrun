import { createEnqueue, createFlagReader, moderationFlags, posts } from '@citizenrun/db';
import type { PostRow } from '@citizenrun/db';
import {
  captureLogs,
  createTestBoss,
  getTestBucket,
  getTestDb,
  getTestObject,
  insertMediaHashBlock,
  insertModerationFlag,
  insertOffice,
  insertPost,
  insertPostMedia,
  insertRepost,
  insertUpload,
  insertUser,
  listTestKeys,
  putTestObject,
  resetStorage,
} from '@citizenrun/db/testing';
import { createLogger, newId } from '@citizenrun/shared';
import { avatarUserPrefix, postMediaKeys, postPrefix } from '@citizenrun/shared/storage';
import { FakeClock } from '@citizenrun/shared/testing';
import { and, eq, sql } from 'drizzle-orm';
import type { PgBoss } from 'pg-boss';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { decidePost } from '../../lib/media/decide-post.ts';
import { hasGpsIfd, rotatedJpegWithGps, solidJpeg } from '../../lib/media/images.fixtures.ts';
import { processPhoto, sha256Of } from '../../lib/media/photo.ts';
import { personPhotoKey } from '../../lib/media/person-photo.ts';
import { personPhotoUpload, personRow } from '../../lib/media/testing/person-photo-upload.ts';
import { FakeClassifier } from '../../testing/fakes/classifier.ts';
import sharp from 'sharp';
import { listAllObjects } from '../../lib/storage.ts';
import { peekQueue, runJob } from '../../testing/job.ts';
import {
  avatarUpload,
  setAvatarColumns,
  uploadRow,
  userRow,
} from '../../lib/media/testing/avatar-upload.ts';
import { FakeAi } from '../../testing/fakes/ai.ts';
import { moderateRelease } from '../moderate/release.ts';
import { moderateText } from '../moderate/text.ts';
import { mediaProcessImage } from './process-image.ts';

const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

async function storedAvatars(userId: string): Promise<{ key: string; lastModified: number }[]> {
  const media = await getTestBucket('media');
  const found: { key: string; lastModified: number }[] = [];
  for await (const item of listAllObjects(media, avatarUserPrefix(userId))) {
    found.push({ key: item.key, lastModified: item.lastModified.getTime() });
  }
  return found;
}

beforeEach(async () => {
  await resetStorage();
});

describe('J-media.process', () => {
  it('routes an avatar payload', async () => {
    const clock = new FakeClock();
    const fixture = await avatarUpload(clock, await solidJpeg(800, 600));

    const result = await runJob(mediaProcessImage, fixture.payload, { clock });

    expect(result.outcome).toBe('completed');
    expect((await storedAvatars(fixture.user.id)).map((item) => item.key)).toEqual(
      [fixture.keys.large, fixture.keys.small].sort(),
    );
    expect((await userRow(fixture.user.id)).avatarKey).toBe(fixture.keys.small);
  });

  it('is idempotent', async () => {
    const clock = new FakeClock();
    const previous = await avatarUpload(clock, await solidJpeg(600, 600), {
      createdAt: new Date(clock.now().getTime() - 2 * HOUR_MS),
    });
    const fixture = await avatarUpload(clock, await solidJpeg(800, 600), { user: previous.user });
    await setAvatarColumns(fixture.user.id, { avatarKey: previous.keys.small });

    const first = await runJob(mediaProcessImage, fixture.payload, { clock });
    expect(first.outcome).toBe('completed');
    const written = (await storedAvatars(fixture.user.id)).filter((item) =>
      item.key.includes(fixture.upload.id),
    );
    const deletedAt = (await uploadRow(fixture.upload.id)).objectDeletedAt?.getTime();
    expect(deletedAt).toBe(clock.now().getTime());

    clock.advance(MINUTE_MS);
    const second = await runJob(mediaProcessImage, fixture.payload, { clock });

    expect(second.outcome).toBe('completed');
    expect(written).toHaveLength(2);
    expect(
      (await storedAvatars(fixture.user.id)).filter((item) => item.key.includes(fixture.upload.id)),
    ).toEqual(written);
    expect((await peekQueue('uploads.cleanup')).map((job) => job.data)).toEqual([
      { scope: 'avatar', userId: fixture.user.id, uploadId: previous.upload.id },
    ]);
    expect(await getTestObject('media', fixture.upload.key)).toBeNull();
    expect((await uploadRow(fixture.upload.id)).objectDeletedAt?.getTime()).toBe(deletedAt);
    expect((await userRow(fixture.user.id)).avatarKey).toBe(fixture.keys.small);
  });

  it('routes a post photo', async () => {
    const clock = new FakeClock();
    const db = getTestDb();
    const author = await insertUser(db);
    const post = await insertPost(db, { authorId: author.id, status: 'processing' });
    const bytes = await solidJpeg(1600, 1200);
    const upload = await insertUpload(db, {
      userId: author.id,
      purpose: 'post',
      kind: 'photo',
      declaredBytes: bytes.byteLength,
      consumedAt: clock.now(),
    });
    await putTestObject('media', upload.key, bytes, 'image/jpeg');
    const mediaId = newId();
    const keys = postMediaKeys(post.id, mediaId, 'image');
    await insertPostMedia(db, {
      id: mediaId,
      postId: post.id,
      uploadId: upload.id,
      unfinished: true,
      objectKey: keys.object,
      thumbKey: keys.thumb,
      posterKey: keys.poster,
    });

    const result = await runJob(mediaProcessImage, { target: 'post_media', mediaId }, { clock });

    expect(result.outcome).toBe('completed');
    expect(await listTestKeys('media', postPrefix(post.id))).toEqual(
      [keys.object, keys.thumb].sort(),
    );
    expect(await getTestObject('media', upload.key)).toBeNull();
  });
});

// The post decision for reposts: a repost whose note waited for screening moves its
// original's counters and raises the `repost` event exactly when it goes live, and gives them back
// when a late verdict holds it (04 J-media.process step 12, J-moderate.text, J-moderate.release).

let boss: PgBoss | null = null;

afterAll(async () => {
  await boss?.stop({ graceful: false });
});

async function postRow(id: string): Promise<PostRow> {
  const [row] = await getTestDb().select().from(posts).where(eq(posts.id, id));
  if (row === undefined) {
    throw new Error('no such post');
  }
  return row;
}

async function repostCounters(id: string): Promise<[number, number]> {
  const row = await postRow(id);
  return [row.repostCount, row.rankedRepostCount];
}

async function events(): Promise<unknown[]> {
  return (await peekQueue('notify.event')).map((job) => job.data);
}

/** decidePost once more in a transaction of its own, as a second job settling the post would. */
async function decideAgain(clock: FakeClock, postId: string): Promise<string> {
  boss ??= await createTestBoss();
  const ctx = {
    now: clock.now(),
    log: createLogger({ service: 'worker', level: 'debug', sink: captureLogs().sink }),
    enqueue: createEnqueue(boss),
    flags: createFlagReader(getTestDb(), clock),
  };
  return getTestDb().transaction((tx) => decidePost(tx, postId, ctx));
}

/** A new account's repost of `originalId` with a note, waiting for screening. */
async function youngRepost(originalId: string): Promise<PostRow> {
  const author = await insertUser(getTestDb(), { newAccount: true });
  return insertRepost(getTestDb(), {
    original: originalId,
    authorId: author.id,
    status: 'processing',
    caption: 'Fixture note.',
  });
}

describe('J-media.process post decision, reposts', () => {
  it('a screened repost going live moves both counters once and raises one repost event', async () => {
    const clock = new FakeClock();
    const original = await insertPost(getTestDb());
    // An established reposter whose note tripped the keyword list.
    const repost = await insertRepost(getTestDb(), {
      original,
      status: 'processing',
      caption: 'Fixture note.',
    });
    await insertModerationFlag(getTestDb(), { targetType: 'post', targetId: repost.id });
    expect(await repostCounters(original.id)).toEqual([0, 0]);

    const result = await runJob(
      moderateText,
      { kind: 'caption', targetId: repost.id, reason: 'keyword' },
      { clock, ai: new FakeAi({ defaultOutcome: 'allow' }) },
    );
    expect(result.outcome).toBe('completed');
    expect((await postRow(repost.id)).status).toBe('live');
    expect(await repostCounters(original.id)).toEqual([1, 1]);
    expect(await events()).toEqual([{ event: 'repost', repostId: repost.id }]);

    expect(await decideAgain(clock, repost.id)).toBe('settled');
    expect(await repostCounters(original.id)).toEqual([1, 1]);
    expect(await events()).toHaveLength(1);
  });

  it("a new account's repost going live moves only repost_count", async () => {
    const clock = new FakeClock();
    const original = await insertPost(getTestDb());
    const repost = await youngRepost(original.id);

    await runJob(moderateRelease, { kind: 'caption', targetId: repost.id }, { clock });
    expect(await postRow(repost.id)).toMatchObject({ status: 'live', aiScreenStatus: 'error' });
    expect(await repostCounters(original.id)).toEqual([1, 0]);
    expect(await events()).toEqual([{ event: 'repost', repostId: repost.id }]);
  });

  it('a live repost held by J-moderate.text lowers them again', async () => {
    const clock = new FakeClock();
    const original = await insertPost(getTestDb());
    // Another user's live repost, so the counters have a value before this one.
    await insertRepost(getTestDb(), { original });
    const before = await repostCounters(original.id);
    expect(before).toEqual([1, 1]);
    const repost = await youngRepost(original.id);
    await runJob(moderateRelease, { kind: 'caption', targetId: repost.id }, { clock });
    expect(await repostCounters(original.id)).toEqual([2, 1]);

    await runJob(
      moderateText,
      { kind: 'caption', targetId: repost.id, reason: 'new_account' },
      { clock, ai: new FakeAi({ defaultOutcome: 'hold:harassment' }) },
    );
    expect((await postRow(repost.id)).status).toBe('held');
    expect(await repostCounters(original.id)).toEqual(before);
  });

  it('deleting it afterwards leaves both counters unchanged', async () => {
    const clock = new FakeClock();
    const original = await insertPost(getTestDb());
    await insertRepost(getTestDb(), { original });
    const repost = await youngRepost(original.id);
    await runJob(moderateRelease, { kind: 'caption', targetId: repost.id }, { clock });
    await runJob(
      moderateText,
      { kind: 'caption', targetId: repost.id, reason: 'new_account' },
      { clock, ai: new FakeAi({ defaultOutcome: 'hold:harassment' }) },
    );
    expect(await repostCounters(original.id)).toEqual([1, 1]);
    // E-POST-03 lowers the counters only for a live repost; the held one is removed as it is.
    await getTestDb().delete(posts).where(eq(posts.id, repost.id));
    expect(await repostCounters(original.id)).toEqual([1, 1]);
  });

  it('a processing office share goes live with post_live and no counter', async () => {
    const clock = new FakeClock();
    const author = await insertUser(getTestDb(), { newAccount: true });
    const office = await insertOffice(getTestDb());
    const share = await insertPost(getTestDb(), {
      authorId: author.id,
      sharedOfficeId: office.id,
      status: 'processing',
      caption: 'Fixture note.',
    });

    await runJob(moderateRelease, { kind: 'caption', targetId: share.id }, { clock });
    expect((await postRow(share.id)).status).toBe('live');
    expect(await events()).toEqual([{ event: 'post_live', postId: share.id }]);
    const row = await postRow(share.id);
    expect([row.repostCount, row.rankedRepostCount]).toEqual([0, 0]);
  });
});

// TEST-media-photo's person cases (CTL-60, CTL-63): one 320-wide output, the pass with its
// `overrides` entries, the holds, and the first outside upload.

const MID_BAND = { nsfw: 0.05, nsfl: 0.5 } as const;

async function personFlags(personId: string) {
  return getTestDb()
    .select()
    .from(moderationFlags)
    .where(and(eq(moderationFlags.targetType, 'person'), eq(moderationFlags.targetId, personId)));
}

async function outsideMediaSeen(): Promise<boolean> {
  const [row] = await getTestDb().execute<{ enabled: boolean }>(
    sql`select enabled from app_flags where key = 'outside_media_seen'`,
    'objects',
  );
  return row?.enabled === true;
}

function flipLowBits(value: bigint, count: number): bigint {
  return BigInt.asIntN(64, value ^ ((1n << BigInt(count)) - 1n));
}

describe('J-media.process for a person photo', () => {
  it("an owner's upload passes to photo_key at 320 wide with owner overrides and clears credit, licence and source", async () => {
    const clock = new FakeClock();
    const fixture = await personPhotoUpload(clock, await solidJpeg(1200, 900), {
      person: {
        photoCredit: 'Fixture credit',
        photoLicense: 'CC BY 4.0',
        photoSourceUrl: 'https://photos.example.test/fixture',
      },
    });

    const result = await runJob(mediaProcessImage, fixture.payload, { clock });

    expect(result.outcome).toBe('completed');
    const person = await personRow(fixture.person.id);
    expect(person).toMatchObject({
      photoKey: fixture.key,
      photoWidth: 320,
      photoHeight: 240,
      photoPendingKey: null,
      photoCredit: null,
      photoLicense: null,
      photoSourceUrl: null,
    });
    const at = clock.now().toISOString();
    const by = fixture.uploader.id;
    expect(person.overrides).toEqual({
      photo_key: { value: fixture.key, suppressed: false, by, role: 'owner', at },
      photo_width: { value: 320, suppressed: false, by, role: 'owner', at },
      photo_height: { value: 240, suppressed: false, by, role: 'owner', at },
      photo_credit: { value: null, suppressed: true, by, role: 'owner', at },
      photo_license: { value: null, suppressed: true, by, role: 'owner', at },
      photo_source_url: { value: null, suppressed: true, by, role: 'owner', at },
    });
    // One output, the original deleted after the pass.
    expect(await listTestKeys('media', `people/${fixture.person.id}/`)).toEqual([fixture.key]);
    const stored = await getTestObject('media', fixture.key);
    const meta = await sharp(stored ?? new Uint8Array()).metadata();
    expect([meta.width, meta.height, meta.format]).toEqual([320, 240, 'jpeg']);
    expect(await getTestObject('media', fixture.upload.key)).toBeNull();
    expect((await uploadRow(fixture.upload.id)).objectDeletedAt?.getTime()).toBe(
      clock.now().getTime(),
    );
  });

  it("an admin's upload keeps the credit, licence and source the route wrote", async () => {
    const clock = new FakeClock();
    const fixture = await personPhotoUpload(clock, await solidJpeg(800, 1000), {
      role: 'admin',
      person: {
        photoCredit: 'Fixture credit',
        photoLicense: 'CC BY 4.0',
        photoSourceUrl: 'https://photos.example.test/fixture',
      },
    });

    expect((await runJob(mediaProcessImage, fixture.payload, { clock })).outcome).toBe('completed');

    const person = await personRow(fixture.person.id);
    expect(person).toMatchObject({
      photoKey: fixture.key,
      photoWidth: 320,
      photoHeight: 400,
      photoCredit: 'Fixture credit',
      photoLicense: 'CC BY 4.0',
      photoSourceUrl: 'https://photos.example.test/fixture',
    });
    expect(Object.keys(person.overrides).sort()).toEqual(
      ['photo_height', 'photo_key', 'photo_width'].sort(),
    );
    expect(person.overrides).toMatchObject({
      photo_key: { value: fixture.key, role: 'admin', by: fixture.uploader.id },
    });
  });

  it("the previous people/ photo's cleanup is queued", async () => {
    const clock = new FakeClock();
    const previousUpload = newId();
    const fixture = await personPhotoUpload(clock, await solidJpeg(600, 600), {
      person: { photoKey: `people/00000000-0000-7000-8000-000000000000/${previousUpload}/320.jpg` },
    });
    // The previous key is the person's own.
    const previousKey = personPhotoKey(fixture.person.id, previousUpload);
    await getTestDb().execute(
      sql`update people set photo_key = ${previousKey} where id = ${fixture.person.id}::uuid`,
    );

    await runJob(mediaProcessImage, fixture.payload, { clock });

    expect((await peekQueue('uploads.cleanup')).map((job) => job.data)).toEqual([
      { scope: 'person_photo', personId: fixture.person.id, uploadId: previousUpload },
    ]);
  });

  it('a superseded upload is discarded and its cleanup queued', async () => {
    const clock = new FakeClock();
    const fixture = await personPhotoUpload(clock, await solidJpeg(600, 600));
    const newer = personPhotoKey(fixture.person.id, newId());
    await getTestDb().execute(
      sql`update people set photo_pending_key = ${newer} where id = ${fixture.person.id}::uuid`,
    );
    const classifier = new FakeClassifier();

    expect((await runJob(mediaProcessImage, fixture.payload, { clock, classifier })).outcome).toBe(
      'completed',
    );

    expect(classifier.calls).toEqual([]);
    expect(await getTestObject('media', fixture.key)).toBeNull();
    expect((await personRow(fixture.person.id)).photoPendingKey).toBe(newer);
    expect((await peekQueue('uploads.cleanup')).map((job) => job.data)).toEqual([
      { scope: 'person_photo', personId: fixture.person.id, uploadId: fixture.upload.id },
    ]);
  });

  it('an exact block-list match clears the pending key and writes a resolved flag', async () => {
    const clock = new FakeClock();
    const bytes = await solidJpeg(900, 600, { r: 30, g: 120, b: 60 });
    await insertMediaHashBlock(getTestDb(), { sha256: sha256Of(bytes) });
    const fixture = await personPhotoUpload(clock, bytes);

    expect((await runJob(mediaProcessImage, fixture.payload, { clock })).outcome).toBe('completed');

    expect((await personRow(fixture.person.id)).photoPendingKey).toBeNull();
    const flags = await personFlags(fixture.person.id);
    expect(flags).toEqual([
      expect.objectContaining({
        field: 'photo',
        source: 'hash',
        label: 'blocklist_exact',
        verdict: 'hold',
        resolution: 'removed',
      }),
    ]);
    expect(flags[0]?.resolvedAt).not.toBeNull();
    expect(await getTestObject('media', fixture.upload.key)).toBeNull();
    expect(await getTestObject('media', fixture.key)).toBeNull();
  });

  it('a near match holds it for the admin with no AI job', async () => {
    const clock = new FakeClock();
    const bytes = await solidJpeg(900, 600, { r: 200, g: 60, b: 60 });
    const { dhash } = await processPhoto(bytes, 'person');
    await insertMediaHashBlock(getTestDb(), { sha256: null, dhash: flipLowBits(dhash, 2) });
    const fixture = await personPhotoUpload(clock, bytes);
    const classifier = new FakeClassifier();

    await runJob(mediaProcessImage, fixture.payload, { clock, classifier });

    expect(classifier.calls).toEqual([]);
    expect(await personFlags(fixture.person.id)).toEqual([
      expect.objectContaining({
        field: 'photo',
        source: 'hash',
        label: 'blocklist_near',
        blurred: true,
      }),
    ]);
    expect(await peekQueue('moderate.photo')).toEqual([]);
    expect((await personRow(fixture.person.id)).photoPendingKey).toBe(fixture.key);
  });

  it('the ai_review band enqueues one moderate.photo for the person; others see the old photo while it is held', async () => {
    const clock = new FakeClock();
    const fixture = await personPhotoUpload(clock, await solidJpeg(900, 600));
    const current = personPhotoKey(fixture.person.id, newId());
    await getTestDb().execute(
      sql`update people set photo_key = ${current} where id = ${fixture.person.id}::uuid`,
    );
    const classifier = new FakeClassifier();
    classifier.setDefault(MID_BAND);

    await runJob(mediaProcessImage, fixture.payload, { clock, classifier });
    // A rerun of a held photo changes nothing.
    await runJob(mediaProcessImage, fixture.payload, { clock, classifier });

    expect((await peekQueue('moderate.photo')).map((job) => job.data)).toEqual([
      { target: 'person_photo', personId: fixture.person.id, uploadId: fixture.upload.id },
    ]);
    expect(await personFlags(fixture.person.id)).toEqual([
      expect.objectContaining({ field: 'photo', source: 'image', label: 'nsfl', blurred: false }),
    ]);
    const person = await personRow(fixture.person.id);
    expect([person.photoKey, person.photoPendingKey]).toEqual([current, fixture.key]);
    // The original is kept while held (D-281); the output waits under the pending key.
    expect(await getTestObject('media', fixture.upload.key)).not.toBeNull();
    expect((await uploadRow(fixture.upload.id)).objectDeletedAt).toBeNull();
    expect(await getTestObject('media', fixture.key)).not.toBeNull();
    expect(classifier.calls).toHaveLength(1);
  });

  it('the first outside upload is recorded for a person photo', async () => {
    const clock = new FakeClock();
    const factory = await personPhotoUpload(clock, await solidJpeg(400, 400));
    await runJob(mediaProcessImage, factory.payload, { clock });
    expect(await outsideMediaSeen()).toBe(false);

    // Blocked by the hash list, it still counts.
    const bytes = await solidJpeg(400, 400, { r: 10, g: 20, b: 220 });
    await insertMediaHashBlock(getTestDb(), { sha256: sha256Of(bytes) });
    const outside = await personPhotoUpload(clock, bytes, {
      uploaderOverrides: { email: 'tester@elsewhere.test' },
    });
    await runJob(mediaProcessImage, outside.payload, { clock });
    expect(await outsideMediaSeen()).toBe(true);
    expect((await personRow(outside.person.id)).photoPendingKey).toBeNull();
  });

  it('a run repeated after success changes nothing', async () => {
    const clock = new FakeClock();
    const fixture = await personPhotoUpload(clock, await solidJpeg(600, 400));
    await runJob(mediaProcessImage, fixture.payload, { clock });
    const first = await personRow(fixture.person.id);
    const keys = await listTestKeys('media', `people/${fixture.person.id}/`);

    clock.advance(MINUTE_MS);
    expect((await runJob(mediaProcessImage, fixture.payload, { clock })).outcome).toBe('completed');

    expect(await personRow(fixture.person.id)).toEqual(first);
    expect(await listTestKeys('media', `people/${fixture.person.id}/`)).toEqual(keys);
    expect(await peekQueue('uploads.cleanup')).toEqual([]);
  });

  it('no EXIF survives', async () => {
    const clock = new FakeClock();
    const input = await rotatedJpegWithGps(1600, 1200);
    expect(hasGpsIfd(input)).toBe(true);
    const fixture = await personPhotoUpload(clock, input);

    await runJob(mediaProcessImage, fixture.payload, { clock });

    const stored = await getTestObject('media', fixture.key);
    expect(stored).not.toBeNull();
    const output = Buffer.from(stored ?? new Uint8Array());
    const meta = await sharp(output).metadata();
    // No EXIF block at all, so no location either.
    expect(meta.exif).toBeUndefined();
    expect(meta.orientation).toBeUndefined();
    expect(output.includes(Buffer.from('Exif\0\0', 'latin1'))).toBe(false);
    // Turned upright: the 1600 by 1200 original stored a quarter turn reads 1200 by 1600.
    expect([meta.width, meta.height]).toEqual([320, 427]);
  }, 30_000);
});
