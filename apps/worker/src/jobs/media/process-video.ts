import { uploads } from '@citizenrun/db';
import { eq } from 'drizzle-orm';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { JobContext } from '../../context.ts';
import { ObjectTooLargeError, headObject, putObject } from '../../lib/bucket-ops.ts';
import { isExactBlocked, isNearBlocked } from '../../lib/media/blocklist.ts';
import { holdLabel, videoBand } from '../../lib/media/classifier-bands.ts';
import { ClassifierError, maxScores } from '../../lib/media/classifier.ts';
import type { ClassifierScores } from '../../lib/media/classifier.ts';
import { decidePost } from '../../lib/media/decide-post.ts';
import { frameCount, selectFrames } from '../../lib/media/frames.ts';
import { noteOutsideMedia } from '../../lib/media/outside-media.ts';
import { PhotoRejected, processPhoto } from '../../lib/media/photo.ts';
import type { PhotoOutput, ProcessedPhoto } from '../../lib/media/photo.ts';
import {
  decideContextOf,
  deleteOriginal,
  failPostMedia,
  loadPostMediaTarget,
  passedWithoutHold,
  recordMediaOutcome,
  refuseExactBlocked,
  writeDerivatives,
} from '../../lib/media/post-media.ts';
import type { MediaFailureReason, MediaHold, PostMediaTarget } from '../../lib/media/post-media.ts';
import {
  ToolAbortedError,
  ToolStartError,
  ToolTimeoutError,
  runTool,
} from '../../lib/media/spawn.ts';
import type { ToolResult } from '../../lib/media/spawn.ts';
import { downloadToFile, fileDigest } from '../../lib/media/video-io.ts';
import {
  PROBE_TIMEOUT_MS,
  ProbeSchema,
  TRANSCODE_TIMEOUT_MS,
  checkProbe,
  durationOf,
  framesArgs,
  posterArgs,
  probeArgs,
  sniffVideo,
  transcodeArgs,
  videoFamilyOfContentType,
  videoStreams,
} from '../../lib/media/video.ts';
import type { Probe } from '../../lib/media/video.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import type { JobDefinition } from '../types.ts';
import { RetryableJobError } from '../types.ts';

// J-media.process for a post video (video steps 1 to 9, which reuse post photo steps 1, 2, 4 and
// 11 to 14; D-251, D-279, CTL-06, CTL-59, CTL-63, CTL-67, INV-10, INV-41). Every
// tool runs in the job's scratch folder with an empty environment; the folder is removed whatever
// happens. No log line, error or payload carries a path, a key, a hash, a score, a tool's output
// or the author's email.

export type VideoJobOptions = { probeTimeoutMs: number; transcodeTimeoutMs: number };

// D-249: derivatives never change under their key.
const DERIVATIVE_CACHE_CONTROL = 'public, max-age=31536000, immutable';
// D-248: the video types an upload may declare.
const VIDEO_CONTENT_TYPES: ReadonlySet<string> = new Set([
  'video/mp4',
  'video/quicktime',
  'video/webm',
]);
// The scratch folder's files, all relative to it.
const INPUT = 'in';
const OUTPUT = '720.mp4';
const POSTER_SOURCE = 'poster_src.jpg';
const FRAME_PATTERN = 'frame_%03d.jpg';
const MS_PER_S = 1000;

type Upload = NonNullable<PostMediaTarget['upload']>;
type Band = 'pass' | 'admin_only' | 'blocklist_near';
type Screened = { band: Band; hold: MediaHold | null; scores: ClassifierScores | null };

/** A failure no retry can fix: the post fails (photo step 13) and the job returns. */
class VideoRefused extends Error {
  override readonly name = 'VideoRefused';
  readonly reason: MediaFailureReason;

  constructor(reason: MediaFailureReason) {
    super(reason);
    this.reason = reason;
  }
}

/** How far one attempt got. */
type Progress = {
  /** The medium's row and the post decision are committed: nothing is left to fail. */
  recorded: boolean;
  /** The classifier failed on the last attempt and the video is held for it (CTL-59). */
  classifierHeld: boolean;
};

