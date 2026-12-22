import { DeleteObjectCommand } from '@aws-sdk/client-s3';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { moderationFlags, postMedia, posts } from '@citizenrun/db';
import type { ModerationFlagRow, PostMediaRow, PostRow } from '@citizenrun/db';
import {
  captureLogs,
  getTestBucket,
  getTestDb,
  getTestObject,
  insertMediaHashBlock,
  insertPost,
  insertPostMedia,
  insertUser,
  listTestKeys,
  resetStorage,
} from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import { createS3Client, postPrefix } from '@citizenrun/shared/storage';
import { FakeClock } from '@citizenrun/shared/testing';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { uploadRow } from '../../lib/media/testing/avatar-upload.ts';
import type { Bucket } from '../../lib/storage.ts';
import { FakeClassifier } from '../../testing/fakes/classifier.ts';
import { peekQueue, runJob } from '../../testing/job.ts';
import type { RunJobOverrides, RunJobResult } from '../../testing/job.ts';
import {
  foreignVariables,
  insertPostVideo,
  recordingBody,
  standInTool,
} from '../../testing/media-samples.ts';
import type { PostVideo } from '../../testing/media-samples.ts';
import { mediaProcessVideo, scratchDirOf } from './process-video.ts';

// J-media.process for a post video on the host (TEST-media-video's checks that need no real
// ffmpeg): the refusals before any tool runs and the confined spawn, with stand-in scripts for
// ffprobe and ffmpeg. The transcode itself runs in process-video.media.test.ts.

const OUTSIDE_EMAIL = 'tester@elsewhere.test';

let dir = '';

/** Bytes with no video magic number: neither 'ftyp' at byte 4 nor the EBML header at byte 0. */
function noise(length: number): Uint8Array {
  const bytes = new Uint8Array(randomBytes(length));
  bytes[0] = 0;
  bytes[4] = 0;
  return bytes;
}

/** An ISO BMFF header ('ftyp' at byte 4) and zeros: passes the magic-number check only. */
function mp4Head(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  bytes.set(new TextEncoder().encode('\0\0\0\x18ftypisom'), 0);
  return bytes;
}

/** Stand-ins that each leave a file named after themselves when run, and exit 1. */
async function markingTools(): Promise<{ env: Record<string, string>; ran: () => string[] }> {
  const folder = await mkdtemp(join(dir, 'tools-'));
  const probe = await standInTool(folder, 'ffprobe', `: > '${folder}/ffprobe.ran'\nexit 1`);
  const ffmpeg = await standInTool(folder, 'ffmpeg', `: > '${folder}/ffmpeg.ran'\nexit 1`);
  return {
    env: { FFPROBE_PATH: probe, FFMPEG_PATH: ffmpeg },
    ran: () => ['ffprobe', 'ffmpeg'].filter((name) => existsSync(join(folder, `${name}.ran`))),
  };
}

function run(fixture: PostVideo, overrides: RunJobOverrides = {}): Promise<RunJobResult> {
  return runJob(mediaProcessVideo, fixture.payload, overrides);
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

async function queuedFor(
  queue: 'uploads.cleanup' | 'notify.event',
  id: string,
): Promise<unknown[]> {
  return (await peekQueue(queue))
    .map((job) => job.data)
    .filter((data) => JSON.stringify(data).includes(id));
}

async function outsideSeen(): Promise<boolean> {
  const [row] = await getTestDb().execute<{ enabled: boolean }>(
    sql`select enabled from app_flags where key = 'outside_media_seen'`,
    'objects',
  );
  if (row === undefined) {
    throw new Error('The outside_media_seen row is missing.');
  }
  return row.enabled;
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

/** The refusal outcome every permanent failure shares (photo step 13). */
async function expectFailed(
  fixture: PostVideo,
  result: RunJobResult,
  reason: string,
): Promise<void> {
  expect(result.outcome).toBe('completed');
  expect((await postRow(fixture.post.id)).status).toBe('failed');
  expect(await listTestKeys('media', postPrefix(fixture.post.id))).toEqual([]);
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
  expect(events('media.failed').filter((line) => line['mediaId'] === fixture.media.id)).toEqual([
    expect.objectContaining({
      level: 'warn',
      target: 'post_media',
      reason,
      postId: fixture.post.id,
      mediaId: fixture.media.id,
    }),
  ]);
  expect((await mediaRow(fixture.media.id)).width).toBeNull();
}

beforeAll(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), 'process-video-int-')));
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await resetStorage();
  captureLogs().clear();
});

