import {
  DeleteObjectCommand,
  DeleteObjectsCommand,
  HeadObjectCommand,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import type { S3Client } from '@aws-sdk/client-s3';
import { markAccountDeleting, moderationFlags, users } from '@citizenrun/db';
import type { Db, ModerationFlagRow } from '@citizenrun/db';
import {
  captureLogs,
  getTestBucket,
  getTestDb,
  getTestObject,
  insertMediaHashBlock,
  insertUser,
  listTestKeys,
  noJobs,
  resetStorage,
} from '@citizenrun/db/testing';
import { avatarUserPrefix } from '@citizenrun/shared/storage';
import { FakeClock } from '@citizenrun/shared/testing';
import { and, eq, sql } from 'drizzle-orm';
import sharp from 'sharp';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  BLUE,
  RED,
  hasGpsIfd,
  heicHead,
  htmlBytes,
  near,
  pixelAt,
  rotatedJpegWithGps,
  solidJpeg,
  solidPng,
  truncated,
} from '../../lib/media/images.fixtures.ts';
import { processPhoto, sha256Of } from '../../lib/media/photo.ts';
import type { Bucket } from '../../lib/storage.ts';
import { FakeAi } from '../../testing/fakes/ai.ts';
import { FakeClassifier } from '../../testing/fakes/classifier.ts';
import { RefusedPut, refusingPut } from '../../testing/fakes/refusing-bucket.ts';
import { stubKnownMaterial } from '../../testing/fakes/known-material.ts';
import { peekQueue, runJob } from '../../testing/job.ts';
import { uploadsCleanup } from '../cleanup/uploads-cleanup.ts';
import {
  avatarUpload,
  setAvatarColumns,
  uploadRow,
  userRow,
} from '../../lib/media/testing/avatar-upload.ts';
import type { AvatarFixture } from '../../lib/media/testing/avatar-upload.ts';
import { mediaProcessImage } from './process-image.ts';

// TEST-media-avatar: J-media.process for avatars against the test database and media bucket.

const HOUR_MS = 60 * 60 * 1000;
// Large fixtures take a second or two to encode and decode.
const SLOW_MS = 30_000;

function events(event: string): Record<string, unknown>[] {
  return captureLogs()
    .lines.filter((line) => line.parsed.event === event)
    .map((line) => line.parsed);
}

async function derivatives(userId: string): Promise<string[]> {
  return listTestKeys('media', avatarUserPrefix(userId));
}

// The test media bucket under a name no bucket can have: the local store creates a bucket on its
// first write, so the underscore keeps every call failing.
async function missingBucket(): Promise<Bucket> {
  const media = await getTestBucket('media');
  return { client: media.client, bucket: `${media.bucket}_gone` };
}

async function expectRefused(
  fixture: AvatarFixture,
  clock: FakeClock,
  reason: string,
): Promise<void> {
  captureLogs().clear();
  const result = await runJob(mediaProcessImage, fixture.payload, { clock });
  expect(result.outcome).toBe('completed');
  expect(await derivatives(fixture.user.id)).toEqual([]);
  expect(await getTestObject('media', fixture.upload.key)).toBeNull();
  const upload = await uploadRow(fixture.upload.id);
  expect(upload.objectDeletedAt?.getTime()).toBe(clock.now().getTime());
  expect(upload.bytes).toBeNull();
  expect(upload.sha256).toBeNull();
  expect((await userRow(fixture.user.id)).avatarKey).toBeNull();
  expect(events('media.failed')).toEqual([
    expect.objectContaining({ level: 'warn', target: 'avatar', reason }),
  ]);
}

/** The test database, with every update of `users` failing: a write that fails once. */
function failingUserUpdates(): Db {
  const db = getTestDb();
  return new Proxy(db, {
    get(target, property, receiver): unknown {
      if (property === 'update') {
        return (table: Parameters<Db['update']>[0]) => {
          if (table === users) {
            throw new Error('fixture write failure');
          }
          return target.update(table);
        };
      }
      return Reflect.get(target, property, receiver) as unknown;
    },
  });
}

/** The test database, with every transaction failing before it starts. */
function failingTransactions(): Db {
  const db = getTestDb();
  return new Proxy(db, {
    get(target, property, receiver): unknown {
      if (property === 'transaction') {
        return (): Promise<never> => Promise.reject(new Error('fixture transaction failure'));
      }
      return Reflect.get(target, property, receiver) as unknown;
    },
  });
}

beforeEach(async () => {
  await resetStorage();
});

