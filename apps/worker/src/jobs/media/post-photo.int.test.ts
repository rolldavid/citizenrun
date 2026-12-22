import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { env } from 'node:process';
import { DeleteObjectCommand, HeadObjectCommand } from '@aws-sdk/client-s3';
import { moderationFlags, postMedia, posts } from '@citizenrun/db';
import type { ModerationFlagRow, PostMediaRow, PostRow, UploadRow, UserRow } from '@citizenrun/db';
import {
  captureLogs,
  getTestBucket,
  getTestDb,
  getTestObject,
  insertLegalHold,
  insertMediaHashBlock,
  insertPost,
  insertPostMedia,
  insertUpload,
  insertUser,
  listTestKeys,
  putTestObject,
  resetStorage,
} from '@citizenrun/db/testing';
import type { UserOverrides } from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import { createS3Client, postMediaKeys, postPrefix } from '@citizenrun/shared/storage';
import { FakeClock } from '@citizenrun/shared/testing';
import { eq, sql } from 'drizzle-orm';
import sharp from 'sharp';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  BLUE,
  RED,
  heicHead,
  near,
  pixelAt,
  rotatedJpegWithGps,
  solidGif,
  solidJpeg,
  solidPng,
  solidWebp,
  truncated,
} from '../../lib/media/images.fixtures.ts';
import { processPhoto, sha256Of } from '../../lib/media/photo.ts';
import { uploadRow } from '../../lib/media/testing/avatar-upload.ts';
import type { Bucket } from '../../lib/storage.ts';
import { listAllObjects } from '../../lib/storage.ts';
import { FakeAi } from '../../testing/fakes/ai.ts';
import { FakeClassifier } from '../../testing/fakes/classifier.ts';
import { RefusedPut, refusingPut } from '../../testing/fakes/refusing-bucket.ts';
import { stubKnownMaterial } from '../../testing/fakes/known-material.ts';
import { peekQueue, runJob } from '../../testing/job.ts';
import type { RunJobOverrides, RunJobResult } from '../../testing/job.ts';
import { uploadsCleanup } from '../cleanup/uploads-cleanup.ts';
import { mediaProcessImage } from './process-image.ts';

// TEST-media-photo: J-media.process for post photos against the test database and media bucket,
// with the fake classifier and the stub matcher. Images are made here with sharp.

// Large fixtures take a second or two to encode and decode.
const SLOW_MS = 60_000;
const GOLDEN_DIR = new URL('./__golden__/', import.meta.url);
const OUTSIDE_EMAIL = 'tester@elsewhere.test';

type PhotoType = 'image/jpeg' | 'image/png' | 'image/webp';

type PostPhoto = {
  author: UserRow;
  post: PostRow;
  upload: UploadRow;
  media: PostMediaRow;
  keys: { object: string; thumb: string };
  payload: { target: 'post_media'; mediaId: string };
};

/**
 * One photo of a processing post: a consumed `post` upload of the author with its original under
 * its `incoming/` key, and an unfinished `post_media` row holding the keys the route writes.
 */
async function postPhoto(
  clock: FakeClock,
  bytes: Uint8Array,
  options: {
    author?: UserRow;
    authorOverrides?: UserOverrides;
    post?: PostRow;
    declared?: PhotoType;
    stored?: string;
    maxBytes?: number;
  } = {},
): Promise<PostPhoto> {
  const db = getTestDb();
  const author = options.author ?? (await insertUser(db, options.authorOverrides ?? {}));
  const post =
    options.post ??
    (await insertPost(db, {
      authorId: author.id,
      status: 'processing',
      createdAt: new Date(clock.now().getTime() - 4_000),
    }));
  const declared = options.declared ?? 'image/jpeg';
  const upload = await insertUpload(db, {
    userId: author.id,
    purpose: 'post',
    kind: 'photo',
    contentType: declared,
    declaredBytes: bytes.byteLength,
    consumedAt: new Date(clock.now().getTime() - 4_000),
    ...(options.maxBytes === undefined ? {} : { maxBytes: options.maxBytes }),
  });
  const mediaId = newId();
  const keys = postMediaKeys(post.id, mediaId, 'image');
  const media = await insertPostMedia(db, {
    id: mediaId,
    postId: post.id,
    uploadId: upload.id,
    kind: 'image',
    unfinished: true,
    objectKey: keys.object,
    thumbKey: keys.thumb,
    posterKey: keys.poster,
  });
  await putTestObject('media', upload.key, bytes, options.stored ?? declared);
  return {
    author,
    post,
    upload,
    media,
    keys: { object: keys.object, thumb: keys.thumb },
    payload: { target: 'post_media', mediaId },
  };
}

function run(fixture: PostPhoto, overrides: RunJobOverrides = {}): Promise<RunJobResult> {
  return runJob(mediaProcessImage, fixture.payload, overrides);
}

function events(event: string): Record<string, unknown>[] {
  return captureLogs()
    .lines.filter((line) => line.parsed.event === event)
    .map((line) => line.parsed);
}

async function postRow(id: string): Promise<PostRow> {
  const [row] = await getTestDb().select().from(posts).where(eq(posts.id, id));
  if (row === undefined) {
    throw new Error('no such post');
  }
  return row;
}

async function mediaRow(id: string): Promise<PostMediaRow> {
  const [row] = await getTestDb().select().from(postMedia).where(eq(postMedia.id, id));
  if (row === undefined) {
    throw new Error('no such post medium');
  }
  return row;
}

async function flagsOf(mediaId: string): Promise<ModerationFlagRow[]> {
  return getTestDb().select().from(moderationFlags).where(eq(moderationFlags.targetId, mediaId));
}

async function derivatives(fixture: PostPhoto): Promise<string[]> {
  return listTestKeys('media', postPrefix(fixture.post.id));
}

async function stored(key: string): Promise<Uint8Array> {
  const bytes = await getTestObject('media', key);
  if (bytes === null) {
    throw new Error('a derivative is missing');
  }
  return bytes;
}

