import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { earlyMedia, postMedia, posts, uploads } from '@citizenrun/db';
import type { EarlyMediaRow } from '@citizenrun/db';
import { getTestDb, getTestObject, listTestKeys, resetStorage } from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import { postPrefix } from '@citizenrun/shared/storage';
import { FakeClock } from '@citizenrun/shared/testing';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClassifier } from '../../testing/fakes/classifier.ts';
import { peekQueue, runJob } from '../../testing/job.ts';
import { insertPostVideo, makeSample } from '../../testing/media-samples.ts';
import type { PostVideo } from '../../testing/media-samples.ts';
import { mediaProcessVideo } from './process-video.ts';

// J-media.process for a video that has arrived and whose post does not exist yet, with the real
// ffmpeg and ffprobe.

let samples = '';

beforeAll(async () => {
  samples = await mkdtemp(join(tmpdir(), 'early-video-'));
});

afterAll(async () => {
  await rm(samples, { recursive: true, force: true });
});

beforeEach(async () => {
  await resetStorage();
});

/** A sample video with its early row; its post is there from the start, and its upload unused. */
async function arrived(clock: FakeClock): Promise<PostVideo> {
  const bytes = new Uint8Array(await readFile(await makeSample(samples, 'h264-720p-10s.mp4')));
  const video = await insertPostVideo(clock, bytes);
  const db = getTestDb();
  await db
    .update(uploads)
    .set({ consumedAt: null, createdAt: clock.now() })
    .where(eq(uploads.id, video.upload.id));
  await db
    .insert(earlyMedia)
    .values({ uploadId: video.upload.id, postId: video.post.id, mediaId: video.media.id });
  return video;
}

async function consume(video: PostVideo, clock: FakeClock): Promise<void> {
  await getTestDb()
    .update(uploads)
    .set({ consumedAt: clock.now() })
    .where(eq(uploads.id, video.upload.id));
}

async function earlyRow(video: PostVideo): Promise<EarlyMediaRow | undefined> {
  const [row] = await getTestDb()
    .select()
    .from(earlyMedia)
    .where(eq(earlyMedia.uploadId, video.upload.id));
  return row;
}

async function expectLive(video: PostVideo): Promise<void> {
  const db = getTestDb();
  const [post] = await db.select().from(posts).where(eq(posts.id, video.post.id));
  expect(post?.status).toBe('live');
  const [medium] = await db.select().from(postMedia).where(eq(postMedia.id, video.media.id));
  expect(medium).toMatchObject({ width: 1280, height: 720, durationMs: 10_000 });
  expect((await listTestKeys('media', postPrefix(video.post.id))).sort()).toEqual(
    Object.values(video.keys).sort(),
  );
  expect(await getTestObject('media', video.upload.key)).toBeNull();
  expect((await peekQueue('notify.event')).map((job) => job.data)).toEqual([
    { event: 'post_live', postId: video.post.id },
  ]);
}

const early = (video: PostVideo) => ({ target: 'upload' as const, uploadId: video.upload.id });

describe('a video finished before its post', () => {
  it('is taken over whole, and not converted again', async () => {
    const clock = new FakeClock();
    const video = await arrived(clock);
    await runJob(mediaProcessVideo, early(video), { clock });
    expect(await earlyRow(video)).toMatchObject({
      status: 'clean',
      width: 1280,
      durationMs: 10_000,
    });
    expect(await getTestObject('media', video.upload.key)).not.toBeNull();

    await consume(video, clock);
    const classifier = new FakeClassifier();
    await runJob(mediaProcessVideo, video.payload, { clock, classifier });
    expect(classifier.calls).toEqual([]);
    await expectLive(video);
  });

  it('is waited for while it is converted', async () => {
    const clock = new FakeClock();
    const video = await arrived(clock);
    const running = runJob(mediaProcessVideo, early(video), { clock });
    await expect.poll(async () => (await earlyRow(video))?.status).toBe('running');
    await consume(video, clock);
    const classifier = new FakeClassifier();
    await runJob(mediaProcessVideo, video.payload, { clock, classifier });
    await running;
    expect(classifier.calls).toEqual([]);
    await expectLive(video);
  });

  it('is converted after the post when its early job died', async () => {
    const clock = new FakeClock();
    const video = await arrived(clock);
    await consume(video, clock);
    await getTestDb()
      .update(earlyMedia)
      .set({ status: 'running', claim: newId(), beatAt: sql`now() - interval '1 minute'` })
      .where(eq(earlyMedia.uploadId, video.upload.id));
    await runJob(mediaProcessVideo, video.payload, { clock });
    expect((await earlyRow(video))?.status).toBe('left');
    await expectLive(video);
  });
});