describe('J-media.process for an avatar', () => {
  it(
    'strips metadata and rotates',
    async () => {
      const clock = new FakeClock();
      const input = await rotatedJpegWithGps(4000, 3000);
      expect((await sharp(input).metadata()).orientation).toBe(6);
      expect(hasGpsIfd(input)).toBe(true);
      const fixture = await avatarUpload(clock, input);

      const result = await runJob(mediaProcessImage, fixture.payload, { clock });

      expect(result.outcome).toBe('completed');
      expect(await derivatives(fixture.user.id)).toEqual(
        [fixture.keys.large, fixture.keys.small].sort(),
      );
      const large = await getTestObject('media', fixture.keys.large);
      const small = await getTestObject('media', fixture.keys.small);
      if (large === null || small === null) {
        throw new Error('a derivative is missing');
      }
      for (const [bytes, side] of [
        [large, 1080],
        [small, 320],
      ] as const) {
        const metadata = await sharp(bytes).metadata();
        expect([metadata.format, metadata.width, metadata.height]).toEqual(['jpeg', side, side]);
        expect(metadata.exif).toBeUndefined();
        expect(metadata.orientation).toBeUndefined();
        expect(metadata.icc).toBeUndefined();
      }
      expect(near(await pixelAt(large, 540, 100), RED)).toBe(true);
      expect(near(await pixelAt(large, 540, 980), BLUE)).toBe(true);
      const user = await userRow(fixture.user.id);
      expect(user.avatarKey).toBe(fixture.keys.small);
      expect(user.avatarPendingKey).toBeNull();
      expect(events('media.done')).toEqual([
        expect.objectContaining({ target: 'avatar', latencyMs: 4000 }),
      ]);
    },
    SLOW_MS,
  );

  it('writes immutable JPEG derivatives', async () => {
    const clock = new FakeClock();
    const fixture = await avatarUpload(clock, await solidJpeg(1200, 900));

    await runJob(mediaProcessImage, fixture.payload, { clock });

    const media = await getTestBucket('media');
    for (const key of [fixture.keys.large, fixture.keys.small]) {
      const head = await media.client.send(
        new HeadObjectCommand({ Bucket: media.bucket, Key: key }),
      );
      expect(head.ContentType).toBe('image/jpeg');
      expect(head.CacheControl).toBe('public, max-age=31536000, immutable');
    }
  });

  it('refuses what it cannot decode', async () => {
    const clock = new FakeClock();
    const jpeg = await solidJpeg(1200, 900);
    await expectRefused(await avatarUpload(clock, truncated(jpeg)), clock, 'undecodable');
    await expectRefused(await avatarUpload(clock, heicHead()), clock, 'bad_type');
    await expectRefused(await avatarUpload(clock, htmlBytes()), clock, 'bad_type');
  });

  it(
    'refuses huge pixel counts',
    async () => {
      const clock = new FakeClock();
      const fixture = await avatarUpload(clock, await solidJpeg(8000, 7000));
      await expectRefused(fixture, clock, 'too_many_pixels');
    },
    SLOW_MS,
  );

  it('refuses a PNG declared as a JPEG', async () => {
    const clock = new FakeClock();
    const fixture = await avatarUpload(clock, await solidPng(600, 600), { declared: 'image/jpeg' });
    await expectRefused(fixture, clock, 'bad_type');
  });

  it('refuses an object stored with another type than the upload declared', async () => {
    const clock = new FakeClock();
    const fixture = await avatarUpload(clock, await solidJpeg(600, 600), {
      stored: 'image/png',
    });
    await expectRefused(fixture, clock, 'bad_type');
  });

  it('refuses an object over its limit', async () => {
    const clock = new FakeClock();
    const fixture = await avatarUpload(clock, new Uint8Array(2000).fill(0xff), {
      maxBytes: 1000,
    });
    await expectRefused(fixture, clock, 'too_large');
  });

  it('refuses an upload whose object is missing', async () => {
    const clock = new FakeClock();
    const fixture = await avatarUpload(clock, await solidJpeg(600, 600));
    const media = await getTestBucket('media');
    await media.client.send(
      new DeleteObjectCommand({ Bucket: media.bucket, Key: fixture.upload.key }),
    );
    await expectRefused(fixture, clock, 'missing');
  });

  it('a refused avatar clears its own pending key and keeps the previous avatar', async () => {
    const clock = new FakeClock();
    const previous = await avatarUpload(clock, await solidJpeg(600, 600), {
      createdAt: new Date(clock.now().getTime() - 2 * HOUR_MS),
    });
    const fixture = await avatarUpload(clock, truncated(await solidJpeg(1200, 900)), {
      user: previous.user,
    });
    await setAvatarColumns(fixture.user.id, {
      avatarKey: previous.keys.small,
      avatarPendingKey: fixture.keys.small,
    });

    const result = await runJob(mediaProcessImage, fixture.payload, { clock });

    expect(result.outcome).toBe('completed');
    const user = await userRow(fixture.user.id);
    expect(user.avatarKey).toBe(previous.keys.small);
    expect(user.avatarPendingKey).toBeNull();
    expect(await peekQueue('uploads.cleanup')).toEqual([]);
  });

  it('a refused avatar whose pending key could not be cleared clears it on the retry', async () => {
    const clock = new FakeClock();
    const fixture = await avatarUpload(clock, truncated(await solidJpeg(1200, 900)));
    await setAvatarColumns(fixture.user.id, { avatarPendingKey: fixture.keys.small });

    const first = await runJob(mediaProcessImage, fixture.payload, {
      clock,
      db: failingUserUpdates(),
      retryCount: 0,
    });
    expect(first.outcome).toBe('failed');

    const retry = await runJob(mediaProcessImage, fixture.payload, { clock, retryCount: 1 });

    expect(retry.outcome).toBe('completed');
    expect((await userRow(fixture.user.id)).avatarPendingKey).toBeNull();
    expect(await getTestObject('media', fixture.upload.key)).toBeNull();
    expect((await uploadRow(fixture.upload.id)).objectDeletedAt).not.toBeNull();
  });

  it('the last attempt hands derivatives that never became the avatar to the cleanup', async () => {
    const clock = new FakeClock();
    const fixture = await avatarUpload(clock, await solidJpeg(1200, 900));
    await setAvatarColumns(fixture.user.id, { avatarPendingKey: fixture.keys.small });

    const last = await runJob(mediaProcessImage, fixture.payload, {
      clock,
      db: failingTransactions(),
      retryCount: 2,
    });

    expect(last.outcome).toBe('failed');
    const user = await userRow(fixture.user.id);
    expect(user.avatarKey).toBeNull();
    expect(user.avatarPendingKey).toBeNull();
    expect(events('media.failed')).toEqual([
      expect.objectContaining({ level: 'warn', target: 'avatar', reason: 'retries_exhausted' }),
    ]);
    expect((await peekQueue('uploads.cleanup')).map((job) => job.data)).toEqual([
      { scope: 'avatar', userId: fixture.user.id, uploadId: fixture.upload.id },
    ]);
    const cleanup = await runJob(
      uploadsCleanup,
      { scope: 'avatar', userId: fixture.user.id, uploadId: fixture.upload.id },
      { clock },
    );
    expect(cleanup.outcome).toBe('completed');
    expect(await derivatives(fixture.user.id)).toEqual([]);
  });

  it('the last attempt of an avatar that passed logs no failure when its original stays', async () => {
    const clock = new FakeClock();
    const fixture = await avatarUpload(clock, await solidJpeg(1200, 900));
    const media = await getTestBucket('media');
    const noDeletes = {
      send: (command: unknown, options?: unknown): Promise<unknown> => {
        if (command instanceof DeleteObjectsCommand) {
          return Promise.reject(new Error('fixture bucket outage'));
        }
        return (media.client.send as (c: unknown, o?: unknown) => Promise<unknown>)(
          command,
          options,
        );
      },
    } as unknown as S3Client;

    const last = await runJob(mediaProcessImage, fixture.payload, {
      clock,
      media: { client: noDeletes, bucket: media.bucket },
      retryCount: 2,
    });

    expect(last.outcome).toBe('failed');
    expect((await userRow(fixture.user.id)).avatarKey).toBe(fixture.keys.small);
    expect(await derivatives(fixture.user.id)).toEqual(
      [fixture.keys.large, fixture.keys.small].sort(),
    );
    expect(events('media.failed')).toEqual([]);
    expect((await uploadRow(fixture.upload.id)).objectDeletedAt).toBeNull();
  });

  it('others see the default until it passes', async () => {
    const clock = new FakeClock();
    const fixture = await avatarUpload(clock, await solidJpeg(1200, 900));
    await setAvatarColumns(fixture.user.id, { avatarPendingKey: fixture.keys.small });
    const before = await userRow(fixture.user.id);
    expect(before.avatarKey).toBeNull();
    expect(before.avatarPendingKey).toBe(fixture.keys.small);

    await runJob(mediaProcessImage, fixture.payload, { clock });

    const after = await userRow(fixture.user.id);
    expect(after.avatarKey).toBe(fixture.keys.small);
    expect(after.avatarPendingKey).toBeNull();
  });

  it('deletes the original', async () => {
    const clock = new FakeClock();
    const input = await solidJpeg(1200, 900);
    const fixture = await avatarUpload(clock, input);
    expect(fixture.upload.key.startsWith('incoming/')).toBe(true);

    await runJob(mediaProcessImage, fixture.payload, { clock });

    expect(await getTestObject('media', fixture.upload.key)).toBeNull();
    const upload = await uploadRow(fixture.upload.id);
    expect(upload.bytes).toBe(input.byteLength);
    expect(upload.sha256).toBe(sha256Of(input));
    expect(upload.objectDeletedAt?.getTime()).toBe(clock.now().getTime());
  });

  it('replaces the previous avatar and queues its cleanup', async () => {
    const clock = new FakeClock();
    const a = await avatarUpload(clock, await solidJpeg(600, 600), {
      createdAt: new Date(clock.now().getTime() - 2 * HOUR_MS),
    });
    const b = await avatarUpload(clock, await solidJpeg(900, 600), { user: a.user });
    await setAvatarColumns(a.user.id, { avatarKey: a.keys.small });

    const result = await runJob(mediaProcessImage, b.payload, { clock });

    expect(result.outcome).toBe('completed');
    expect((await userRow(a.user.id)).avatarKey).toBe(b.keys.small);
    const queued = await peekQueue('uploads.cleanup');
    expect(queued.map((job) => job.data)).toEqual([
      { scope: 'avatar', userId: a.user.id, uploadId: a.upload.id },
    ]);
  });

  it('discards a superseded upload', async () => {
    const clock = new FakeClock();
    const a = await avatarUpload(clock, await solidJpeg(600, 600), {
      createdAt: new Date(clock.now().getTime() - 2 * HOUR_MS),
    });
    const b = await avatarUpload(clock, await solidJpeg(900, 600), {
      user: a.user,
      createdAt: new Date(clock.now().getTime() - HOUR_MS),
    });
    await setAvatarColumns(a.user.id, { avatarPendingKey: b.keys.small });

    const result = await runJob(mediaProcessImage, a.payload, { clock });

    expect(result.outcome).toBe('completed');
    expect(await listTestKeys('media', 'avatars/')).toEqual([]);
    const user = await userRow(a.user.id);
    expect(user.avatarKey).toBeNull();
    expect(user.avatarPendingKey).toBe(b.keys.small);
    expect((await peekQueue('uploads.cleanup')).map((job) => job.data)).toEqual([
      { scope: 'avatar', userId: a.user.id, uploadId: a.upload.id },
    ]);
    expect(events('media.superseded')).toHaveLength(1);
    expect(await getTestObject('media', b.upload.key)).not.toBeNull();
  });

  it('a newer avatar that arrives while it is processed wins', async () => {
    const clock = new FakeClock();
    const a = await avatarUpload(clock, await solidJpeg(600, 600), {
      createdAt: new Date(clock.now().getTime() - 2 * HOUR_MS),
    });
    const media = await getTestBucket('media');
    let newer: AvatarFixture | null = null;
    // The first derivative write stands for the time sharp takes: a newer upload is attached then.
    const racing = {
      send: async (command: unknown, options?: unknown): Promise<unknown> => {
        if (command instanceof PutObjectCommand && newer === null) {
          newer = await avatarUpload(clock, await solidJpeg(900, 600), { user: a.user });
        }
        return (media.client.send as (c: unknown, o?: unknown) => Promise<unknown>)(
          command,
          options,
        );
      },
    } as unknown as S3Client;

    const result = await runJob(mediaProcessImage, a.payload, {
      clock,
      media: { client: racing, bucket: media.bucket },
    });

    expect(result.outcome).toBe('completed');
    expect(newer).not.toBeNull();
    expect((await userRow(a.user.id)).avatarKey).toBeNull();
    expect((await peekQueue('uploads.cleanup')).map((job) => job.data)).toEqual([
      { scope: 'avatar', userId: a.user.id, uploadId: a.upload.id },
    ]);
    // The cleanup job deletes the original with the derivatives.
    expect(await getTestObject('media', a.upload.key)).not.toBeNull();
    expect((await uploadRow(a.upload.id)).objectDeletedAt).toBeNull();
  });

  it('leaves an account being deleted alone', async () => {
    const clock = new FakeClock();
    const fixture = await avatarUpload(clock, await solidJpeg(1200, 900));
    await setAvatarColumns(fixture.user.id, { avatarPendingKey: fixture.keys.small });
    await getTestDb().transaction((tx) => markAccountDeleting(tx, fixture.user.id, noJobs));
    const userBefore = await userRow(fixture.user.id);
    const uploadBefore = await uploadRow(fixture.upload.id);

    const result = await runJob(mediaProcessImage, fixture.payload, { clock });

    expect(result.outcome).toBe('completed');
    expect(await derivatives(fixture.user.id)).toEqual([]);
    expect(await getTestObject('media', fixture.upload.key)).not.toBeNull();
    expect(await userRow(fixture.user.id)).toEqual(userBefore);
    expect(await uploadRow(fixture.upload.id)).toEqual(uploadBefore);
    expect(await peekQueue('uploads.cleanup')).toEqual([]);
  });

  it.each(['large', 'small'] as const)(
    'an account deleted before a failed %s write gets the cleanup its retry cannot queue',
    async (refused) => {
      const clock = new FakeClock();
      const fixture = await avatarUpload(clock, await solidJpeg(1200, 900));
      await setAvatarColumns(fixture.user.id, { avatarPendingKey: fixture.keys.small });
      const cleanup = {
        scope: 'avatar' as const,
        userId: fixture.user.id,
        uploadId: fixture.upload.id,
      };
      // The account's deletion starts while the avatar is screened, and empties the user's prefix
      // before the job writes there.
      const classifier = new (class extends FakeClassifier {
        override async score(
          images: readonly Uint8Array[],
          signal?: AbortSignal,
        ): ReturnType<FakeClassifier['score']> {
          await getTestDb().transaction((tx) => markAccountDeleting(tx, fixture.user.id, noJobs));
          expect(await derivatives(fixture.user.id)).toEqual([]);
          return super.score(images, signal);
        }
      })();
      const media = refusingPut(await getTestBucket('media'), fixture.keys[refused]);

      const first = await runJob(mediaProcessImage, fixture.payload, {
        clock,
        classifier,
        media,
        retryCount: 0,
      });
      expect(first.outcome).toBe('failed');
      expect(first.error).toBeInstanceOf(RefusedPut);
      const landed = refused === 'small' ? [fixture.keys.large] : [];
      expect(await derivatives(fixture.user.id)).toEqual(landed);
      expect((await peekQueue('uploads.cleanup')).map((job) => job.data)).toEqual([cleanup]);

      // The retry finds the account being deleted and returns before it could clean up.
      const retry = await runJob(mediaProcessImage, fixture.payload, { clock, retryCount: 1 });
      expect(retry.outcome).toBe('completed');

      expect((await runJob(uploadsCleanup, cleanup, { clock })).outcome).toBe('completed');
      expect(await derivatives(fixture.user.id)).toEqual([]);
    },
  );

  it('skips an upload that is not this user’s avatar', async () => {
    const clock = new FakeClock();
    const fixture = await avatarUpload(clock, await solidJpeg(600, 600));
    const other = await avatarUpload(clock, await solidJpeg(600, 600));

    const result = await runJob(
      mediaProcessImage,
      { target: 'avatar', userId: other.user.id, uploadId: fixture.upload.id },
      { clock },
    );

    expect(result.outcome).toBe('completed');
    expect(events('media.skipped')).toEqual([
      expect.objectContaining({ target: 'avatar', reason: 'not_found' }),
    ]);
    expect(await listTestKeys('media', 'avatars/')).toEqual([]);
    expect(await getTestObject('media', fixture.upload.key)).not.toBeNull();
  });

  it('retries a bucket outage', async () => {
    const clock = new FakeClock();
    const fixture = await avatarUpload(clock, await solidJpeg(1200, 900));
    await setAvatarColumns(fixture.user.id, { avatarPendingKey: fixture.keys.small });
    const userBefore = await userRow(fixture.user.id);
    const uploadBefore = await uploadRow(fixture.upload.id);
    const media = await missingBucket();

    const first = await runJob(mediaProcessImage, fixture.payload, {
      clock,
      media,
      retryCount: 0,
    });

    expect(first.outcome).toBe('failed');
    expect(await userRow(fixture.user.id)).toEqual(userBefore);
    expect(await uploadRow(fixture.upload.id)).toEqual(uploadBefore);
    expect(events('media.failed')).toEqual([]);

    const last = await runJob(mediaProcessImage, fixture.payload, {
      clock,
      media,
      retryCount: 2,
    });

    expect(last.outcome).toBe('failed');
    expect(events('media.failed')).toEqual([
      expect.objectContaining({ level: 'warn', target: 'avatar', reason: 'retries_exhausted' }),
    ]);
    const user = await userRow(fixture.user.id);
    expect(user.avatarKey).toBeNull();
    expect(user.avatarPendingKey).toBeNull();
    // The delete never went through, so the original is not marked deleted.
    expect((await uploadRow(fixture.upload.id)).objectDeletedAt).toBeNull();
  });
});