type Tool = 'probe' | 'ffmpeg';

/** The scratch folder of one job: `<os.tmpdir()>/media/<job id>`. */
export function scratchDirOf(jobId: string): string {
  return join(tmpdir(), 'media', jobId);
}

// Step 1: the upload is this author's post video, and its object is there, small enough and of
// its declared allowed type (D-248).
async function checkedUpload(ctx: JobContext, target: PostMediaTarget): Promise<Upload> {
  const { upload } = target;
  if (
    upload === null ||
    upload.purpose !== 'post' ||
    upload.userId !== target.author.id ||
    upload.kind !== 'video'
  ) {
    throw new VideoRefused('missing');
  }
  const head = await headObject(ctx.storage.media, upload.key, ctx.signal);
  if (head === null) {
    throw new VideoRefused('missing');
  }
  if (head.size > upload.maxBytes) {
    throw new VideoRefused('too_large');
  }
  if (head.contentType !== upload.contentType || !VIDEO_CONTENT_TYPES.has(upload.contentType)) {
    throw new VideoRefused('bad_type');
  }
  return upload;
}

/** The job's work for one tool run, its failures mapped to the job's retry reasons (04 video step 9). */
async function tool(
  ctx: JobContext,
  kind: Tool,
  args: readonly string[],
  dir: string,
  timeoutMs: number,
): Promise<ToolResult> {
  const command = kind === 'probe' ? ctx.env.FFPROBE_PATH : ctx.env.FFMPEG_PATH;
  try {
    return await runTool(command, args, { cwd: dir, timeoutMs, signal: ctx.signal });
  } catch (error) {
    if (error instanceof ToolTimeoutError) {
      throw new RetryableJobError(kind === 'probe' ? 'probe_timeout' : 'transcode_timeout');
    }
    if (error instanceof ToolAbortedError) {
      throw new RetryableJobError('shutdown');
    }
    if (error instanceof ToolStartError) {
      throw new RetryableJobError('tool_start');
    }
    throw error;
  }
}

/** A probe's JSON, or null when the tool failed or wrote something else. */
function parsedProbe(result: ToolResult): Probe | null {
  if (result.code !== 0) {
    return null;
  }
  let json: unknown;
  try {
    json = JSON.parse(result.stdout);
  } catch {
    return null;
  }
  const parsed = ProbeSchema.safeParse(json);
  return parsed.success ? parsed.data : null;
}

/** The transcoded file's size and duration, from its own probe. */
async function probeOutput(
  ctx: JobContext,
  dir: string,
  timeoutMs: number,
): Promise<{ width: number; height: number; durationMs: number }> {
  const probe = parsedProbe(await tool(ctx, 'probe', probeArgs(OUTPUT), dir, timeoutMs));
  const [stream] = probe === null ? [] : videoStreams(probe);
  if (probe === null || stream === undefined) {
    throw new VideoRefused('undecodable');
  }
  const { width, height } = stream;
  // The stream's own duration; the format's when the stream states none.
  const durationS =
    stream.duration === undefined ? durationOf(probe, stream) : Number(stream.duration);
  if (
    width === undefined ||
    height === undefined ||
    durationS === null ||
    !Number.isFinite(durationS) ||
    durationS <= 0
  ) {
    throw new VideoRefused('undecodable');
  }
  return { width, height, durationMs: Math.round(durationS * MS_PER_S) };
}

/** True when the file exists and holds at least one byte. */
async function hasBytes(path: string): Promise<boolean> {
  try {
    return (await stat(path)).size > 0;
  } catch {
    return false;
  }
}

