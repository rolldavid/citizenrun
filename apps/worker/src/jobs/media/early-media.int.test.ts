import { PutObjectCommand } from '@aws-sdk/client-s3';
import {
  UPLOAD_SETTLED_MS,
  createFlagReader,
  decidePost,
  earlyMedia,
  earlyMediaKeys,
  moderationFlags,
  postMedia,
  posts,
  takeEarlyMedia,
  uploads,
  users,
} from '@citizenrun/db';
import type { EarlyMediaRow, UploadRow, UserRow } from '@citizenrun/db';
import {
  captureLogs,
  getTestBucket,
  getTestDb,
  getTestObject,
  insertMediaHashBlock,
  insertUpload,
  insertUser,
  listTestKeys,
  putTestObject,
  resetStorage,
} from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import { incomingUserPrefix, postMediaKeys, postPrefix } from '@citizenrun/shared/storage';
import { FakeClock } from '@citizenrun/shared/testing';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { RED, solidGif, solidJpeg } from '../../lib/media/images.fixtures.ts';
import { callOffEarly } from '../../lib/media/early-media.ts';
import { matchKnownMaterial } from '../../lib/media/known-material.ts';
import { processPhoto, sha256Of } from '../../lib/media/photo.ts';
import { FakeClassifier } from '../../testing/fakes/classifier.ts';
import { stubKnownMaterial } from '../../testing/fakes/known-material.ts';
import { peekQueue, runJob } from '../../testing/job.ts';
import type { RunJobOverrides, RunJobResult } from '../../testing/job.ts';
import { accountDelete } from '../account/delete.ts';
import { cleanupRetention } from '../cleanup/retention.ts';
import { uploadsCleanup } from '../cleanup/uploads-cleanup.ts';
import { mediaProcessImage } from './process-image.ts';

// J-media.process for a photo that has arrived and whose post does not exist yet, and the post that
// then comes, or never does. The video's own case runs with the real tools.

const HOUR_MS = 3_600_000;

type Arrived = { owner: UserRow; upload: UploadRow; postId: string; mediaId: string };

beforeEach(async () => {
  await resetStorage();
  captureLogs().clear();
});

/** A photo in the bucket and what E-UPL-02 writes for it. */
async function arrived(
  clock: FakeClock,
  options: { bytes?: Uint8Array | null; owner?: UserRow; postId?: string } = {},
): Promise<Arrived> {
  const db = getTestDb();
  const owner = options.owner ?? (await insertUser(db));
  const upload = await insertUpload(db, {
    userId: owner.id,
    purpose: 'post',
    kind: 'photo',
    contentType: 'image/jpeg',
    createdAt: clock.now(),
  });
  const bytes = options.bytes === undefined ? await solidJpeg(640, 480, RED) : options.bytes;
  if (bytes !== null) {
    await putTestObject('media', upload.key, bytes, 'image/jpeg');
  }
  const postId = options.postId ?? newId();
  const mediaId = newId();
  await db.insert(earlyMedia).values({ uploadId: upload.id, postId, mediaId });
  return { owner, upload, postId, mediaId };
}

/** The early job, with the matcher of the launch unless told otherwise. */
function runEarly(file: Arrived, overrides: RunJobOverrides = {}): Promise<RunJobResult> {
  return runJob(
    mediaProcessImage,
    { target: 'upload', uploadId: file.upload.id },
    { knownMaterial: matchKnownMaterial, ...overrides },
  );
}

/** What E-POST-01 does with the files, through the same shared code. */
async function makePost(clock: FakeClock, files: readonly Arrived[]): Promise<string[]> {
  const db = getTestDb();
  const [first] = files;
  if (first === undefined) {
    throw new Error('a post needs a file');
  }
  const { postId } = first;
  const flags = createFlagReader(db, clock);
  return db.transaction(async (tx) => {
    const { taken } = await takeEarlyMedia(
      tx,
      postId,
      files.map(({ upload }) => upload),
      clock.now(),
    );
    await tx.insert(posts).values({
      id: postId,
      authorId: first.owner.id,
      kind: 'post',
      status: 'processing',
      createdAt: clock.now(),
    });
    const ids: string[] = [];
    for (const [position, file] of files.entries()) {
      const early = taken.get(file.upload.id);
      const id = early?.mediaId ?? newId();
      const keys = postMediaKeys(postId, id, 'image');
      await tx.insert(postMedia).values({
        id,
        postId,
        uploadId: file.upload.id,
        position,
        kind: 'image',
        objectKey: keys.object,
        thumbKey: keys.thumb,
        ...(early?.result ?? {}),
      });
      await tx
        .update(uploads)
        .set({ consumedAt: clock.now() })
        .where(eq(uploads.id, file.upload.id));
      ids.push(id);
    }
    if (files.every((file) => taken.get(file.upload.id)?.result)) {
      const { ctx } = await runJob(uploadsCleanup, { scope: 'upload', uploadId: newId() });
      await decidePost(tx, postId, {
        now: clock.now(),
        log: ctx.log,
        enqueue: ctx.enqueue,
        flags,
      });
    }
    return ids;
  });
}

