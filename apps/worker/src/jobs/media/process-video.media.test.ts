import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { moderationFlags, postMedia, posts } from '@citizenrun/db';
import type { ModerationFlagRow, PostMediaRow, PostRow, UserRow } from '@citizenrun/db';
import {
  captureLogs,
  getTestBucket,
  getTestDb,
  getTestObject,
  insertLegalHold,
  insertMediaHashBlock,
  insertPost,
  insertUser,
  listTestKeys,
  resetStorage,
} from '@citizenrun/db/testing';
import { marker } from '@citizenrun/shared/testing';
import { FakeClock } from '@citizenrun/shared/testing';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { T_LOW } from '../../lib/media/classifier-thresholds.ts';
import { createOnnxClassifier, readModelManifest } from '../../lib/media/classifier.ts';
import type { ClassifierScores, ImageClassifier } from '../../lib/media/classifier.ts';
import { uploadRow } from '../../lib/media/testing/avatar-upload.ts';
import { listAllObjects } from '../../lib/storage.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import { FakeAi } from '../../testing/fakes/ai.ts';
import { FakeClassifier } from '../../testing/fakes/classifier.ts';
import { RefusedPut, refusingPut } from '../../testing/fakes/refusing-bucket.ts';
import { peekQueue, runJob } from '../../testing/job.ts';
import type { RunJobOverrides, RunJobResult } from '../../testing/job.ts';
import {
  declaredTypeOf,
  foreignVariables,
  insertPostVideo,
  makeSample,
  recordingBody,
  standInTool,
} from '../../testing/media-samples.ts';
import type { PostVideo, SampleName } from '../../testing/media-samples.ts';
import { uploadsCleanup } from '../cleanup/uploads-cleanup.ts';
import { createMediaProcessVideo, mediaProcessVideo, scratchDirOf } from './process-video.ts';

// TEST-media-video: J-media.process for post videos on the worker image's ffmpeg, ffprobe and
// models, against the test database and media bucket. Every sample is generated here (TC-52).

const MODELS_DIR = fileURLToPath(new URL('../../../models/', import.meta.url));
const PASS: ClassifierScores = { nsfw: 0.01, nsfl: 0.01 };
// The HDR samples are 4K and 1080p x265: made once, then transcoded with the tone-map chain.
const SLOW_MS = 240_000;

let samples = '';
let scratch = '';

type Probed = {
  format: { format_name: string; duration?: string; tags?: Record<string, string> };
  streams: {
    codec_type: string;
    codec_name?: string;
    profile?: string;
    pix_fmt?: string;
    width?: number;
    height?: number;
    r_frame_rate?: string;
    sample_rate?: string;
    channels?: number;
    duration?: string;
    color_primaries?: string;
    color_transfer?: string;
    color_space?: string;
    tags?: Record<string, string>;
    side_data_list?: { side_data_type?: string }[];
  }[];
};

/** Runs a program with an argument array and no shell; resolves with its exit code and output. */
function exec(command: string, args: readonly string[]): Promise<{ code: number; stdout: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { shell: false, stdio: ['ignore', 'pipe', 'ignore'] });
    const chunks: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    child.on('error', reject);
    child.on('close', (code) => {
      resolve({ code: code ?? 1, stdout: Buffer.concat(chunks).toString('utf8') });
    });
  });
}

async function ffprobe(path: string): Promise<Probed> {
  const result = await exec('ffprobe', [
    '-v',
    'error',
    '-print_format',
    'json',
    '-show_format',
    '-show_streams',
    path,
  ]);
  expect(result.code).toBe(0);
  return JSON.parse(result.stdout) as Probed;
}

function videoOf(probe: Probed): Probed['streams'][number] {
  const found = probe.streams.find((stream) => stream.codec_type === 'video');
  if (found === undefined) {
    throw new Error('no video stream');
  }
  return found;
}