// The test media bucket behind an endpoint nothing listens on, so every call fails in transport.
// A missing bucket name does not model an outage: the local store answers HeadObject on it with a
// bare 404, which reads as a missing upload and refuses the post for good.
async function unreachableBucket(): Promise<Bucket> {
  const media = await getTestBucket('media');
  return {
    client: createS3Client({
      endpoint: 'http://127.0.0.1:1',
      region: 'us-east-1',
      accessKeyId: 'unreachable',
      secretAccessKey: 'unreachable',
      forcePathStyle: true,
    }),
    bucket: media.bucket,
  };
}

/** A PNG with an alpha channel, half transparent. */
async function alphaPng(width: number, height: number): Promise<Buffer> {
  return sharp({
    create: { width, height, channels: 4, background: { r: 20, g: 160, b: 90, alpha: 0.5 } },
  })
    .png()
    .toBuffer();
}

/** The value with its lowest `count` bits flipped. */
function flipLowBits(value: bigint, count: number): bigint {
  return BigInt.asIntN(64, value ^ ((1n << BigInt(count)) - 1n));
}

/** Compares `actual` with a golden file, written only by a run with UPDATE_GOLDEN=1. */
function expectGolden(name: string, actual: string): void {
  const file = new URL(name, GOLDEN_DIR);
  if (env['UPDATE_GOLDEN'] === '1') {
    mkdirSync(GOLDEN_DIR, { recursive: true });
    writeFileSync(file, `${actual}\n`);
    return;
  }
  if (!existsSync(file)) {
    throw new Error(`Golden file ${name} is missing; run the test once with UPDATE_GOLDEN=1`);
  }
  expect(actual, name).toBe(readFileSync(file, 'utf8').trim());
}

/** The queued payloads of one queue that name the id. */
async function queuedFor(
  queue: 'uploads.cleanup' | 'notify.event' | 'moderate.photo',
  id: string,
): Promise<unknown[]> {
  return (await peekQueue(queue))
    .map((job) => job.data)
    .filter((data) => JSON.stringify(data).includes(id));
}

/** The refusal outcome every permanent failure shares (step 13). */
async function expectFailed(
  fixture: PostPhoto,
  result: RunJobResult,
  reason: string,
  classifier: FakeClassifier,
): Promise<void> {
  expect(result.outcome).toBe('completed');
  expect((await postRow(fixture.post.id)).status).toBe('failed');
  expect(await derivatives(fixture)).toEqual([]);
  expect(await getTestObject('media', fixture.upload.key)).toBeNull();
  expect((await uploadRow(fixture.upload.id)).objectDeletedAt).not.toBeNull();
  expect(await queuedFor('uploads.cleanup', fixture.post.id)).toEqual([
    { scope: 'post', postId: fixture.post.id, uploadIds: [fixture.upload.id] },
  ]);
  expect(await queuedFor('notify.event', fixture.post.id)).toEqual([
    {
      event: 'account_notice',
      userId: fixture.author.id,
      kind: 'post_failed',
      subjectType: 'post',
      subjectId: fixture.post.id,
    },
  ]);
  expect(classifier.calls).toEqual([]);
  expect(events('media.failed').filter((line) => line['mediaId'] === fixture.media.id)).toEqual([
    expect.objectContaining({
      level: 'warn',
      target: 'post_media',
      reason,
      postId: fixture.post.id,
      mediaId: fixture.media.id,
    }),
  ]);
}

async function outsideFlag(): Promise<{ enabled: boolean; updatedBy: string | null; at: number }> {
  const [row] = await getTestDb().execute<{
    enabled: boolean;
    updated_by: string | null;
    at: number;
  }>(
    sql`select enabled, updated_by::text as updated_by,
          (extract(epoch from updated_at) * 1000000)::float8 as at
        from app_flags where key = 'outside_media_seen'`,
    'objects',
  );
  if (row === undefined) {
    throw new Error('The outside_media_seen row is missing.');
  }
  return { enabled: row.enabled, updatedBy: row.updated_by, at: row.at };
}

beforeEach(async () => {
  await resetStorage();
  captureLogs().clear();
});