// Video step 6: the poster at 0.5 s; a clip shorter than that takes its first frame.
async function makePoster(
  ctx: JobContext,
  dir: string,
  timeoutMs: number,
): Promise<ProcessedPhoto> {
  const seeked = await tool(ctx, 'ffmpeg', posterArgs(OUTPUT, POSTER_SOURCE, true), dir, timeoutMs);
  const path = join(dir, POSTER_SOURCE);
  if (seeked.code !== 0 || !(await hasBytes(path))) {
    const first = await tool(
      ctx,
      'ffmpeg',
      posterArgs(OUTPUT, POSTER_SOURCE, false),
      dir,
      timeoutMs,
    );
    if (first.code !== 0 || !(await hasBytes(path))) {
      throw new VideoRefused('undecodable');
    }
  }
  try {
    return await processPhoto(await readFile(path), 'post');
  } catch (error) {
    if (error instanceof PhotoRejected) {
      throw new VideoRefused(error.reason);
    }
    throw error;
  }
}

function outputNamed(photo: ProcessedPhoto, name: PhotoOutput['name']): PhotoOutput {
  const found = photo.outputs.find((output) => output.name === name);
  if (found === undefined) {
    throw new VideoRefused('undecodable');
  }
  return found;
}

// Video step 7: the frames, one every 2 seconds from 0 s, ceil(duration / 2) of them (TC-20).
async function readFrames(
  ctx: JobContext,
  dir: string,
  durationMs: number,
  timeoutMs: number,
): Promise<Uint8Array[]> {
  const result = await tool(ctx, 'ffmpeg', framesArgs(OUTPUT, FRAME_PATTERN), dir, timeoutMs);
  if (result.code !== 0) {
    throw new VideoRefused('undecodable');
  }
  let names: string[];
  try {
    names = await selectFrames(dir, frameCount(durationMs));
  } catch {
    throw new VideoRefused('undecodable');
  }
  const frames: Uint8Array[] = [];
  for (const name of names) {
    frames.push(await readFile(join(dir, name)));
  }
  return frames;
}

// Video step 7: the frames, then the near block-list match on the poster, else the video band over
// the frames and the poster in one batch. No frame ever goes to the AI service and there is no
// ai_review band for a video (D-279, INV-10).
async function screen(
  ctx: JobContext,
  dir: string,
  durationMs: number,
  poster: ProcessedPhoto,
  large: PhotoOutput,
  timeoutMs: number,
  progress: Progress,
): Promise<Screened> {
  const frames = await readFrames(ctx, dir, durationMs, timeoutMs);
  if (await isNearBlocked(ctx.db, poster.dhash)) {
    return {
      band: 'blocklist_near',
      hold: { source: 'hash', label: 'blocklist_near', blurred: true },
      scores: null,
    };
  }
  const images = [...frames, large.bytes];
  let scores: ClassifierScores[];
  try {
    scores = await ctx.classifier.score(images, ctx.signal);
    if (scores.length !== images.length) {
      throw new ClassifierError('a score is missing');
    }
  } catch (error) {
    if (!(error instanceof ClassifierError) || ctx.signal.aborted) {
      throw error;
    }
    if (!ctx.job.isFinalAttempt) {
      throw new RetryableJobError('classifier');
    }
    // CTL-59: never published unscored; held for the admin, and the job still reaches ops.dead.
    progress.classifierHeld = true;
    return {
      band: 'admin_only',
      hold: { source: 'image', label: 'classifier_error', blurred: true },
      scores: null,
    };
  }
  const highest = maxScores(scores);
  if (videoBand(scores) === 'admin_only') {
    return {
      band: 'admin_only',
      hold: { source: 'image', label: holdLabel(highest), blurred: true },
      scores: highest,
    };
  }
  return { band: 'pass', hold: null, scores: highest };
}