// The screening parts of TEST-media-avatar, and CTL-59 for avatars.

async function avatarFlags(userId: string): Promise<ModerationFlagRow[]> {
  return getTestDb()
    .select()
    .from(moderationFlags)
    .where(and(eq(moderationFlags.targetType, 'user'), eq(moderationFlags.targetId, userId)));
}

/** An avatar upload the route attached: its 320 key is the user's pending key. */
async function pendingAvatar(
  clock: FakeClock,
  bytes: Uint8Array,
  options: Parameters<typeof avatarUpload>[2] = {},
): Promise<AvatarFixture> {
  const fixture = await avatarUpload(clock, bytes, options);
  await setAvatarColumns(fixture.user.id, { avatarPendingKey: fixture.keys.small });
  return fixture;
}

function flipLowBits(value: bigint, count: number): bigint {
  return BigInt.asIntN(64, value ^ ((1n << BigInt(count)) - 1n));
}

describe('J-media.process screens an avatar', () => {
  it('a passing avatar is promoted', async () => {
    const clock = new FakeClock();
    const fixture = await pendingAvatar(clock, await solidJpeg(1200, 900));
    const classifier = new FakeClassifier();

    const result = await runJob(mediaProcessImage, fixture.payload, { clock, classifier });

    expect(result.outcome).toBe('completed');
    // The 1080 square is scored.
    expect(classifier.calls).toEqual([{ count: 1, sizes: [{ width: 900, height: 900 }] }]);
    const user = await userRow(fixture.user.id);
    expect([user.avatarKey, user.avatarPendingKey]).toEqual([fixture.keys.small, null]);
    expect(await avatarFlags(fixture.user.id)).toEqual([]);
    expect(await getTestObject('media', fixture.upload.key)).toBeNull();
  });

  it('a held avatar stays pending', async () => {
    const clock = new FakeClock();
    const previous = await avatarUpload(clock, await solidJpeg(600, 600), {
      createdAt: new Date(clock.now().getTime() - 2 * HOUR_MS),
    });
    const fixture = await pendingAvatar(clock, await solidJpeg(1200, 900), { user: previous.user });
    await setAvatarColumns(fixture.user.id, { avatarKey: previous.keys.small });
    const classifier = new FakeClassifier();
    classifier.setDefault({ nsfw: 0.05, nsfl: 0.5 });

    const result = await runJob(mediaProcessImage, fixture.payload, { clock, classifier });

    expect(result.outcome).toBe('completed');
    const user = await userRow(fixture.user.id);
    expect([user.avatarKey, user.avatarPendingKey]).toEqual([
      previous.keys.small,
      fixture.keys.small,
    ]);
    expect(await avatarFlags(fixture.user.id)).toEqual([
      expect.objectContaining({
        field: 'avatar',
        source: 'image',
        label: 'nsfl',
        verdict: 'hold',
        blurred: false,
        resolvedAt: null,
      }),
    ]);
    expect((await peekQueue('moderate.photo')).map((job) => job.data)).toEqual([
      { target: 'avatar', userId: fixture.user.id, uploadId: fixture.upload.id },
    ]);
    expect(await getTestObject('media', fixture.upload.key)).not.toBeNull();
    expect((await uploadRow(fixture.upload.id)).objectDeletedAt).toBeNull();
    expect(await peekQueue('uploads.cleanup')).toEqual([]);
    // The derivatives wait for the decision under the pending key.
    expect(await getTestObject('media', fixture.keys.small)).not.toBeNull();
  });

  it('admin_only never calls the AI client', async () => {
    const clock = new FakeClock();
    const fixture = await pendingAvatar(clock, await solidJpeg(1200, 900));
    const classifier = new FakeClassifier();
    classifier.setDefault({ nsfw: 0.6, nsfl: 0.05 });
    const ai = new FakeAi();

    const result = await runJob(mediaProcessImage, fixture.payload, { clock, classifier, ai });

    expect(result.outcome).toBe('completed');
    const user = await userRow(fixture.user.id);
    expect([user.avatarKey, user.avatarPendingKey]).toEqual([null, fixture.keys.small]);
    expect(await avatarFlags(fixture.user.id)).toEqual([
      expect.objectContaining({ field: 'avatar', source: 'image', label: 'nsfw', blurred: true }),
    ]);
    expect(await peekQueue('moderate.photo')).toEqual([]);
    expect(ai.screenRequests).toEqual([]);
    expect(await getTestObject('media', fixture.upload.key)).not.toBeNull();
  });

  it('an exact block-list match clears the pending avatar', async () => {
    const clock = new FakeClock();
    const bytes = await solidJpeg(1200, 900, { r: 40, g: 90, b: 200 });
    await insertMediaHashBlock(getTestDb(), { sha256: sha256Of(bytes) });
    const fixture = await pendingAvatar(clock, bytes);
    const classifier = new FakeClassifier();

    const result = await runJob(mediaProcessImage, fixture.payload, { clock, classifier });

    expect(result.outcome).toBe('completed');
    expect((await userRow(fixture.user.id)).avatarPendingKey).toBeNull();
    expect(await avatarFlags(fixture.user.id)).toEqual([
      expect.objectContaining({
        field: 'avatar',
        source: 'hash',
        label: 'blocklist_exact',
        verdict: 'hold',
        resolution: 'removed',
      }),
    ]);
    expect((await avatarFlags(fixture.user.id))[0]?.resolvedAt).not.toBeNull();
    expect(await getTestObject('media', fixture.upload.key)).toBeNull();
    expect((await uploadRow(fixture.upload.id)).objectDeletedAt).not.toBeNull();
    expect(await derivatives(fixture.user.id)).toEqual([]);
    expect(classifier.calls).toEqual([]);
    expect(events('media.failed')).toEqual([
      expect.objectContaining({ target: 'avatar', reason: 'blocklist_exact' }),
    ]);
  });

  it('a near match is admin only', async () => {
    const clock = new FakeClock();
    const bytes = await rotatedJpegWithGps(900, 600);
    const { dhash } = await processPhoto(bytes, 'avatar');
    await insertMediaHashBlock(getTestDb(), { sha256: null, dhash: flipLowBits(dhash, 2) });
    const fixture = await pendingAvatar(clock, bytes);
    const classifier = new FakeClassifier();

    const result = await runJob(mediaProcessImage, fixture.payload, { clock, classifier });

    expect(result.outcome).toBe('completed');
    expect(classifier.calls).toEqual([]);
    expect((await userRow(fixture.user.id)).avatarPendingKey).toBe(fixture.keys.small);
    expect(await avatarFlags(fixture.user.id)).toEqual([
      expect.objectContaining({ source: 'hash', label: 'blocklist_near', blurred: true }),
    ]);
    expect(await peekQueue('moderate.photo')).toEqual([]);
  });

  it('a classifier error holds the avatar', async () => {
    const clock = new FakeClock();
    const fixture = await pendingAvatar(clock, await solidJpeg(1200, 900));
    const classifier = new FakeClassifier();
    classifier.failAlways();

    const first = await runJob(mediaProcessImage, fixture.payload, {
      clock,
      classifier,
      retryCount: 0,
    });
    expect(first.outcome).toBe('failed');
    expect(await avatarFlags(fixture.user.id)).toEqual([]);

    const last = await runJob(mediaProcessImage, fixture.payload, {
      clock,
      classifier,
      retryCount: 2,
    });

    expect(last.outcome).toBe('failed');
    expect(last.error).toMatchObject({ name: 'RetryableJobError', reason: 'classifier' });
    const user = await userRow(fixture.user.id);
    expect([user.avatarKey, user.avatarPendingKey]).toEqual([null, fixture.keys.small]);
    expect(await avatarFlags(fixture.user.id)).toEqual([
      expect.objectContaining({ source: 'image', label: 'classifier_error', blurred: true }),
    ]);
    expect(await getTestObject('media', fixture.upload.key)).not.toBeNull();
    expect(events('media.failed')).toEqual([]);
    expect(events('media.classifier_error')).toEqual([
      expect.objectContaining({ level: 'error', target: 'avatar' }),
    ]);
  });

  it("known material holds the account's material", async () => {
    const clock = new FakeClock();
    const bytes = await solidJpeg(1200, 900);
    const fixture = await pendingAvatar(clock, bytes);
    const knownMaterial = stubKnownMaterial('match');
    const classifier = new FakeClassifier();

    const result = await runJob(mediaProcessImage, fixture.payload, {
      clock,
      knownMaterial,
      classifier,
    });

    expect(result.outcome).toBe('completed');
    expect(knownMaterial.calls).toEqual([
      { subjectId: fixture.upload.id, byteLength: bytes.byteLength },
    ]);
    const holds = await peekQueue('legal.hold');
    expect(holds.map((job) => job.data)).toEqual([
      {
        holdId: expect.stringMatching(/^[0-9a-f-]{36}$/),
        reason: 'ncmec_report',
        targetType: 'user',
        targetId: fixture.user.id,
        adminId: null,
      },
    ]);
    expect(holds[0]?.singletonKey).toBe(`known-material:avatar:${fixture.upload.id}`);
    expect(await derivatives(fixture.user.id)).toEqual([]);
    expect(classifier.calls).toEqual([]);
    expect(await avatarFlags(fixture.user.id)).toEqual([]);
    expect((await userRow(fixture.user.id)).avatarPendingKey).toBe(fixture.keys.small);
    expect(await getTestObject('media', fixture.upload.key)).not.toBeNull();
    expect((await uploadRow(fixture.upload.id)).objectDeletedAt).toBeNull();
  });

  it('an outside avatar records the first outside upload', async () => {
    const clock = new FakeClock();
    const flag = async (): Promise<boolean> => {
      const [row] = await getTestDb().execute<{ enabled: boolean }>(
        sql`select enabled from app_flags where key = 'outside_media_seen'`,
        'objects',
      );
      return row?.enabled === true;
    };
    const factory = await pendingAvatar(clock, await solidJpeg(600, 600));
    await runJob(mediaProcessImage, factory.payload, { clock });
    expect(await flag()).toBe(false);

    const outsider = await insertUser(getTestDb(), { email: 'tester@elsewhere.test' });
    const outside = await pendingAvatar(clock, await solidJpeg(600, 600), { user: outsider });
    await runJob(mediaProcessImage, outside.payload, { clock });
    expect(await flag()).toBe(true);
  });

  it('a held avatar is not processed twice', async () => {
    const clock = new FakeClock();
    const fixture = await pendingAvatar(clock, await solidJpeg(1200, 900));
    const classifier = new FakeClassifier();
    classifier.setDefault({ nsfw: 0.05, nsfl: 0.5 });

    await runJob(mediaProcessImage, fixture.payload, { clock, classifier });
    const rerun = await runJob(mediaProcessImage, fixture.payload, { clock, classifier });

    expect(rerun.outcome).toBe('completed');
    expect(await avatarFlags(fixture.user.id)).toHaveLength(1);
    expect(await peekQueue('moderate.photo')).toHaveLength(1);
    expect(classifier.calls).toHaveLength(1);
  });
});