function runUsual(mediaId: string | undefined, overrides: RunJobOverrides = {}) {
  if (mediaId === undefined) {
    throw new Error('no medium');
  }
  return runJob(mediaProcessImage, { target: 'post_media', mediaId }, overrides);
}

async function earlyRow(file: Arrived): Promise<EarlyMediaRow | undefined> {
  const [row] = await getTestDb()
    .select()
    .from(earlyMedia)
    .where(eq(earlyMedia.uploadId, file.upload.id));
  return row;
}

async function uploadOf(file: Arrived): Promise<UploadRow> {
  const [row] = await getTestDb().select().from(uploads).where(eq(uploads.id, file.upload.id));
  if (row === undefined) {
    throw new Error('no upload');
  }
  return row;
}

async function statusOf(postId: string): Promise<string | undefined> {
  const [row] = await getTestDb()
    .select({ status: posts.status })
    .from(posts)
    .where(eq(posts.id, postId));
  return row?.status;
}

const earlyFiles = (file: Arrived): Promise<string[]> =>
  listTestKeys('media', postPrefix(file.postId));
const keysOf = (file: Arrived): string[] =>
  earlyMediaKeys({ postId: file.postId, mediaId: file.mediaId, kind: 'photo' }).sort();

async function queued(name: Parameters<typeof peekQueue>[0]): Promise<unknown[]> {
  return (await peekQueue(name)).map((job) => job.data);
}

async function outsideSeen(): Promise<boolean> {
  const [row] = await getTestDb().execute<{ enabled: boolean }>(
    sql`select enabled from app_flags where key = 'outside_media_seen'`,
    'objects',
  );
  return row?.enabled === true;
}

/** A classifier that answers only once it is let go. */
class HeldClassifier extends FakeClassifier {
  readonly reached: Promise<void>;
  release: () => void = () => undefined;
  private reach: () => void = () => undefined;
  private readonly held: Promise<void>;

  constructor() {
    super();
    this.reached = new Promise((resolve) => {
      this.reach = resolve;
    });
    this.held = new Promise((resolve) => {
      this.release = resolve;
    });
  }

  override async score(images: readonly Uint8Array[], signal?: AbortSignal) {
    const scores = await super.score(images, signal);
    this.reach();
    await this.held;
    return scores;
  }
}

/** The media bucket, which runs `before` as the last file of an early run is about to be written. */
async function bucketThatWaits(file: Arrived, before: () => Promise<void>) {
  const real = await getTestBucket('media');
  const last = postMediaKeys(file.postId, file.mediaId, 'image').thumb;
  const client = new Proxy(real.client, {
    get(target, prop, receiver) {
      if (prop !== 'send') {
        return Reflect.get(target, prop, receiver);
      }
      return async (command: unknown, options: unknown): Promise<unknown> => {
        if (command instanceof PutObjectCommand && command.input.Key === last) {
          await before();
        }
        const send: unknown = Reflect.get(target, 'send');
        if (typeof send !== 'function') {
          throw new TypeError('The client has no send.');
        }
        return Reflect.apply(send, target, [command, options]) as Promise<unknown>;
      };
    },
  });
  return { client, bucket: real.bucket };
}