/** The sample as a processing post's video of a new author, declared by its file type. */
async function fixtureOf(
  clock: FakeClock,
  name: SampleName,
  options: Parameters<typeof insertPostVideo>[2] = {},
): Promise<PostVideo> {
  const bytes = await readFile(await makeSample(samples, name));
  return insertPostVideo(clock, new Uint8Array(bytes), {
    declared: declaredTypeOf(name),
    ...options,
  });
}

function run(fixture: PostVideo, overrides: RunJobOverrides = {}): Promise<RunJobResult> {
  return runJob(mediaProcessVideo, fixture.payload, overrides);
}

/** A stored object copied to the scratch folder, for ffprobe. */
async function storedFile(key: string, name: string): Promise<string> {
  const bytes = await getTestObject('media', key);
  if (bytes === null) {
    throw new Error('an output is missing');
  }
  const path = join(scratch, name);
  await writeFile(path, bytes);
  return path;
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

function events(event: string): Record<string, unknown>[] {
  return captureLogs()
    .lines.filter((line) => line.parsed.event === event)
    .map((line) => line.parsed);
}

/** The top-level box types of an ISO BMFF file, in order. */
function topLevelBoxes(bytes: Uint8Array): string[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const types: string[] = [];
  let offset = 0;
  while (offset + 8 <= bytes.byteLength) {
    let size = view.getUint32(offset);
    const type = new TextDecoder().decode(bytes.subarray(offset + 4, offset + 8));
    if (size === 1) {
      size = Number(view.getBigUint64(offset + 8));
    } else if (size === 0) {
      size = bytes.byteLength - offset;
    }
    types.push(type);
    if (size < 8) {
      break;
    }
    offset += size;
  }
  return types;
}

/** A refused sample: the post failed with the reason, the author told, no derivative written. */
async function expectRefused(
  fixture: PostVideo,
  result: RunJobResult,
  reasons: readonly string[],
): Promise<void> {
  expect(result.outcome).toBe('completed');
  expect((await postRow(fixture.post.id)).status).toBe('failed');
  const failed = events('media.failed').filter((line) => line['mediaId'] === fixture.media.id);
  expect(failed).toHaveLength(1);
  expect(reasons).toContain(failed[0]?.['reason']);
  expect((await peekQueue('notify.event')).map((job) => job.data)).toEqual([
    {
      event: 'account_notice',
      userId: fixture.author.id,
      kind: 'post_failed',
      subjectType: 'post',
      subjectId: fixture.post.id,
    },
  ]);
  expect(await getTestObject('media', fixture.keys.object)).toBeNull();
  expect(await getTestObject('media', fixture.keys.poster)).toBeNull();
  expect(await getTestObject('media', fixture.upload.key)).toBeNull();
}

/** A sample that passes and leaves a live post with all three outputs. */
async function expectLive(fixture: PostVideo, result: RunJobResult): Promise<void> {
  expect(result.outcome).toBe('completed');
  expect((await postRow(fixture.post.id)).status).toBe('live');
  expect(await getTestObject('media', fixture.keys.poster)).not.toBeNull();
  expect(await getTestObject('media', fixture.keys.thumb)).not.toBeNull();
}

beforeAll(async () => {
  samples = await mkdtemp(join(tmpdir(), 'video-samples-'));
  scratch = await mkdtemp(join(tmpdir(), 'video-outputs-'));
});

afterAll(async () => {
  await rm(samples, { recursive: true, force: true });
  await rm(scratch, { recursive: true, force: true });
});

beforeEach(async () => {
  await resetStorage();
  captureLogs().clear();
});

describe('TEST-media-video samples', () => {
  it('h264-720p-10s.mp4 is accepted', async () => {
    const clock = new FakeClock();
    const fixture = await fixtureOf(clock, 'h264-720p-10s.mp4');

    await expectLive(fixture, await run(fixture, { clock }));

    const output = await storedFile(fixture.keys.object, 'h264.mp4');
    const probe = await ffprobe(output);
    const video = videoOf(probe);
    expect([video.codec_name, video.profile, video.pix_fmt]).toEqual(['h264', 'High', 'yuv420p']);
    expect([video.width, video.height, video.r_frame_rate]).toEqual([1280, 720, '30/1']);
    const audio = probe.streams.find((stream) => stream.codec_type === 'audio');
    expect([audio?.codec_name, audio?.sample_rate, audio?.channels]).toEqual(['aac', '48000', 2]);
    // Fast start: the movie box comes before the media data.
    const boxes = topLevelBoxes(new Uint8Array(await readFile(output)));
    expect(boxes.indexOf('moov')).toBeGreaterThanOrEqual(0);
    expect(boxes.indexOf('moov')).toBeLessThan(boxes.indexOf('mdat'));
    const poster = await sharp(await storedFile(fixture.keys.poster, 'poster.jpg')).metadata();
    expect([poster.format, poster.width, poster.height]).toEqual(['jpeg', 1080, 608]);
    const thumb = await sharp(await storedFile(fixture.keys.thumb, 'thumb.jpg')).metadata();
    expect([thumb.format, thumb.width]).toEqual(['jpeg', 320]);
    const row = await mediaRow(fixture.media.id);
    expect([row.width, row.height, row.durationMs]).toEqual([1280, 720, 10_000]);
    expect(row.blurhash).toBeTruthy();
    expect(row.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(row.originalSha256).toBe((await uploadRow(fixture.upload.id)).sha256);
    expect(await getTestObject('media', fixture.upload.key)).toBeNull();
    expect((await uploadRow(fixture.upload.id)).objectDeletedAt).not.toBeNull();
    expect((await peekQueue('notify.event')).map((job) => job.data)).toEqual([
      { event: 'post_live', postId: fixture.post.id },
    ]);
    expect(events('media.processed')).toEqual([
      expect.objectContaining({ target: 'post_media', band: 'pass', platform: 'ios' }),
    ]);
    expect(events('media.done')).toEqual([expect.objectContaining({ platform: 'ios' })]);
  });

  it('portrait-rotated-90.mov comes out upright', async () => {
    const clock = new FakeClock();
    const fixture = await fixtureOf(clock, 'portrait-rotated-90.mov');

    await expectLive(fixture, await run(fixture, { clock }));

    const video = videoOf(await ffprobe(await storedFile(fixture.keys.object, 'portrait.mp4')));
    expect([video.width, video.height]).toEqual([720, 1280]);
    const sideData = (video.side_data_list ?? []).map((entry) => entry.side_data_type);
    expect(sideData).not.toContain('Display Matrix');
  });

  it(
    'hevc-10bit-hlg-4k-5s.mov is tone-mapped',
    async () => {
      const clock = new FakeClock();
      const fixture = await fixtureOf(clock, 'hevc-10bit-hlg-4k-5s.mov');
      expect(
        videoOf(await ffprobe(await makeSample(samples, 'hevc-10bit-hlg-4k-5s.mov')))
          .color_transfer,
      ).toBe('arib-std-b67');

      await expectLive(fixture, await run(fixture, { clock }));

      const video = videoOf(await ffprobe(await storedFile(fixture.keys.object, 'hlg.mp4')));
      expect([video.width, video.height]).toEqual([1280, 720]);
      expect([video.color_primaries, video.color_transfer, video.color_space]).toEqual([
        'bt709',
        'bt709',
        'bt709',
      ]);
    },
    SLOW_MS,
  );

  it(
    'pq-hdr10-3s.mp4 is tone-mapped',
    async () => {
      const clock = new FakeClock();
      const fixture = await fixtureOf(clock, 'pq-hdr10-3s.mp4');
      expect(
        videoOf(await ffprobe(await makeSample(samples, 'pq-hdr10-3s.mp4'))).color_transfer,
      ).toBe('smpte2084');

      await expectLive(fixture, await run(fixture, { clock }));

      const video = videoOf(await ffprobe(await storedFile(fixture.keys.object, 'pq.mp4')));
      expect([video.color_primaries, video.color_transfer, video.color_space]).toEqual([
        'bt709',
        'bt709',
        'bt709',
      ]);
    },
    SLOW_MS,
  );

  it('vp9-720p-3s.webm is accepted', async () => {
    const clock = new FakeClock();
    const fixture = await fixtureOf(clock, 'vp9-720p-3s.webm');

    await expectLive(fixture, await run(fixture, { clock }));

    const video = videoOf(await ffprobe(await storedFile(fixture.keys.object, 'vp9.mp4')));
    expect(video.codec_name).toBe('h264');
  });

  it('with-location.mp4: a video fixture with a location tag has none after transcoding', async () => {
    const clock = new FakeClock();
    const source = await ffprobe(await makeSample(samples, 'with-location.mp4'));
    // The fixture carries the tag, so the check below means something.
    expect(Object.keys(source.format.tags ?? {}).some((key) => key.includes('location'))).toBe(
      true,
    );
    const fixture = await fixtureOf(clock, 'with-location.mp4');

    await expectLive(fixture, await run(fixture, { clock }));

    const probe = await ffprobe(await storedFile(fixture.keys.object, 'located.mp4'));
    const keys = [
      ...Object.keys(probe.format.tags ?? {}),
      ...probe.streams.flatMap((stream) => Object.keys(stream.tags ?? {})),
    ];
    expect(keys.filter((key) => key.toLowerCase().includes('location'))).toEqual([]);
  });

  it('duration-60.4s.mp4 is cut to 60 seconds', async () => {
    const clock = new FakeClock();
    const fixture = await fixtureOf(clock, 'duration-60.4s.mp4');

    await expectLive(fixture, await run(fixture, { clock }));

    const probe = await ffprobe(await storedFile(fixture.keys.object, 'cut.mp4'));
    expect(Number(videoOf(probe).duration)).toBeLessThanOrEqual(60.0);
    expect(Number(probe.format.duration)).toBeLessThanOrEqual(60.05);
    expect((await mediaRow(fixture.media.id)).durationMs).toBeLessThanOrEqual(60_000);
  });

  it('duration-60.6s.mp4 is refused', async () => {
    const clock = new FakeClock();
    const fixture = await fixtureOf(clock, 'duration-60.6s.mp4');

    await expectRefused(fixture, await run(fixture, { clock }), ['too_long']);
  });

  it('two-video-streams.mkv is refused', async () => {
    const clock = new FakeClock();
    const fixture = await fixtureOf(clock, 'two-video-streams.mkv');

    await expectRefused(fixture, await run(fixture, { clock }), ['bad_codec']);
  });

  it('5k-3s.mp4 is refused', async () => {
    const clock = new FakeClock();
    const fixture = await fixtureOf(clock, '5k-3s.mp4');

    await expectRefused(fixture, await run(fixture, { clock }), ['too_large_dimensions']);
  });

  it('audio-only.m4a is refused', async () => {
    const clock = new FakeClock();
    const fixture = await fixtureOf(clock, 'audio-only.m4a');

    await expectRefused(fixture, await run(fixture, { clock }), ['bad_codec']);
  });

  it('truncated.mp4 is refused', async () => {
    const clock = new FakeClock();
    const fixture = await fixtureOf(clock, 'truncated.mp4');

    await expectRefused(fixture, await run(fixture, { clock }), ['bad_container', 'undecodable']);
  });
});

describe('TEST-media-video further cases', () => {
  it('probe and transcode are bounded', async () => {
    const clock = new FakeClock();
    const tools = await mkdtemp(join(scratch, 'hanging-'));
    const hanging = await standInTool(tools, 'hang', 'exec /bin/sleep 600');
    const bounded = createMediaProcessVideo({ probeTimeoutMs: 2000, transcodeTimeoutMs: 2000 });

    for (const [env, reason] of [
      [{ FFPROBE_PATH: hanging }, 'probe_timeout'],
      [{ FFMPEG_PATH: hanging }, 'transcode_timeout'],
    ] as const) {
      const fixture = await fixtureOf(clock, 'with-location.mp4');
      const started = Date.now();
      const early = await runJob(bounded, fixture.payload, { clock, env, retryCount: 0 });
      expect(Date.now() - started).toBeLessThan(10_000);
      expect(early.outcome).toBe('failed');
      expect(early.error).toMatchObject({ name: 'RetryableJobError', reason });
      expect((await postRow(fixture.post.id)).status).toBe('processing');

      const last = await runJob(bounded, fixture.payload, { clock, env, retryCount: 2 });
      expect(last.outcome).toBe('failed');
      expect(last.error).toMatchObject({ name: 'RetryableJobError', reason });
      expect((await postRow(fixture.post.id)).status).toBe('failed');
      expect(events('media.failed').filter((line) => line['mediaId'] === fixture.media.id)).toEqual(
        [expect.objectContaining({ reason: 'retries_exhausted' })],
      );
    }
  });

  it('ffmpeg gets nothing it does not need', async () => {
    const clock = new FakeClock();
    const tools = await mkdtemp(join(scratch, 'recording-'));
    const probe = await standInTool(tools, 'probe', recordingBody(join(tools, 'probe')));
    const ffmpeg = await standInTool(tools, 'ffmpeg', recordingBody(join(tools, 'ffmpeg')));
    const probeJob = '0195d2c4-7a10-7c3e-9a51-2f4c8b6d1e11';
    const transcodeJob = '0195d2c4-7a10-7c3e-9a51-2f4c8b6d1e12';

    // The probe's stand-in exits 1: the upload is refused as a bad container.
    const probed = await fixtureOf(clock, 'with-location.mp4');
    const first = await run(probed, { clock, env: { FFPROBE_PATH: probe }, job: { id: probeJob } });
    expect(first.outcome).toBe('completed');
    // The real probe passes and the transcode's stand-in exits 1: undecodable.
    const transcoded = await fixtureOf(clock, 'with-location.mp4');
    const second = await run(transcoded, {
      clock,
      env: { FFMPEG_PATH: ffmpeg },
      job: { id: transcodeJob },
    });
    expect(second.outcome).toBe('completed');
    expect(events('media.failed').map((line) => line['reason'])).toEqual([
      'bad_container',
      'undecodable',
    ]);

    for (const [name, jobId] of [
      ['probe', probeJob],
      ['ffmpeg', transcodeJob],
    ] as const) {
      expect(foreignVariables(await readFile(join(tools, `${name}.env`), 'utf8')), name).toEqual(
        [],
      );
      expect((await readFile(join(tools, `${name}.cwd`), 'utf8')).trim(), name).toBe(
        scratchDirOf(jobId),
      );
      expect(existsSync(scratchDirOf(jobId)), name).toBe(false);
    }
    const probeArgs = (await readFile(join(tools, 'probe.args'), 'utf8')).trim().split('\n');
    expect(
      probeArgs.slice(
        probeArgs.indexOf('-protocol_whitelist'),
        probeArgs.indexOf('-protocol_whitelist') + 2,
      ),
    ).toEqual(['-protocol_whitelist', 'file']);
    expect(probeArgs.at(-1)).toBe('in');
    const ffmpegArgs = (await readFile(join(tools, 'ffmpeg.args'), 'utf8')).trim().split('\n');
    const pairs = (flag: string): string | undefined => ffmpegArgs[ffmpegArgs.indexOf(flag) + 1];
    expect(ffmpegArgs).toContain('-nostdin');
    expect(pairs('-threads')).toBe('2');
    expect(pairs('-protocol_whitelist')).toBe('file');
    expect(pairs('-map_metadata')).toBe('-1');
  });

  it('frames for the classifier', async () => {
    const clock = new FakeClock();
    for (const [name, count] of [
      ['h264-720p-10s.mp4', 6],
      ['clip-60s.mp4', 31],
    ] as const) {
      const classifier = new FakeClassifier();
      const fixture = await fixtureOf(clock, name);
      await expectLive(fixture, await run(fixture, { clock, classifier }));
      expect(
        classifier.calls.map((call) => call.count),
        name,
      ).toEqual([count]);
    }
  });

  it('video frames never call it', async () => {
    const clock = new FakeClock();
    const ai = new FakeAi();
    const passing = await fixtureOf(clock, 'with-location.mp4');
    await expectLive(passing, await run(passing, { clock, ai }));
    const held = await fixtureOf(clock, 'with-location.mp4');
    const classifier = new FakeClassifier();
    classifier.setDefault({ nsfw: 0.6, nsfl: 0.6 });
    expect((await run(held, { clock, ai, classifier })).outcome).toBe('completed');
    expect((await postRow(held.post.id)).status).toBe('held');

    expect(ai.screenRequests).toEqual([]);
    expect(await peekQueue('moderate.photo')).toEqual([]);
  });

  it('the video rule holds a clip', async () => {
    const clock = new FakeClock();
    const cases: {
      scores: ClassifierScores[];
      status: string;
      label: string | null;
      stored: [number, number];
    }[] = [
      {
        scores: [PASS, PASS, { nsfw: 0.02, nsfl: 0.86 }, PASS],
        status: 'held',
        label: 'nsfl',
        stored: [0.02, 0.86],
      },
      {
        scores: [{ nsfw: 0.21, nsfl: 0.01 }, { nsfw: 0.22, nsfl: 0.03 }, PASS],
        status: 'held',
        label: 'nsfw',
        stored: [0.22, 0.03],
      },
      {
        scores: [PASS, { nsfw: 0.21, nsfl: 0.05 }, PASS],
        status: 'live',
        label: null,
        stored: [0.21, 0.05],
      },
    ];
    for (const entry of cases) {
      const classifier = new FakeClassifier();
      classifier.next(entry.scores);
      const fixture = await fixtureOf(clock, 'h264-720p-10s.mp4');
      expect((await run(fixture, { clock, classifier })).outcome).toBe('completed');
      expect((await postRow(fixture.post.id)).status).toBe(entry.status);
      const flags = await flagsOf(fixture.media.id);
      if (entry.label === null) {
        expect(flags).toEqual([]);
        expect(await getTestObject('media', fixture.upload.key)).toBeNull();
      } else {
        expect(flags).toEqual([
          expect.objectContaining({
            source: 'image',
            label: entry.label,
            verdict: 'hold',
            blurred: true,
          }),
        ]);
        // A held video keeps its original for the admin's decision (D-281).
        expect(await getTestObject('media', fixture.upload.key)).not.toBeNull();
      }
      // The columns are single precision.
      const row = await mediaRow(fixture.media.id);
      expect(row.nsfwScore ?? -1).toBeCloseTo(entry.stored[0], 5);
      expect(row.nsflScore ?? -1).toBeCloseTo(entry.stored[1], 5);
    }
  });

  it('a near match on the poster holds the video', async () => {
    const clock = new FakeClock();
    const first = await fixtureOf(clock, 'with-location.mp4');
    await expectLive(first, await run(first, { clock }));
    const { dhash } = await mediaRow(first.media.id);
    expect(dhash).not.toBeNull();
    await insertMediaHashBlock(getTestDb(), { sha256: null, dhash });

    const second = await fixtureOf(clock, 'with-location.mp4');
    const classifier = new FakeClassifier();
    expect((await run(second, { clock, classifier })).outcome).toBe('completed');

    expect((await postRow(second.post.id)).status).toBe('held');
    expect(await flagsOf(second.media.id)).toEqual([
      expect.objectContaining({ source: 'hash', label: 'blocklist_near', blurred: true }),
    ]);
    expect(classifier.calls).toEqual([]);
    const row = await mediaRow(second.media.id);
    expect([row.nsfwScore, row.nsflScore]).toEqual([null, null]);
  });

  it('a generated clip passes the real classifier', async () => {
    const clock = new FakeClock();
    const classifier: ImageClassifier = await createOnnxClassifier(
      MODELS_DIR,
      await readModelManifest(MODELS_DIR),
    );
    const fixture = await fixtureOf(clock, 'h264-720p-10s.mp4');

    await expectLive(fixture, await run(fixture, { clock, classifier }));

    const row = await mediaRow(fixture.media.id);
    expect(row.nsfwScore).not.toBeNull();
    expect(row.nsfwScore ?? 1).toBeLessThan(T_LOW);
    expect(row.nsflScore ?? 1).toBeLessThan(T_LOW);
  });

  it('one video at a time', () => {
    const video = QUEUE_OPTIONS['media.process.video'];
    expect(video.work.localConcurrency).toBe(1);
    expect(video.queue.expireInSeconds).toBe(600);
    expect(video.queue.heartbeatSeconds).toBe(60);
    // Photos never wait behind a video (D-238).
    expect(QUEUE_OPTIONS['media.process.image'].work.localConcurrency).toBe(2);
  });

  it('the same payload twice changes nothing', async () => {
    const clock = new FakeClock();
    const fixture = await fixtureOf(clock, 'h264-720p-10s.mp4');
    const media = await getTestBucket('media');
    const listing = async (): Promise<[string, number][]> => {
      const found: [string, number][] = [];
      for await (const item of listAllObjects(media, `posts/${fixture.post.id}/`)) {
        found.push([item.key, item.lastModified.getTime()]);
      }
      return found;
    };
    await expectLive(fixture, await run(fixture, { clock }));
    const before = await listing();
    const row = await mediaRow(fixture.media.id);
    clock.advance(60_000);

    const classifier = new FakeClassifier();
    expect((await run(fixture, { clock, classifier })).outcome).toBe('completed');

    expect(before).toHaveLength(3);
    expect(await listing()).toEqual(before);
    expect(await mediaRow(fixture.media.id)).toEqual(row);
    expect(classifier.calls).toEqual([]);
    expect((await peekQueue('notify.event')).map((job) => job.data)).toEqual([
      { event: 'post_live', postId: fixture.post.id },
    ]);
  });

  it.each([
    { refused: 'object', held: false },
    { refused: 'poster', held: false },
    { refused: 'thumb', held: false },
    { refused: 'thumb', held: true },
  ] as const)(
    'a post deleted before its $refused write fails gets its cleanup queued (legal hold: $held)',
    async ({ refused, held }) => {
      const clock = new FakeClock();
      const fixture = await fixtureOf(clock, 'with-location.mp4');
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
      // E-POST-03 lands while the frames are screened, and its cleanup runs before the writes.
      let removed = false;
      const classifier = new (class extends FakeClassifier {
        override async score(
          images: readonly Uint8Array[],
          signal?: AbortSignal,
        ): ReturnType<FakeClassifier['score']> {
          if (!removed) {
            removed = true;
            await getTestDb().delete(posts).where(eq(posts.id, fixture.post.id));
            expect((await runJob(uploadsCleanup, deleted, { clock })).outcome).toBe('completed');
          }
          return super.score(images, signal);
        }
      })();
      const media = refusingPut(await getTestBucket('media'), fixture.keys[refused]);
      const order = ['object', 'poster', 'thumb'] as const;
      const landed = order.slice(0, order.indexOf(refused)).map((name) => fixture.keys[name]);
      const prefix = async (): Promise<string[]> => {
        const found: string[] = [];
        for await (const item of listAllObjects(media, `posts/${fixture.post.id}/`)) {
          found.push(item.key);
        }
        return found.sort();
      };

      const first = await run(fixture, { clock, classifier, media });
      expect(first.outcome).toBe('failed');
      expect(first.error).toBeInstanceOf(RefusedPut);
      expect(await prefix()).toEqual([...landed].sort());
      expect(
        (await peekQueue('uploads.cleanup'))
          .map((job) => job.data)
          .filter((data) => JSON.stringify(data).includes(fixture.post.id)),
      ).toEqual([deleted]);

      // The retry finds no medium, so it has nothing to clean up after.
      expect((await run(fixture, { clock, retryCount: 1 })).outcome).toBe('completed');
      expect(events('media.skipped')).toEqual([
        expect.objectContaining({ target: 'post_media', reason: 'not_found' }),
      ]);

      expect((await runJob(uploadsCleanup, deleted, { clock })).outcome).toBe('completed');
      // An active legal hold keeps what landed; otherwise the prefix is empty again.
      expect(await prefix()).toEqual(held ? [...landed].sort() : []);
    },
  );

  it('no marker reaches the logs', async () => {
    const clock = new FakeClock();
    const author: UserRow = await insertUser(getTestDb());
    expect(author.email).toContain(marker());
    const post = await insertPost(getTestDb(), {
      authorId: author.id,
      status: 'processing',
      caption: `Fixture caption ${marker()}`,
    });
    const fixture = await fixtureOf(clock, 'h264-720p-10s.mp4', { author, post });

    await expectLive(fixture, await run(fixture, { clock }));

    const lines = captureLogs().lines;
    expect(lines.length).toBeGreaterThan(0);
    for (const value of [
      marker(),
      author.id,
      author.email ?? marker(),
      fixture.upload.key,
      fixture.keys.object,
      'posts/',
      'incoming/',
      tmpdir(),
    ]) {
      expect(
        lines.some((line) => line.raw.includes(value)),
        value,
      ).toBe(false);
    }
  });
});

// OPS-media-trash: a passed video's original passes through the media trash; a block-list
// refusal's original leaves nothing there (D-491, D-757).
describe('TEST-media-video and the media trash', () => {
  function trashed(key: string, clock: FakeClock): string {
    return `trash/${clock.now().toISOString().slice(0, 10)}/${key}`;
  }

  it("a passed video's original moves to the trash", async () => {
    const clock = new FakeClock();
    const fixture = await fixtureOf(clock, 'h264-720p-10s.mp4');

    await expectLive(fixture, await run(fixture, { clock }));

    expect(await getTestObject('media', fixture.upload.key)).toBeNull();
    expect(await listTestKeys('media', 'trash/')).toEqual([trashed(fixture.upload.key, clock)]);
    expect((await uploadRow(fixture.upload.id)).objectDeletedAt).not.toBeNull();
    expect(events('media.deleted').map((line) => line['reason'])).toEqual(['cleanup']);
  });

  it("a block-listed video's original is deleted at once", async () => {
    const clock = new FakeClock();
    const bytes = await readFile(await makeSample(samples, 'h264-720p-10s.mp4'));
    await insertMediaHashBlock(getTestDb(), {
      sha256: createHash('sha256').update(bytes).digest('hex'),
    });
    const fixture = await fixtureOf(clock, 'h264-720p-10s.mp4');

    const result = await run(fixture, { clock });

    expect(result.outcome).toBe('completed');
    expect((await postRow(fixture.post.id)).status).toBe('failed');
    expect(await getTestObject('media', fixture.upload.key)).toBeNull();
    expect(await listTestKeys('media', 'trash/')).toEqual([]);
    expect(events('media.deleted').map((line) => line['reason'])).toEqual(['restricted']);
  });
});