// Video steps 2 to 9 for a medium not yet finished, inside the scratch folder.
async function processInDir(
  ctx: JobContext,
  target: PostMediaTarget,
  upload: Upload,
  dir: string,
  options: VideoJobOptions,
  progress: Progress,
): Promise<void> {
  const started = performance.now();
  const { media } = target;

  // Step 2: the original streamed to the folder, hashed, then the exact block-list (D-353).
  let original: Awaited<ReturnType<typeof downloadToFile>>;
  try {
    original = await downloadToFile(
      ctx.storage.media,
      upload.key,
      join(dir, INPUT),
      upload.maxBytes,
      ctx.signal,
    );
  } catch (error) {
    if (error instanceof ObjectTooLargeError) {
      throw new VideoRefused('too_large');
    }
    throw error;
  }
  if (original === null) {
    throw new VideoRefused('missing');
  }
  await ctx.db
    .update(uploads)
    .set({ bytes: original.bytes, sha256: original.sha256 })
    .where(eq(uploads.id, upload.id));
  if (await isExactBlocked(ctx.db, original.sha256)) {
    await refuseExactBlocked(ctx, target);
    return;
  }

  // Step 3 (CTL-06): the magic number agrees with the declared type before any tool runs.
  const declared = videoFamilyOfContentType(upload.contentType);
  if (declared === null || sniffVideo(original.head) !== declared) {
    throw new VideoRefused('bad_type');
  }

  // Step 4: the bounded probe and D-251's rules.
  const probe = parsedProbe(
    await tool(ctx, 'probe', probeArgs(INPUT), dir, options.probeTimeoutMs),
  );
  if (probe === null) {
    throw new VideoRefused('bad_container');
  }
  const verdict = checkProbe(probe);
  if (!verdict.ok) {
    throw new VideoRefused(verdict.reason);
  }
  await ctx.touch();

  // Step 5: the transcode, killed at its limit; HDR is tone-mapped to SDR.
  const transcoded = await tool(
    ctx,
    'ffmpeg',
    transcodeArgs(INPUT, OUTPUT, verdict.hdr),
    dir,
    options.transcodeTimeoutMs,
  );
  if (transcoded.code !== 0) {
    throw new VideoRefused('undecodable');
  }
  const output = await probeOutput(ctx, dir, options.probeTimeoutMs);
  await ctx.touch();

  // Steps 6 and 7: the poster through the photo function, then the screen.
  const poster = await makePoster(ctx, dir, options.transcodeTimeoutMs);
  const large = outputNamed(poster, '1080.jpg');
  const small = outputNamed(poster, '320.jpg');
  if (media.posterKey === null || media.thumbKey === null) {
    throw new Error('A post video row has no poster or thumbnail key.');
  }
  const screened = await screen(
    ctx,
    dir,
    output.durationMs,
    poster,
    large,
    options.transcodeTimeoutMs,
    progress,
  );
  await ctx.touch();

  // Step 8: at the keys the route wrote on the row; a retry overwrites the same objects.
  const outputPath = join(dir, OUTPUT);
  const digest = await fileDigest(outputPath);
  const posterKey = media.posterKey;
  const thumbKey = media.thumbKey;
  await writeDerivatives(ctx, target, async () => {
    await putObject(
      ctx.storage.media,
      media.objectKey,
      createReadStream(outputPath),
      {
        contentType: 'video/mp4',
        cacheControl: DERIVATIVE_CACHE_CONTROL,
        contentLength: digest.bytes,
      },
      ctx.signal,
    );
    for (const [key, photo] of [
      [posterKey, large],
      [thumbKey, small],
    ] as const) {
      await putObject(
        ctx.storage.media,
        key,
        photo.bytes,
        { contentType: 'image/jpeg', cacheControl: DERIVATIVE_CACHE_CONTROL },
        ctx.signal,
      );
    }
  });

  await recordMediaOutcome(
    ctx,
    target,
    {
      width: output.width,
      height: output.height,
      durationMs: output.durationMs,
      blurhash: poster.blurhash,
      nsfwScore: screened.scores?.nsfw ?? null,
      nsflScore: screened.scores?.nsfl ?? null,
      originalSha256: original.sha256,
      sha256: digest.sha256,
      dhash: poster.dhash,
    },
    screened.hold,
    false,
    upload.platform,
  );
  progress.recorded = true;

  // Step 9: only a committed pass deletes the original; a held video keeps it (D-281).
  if (screened.hold === null) {
    await deleteOriginal(ctx, upload);
  }
  ctx.log.info('media.processed', {
    target: 'post_media',
    mediaId: media.id,
    band: screened.band,
    ms: Math.round(performance.now() - started),
    platform: upload.platform,
  });
}