// OPS-media-trash: a passed or failed avatar's original passes through the media trash; a
// block-list refusal's original leaves nothing there (D-491, D-757).
describe('J-media.process for an avatar and the media trash', () => {
  function trashed(key: string, clock: FakeClock): string {
    return `trash/${clock.now().toISOString().slice(0, 10)}/${key}`;
  }

  function reasons(): unknown[] {
    return events('media.deleted').map((line) => line['reason']);
  }

  it("a block-listed avatar's original is deleted at once", async () => {
    const clock = new FakeClock();
    const bytes = await solidJpeg(1200, 900, { r: 40, g: 90, b: 200 });
    await insertMediaHashBlock(getTestDb(), { sha256: sha256Of(bytes) });
    const fixture = await pendingAvatar(clock, bytes);

    expect((await runJob(mediaProcessImage, fixture.payload, { clock })).outcome).toBe('completed');

    expect((await userRow(fixture.user.id)).avatarPendingKey).toBeNull();
    expect(await avatarFlags(fixture.user.id)).toEqual([
      expect.objectContaining({ label: 'blocklist_exact', resolution: 'removed' }),
    ]);
    expect(await getTestObject('media', fixture.upload.key)).toBeNull();
    expect(await listTestKeys('media', 'trash/')).toEqual([]);
    expect(reasons()).toEqual(['restricted']);
  });

  it("a passed avatar's original moves to the trash", async () => {
    const clock = new FakeClock();
    const fixture = await pendingAvatar(clock, await solidJpeg(1200, 900));

    expect((await runJob(mediaProcessImage, fixture.payload, { clock })).outcome).toBe('completed');

    expect((await userRow(fixture.user.id)).avatarKey).toBe(fixture.keys.small);
    expect(fixture.upload.key.startsWith(`incoming/${fixture.user.id}/`)).toBe(true);
    expect(await getTestObject('media', fixture.upload.key)).toBeNull();
    expect(await listTestKeys('media', 'trash/')).toEqual([trashed(fixture.upload.key, clock)]);
    expect((await uploadRow(fixture.upload.id)).objectDeletedAt).not.toBeNull();
    expect(reasons()).toEqual(['cleanup']);
  });

  it("a failed avatar's original moves to the trash", async () => {
    const clock = new FakeClock();
    const previous = await avatarUpload(clock, await solidJpeg(600, 600), {
      createdAt: new Date(clock.now().getTime() - 2 * HOUR_MS),
    });
    const fixture = await avatarUpload(clock, truncated(await solidJpeg(1200, 900)), {
      user: previous.user,
    });
    await setAvatarColumns(fixture.user.id, {
      avatarKey: previous.keys.small,
      avatarPendingKey: fixture.keys.small,
    });

    expect((await runJob(mediaProcessImage, fixture.payload, { clock })).outcome).toBe('completed');

    expect((await userRow(fixture.user.id)).avatarKey).toBe(previous.keys.small);
    expect(await getTestObject('media', fixture.upload.key)).toBeNull();
    expect(await listTestKeys('media', 'trash/')).toEqual([trashed(fixture.upload.key, clock)]);
    expect((await uploadRow(fixture.upload.id)).objectDeletedAt).not.toBeNull();
    expect(await getTestObject('media', previous.upload.key)).not.toBeNull();
    expect(reasons()).toEqual(['cleanup']);
  });
});