describe('a clean photo', () => {
  it('is finished before its post, which goes live at once and is cleaned up after once', async () => {
    const clock = new FakeClock();
    const bytes = await solidJpeg(640, 480, RED);
    // An address outside the owner's own domains is noted when its first file is done.
    const owner = await insertUser(getTestDb(), { email: 'tester@elsewhere.test' });
    const file = await arrived(clock, { bytes, owner });
    expect((await runEarly(file, { clock })).outcome).toBe('completed');

    const expected = await processPhoto(bytes, 'post');
    expect(await earlyRow(file)).toMatchObject({
      status: 'clean',
      width: 640,
      height: 480,
      originalSha256: sha256Of(bytes),
      dhash: expected.dhash,
    });
    expect((await earlyFiles(file)).sort()).toEqual(keysOf(file));
    // Nothing else has happened: the original stays, and nobody is told or noted.
    expect(await getTestObject('media', file.upload.key)).not.toBeNull();
    expect(await outsideSeen()).toBe(false);
    expect(await queued('notify.event')).toEqual([]);

    const [mediaId] = await makePost(clock, [file]);
    expect(mediaId).toBe(file.mediaId);
    expect(await statusOf(file.postId)).toBe('live');

    const classifier = new FakeClassifier();
    for (let run = 0; run < 2; run += 1) {
      expect((await runUsual(mediaId, { clock, classifier })).outcome).toBe('completed');
    }
    expect(classifier.calls).toEqual([]);
    expect(await getTestObject('media', file.upload.key)).toBeNull();
    expect((await uploadOf(file)).objectDeletedAt).not.toBeNull();
    expect((await earlyFiles(file)).sort()).toEqual(keysOf(file));
    expect(await outsideSeen()).toBe(true);
    expect(await queued('notify.event')).toEqual([{ event: 'post_live', postId: file.postId }]);
    const lines = JSON.stringify(captureLogs().lines.map((line) => line.parsed));
    for (const secret of [file.upload.key, ...keysOf(file), sha256Of(bytes), 'elsewhere.test']) {
      expect(lines).not.toContain(secret);
    }
  });

  it('is processed once, however often its job runs', async () => {
    const clock = new FakeClock();
    const file = await arrived(clock);
    const classifier = new FakeClassifier();
    await runEarly(file, { clock, classifier });
    await runEarly(file, { clock, classifier });
    expect(classifier.calls).toHaveLength(1);
  });
});

describe('a photo that is not clean', () => {
  const outcomes: {
    name: string;
    bytes?: () => Promise<Uint8Array | null>;
    block?: (bytes: Uint8Array) => Promise<{ sha256?: string; dhash?: bigint }>;
    overrides?: () => RunJobOverrides;
  }[] = [
    {
      name: 'exact block-list',
      block: (bytes) => Promise.resolve({ sha256: sha256Of(bytes) }),
    },
    {
      name: 'near block-list',
      block: async (bytes) => ({ dhash: (await processPhoto(bytes, 'post')).dhash }),
    },
    ...(
      [
        ['admin-only band', { nsfw: 0.99, nsfl: 0.01 }],
        ['second-look band', { nsfw: 0.01, nsfl: 0.6 }],
      ] as const
    ).map(([name, scores]) => ({
      name,
      overrides: () => {
        const classifier = new FakeClassifier();
        classifier.setDefault(scores);
        return { classifier };
      },
    })),
    {
      name: 'classifier error',
      overrides: () => {
        const classifier = new FakeClassifier();
        classifier.failAlways();
        return { classifier, retryCount: 2 };
      },
    },
    { name: 'wrong type', bytes: () => solidGif(64, 64) },
    { name: 'missing file', bytes: () => Promise.resolve(null) },
    { name: 'known material', overrides: () => ({ knownMaterial: stubKnownMaterial('match') }) },
  ];

  // Everything that a run leaves behind, without the ids that differ from run to run.
  async function traceOf(file: Arrived, mediaId: string | undefined, result: RunJobResult) {
    const db = getTestDb();
    const [medium] = await db
      .select()
      .from(postMedia)
      .where(eq(postMedia.id, mediaId ?? ''));
    const flags = await db
      .select()
      .from(moderationFlags)
      .where(eq(moderationFlags.targetId, mediaId ?? ''));
    const counts: Record<string, number> = {};
    for (const name of [
      'notify.event',
      'uploads.cleanup',
      'legal.hold',
      'moderate.photo',
    ] as const) {
      counts[name] = (await queued(name)).filter((data) =>
        [file.postId, mediaId].some((id) => JSON.stringify(data).includes(id ?? '-')),
      ).length;
    }
    return {
      outcome: result.outcome,
      status: await statusOf(file.postId),
      width: medium?.width,
      nsfw: medium?.nsfwScore,
      flags: flags.map(({ source, label, verdict, blurred, resolution }) => ({
        source,
        label,
        verdict,
        blurred,
        resolution,
      })),
      files: (await earlyFiles(file)).length,
      original: (await getTestObject('media', file.upload.key)) !== null,
      counts,
    };
  }

  it.each(outcomes)(
    '$name: nothing happens before the post, and after it what always did',
    async (outcome) => {
      const clock = new FakeClock();
      const bytes =
        outcome.bytes === undefined ? await solidJpeg(640, 480, RED) : await outcome.bytes();
      if (outcome.block !== undefined && bytes !== null) {
        await insertMediaHashBlock(getTestDb(), await outcome.block(bytes));
      }
      const overrides = (): RunJobOverrides => ({ clock, ...outcome.overrides?.() });

      const usual = await arrived(clock, { bytes });
      const [usualId] = await makePost(clock, [usual]);
      const without = await traceOf(usual, usualId, await runUsual(usualId, overrides()));

      const file = await arrived(clock, { bytes });
      const early = await runEarly(file, overrides());
      expect(early.outcome).toBe('completed');
      expect((await earlyRow(file))?.status).toBe('left');
      expect(await earlyFiles(file)).toEqual([]);
      expect((await getTestObject('media', file.upload.key)) !== null).toBe(bytes !== null);
      for (const name of ['notify.event', 'uploads.cleanup', 'legal.hold'] as const) {
        expect(JSON.stringify(await queued(name))).not.toContain(file.mediaId);
        expect(JSON.stringify(await queued(name))).not.toContain(file.upload.id);
      }
      expect(
        await getTestDb()
          .select()
          .from(moderationFlags)
          .where(eq(moderationFlags.targetId, file.mediaId)),
      ).toEqual([]);

      const [mediaId] = await makePost(clock, [file]);
      expect(mediaId).toBe(file.mediaId);
      const withEarly = await traceOf(file, mediaId, await runUsual(mediaId, overrides()));
      expect(withEarly).toEqual(without);
      expect(without.status).not.toBe('live');
    },
  );
});