describe('J-media.process for a post photo', () => {
  it(
    'normalises a photo',
    async () => {
      const clock = new FakeClock();
      const fixture = await postPhoto(clock, await rotatedJpegWithGps(4000, 3000));

      const result = await run(fixture, { clock });

      expect(result.outcome).toBe('completed');
      expect(await derivatives(fixture)).toEqual([fixture.keys.object, fixture.keys.thumb].sort());
      const large = await stored(fixture.keys.object);
      const small = await stored(fixture.keys.thumb);
      for (const [bytes, size] of [
        [large, [1080, 1440]],
        [small, [320, 427]],
      ] as const) {
        const metadata = await sharp(bytes).metadata();
        expect([metadata.format, metadata.width, metadata.height]).toEqual(['jpeg', ...size]);
        expect(metadata.exif).toBeUndefined();
        expect(metadata.orientation).toBeUndefined();
      }
      // Upright: the stored left half (red) is now the top, the right half (blue) the bottom.
      expect(near(await pixelAt(large, 540, 100), RED)).toBe(true);
      expect(near(await pixelAt(large, 540, 1340), BLUE)).toBe(true);
      const row = await mediaRow(fixture.media.id);
      expect([row.width, row.height, row.durationMs]).toEqual([1080, 1440, null]);
      expect(row.blurhash).toHaveLength(28);
      expectGolden('post-photo-blurhash.txt', row.blurhash ?? '');
      expect(await getTestObject('media', fixture.upload.key)).toBeNull();
      expect((await uploadRow(fixture.upload.id)).objectDeletedAt?.getTime()).toBe(
        clock.now().getTime(),
      );
      expect((await postRow(fixture.post.id)).status).toBe('live');
      expect((await peekQueue('notify.event')).map((job) => job.data)).toEqual([
        { event: 'post_live', postId: fixture.post.id },
      ]);
      expect(events('media.processed')).toEqual([
        expect.objectContaining({ target: 'post_media', mediaId: fixture.media.id, band: 'pass' }),
      ]);
      expect(events('media.done')).toEqual([
        expect.objectContaining({ postId: fixture.post.id, latencyMs: 4000, platform: 'ios' }),
      ]);
    },
    SLOW_MS,
  );

  it(
    'a JPEG fixture with GPS EXIF yields derivatives with no EXIF',
    async () => {
      const clock = new FakeClock();
      const fixture = await postPhoto(clock, await rotatedJpegWithGps(1600, 1200));

      expect((await run(fixture, { clock })).outcome).toBe('completed');

      for (const key of [fixture.keys.object, fixture.keys.thumb]) {
        const metadata = await sharp(await stored(key)).metadata();
        expect(metadata.exif).toBeUndefined();
        expect(metadata.xmp).toBeUndefined();
        expect(metadata.icc).toBeUndefined();
      }
    },
    SLOW_MS,
  );

  it('writes immutable JPEG derivatives', async () => {
    const clock = new FakeClock();
    const fixture = await postPhoto(clock, await solidJpeg(1200, 900));

    await run(fixture, { clock });

    const media = await getTestBucket('media');
    for (const key of [fixture.keys.object, fixture.keys.thumb]) {
      const head = await media.client.send(
        new HeadObjectCommand({ Bucket: media.bucket, Key: key }),
      );
      expect(head.ContentType).toBe('image/jpeg');
      expect(head.CacheControl).toBe('public, max-age=31536000, immutable');
    }
  });

  it('the original is deleted after a pass', async () => {
    const clock = new FakeClock();
    const fixture = await postPhoto(clock, await solidJpeg(1200, 900));

    await run(fixture, { clock });

    expect(await getTestObject('media', fixture.upload.key)).toBeNull();
    expect((await uploadRow(fixture.upload.id)).objectDeletedAt).not.toBeNull();
  });

  it('the original is kept while held', async () => {
    const clock = new FakeClock();
    const fixture = await postPhoto(clock, await solidJpeg(1200, 900));
    const classifier = new FakeClassifier();
    classifier.setDefault({ nsfw: 0.9, nsfl: 0.05 });

    await run(fixture, { clock, classifier });

    expect((await postRow(fixture.post.id)).status).toBe('held');
    expect(await getTestObject('media', fixture.upload.key)).not.toBeNull();
    expect((await uploadRow(fixture.upload.id)).objectDeletedAt).toBeNull();
  });

  it('PNG and WebP become JPEG', async () => {
    const clock = new FakeClock();
    const author = await insertUser(getTestDb());
    const png = await postPhoto(clock, await alphaPng(2000, 2500), {
      author,
      declared: 'image/png',
    });
    const webp = await postPhoto(clock, await solidWebp(1200, 900), {
      author,
      declared: 'image/webp',
    });

    for (const [fixture, size] of [
      [png, [1080, 1350]],
      [webp, [1080, 810]],
    ] as const) {
      expect((await run(fixture, { clock })).outcome).toBe('completed');
      const metadata = await sharp(await stored(fixture.keys.object)).metadata();
      expect([metadata.format, metadata.width, metadata.height]).toEqual(['jpeg', ...size]);
      expect(metadata.hasAlpha).toBe(false);
      expect((await sharp(await stored(fixture.keys.thumb)).metadata()).format).toBe('jpeg');
      expect((await postRow(fixture.post.id)).status).toBe('live');
    }
  });

  it('checks before decoding', async () => {
    const clock = new FakeClock();
    // Written straight to the bucket, past the upload's limit.
    const fixture = await postPhoto(clock, await solidJpeg(600, 600), { maxBytes: 1000 });
    const classifier = new FakeClassifier();

    const result = await run(fixture, { clock, classifier });

    await expectFailed(fixture, result, 'too_large', classifier);
  });

  it('refuses an object stored with another type than the upload declared', async () => {
    const clock = new FakeClock();
    const fixture = await postPhoto(clock, await solidJpeg(600, 600), { stored: 'image/png' });
    const classifier = new FakeClassifier();

    await expectFailed(fixture, await run(fixture, { clock, classifier }), 'bad_type', classifier);
  });

  it('refuses an upload whose object is missing', async () => {
    const clock = new FakeClock();
    const fixture = await postPhoto(clock, await solidJpeg(600, 600));
    const media = await getTestBucket('media');
    await media.client.send(
      new DeleteObjectCommand({ Bucket: media.bucket, Key: fixture.upload.key }),
    );
    const classifier = new FakeClassifier();

    await expectFailed(fixture, await run(fixture, { clock, classifier }), 'missing', classifier);
  });

  it('a PNG declared as image/jpeg is rejected', async () => {
    const clock = new FakeClock();
    const fixture = await postPhoto(clock, await solidPng(600, 600), { declared: 'image/jpeg' });
    const classifier = new FakeClassifier();

    await expectFailed(fixture, await run(fixture, { clock, classifier }), 'bad_type', classifier);
  });

  it('refuses the undecodable', async () => {
    const cases: [string, () => Promise<Uint8Array>, string][] = [
      ['a truncated JPEG', async () => truncated(await solidJpeg(1200, 900)), 'undecodable'],
      ['a HEIC header', () => Promise.resolve(heicHead()), 'bad_type'],
      ['a GIF', () => solidGif(40, 30), 'bad_type'],
      [
        'random bytes',
        () => Promise.resolve(Buffer.from('fixture random bytes '.repeat(20))),
        'bad_type',
      ],
    ];
    for (const [name, bytes, reason] of cases) {
      const clock = new FakeClock();
      const fixture = await postPhoto(clock, await bytes(), { declared: 'image/jpeg' });
      const classifier = new FakeClassifier();
      const result = await run(fixture, { clock, classifier });
      expect(result.outcome, name).toBe('completed');
      await expectFailed(fixture, result, reason, classifier);
    }
  });

  it(
    'refuses huge pixel counts',
    async () => {
      const clock = new FakeClock();
      const fixture = await postPhoto(clock, await solidJpeg(8000, 7000));
      const classifier = new FakeClassifier();

      await expectFailed(
        fixture,
        await run(fixture, { clock, classifier }),
        'too_many_pixels',
        classifier,
      );
    },
    SLOW_MS,
  );

  it(
    'a decompression-bomb PNG is rejected by limitInputPixels',
    async () => {
      const clock = new FakeClock();
      const bomb = await solidPng(8000, 7000);
      expect(bomb.byteLength).toBeLessThan(1_000_000);
      const fixture = await postPhoto(clock, bomb, { declared: 'image/png' });
      const classifier = new FakeClassifier();

      await expectFailed(
        fixture,
        await run(fixture, { clock, classifier }),
        'too_many_pixels',
        classifier,
      );
      expect(await derivatives(fixture)).toEqual([]);
    },
    SLOW_MS,
  );

  it('a failed photo of a post already held leaves it held with nothing queued', async () => {
    const clock = new FakeClock();
    const author = await insertUser(getTestDb());
    const post = await insertPost(getTestDb(), { authorId: author.id, status: 'held' });
    const fixture = await postPhoto(clock, truncated(await solidJpeg(1200, 900)), { author, post });

    const result = await run(fixture, { clock });

    expect(result.outcome).toBe('completed');
    expect((await postRow(post.id)).status).toBe('held');
    expect(await peekQueue('uploads.cleanup')).toEqual([]);
    expect(await peekQueue('notify.event')).toEqual([]);
    expect(events('media.failed')).toEqual([expect.objectContaining({ reason: 'undecodable' })]);
  });

  it('classifier bands decide the status', async () => {
    const author = await insertUser(getTestDb());
    const cases: {
      scores: { nsfw: number; nsfl: number };
      status: string;
      flag: { source: string; label: string; blurred: boolean } | null;
      secondLook: boolean;
      band: string;
    }[] = [
      {
        scores: { nsfw: 0.05, nsfl: 0.05 },
        status: 'live',
        flag: null,
        secondLook: false,
        band: 'pass',
      },
      {
        scores: { nsfw: 0.25, nsfl: 0.05 },
        status: 'held',
        flag: { source: 'image', label: 'nsfw', blurred: true },
        secondLook: false,
        band: 'admin_only',
      },
      {
        scores: { nsfw: 0.05, nsfl: 0.5 },
        status: 'held',
        flag: { source: 'image', label: 'nsfl', blurred: false },
        secondLook: true,
        band: 'ai_review',
      },
      // The boundaries of the band table on nsfl.
      {
        scores: { nsfw: 0.05, nsfl: 0.199 },
        status: 'live',
        flag: null,
        secondLook: false,
        band: 'pass',
      },
      {
        scores: { nsfw: 0.05, nsfl: 0.2 },
        status: 'held',
        flag: { source: 'image', label: 'nsfl', blurred: false },
        secondLook: true,
        band: 'ai_review',
      },
      {
        scores: { nsfw: 0.05, nsfl: 0.849 },
        status: 'held',
        flag: { source: 'image', label: 'nsfl', blurred: false },
        secondLook: true,
        band: 'ai_review',
      },
      {
        scores: { nsfw: 0.05, nsfl: 0.85 },
        status: 'held',
        flag: { source: 'image', label: 'nsfl', blurred: true },
        secondLook: false,
        band: 'admin_only',
      },
    ];
    for (const entry of cases) {
      const name = JSON.stringify(entry.scores);
      captureLogs().clear();
      const clock = new FakeClock();
      const fixture = await postPhoto(clock, await solidJpeg(800, 600), { author });
      const classifier = new FakeClassifier();
      classifier.next(entry.scores);

      expect((await run(fixture, { clock, classifier })).outcome, name).toBe('completed');

      expect((await postRow(fixture.post.id)).status, name).toBe(entry.status);
      const row = await mediaRow(fixture.media.id);
      expect([row.nsfwScore, row.nsflScore], name).toEqual([
        expect.closeTo(entry.scores.nsfw, 5),
        expect.closeTo(entry.scores.nsfl, 5),
      ]);
      const flags = await flagsOf(fixture.media.id);
      expect(
        flags.map((flag) => ({
          targetType: flag.targetType,
          field: flag.field,
          source: flag.source,
          label: flag.label,
          verdict: flag.verdict,
          blurred: flag.blurred,
          resolvedAt: flag.resolvedAt,
        })),
        name,
      ).toEqual(
        entry.flag === null
          ? []
          : [
              {
                targetType: 'post_media',
                field: null,
                ...entry.flag,
                verdict: 'hold',
                resolvedAt: null,
              },
            ],
      );
      expect(await queuedFor('moderate.photo', fixture.media.id), name).toEqual(
        entry.secondLook ? [{ target: 'post_media', mediaId: fixture.media.id }] : [],
      );
      expect(classifier.calls, name).toEqual([{ count: 1, sizes: [{ width: 800, height: 600 }] }]);
      expect(events('media.processed'), name).toEqual([
        expect.objectContaining({ band: entry.band }),
      ]);
    }
  });

  it('admin-only band never calls the AI client', async () => {
    const clock = new FakeClock();
    const fixture = await postPhoto(clock, await solidJpeg(800, 600));
    const classifier = new FakeClassifier();
    classifier.setDefault({ nsfw: 0.05, nsfl: 0.92 });
    const ai = new FakeAi();

    expect((await run(fixture, { clock, classifier, ai })).outcome).toBe('completed');

    expect((await postRow(fixture.post.id)).status).toBe('held');
    expect(await peekQueue('moderate.photo')).toEqual([]);
    expect(ai.screenRequests).toEqual([]);
  });

  it('known images are blocked', async () => {
    const clock = new FakeClock();
    const author = await insertUser(getTestDb());
    // An exact match on the original's SHA-256 fails the post.
    const exactBytes = await solidJpeg(700, 500, { r: 10, g: 200, b: 30 });
    await insertMediaHashBlock(getTestDb(), { sha256: sha256Of(exactBytes) });
    const exact = await postPhoto(clock, exactBytes, { author });
    const classifier = new FakeClassifier();
    expect((await run(exact, { clock, classifier })).outcome).toBe('completed');
    expect((await postRow(exact.post.id)).status).toBe('failed');
    expect(classifier.calls).toEqual([]);

    // A difference hash 4 bits from a listed one is held; 5 bits is not.
    const nearBytes = await rotatedJpegWithGps(800, 600);
    const { dhash } = await processPhoto(nearBytes, 'post');
    await insertMediaHashBlock(getTestDb(), { sha256: null, dhash: flipLowBits(dhash, 4) });
    const held = await postPhoto(clock, nearBytes, { author });
    expect((await run(held, { clock, classifier })).outcome).toBe('completed');
    expect((await postRow(held.post.id)).status).toBe('held');
    expect(classifier.calls).toEqual([]);

    await getTestDb().execute(sql`delete from media_hash_blocklist where dhash is not null`);
    await insertMediaHashBlock(getTestDb(), { sha256: null, dhash: flipLowBits(dhash, 5) });
    const passed = await postPhoto(clock, nearBytes, { author });
    expect((await run(passed, { clock, classifier })).outcome).toBe('completed');
    expect((await postRow(passed.post.id)).status).toBe('live');
    expect(classifier.calls).toHaveLength(1);
  });

  it('an exact block-list match fails the post', async () => {
    const clock = new FakeClock();
    const bytes = await solidJpeg(700, 500, { r: 200, g: 30, b: 10 });
    await insertMediaHashBlock(getTestDb(), { sha256: sha256Of(bytes) });
    const fixture = await postPhoto(clock, bytes);
    const classifier = new FakeClassifier();

    const result = await run(fixture, { clock, classifier });

    await expectFailed(fixture, result, 'blocklist_exact', classifier);
    const [flag, ...others] = await flagsOf(fixture.media.id);
    expect(others).toEqual([]);
    expect(flag).toMatchObject({
      targetType: 'post_media',
      field: null,
      source: 'hash',
      label: 'blocklist_exact',
      verdict: 'hold',
      blurred: false,
      resolution: 'removed',
    });
    expect(flag?.resolvedAt).not.toBeNull();
    expect((await mediaRow(fixture.media.id)).width).toBeNull();
  });

  it('a near match is admin_only', async () => {
    const clock = new FakeClock();
    const bytes = await rotatedJpegWithGps(900, 600);
    const { dhash } = await processPhoto(bytes, 'post');
    await insertMediaHashBlock(getTestDb(), { sha256: null, dhash: flipLowBits(dhash, 3) });
    const fixture = await postPhoto(clock, bytes);
    const classifier = new FakeClassifier();
    const ai = new FakeAi();

    expect((await run(fixture, { clock, classifier, ai })).outcome).toBe('completed');

    expect((await postRow(fixture.post.id)).status).toBe('held');
    const flags = await flagsOf(fixture.media.id);
    expect(flags).toEqual([
      expect.objectContaining({
        source: 'hash',
        label: 'blocklist_near',
        verdict: 'hold',
        blurred: true,
        resolvedAt: null,
      }),
    ]);
    const row = await mediaRow(fixture.media.id);
    expect([row.nsfwScore, row.nsflScore]).toEqual([null, null]);
    expect(classifier.calls).toEqual([]);
    expect(await peekQueue('moderate.photo')).toEqual([]);
    expect(ai.screenRequests).toEqual([]);
    expect(await getTestObject('media', fixture.upload.key)).not.toBeNull();
    expect(events('media.processed')).toEqual([
      expect.objectContaining({ band: 'blocklist_near' }),
    ]);
  });

  it('hashes are kept', async () => {
    const clock = new FakeClock();
    const bytes = await solidJpeg(1200, 900, { r: 30, g: 120, b: 200 });
    const fixture = await postPhoto(clock, bytes);

    await run(fixture, { clock });

    const row = await mediaRow(fixture.media.id);
    const upload = await uploadRow(fixture.upload.id);
    expect(upload.sha256).toBe(sha256Of(bytes));
    expect(upload.bytes).toBe(bytes.byteLength);
    expect(row.originalSha256).toBe(upload.sha256);
    expect(row.sha256).toBe(sha256Of(await stored(fixture.keys.object)));
    expect(row.sha256).not.toBe(row.originalSha256);
    expect(row.dhash).toBe((await processPhoto(bytes, 'post')).dhash);
  });

  it('known material', async () => {
    const clock = new FakeClock();
    const bytes = await solidJpeg(1000, 800);
    const fixture = await postPhoto(clock, bytes);
    const knownMaterial = stubKnownMaterial('match');
    const classifier = new FakeClassifier();

    expect((await run(fixture, { clock, knownMaterial, classifier })).outcome).toBe('completed');

    expect(knownMaterial.calls).toEqual([
      { subjectId: fixture.media.id, byteLength: bytes.byteLength },
    ]);
    const holds = await peekQueue('legal.hold');
    expect(holds).toHaveLength(1);
    expect(holds[0]?.data).toEqual({
      holdId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      reason: 'ncmec_report',
      targetType: 'post_media',
      targetId: fixture.media.id,
      adminId: null,
    });
    expect(holds[0]?.singletonKey).toBe(`known-material:post_media:${fixture.media.id}`);
    expect(await derivatives(fixture)).toEqual([]);
    const row = await mediaRow(fixture.media.id);
    expect([row.width, row.nsfwScore, row.nsflScore]).toEqual([null, null, null]);
    expect(await flagsOf(fixture.media.id)).toEqual([]);
    expect(classifier.calls).toEqual([]);
    expect((await postRow(fixture.post.id)).status).toBe('processing');
    expect(await getTestObject('media', fixture.upload.key)).not.toBeNull();
    expect((await uploadRow(fixture.upload.id)).objectDeletedAt).toBeNull();
    expect(events('media.known_material')).toEqual([
      expect.objectContaining({ level: 'warn', target: 'post_media', mediaId: fixture.media.id }),
    ]);

    // The launch answer lets the photo go on to the classifier.
    const launch = await postPhoto(clock, await solidJpeg(1000, 800));
    const answering = stubKnownMaterial();
    expect((await run(launch, { clock, knownMaterial: answering, classifier })).outcome).toBe(
      'completed',
    );
    expect(answering.calls).toHaveLength(1);
    expect(classifier.calls).toHaveLength(1);
    expect((await postRow(launch.post.id)).status).toBe('live');
  });

  it('the first outside upload is recorded', async () => {
    const clock = new FakeClock();
    expect((await outsideFlag()).enabled).toBe(false);

    const admin = await postPhoto(clock, await solidJpeg(400, 300), {
      authorOverrides: { role: 'admin' },
    });
    await run(admin, { clock });
    const factory = await postPhoto(clock, await solidJpeg(400, 300));
    await run(factory, { clock });
    expect((await outsideFlag()).enabled).toBe(false);

    // Counted before the refusal: the photo is then blocked by an exact hash.
    const blockedBytes = await solidJpeg(400, 300, { r: 5, g: 5, b: 250 });
    await insertMediaHashBlock(getTestDb(), { sha256: sha256Of(blockedBytes) });
    const outsider = await insertUser(getTestDb(), { email: OUTSIDE_EMAIL });
    const blocked = await postPhoto(clock, blockedBytes, { author: outsider });
    await run(blocked, { clock });
    expect((await postRow(blocked.post.id)).status).toBe('failed');
    const first = await outsideFlag();
    expect(first).toMatchObject({ enabled: true, updatedBy: null });

    const second = await postPhoto(clock, await solidJpeg(400, 300), { author: outsider });
    await run(second, { clock });
    expect((await outsideFlag()).at).toBe(first.at);
  });

  it('originals wait for decisions', async () => {
    const clock = new FakeClock();
    const author = await insertUser(getTestDb());
    for (const scores of [
      { nsfw: 0.05, nsfl: 0.4 },
      { nsfw: 0.6, nsfl: 0.05 },
    ]) {
      const fixture = await postPhoto(clock, await solidJpeg(600, 400), { author });
      const classifier = new FakeClassifier();
      classifier.setDefault(scores);
      await run(fixture, { clock, classifier });
      expect((await postRow(fixture.post.id)).status).toBe('held');
      expect(await getTestObject('media', fixture.upload.key)).not.toBeNull();
      expect((await uploadRow(fixture.upload.id)).objectDeletedAt).toBeNull();
    }
  });

  it('a run repeated after success changes nothing', async () => {
    const clock = new FakeClock();
    const author = await insertUser(getTestDb());
    const passed = await postPhoto(clock, await solidJpeg(1200, 900), { author });
    const held = await postPhoto(clock, await solidJpeg(1200, 900), { author });
    const classifier = new FakeClassifier();
    classifier.setDefault({ nsfw: 0.05, nsfl: 0.5 });
    const media = await getTestBucket('media');
    const listing = async (fixture: PostPhoto): Promise<[string, number][]> => {
      const found: [string, number][] = [];
      for await (const item of listAllObjects(media, postPrefix(fixture.post.id))) {
        found.push([item.key, item.lastModified.getTime()]);
      }
      return found;
    };

    await run(passed, { clock });
    await run(held, { clock, classifier });
    const before = [await listing(passed), await listing(held)];
    const rows = [await mediaRow(passed.media.id), await mediaRow(held.media.id)];
    clock.advance(60_000);
    const again = [await run(passed, { clock }), await run(held, { clock, classifier })];

    expect(again.map((result) => result.outcome)).toEqual(['completed', 'completed']);
    expect(before[0]).toHaveLength(2);
    expect([await listing(passed), await listing(held)]).toEqual(before);
    expect([await mediaRow(passed.media.id), await mediaRow(held.media.id)]).toEqual(rows);
    expect((await peekQueue('notify.event')).map((job) => job.data)).toEqual([
      { event: 'post_live', postId: passed.post.id },
    ]);
    expect(await flagsOf(held.media.id)).toHaveLength(1);
    expect(await peekQueue('moderate.photo')).toHaveLength(1);
    expect(classifier.calls).toHaveLength(1);
    expect((await postRow(held.post.id)).status).toBe('held');
  });

  it('a rerun after a crash still deletes the original', async () => {
    const clock = new FakeClock();
    const fixture = await postPhoto(clock, await solidJpeg(1200, 900));
    // The medium was recorded and the post went live, then the worker stopped before the delete.
    await getTestDb()
      .update(postMedia)
      .set({ width: 1080, height: 810, blurhash: 'LEHV6nWB2yk8pyo0adR*.7kCMdnj' })
      .where(eq(postMedia.id, fixture.media.id));
    await getTestDb().update(posts).set({ status: 'live' }).where(eq(posts.id, fixture.post.id));
    const classifier = new FakeClassifier();

    expect((await run(fixture, { clock, classifier })).outcome).toBe('completed');

    expect(await getTestObject('media', fixture.upload.key)).toBeNull();
    expect((await uploadRow(fixture.upload.id)).objectDeletedAt).not.toBeNull();
    expect(classifier.calls).toEqual([]);
    expect(await peekQueue('notify.event')).toEqual([]);
  });

  it('a rerun of a held photo keeps its original', async () => {
    const clock = new FakeClock();
    const fixture = await postPhoto(clock, await solidJpeg(1200, 900));
    const classifier = new FakeClassifier();
    classifier.setDefault({ nsfw: 0.7, nsfl: 0.05 });
    await run(fixture, { clock, classifier });

    expect((await run(fixture, { clock, classifier })).outcome).toBe('completed');

    expect(await getTestObject('media', fixture.upload.key)).not.toBeNull();
    expect((await uploadRow(fixture.upload.id)).objectDeletedAt).toBeNull();
  });

  it('a classifier error after retries holds, never publishes', async () => {
    const clock = new FakeClock();
    const fixture = await postPhoto(clock, await solidJpeg(1000, 700));
    const classifier = new FakeClassifier();
    classifier.failAlways();

    const first = await run(fixture, { clock, classifier, retryCount: 0 });
    expect(first.outcome).toBe('failed');
    expect((await postRow(fixture.post.id)).status).toBe('processing');
    expect(await flagsOf(fixture.media.id)).toEqual([]);
    expect(await derivatives(fixture)).toEqual([]);

    const last = await run(fixture, { clock, classifier, retryCount: 2 });
    expect(last.outcome).toBe('failed');
    expect(last.error).toMatchObject({ name: 'RetryableJobError', reason: 'classifier' });
    expect((await postRow(fixture.post.id)).status).toBe('held');
    expect(await flagsOf(fixture.media.id)).toEqual([
      expect.objectContaining({
        source: 'image',
        label: 'classifier_error',
        verdict: 'hold',
        blurred: true,
        resolvedAt: null,
      }),
    ]);
    const row = await mediaRow(fixture.media.id);
    expect([row.width, row.nsfwScore, row.nsflScore]).toEqual([1000, null, null]);
    expect(await getTestObject('media', fixture.upload.key)).not.toBeNull();
    expect(await peekQueue('moderate.photo')).toEqual([]);
    expect(await peekQueue('uploads.cleanup')).toEqual([]);
    expect(events('media.classifier_error')).toEqual([
      expect.objectContaining({ level: 'error', mediaId: fixture.media.id }),
    ]);
    expect(events('media.failed')).toEqual([]);
  });

  it('the third failure marks the post failed and deletes objects', async () => {
    const clock = new FakeClock();
    const fixture = await postPhoto(clock, await solidJpeg(1000, 700));
    const media = await unreachableBucket();

    const first = await run(fixture, { clock, media, retryCount: 0 });
    expect(first.outcome).toBe('failed');
    expect((await postRow(fixture.post.id)).status).toBe('processing');
    expect(await peekQueue('uploads.cleanup')).toEqual([]);
    expect(await mediaRow(fixture.media.id)).toMatchObject({ width: null });

    const last = await run(fixture, { clock, media, retryCount: 2 });
    expect(last.outcome).toBe('failed');
    expect((await postRow(fixture.post.id)).status).toBe('failed');
    expect(events('media.failed')).toEqual([
      expect.objectContaining({ reason: 'retries_exhausted', mediaId: fixture.media.id }),
    ]);
    const queued = await peekQueue('uploads.cleanup');
    expect(queued.map((job) => job.data)).toEqual([
      { scope: 'post', postId: fixture.post.id, uploadIds: [fixture.upload.id] },
    ]);
    expect((await peekQueue('notify.event')).map((job) => job.data)).toEqual([
      expect.objectContaining({ event: 'account_notice', kind: 'post_failed' }),
    ]);
    // The store refused the delete, so the original is not marked deleted until the cleanup runs.
    expect((await uploadRow(fixture.upload.id)).objectDeletedAt).toBeNull();

    // A derivative a crashed attempt left behind goes with the prefix.
    await putTestObject('media', fixture.keys.object, await solidJpeg(40, 40), 'image/jpeg');
    const cleanup = await runJob(
      uploadsCleanup,
      { scope: 'post', postId: fixture.post.id, uploadIds: [fixture.upload.id] },
      { clock },
    );
    expect(cleanup.outcome).toBe('completed');
    expect(await derivatives(fixture)).toEqual([]);
    expect(await getTestObject('media', fixture.upload.key)).toBeNull();
    expect((await uploadRow(fixture.upload.id)).objectDeletedAt).not.toBeNull();
  });

  it('a post deleted while its photo is processed loses the late derivatives', async () => {
    const clock = new FakeClock();
    const fixture = await postPhoto(clock, await solidJpeg(1000, 700));
    const deleted = {
      scope: 'post' as const,
      postId: fixture.post.id,
      uploadIds: [fixture.upload.id],
    };
    // E-POST-03 lands while the photo is screened, and its cleanup runs before the job writes.
    const classifier = new (class extends FakeClassifier {
      override async score(
        images: readonly Uint8Array[],
        signal?: AbortSignal,
      ): ReturnType<FakeClassifier['score']> {
        await getTestDb().delete(posts).where(eq(posts.id, fixture.post.id));
        expect((await runJob(uploadsCleanup, deleted, { clock })).outcome).toBe('completed');
        return super.score(images, signal);
      }
    })();

    expect((await run(fixture, { clock, classifier })).outcome).toBe('completed');

    expect(classifier.calls).toHaveLength(1);
    expect(await queuedFor('uploads.cleanup', fixture.post.id)).toEqual([deleted]);
    const cleanup = await runJob(uploadsCleanup, deleted, { clock });
    expect(cleanup.outcome).toBe('completed');
    expect(await derivatives(fixture)).toEqual([]);
    expect(await getTestObject('media', fixture.upload.key)).toBeNull();
    expect(events('media.done')).toEqual([]);
  });

  describe.each([{ held: false }, { held: true }])(
    'a post deleted before a derivative write fails (legal hold: $held)',
    ({ held }) => {
      it.each(['object', 'thumb'] as const)(
        'a failed %s write queues the cleanup the retry cannot',
        async (refused) => {
          const clock = new FakeClock();
          const fixture = await postPhoto(clock, await solidJpeg(1000, 700));
          if (held) {
            await insertLegalHold(getTestDb(), {
              targetType: 'post',
              targetId: fixture.post.id,
              userId: fixture.author.id,
            });
          }
          const deleted = {
            scope: 'post' as const,
            postId: fixture.post.id,
            uploadIds: [fixture.upload.id],
          };
          // E-POST-03 lands while the photo is screened, and its cleanup runs before the writes.
          const classifier = new (class extends FakeClassifier {
            override async score(
              images: readonly Uint8Array[],
              signal?: AbortSignal,
            ): ReturnType<FakeClassifier['score']> {
              await getTestDb().delete(posts).where(eq(posts.id, fixture.post.id));
              expect((await runJob(uploadsCleanup, deleted, { clock })).outcome).toBe('completed');
              return super.score(images, signal);
            }
          })();
          const media = refusingPut(await getTestBucket('media'), fixture.keys[refused]);

          const first = await run(fixture, { clock, classifier, media });
          expect(first.outcome).toBe('failed');
          expect(first.error).toBeInstanceOf(RefusedPut);
          const landed = refused === 'thumb' ? [fixture.keys.object] : [];
          expect(await derivatives(fixture)).toEqual(landed);
          expect(await queuedFor('uploads.cleanup', fixture.post.id)).toEqual([deleted]);

          // The retry finds no medium, so it has nothing to clean up after.
          expect((await run(fixture, { clock, retryCount: 1 })).outcome).toBe('completed');
          expect(events('media.skipped')).toEqual([
            expect.objectContaining({ target: 'post_media', reason: 'not_found' }),
          ]);

          expect((await runJob(uploadsCleanup, deleted, { clock })).outcome).toBe('completed');
          // An active legal hold keeps what landed; otherwise the prefix is empty again.
          expect(await derivatives(fixture)).toEqual(held ? landed : []);
          expect(events('uploads.cleanup.held')).toHaveLength(held ? 2 : 0);
        },
      );
    },
  );

  it('a live transition for a suspended author is refused', async () => {
    const clock = new FakeClock();
    const fixture = await postPhoto(clock, await solidJpeg(800, 600), {
      authorOverrides: { status: 'suspended', suspendedAt: clock.now(), suspendedReason: 'spam' },
    });

    expect((await run(fixture, { clock })).outcome).toBe('completed');

    expect((await postRow(fixture.post.id)).status).toBe('processing');
    expect((await mediaRow(fixture.media.id)).width).toBe(800);
    expect(await peekQueue('notify.event')).toEqual([]);
  });

  it('a removed post is left alone', async () => {
    const clock = new FakeClock();
    const author = await insertUser(getTestDb());
    const post = await insertPost(getTestDb(), { authorId: author.id, status: 'removed' });
    const fixture = await postPhoto(clock, await solidJpeg(800, 600), { author, post });
    const before = { post: await postRow(post.id), media: await mediaRow(fixture.media.id) };
    const classifier = new FakeClassifier();

    expect((await run(fixture, { clock, classifier })).outcome).toBe('completed');

    expect(await derivatives(fixture)).toEqual([]);
    expect(await postRow(post.id)).toEqual(before.post);
    expect(await mediaRow(fixture.media.id)).toEqual(before.media);
    expect(await getTestObject('media', fixture.upload.key)).not.toBeNull();
    expect(classifier.calls).toEqual([]);
  });

  it('skips a missing medium and a video on the image queue', async () => {
    const clock = new FakeClock();
    const missing = await runJob(
      mediaProcessImage,
      { target: 'post_media', mediaId: newId() },
      { clock },
    );
    expect(missing.outcome).toBe('completed');
    expect(events('media.skipped')).toEqual([
      expect.objectContaining({ target: 'post_media', reason: 'not_found' }),
    ]);

    captureLogs().clear();
    const post = await insertPost(getTestDb(), { status: 'processing' });
    const video = await insertPostMedia(getTestDb(), {
      postId: post.id,
      kind: 'video',
      unfinished: true,
    });
    const wrong = await runJob(
      mediaProcessImage,
      { target: 'post_media', mediaId: video.id },
      { clock },
    );
    expect(wrong.outcome).toBe('completed');
    expect(events('media.skipped')).toEqual([
      expect.objectContaining({ target: 'post_media', reason: 'wrong_queue' }),
    ]);
    expect((await postRow(post.id)).status).toBe('processing');
  });
});