describe('J-media.process for a post video, before any tool runs', () => {
  it('a missing row does nothing', async () => {
    const clock = new FakeClock();
    const tools = await markingTools();

    const result = await runJob(
      mediaProcessVideo,
      { target: 'post_media', mediaId: newId() },
      { clock, env: tools.env },
    );

    expect(result.outcome).toBe('completed');
    expect(events('media.skipped')).toEqual([
      expect.objectContaining({ target: 'post_media', reason: 'not_found' }),
    ]);
    expect(tools.ran()).toEqual([]);
    expect(await peekQueue('notify.event')).toEqual([]);
    expect(await peekQueue('uploads.cleanup')).toEqual([]);
  });

  it('a photo on the video queue is skipped', async () => {
    const clock = new FakeClock();
    const post = await insertPost(getTestDb(), { status: 'processing' });
    const photo = await insertPostMedia(getTestDb(), {
      postId: post.id,
      kind: 'image',
      unfinished: true,
    });

    const result = await runJob(
      mediaProcessVideo,
      { target: 'post_media', mediaId: photo.id },
      { clock },
    );

    expect(result.outcome).toBe('completed');
    expect(events('media.skipped')).toEqual([
      expect.objectContaining({ target: 'post_media', reason: 'wrong_queue' }),
    ]);
    expect((await postRow(post.id)).status).toBe('processing');
  });

  it('bad magic bytes are refused before any tool runs', async () => {
    const clock = new FakeClock();
    const fixture = await insertPostVideo(clock, noise(4096));
    const tools = await markingTools();
    const classifier = new FakeClassifier();

    const result = await run(fixture, { clock, env: tools.env, classifier });

    await expectFailed(fixture, result, 'bad_type');
    expect(tools.ran()).toEqual([]);
    expect(classifier.calls).toEqual([]);
    // The original's hash was recorded before the refusal.
    expect((await uploadRow(fixture.upload.id)).bytes).toBe(4096);
  });

  it('a playlist uploaded as video/mp4 is rejected before ffmpeg runs', async () => {
    const clock = new FakeClock();
    const playlist = new TextEncoder().encode(
      '#EXTM3U\n#EXT-X-VERSION:3\nhttps://example.test/a.ts\n',
    );
    const fixture = await insertPostVideo(clock, playlist);
    const tools = await markingTools();

    const result = await run(fixture, { clock, env: tools.env });

    await expectFailed(fixture, result, 'bad_type');
    expect(tools.ran()).toEqual([]);
  });

  it('a WebM declared as video/mp4 is refused by its magic number', async () => {
    const clock = new FakeClock();
    const webm = new Uint8Array(256);
    webm.set([0x1a, 0x45, 0xdf, 0xa3], 0);
    const fixture = await insertPostVideo(clock, webm);
    const tools = await markingTools();

    await expectFailed(fixture, await run(fixture, { clock, env: tools.env }), 'bad_type');
    expect(tools.ran()).toEqual([]);
  });

  it('spawn is called with env {} and -protocol_whitelist file', async () => {
    const clock = new FakeClock();
    const fixture = await insertPostVideo(clock, mp4Head(2048));
    const folder = await mkdtemp(join(dir, 'record-'));
    const probe = await standInTool(folder, 'ffprobe', recordingBody(join(folder, 'probe')));
    const jobId = newId();

    const result = await run(fixture, {
      clock,
      env: { FFPROBE_PATH: probe },
      job: { id: jobId },
    });

    await expectFailed(fixture, result, 'bad_container');
    expect(foreignVariables(await readFile(join(folder, 'probe.env'), 'utf8'))).toEqual([]);
    const args = (await readFile(join(folder, 'probe.args'), 'utf8')).trim().split('\n');
    expect(args).toEqual([
      '-v',
      'error',
      '-protocol_whitelist',
      'file',
      '-print_format',
      'json',
      '-show_format',
      '-show_streams',
      'in',
    ]);
    const scratch = scratchDirOf(jobId);
    expect((await readFile(join(folder, 'probe.cwd'), 'utf8')).trim()).toBe(
      join(await realpath(tmpdir()), 'media', jobId),
    );
    expect(existsSync(scratch)).toBe(false);
  });

  it('an exact block-list match is refused before any tool runs', async () => {
    const clock = new FakeClock();
    const bytes = mp4Head(3000);
    await insertMediaHashBlock(getTestDb(), {
      sha256: createHash('sha256').update(bytes).digest('hex'),
    });
    const fixture = await insertPostVideo(clock, bytes);
    const tools = await markingTools();

    const result = await run(fixture, { clock, env: tools.env });

    await expectFailed(fixture, result, 'blocklist_exact');
    expect(tools.ran()).toEqual([]);
    const [flag, ...others] = await flagsOf(fixture.media.id);
    expect(others).toEqual([]);
    expect(flag).toMatchObject({
      targetType: 'post_media',
      source: 'hash',
      label: 'blocklist_exact',
      verdict: 'hold',
      resolution: 'removed',
    });
    expect(flag?.resolvedAt).not.toBeNull();
    // A block-list refusal's original leaves no trash copy (D-491, D-757).
    expect(await listTestKeys('media', 'trash/')).toEqual([]);
    expect(events('media.deleted').map((line) => line['reason'])).toEqual(['restricted']);
  });

  it('an object over its limit is refused after the head', async () => {
    const clock = new FakeClock();
    const fixture = await insertPostVideo(clock, mp4Head(2000), { maxBytes: 1000 });
    const tools = await markingTools();

    await expectFailed(fixture, await run(fixture, { clock, env: tools.env }), 'too_large');
    expect(tools.ran()).toEqual([]);
    expect((await uploadRow(fixture.upload.id)).sha256).toBeNull();
  });

  it('an object stored with another type than the upload declared is refused', async () => {
    const clock = new FakeClock();
    const tools = await markingTools();
    const stored = await insertPostVideo(clock, mp4Head(512), { stored: 'video/webm' });

    await expectFailed(stored, await run(stored, { clock, env: tools.env }), 'bad_type');
    expect(tools.ran()).toEqual([]);
  });

  it('the first outside upload is recorded for a video', async () => {
    const clock = new FakeClock();
    expect(await outsideSeen()).toBe(false);
    const outsider = await insertUser(getTestDb(), { email: OUTSIDE_EMAIL });
    const fixture = await insertPostVideo(clock, mp4Head(512), { author: outsider });
    const media = await getTestBucket('media');
    await media.client.send(
      new DeleteObjectCommand({ Bucket: media.bucket, Key: fixture.upload.key }),
    );

    const result = await run(fixture, { clock });

    expect(result.outcome).toBe('completed');
    expect((await postRow(fixture.post.id)).status).toBe('failed');
    expect(events('media.failed')).toEqual([expect.objectContaining({ reason: 'missing' })]);
    expect(await outsideSeen()).toBe(true);
  });

  it('a removed post is left alone', async () => {
    const clock = new FakeClock();
    const author = await insertUser(getTestDb());
    const post = await insertPost(getTestDb(), { authorId: author.id, status: 'removed' });
    const fixture = await insertPostVideo(clock, noise(1024), { author, post });
    const before = { post: await postRow(post.id), media: await mediaRow(fixture.media.id) };
    const tools = await markingTools();

    expect((await run(fixture, { clock, env: tools.env })).outcome).toBe('completed');

    expect(await postRow(post.id)).toEqual(before.post);
    expect(await mediaRow(fixture.media.id)).toEqual(before.media);
    expect(await getTestObject('media', fixture.upload.key)).not.toBeNull();
    expect(await peekQueue('uploads.cleanup')).toEqual([]);
    expect(tools.ran()).toEqual([]);
  });

  it('is idempotent', async () => {
    const clock = new FakeClock();
    const fixture = await insertPostVideo(clock, noise(2048));
    const tools = await markingTools();

    const first = await run(fixture, { clock, env: tools.env });
    clock.advance(60_000);
    const second = await run(fixture, { clock, env: tools.env });

    expect([first.outcome, second.outcome]).toEqual(['completed', 'completed']);
    // One refusal: one cleanup, one notice, one failure line.
    await expectFailed(fixture, second, 'bad_type');
    expect(tools.ran()).toEqual([]);
  });

  it('a tool that cannot start is retried, and the last attempt fails the post', async () => {
    const clock = new FakeClock();
    const fixture = await insertPostVideo(clock, mp4Head(512));
    const env = { FFPROBE_PATH: join(dir, 'no-such-ffprobe') };
    const jobId = newId();

    const early = await run(fixture, { clock, env, retryCount: 0, job: { id: jobId } });
    expect(early.outcome).toBe('failed');
    expect(early.error).toMatchObject({ name: 'RetryableJobError', reason: 'tool_start' });
    expect((await postRow(fixture.post.id)).status).toBe('processing');
    expect(await getTestObject('media', fixture.upload.key)).not.toBeNull();
    expect(await peekQueue('uploads.cleanup')).toEqual([]);
    expect(existsSync(scratchDirOf(jobId))).toBe(false);

    const last = await run(fixture, { clock, env, retryCount: 2, job: { id: jobId } });
    expect(last.outcome).toBe('failed');
    expect((await postRow(fixture.post.id)).status).toBe('failed');
    expect(events('media.failed')).toEqual([
      expect.objectContaining({ reason: 'retries_exhausted', mediaId: fixture.media.id }),
    ]);
    expect(await queuedFor('uploads.cleanup', fixture.post.id)).toHaveLength(1);
    expect(existsSync(scratchDirOf(jobId))).toBe(false);
  });

  it('an unreachable bucket is retried and leaves the post processing', async () => {
    const clock = new FakeClock();
    const fixture = await insertPostVideo(clock, mp4Head(512));

    const result = await run(fixture, { clock, media: await unreachableBucket(), retryCount: 0 });

    expect(result.outcome).toBe('failed');
    expect((await postRow(fixture.post.id)).status).toBe('processing');
    expect(events('media.failed')).toEqual([]);
  });
});