describe('"Post" while the early job runs', () => {
  it('waits for it and converts nothing twice', async () => {
    const clock = new FakeClock();
    const file = await arrived(clock);
    const classifier = new HeldClassifier();
    const early = runEarly(file, { clock, classifier });
    await classifier.reached;
    const [mediaId] = await makePost(clock, [file]);
    expect(await statusOf(file.postId)).toBe('processing');
    const own = new FakeClassifier();
    const usual = runUsual(mediaId, { clock, classifier: own });
    setTimeout(classifier.release, 200);
    expect((await usual).outcome).toBe('completed');
    await early;
    expect(own.calls).toEqual([]);
    expect(await statusOf(file.postId)).toBe('live');
    expect(await getTestObject('media', file.upload.key)).toBeNull();
    expect((await earlyFiles(file)).sort()).toEqual(keysOf(file));
    expect(await queued('notify.event')).toEqual([{ event: 'post_live', postId: file.postId }]);
  });

  it('waits no longer than a moment, and the late run then changes nothing', async () => {
    const clock = new FakeClock();
    const file = await arrived(clock);
    const classifier = new HeldClassifier();
    const early = runEarly(file, { clock, classifier });
    await classifier.reached;
    const [mediaId] = await makePost(clock, [file]);
    const started = performance.now();
    await runUsual(mediaId, { clock });
    expect(performance.now() - started).toBeLessThan(3000);
    expect(await statusOf(file.postId)).toBe('live');
    classifier.release();
    expect((await early).outcome).toBe('completed');
    expect((await earlyRow(file))?.status).toBe('left');
    expect((await earlyFiles(file)).sort()).toEqual(keysOf(file));
    expect(await queued('notify.event')).toHaveLength(1);
  });

  it('of a run that ends as it is called off, no later attempt takes the result', async () => {
    const clock = new FakeClock();
    const file = await arrived(clock);
    const classifier = new HeldClassifier();
    const early = runEarly(file, { clock, classifier });
    await classifier.reached;
    const [mediaId] = await makePost(clock, [file]);
    classifier.release();
    await early;
    expect((await earlyRow(file))?.status).toBe('clean');
    await callOffEarly({ db: getTestDb() }, file.upload.id);
    expect((await earlyRow(file))?.status).toBe('left');
    // The file as it is now is not clean, and it is this one that is judged.
    const strict = new FakeClassifier();
    strict.setDefault({ nsfw: 0.99, nsfl: 0.01 });
    await runUsual(mediaId, { clock, classifier: strict });
    expect(strict.calls).toHaveLength(1);
    expect(await statusOf(file.postId)).not.toBe('live');
  });

  it('of a post deleted as the last file is written, nothing stays', async () => {
    const clock = new FakeClock();
    const file = await arrived(clock);
    let deleted = false;
    const media = await bucketThatWaits(file, async () => {
      await makePost(clock, [file]);
      await getTestDb().delete(posts).where(eq(posts.id, file.postId));
      deleted = true;
    });
    await runEarly(file, { clock, storage: { media } });
    expect(deleted).toBe(true);
    expect(await earlyFiles(file)).toEqual([]);
  });

  it.each(['waiting', 'dead'])('does it all when the early job is %s', async (state) => {
    const clock = new FakeClock();
    const file = await arrived(clock);
    const [mediaId] = await makePost(clock, [file]);
    // As a worker that went away leaves it.
    await getTestDb()
      .update(earlyMedia)
      .set(
        state === 'dead'
          ? { status: 'running', claim: newId(), beatAt: sql`now() - interval '1 minute'` }
          : { status: 'waiting' },
      )
      .where(eq(earlyMedia.uploadId, file.upload.id));
    const started = performance.now();
    expect((await runUsual(mediaId, { clock })).outcome).toBe('completed');
    expect(performance.now() - started).toBeLessThan(1400);
    expect(await statusOf(file.postId)).toBe('live');
    // The job that comes too late finds nothing to do.
    const classifier = new FakeClassifier();
    await runEarly(file, { clock, classifier });
    expect(classifier.calls).toEqual([]);
  });

  it('of ten photos only the one that was left is processed after it', async () => {
    const clock = new FakeClock();
    const owner = await insertUser(getTestDb());
    const postId = newId();
    const files: Arrived[] = [];
    for (let index = 0; index < 10; index += 1) {
      const file = await arrived(clock, { owner, postId });
      files.push(file);
      const classifier = new FakeClassifier();
      if (index === 6) {
        classifier.failAlways();
      }
      await runEarly(file, { clock, classifier });
    }
    const ids = await makePost(clock, files);
    expect(await statusOf(postId)).toBe('processing');
    const classifier = new FakeClassifier();
    for (const id of ids) {
      await runUsual(id, { clock, classifier });
    }
    expect(classifier.calls).toHaveLength(1);
    expect(await statusOf(postId)).toBe('live');
    expect(await queued('notify.event')).toEqual([{ event: 'post_live', postId }]);
    expect(await listTestKeys('media', postPrefix(postId))).toHaveLength(20);
    expect(await listTestKeys('media', incomingUserPrefix(owner.id))).toEqual([]);
  });

  it('a photo block-listed since is not taken over', async () => {
    const clock = new FakeClock();
    const bytes = await solidJpeg(640, 480, RED);
    const file = await arrived(clock, { bytes });
    const classifier = new HeldClassifier();
    const early = runEarly(file, { clock, classifier });
    await classifier.reached;
    const [mediaId] = await makePost(clock, [file]);
    await insertMediaHashBlock(getTestDb(), { sha256: sha256Of(bytes) });
    classifier.release();
    await early;
    await runUsual(mediaId, { clock });
    expect(await statusOf(file.postId)).toBe('failed');
  });
});