// OPS-media-trash: a passed or failed photo's original passes through the media trash; a
// block-list refusal's original leaves nothing there (D-491, D-757).
describe('J-media.process for a post photo and the media trash', () => {
  function trashed(key: string, clock: FakeClock): string {
    return `trash/${clock.now().toISOString().slice(0, 10)}/${key}`;
  }

  function reasons(): unknown[] {
    return events('media.deleted').map((line) => line['reason']);
  }

  it("a passed photo's original moves to the trash", async () => {
    const clock = new FakeClock();
    const fixture = await postPhoto(clock, await solidJpeg(1200, 900));

    expect((await run(fixture, { clock })).outcome).toBe('completed');

    expect(fixture.upload.key.startsWith(`incoming/${fixture.author.id}/`)).toBe(true);
    expect(await getTestObject('media', fixture.upload.key)).toBeNull();
    expect(await listTestKeys('media', 'trash/')).toEqual([trashed(fixture.upload.key, clock)]);
    expect((await uploadRow(fixture.upload.id)).objectDeletedAt).not.toBeNull();
    expect(reasons()).toEqual(['cleanup']);
  });

  it("a failed photo's original moves to the trash", async () => {
    const clock = new FakeClock();
    const fixture = await postPhoto(clock, truncated(await solidJpeg(1200, 900)));

    expect((await run(fixture, { clock })).outcome).toBe('completed');

    expect((await postRow(fixture.post.id)).status).toBe('failed');
    expect(await getTestObject('media', fixture.upload.key)).toBeNull();
    expect(await listTestKeys('media', 'trash/')).toEqual([trashed(fixture.upload.key, clock)]);
    expect((await uploadRow(fixture.upload.id)).objectDeletedAt).not.toBeNull();
    expect(reasons()).toEqual(['cleanup']);
  });

  it("a block-listed photo's original is deleted at once", async () => {
    const clock = new FakeClock();
    const bytes = await solidJpeg(700, 500, { r: 200, g: 30, b: 10 });
    await insertMediaHashBlock(getTestDb(), { sha256: sha256Of(bytes) });
    const fixture = await postPhoto(clock, bytes);

    expect((await run(fixture, { clock })).outcome).toBe('completed');

    expect((await postRow(fixture.post.id)).status).toBe('failed');
    expect(await getTestObject('media', fixture.upload.key)).toBeNull();
    expect(await listTestKeys('media', 'trash/')).toEqual([]);
    expect((await uploadRow(fixture.upload.id)).objectDeletedAt).not.toBeNull();
    expect(reasons()).toEqual(['restricted']);
  });
});
