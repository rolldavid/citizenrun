import { createDb, createFlagReader, createPool, posts } from '@citizenrun/db';
import type { UserRow } from '@citizenrun/db';
import {
  getTestDatabaseUrl,
  getTestDb,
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
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mediaProcessImage } from '../../jobs/media/process-image.ts';
import { moderatePhoto } from '../../jobs/moderate/photo.ts';
import { moderateSweep } from '../../jobs/moderate/sweep.ts';
import { FakeAi } from '../../testing/fakes/ai.ts';
import { runJob } from '../../testing/job.ts';
import type { RunJobOverrides } from '../../testing/job.ts';
import { solidJpeg } from './images.fixtures.ts';

// D-138: the post decision of a new account's caption asks a switch. Each job here runs on a pool of
// one connection with no switch read yet: a read on the pool from inside the decision's transaction
// would wait for the connection the transaction holds, and never answer.

const MINUTE_MS = 60_000;

let pool: ReturnType<typeof createPool>;
let clock: FakeClock;
let overrides: RunJobOverrides;

beforeEach(() => {
  clock = new FakeClock();
  pool = createPool(getTestDatabaseUrl(), { max: 1, applicationName: 'os-test-one' });
  const db = createDb(pool);
  overrides = { clock, db, flags: createFlagReader(db, clock) };
});

afterEach(async () => {
  await pool.end();
});

/** An author whose caption waits for a verdict: the account is new. */
function newAuthor(): Promise<UserRow> {
  return insertUser(getTestDb(), { newAccount: true });
}

async function statusOf(postId: string): Promise<string | undefined> {
  const [row] = await getTestDb()
    .select({ status: posts.status })
    .from(posts)
    .where(eq(posts.id, postId));
  return row?.status;
}

describe('the post decision on a pool of one connection', () => {
  it('a processed photo is decided, and decided again by a second run', async () => {
    const author = await newAuthor();
    const post = await insertPost(getTestDb(), { authorId: author.id, status: 'processing' });
    const bytes = await solidJpeg(1600, 1200);
    const upload = await insertUpload(getTestDb(), {
      userId: author.id,
      purpose: 'post',
      kind: 'photo',
      declaredBytes: bytes.byteLength,
      consumedAt: clock.now(),
    });
    await putTestObject('media', upload.key, bytes, 'image/jpeg');
    const mediaId = newId();
    const keys = postMediaKeys(post.id, mediaId, 'image');
    await insertPostMedia(getTestDb(), {
      id: mediaId,
      postId: post.id,
      uploadId: upload.id,
      unfinished: true,
      objectKey: keys.object,
      thumbKey: keys.thumb,
      posterKey: keys.poster,
    });
    const payload = { target: 'post_media', mediaId } as const;
    expect((await runJob(mediaProcessImage, payload, overrides)).outcome).toBe('completed');
    expect((await runJob(mediaProcessImage, payload, overrides)).outcome).toBe('completed');
    // The caption still waits for its own verdict.
    expect(await statusOf(post.id)).toBe('processing');
  });

  it('a photo allowed at the second look is decided', async () => {
    const author = await newAuthor();
    const post = await insertPost(getTestDb(), { authorId: author.id, status: 'held' });
    const mediaId = newId();
    const keys = postMediaKeys(post.id, mediaId, 'image');
    await insertPostMedia(getTestDb(), {
      id: mediaId,
      postId: post.id,
      objectKey: keys.object,
      thumbKey: keys.thumb,
      nsfwScore: 0.05,
      nsflScore: 0.5,
    });
    await putTestObject('media', keys.object, await solidJpeg(1080, 810), 'image/jpeg');
    await insertModerationFlag(getTestDb(), {
      targetType: 'post_media',
      targetId: mediaId,
      field: null,
      source: 'image',
      label: 'nsfl',
      blurred: false,
    });
    const result = await runJob(
      moderatePhoto,
      { target: 'post_media', mediaId },
      { ...overrides, ai: new FakeAi({ defaultOutcome: 'allow' }) },
    );
    expect(result.outcome).toBe('completed');
  });

  it('a post the sweep finds waiting is settled', async () => {
    const author = await newAuthor();
    const post = await insertPost(getTestDb(), {
      authorId: author.id,
      status: 'processing',
      createdAt: new Date(clock.now().getTime() - 3 * MINUTE_MS),
    });
    await insertPostMedia(getTestDb(), { postId: post.id });
    expect((await runJob(moderateSweep, {}, overrides)).outcome).toBe('completed');
    expect(await statusOf(post.id)).toBe('live');
  });
});