describe('a file nobody posts', () => {
  async function discard(file: Arrived, clock: FakeClock): Promise<void> {
    await getTestDb()
      .update(uploads)
      .set({ discardedAt: clock.now() })
      .where(eq(uploads.id, file.upload.id));
    const result = await runJob(
      uploadsCleanup,
      { scope: 'upload', uploadId: file.upload.id },
      { clock },
    );
    expect(result.outcome).toBe('completed');
  }

  const nothingLeft = async (file: Arrived): Promise<void> => {
    expect(await earlyFiles(file)).toEqual([]);
    expect(await getTestObject('media', file.upload.key)).toBeNull();
  };

  it('thrown away before its early job, it is never processed', async () => {
    const clock = new FakeClock();
    const file = await arrived(clock);
    await discard(file, clock);
    const classifier = new FakeClassifier();
    await runEarly(file, { clock, classifier });
    expect(classifier.calls).toEqual([]);
    await nothingLeft(file);
  });

  it('thrown away while it is processed, it leaves nothing', async () => {
    const clock = new FakeClock();
    const file = await arrived(clock);
    const classifier = new HeldClassifier();
    const early = runEarly(file, { clock, classifier });
    await classifier.reached;
    await discard(file, clock);
    classifier.release();
    expect((await early).outcome).toBe('completed');
    expect((await earlyRow(file))?.status).toBe('left');
    await nothingLeft(file);
  });

  it('thrown away between two of its writes, it takes back what it wrote', async () => {
    const clock = new FakeClock();
    const file = await arrived(clock);
    let thrown = false;
    // The whole cleanup of the discard is over before the last object is written.
    const media = await bucketThatWaits(file, async () => {
      thrown = true;
      await discard(file, clock);
    });
    await runEarly(file, { clock, storage: { media } });
    expect(thrown).toBe(true);
    await nothingLeft(file);
  });

  it('thrown away after it was finished, it goes whole, and again once its ticket is over', async () => {
    const clock = new FakeClock();
    const file = await arrived(clock);
    await runEarly(file, { clock });
    await discard(file, clock);
    await nothingLeft(file);
    expect((await uploadOf(file)).objectDeletedAt).toBeNull();
    // Sent once more under the same ticket.
    await putTestObject('media', file.upload.key, await solidJpeg(8, 8, RED), 'image/jpeg');
    clock.advance(UPLOAD_SETTLED_MS);
    await runJob(uploadsCleanup, { scope: 'upload', uploadId: file.upload.id }, { clock });
    await nothingLeft(file);
    expect((await uploadOf(file)).objectDeletedAt).not.toBeNull();
  });

  it('the sweep of unused uploads takes the finished files with the original', async () => {
    const clock = new FakeClock();
    const file = await arrived(clock);
    await runEarly(file, { clock });
    clock.advance(23 * HOUR_MS);
    await runJob(cleanupRetention, { scope: 'hourly' }, { clock });
    expect((await earlyFiles(file)).sort()).toEqual(keysOf(file));
    clock.advance(2 * HOUR_MS);
    await runJob(cleanupRetention, { scope: 'hourly' }, { clock });
    await nothingLeft(file);
    expect((await uploadOf(file)).objectDeletedAt).not.toBeNull();
  });

  it('a photo nobody posts is never shown to a matcher that can match', async () => {
    const clock = new FakeClock();
    const file = await arrived(clock);
    const knownMaterial = stubKnownMaterial('match');
    const classifier = new FakeClassifier();
    await runEarly(file, { clock, knownMaterial, classifier });
    expect((await earlyRow(file))?.status).toBe('left');
    expect(await getTestObject('media', file.upload.key)).not.toBeNull();
    clock.advance(25 * HOUR_MS);
    await runJob(cleanupRetention, { scope: 'hourly' }, { clock, knownMaterial });
    await nothingLeft(file);
    expect(knownMaterial.calls).toEqual([]);
    expect(classifier.calls).toEqual([]);
    expect(await queued('legal.hold')).toEqual([]);
  });

  it('the files finished for another post go once their upload is in one', async () => {
    const clock = new FakeClock();
    const file = await arrived(clock);
    await runEarly(file, { clock });
    const [mediaId] = await makePost(clock, [{ ...file, postId: newId() }]);
    expect(mediaId).not.toBe(file.mediaId);
    await runJob(uploadsCleanup, { scope: 'upload', uploadId: file.upload.id }, { clock });
    expect(await earlyFiles(file)).toEqual([]);
    expect(await getTestObject('media', file.upload.key)).not.toBeNull();
  });

  it('the deletion of an account takes them, also those of a run that ends after it', async () => {
    const clock = new FakeClock();
    const owner = await insertUser(getTestDb());
    const done = await arrived(clock, { owner });
    await runEarly(done, { clock });
    const running = await arrived(clock, { owner });
    const classifier = new HeldClassifier();
    const early = runEarly(running, { clock, classifier });
    await classifier.reached;
    await getTestDb()
      .update(users)
      .set({ status: 'deleting', deletionRequestedAt: clock.now() })
      .where(eq(users.id, owner.id));
    const result = await runJob(
      accountDelete,
      { userId: owner.id, skipDeferral: false },
      { clock },
    );
    expect(result.outcome).toBe('completed');
    classifier.release();
    await early;
    for (const file of [done, running]) {
      await nothingLeft(file);
      expect(await earlyRow(file)).toBeUndefined();
    }
  });
});