// Steps 1 to 9 for a medium not yet finished: the checks on the head, then the scratch folder,
// removed in `finally` after a pass, a refusal, a timeout or a shutdown alike.
async function processUnfinished(
  ctx: JobContext,
  target: PostMediaTarget,
  options: VideoJobOptions,
  progress: Progress,
): Promise<void> {
  const upload = await checkedUpload(ctx, target);
  const dir = scratchDirOf(ctx.job.id);
  await mkdir(dir, { recursive: true });
  try {
    await processInDir(ctx, target, upload, dir, options, progress);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// A medium already finished by an earlier run: the decision, and the original of a passed video
// whose delete a crash cut off.
async function finishDone(ctx: JobContext, target: PostMediaTarget): Promise<void> {
  const decide = await decideContextOf(ctx, target.upload?.platform);
  await ctx.db.transaction((tx) => decidePost(tx, target.post.id, decide));
  const { upload } = target;
  if (
    upload !== null &&
    upload.objectDeletedAt === null &&
    upload.userId === target.author.id &&
    upload.purpose === 'post' &&
    (await passedWithoutHold(ctx.db, target.media.id))
  ) {
    await deleteOriginal(ctx, upload);
  }
}

async function handleVideo(
  payload: { target: 'post_media'; mediaId: string },
  ctx: JobContext,
  options: VideoJobOptions,
): Promise<void> {
  const target = await loadPostMediaTarget(ctx.db, payload.mediaId);
  if (target === null) {
    ctx.log.info('media.skipped', { target: 'post_media', reason: 'not_found' });
    return;
  }
  if (
    target.post.status === 'removed' ||
    target.post.status === 'failed' ||
    target.author.status === 'deleting'
  ) {
    return;
  }
  if (target.media.kind !== 'video') {
    ctx.log.info('media.skipped', { target: 'post_media', reason: 'wrong_queue' });
    return;
  }
  // D-556: before any refusal, so a video that is then refused still counts.
  await noteOutsideMedia(ctx.db, target.author, ctx.flags);
  if (target.media.width !== null) {
    await finishDone(ctx, target);
    return;
  }

  const progress: Progress = { recorded: false, classifierHeld: false };
  try {
    try {
      await processUnfinished(ctx, target, options, progress);
    } catch (error) {
      if (error instanceof VideoRefused) {
        await failPostMedia(ctx, target, error.reason);
        return;
      }
      throw error;
    }
  } catch (error) {
    // Photo step 14: the last attempt fails the post unless its medium was already recorded.
    if (ctx.job.isFinalAttempt && !progress.recorded) {
      try {
        await failPostMedia(ctx, target, 'retries_exhausted');
      } catch {
        // The job goes to ops.dead, which alerts.
      }
    }
    if (ctx.signal.aborted && !(error instanceof RetryableJobError)) {
      throw new RetryableJobError('shutdown');
    }
    throw error;
  }
  if (progress.classifierHeld) {
    ctx.log.error('media.classifier_error', { target: 'post_media', mediaId: target.media.id });
    throw new RetryableJobError('classifier');
  }
}

/** J-media.process for post videos, with the probe and transcode bounds a test may shorten. */
export function createMediaProcessVideo(
  options: Partial<VideoJobOptions> = {},
): JobDefinition<'media.process.video'> {
  const bounds: VideoJobOptions = {
    probeTimeoutMs: options.probeTimeoutMs ?? PROBE_TIMEOUT_MS,
    transcodeTimeoutMs: options.transcodeTimeoutMs ?? TRANSCODE_TIMEOUT_MS,
  };
  return {
    name: 'media.process.video',
    queue: QUEUE_OPTIONS['media.process.video'].queue,
    work: QUEUE_OPTIONS['media.process.video'].work,
    handle: (payload, ctx) => handleVideo(payload, ctx, bounds),
  };
}

/** J-media.process on the video queue, one video at a time (D-238). */
export const mediaProcessVideo: JobDefinition<'media.process.video'> = createMediaProcessVideo();
