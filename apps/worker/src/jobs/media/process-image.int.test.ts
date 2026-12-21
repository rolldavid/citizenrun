import { createEnqueue, createFlagReader, posts } from '@citizenrun/db';
import type { PostRow } from '@citizenrun/db';
import {
  captureLogs,
  createTestBoss,
  getTestBucket,
  getTestDb,
  getTestObject,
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
import { eq } from 'drizzle-orm';
import type { PgBoss } from 'pg-boss';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { decidePost } from '../../lib/media/decide-post.ts';
import { solidJpeg } from '../../lib/media/images.fixtures.ts';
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
