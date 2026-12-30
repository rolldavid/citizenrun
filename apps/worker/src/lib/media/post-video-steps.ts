import { isExactBlocked, isNearBlocked, uploads } from '@citizenrun/db';
import type { MediaRowUpdate } from '@citizenrun/db';
import { eq } from 'drizzle-orm';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { JobContext } from '../../context.ts';
import { RetryableJobError } from '../../jobs/types.ts';
import { ObjectTooLargeError, headObject, putObject } from '../bucket-ops.ts';
import { holdLabel, videoBand } from './classifier-bands.ts';
import { ClassifierError, maxScores } from './classifier.ts';
import type { ClassifierScores } from './classifier.ts';
import { frameCount, selectFrames } from './frames.ts';
import type { PhotoOutput, ProcessedPhoto } from './photo.ts';
import { outputNamed, processedPhoto } from './post-photo-steps.ts';
import { DERIVATIVE_CACHE_CONTROL, MediaRefused } from './post-steps.ts';
import type { MediaSource, NextStep, PostUpload, Screened } from './post-steps.ts';
import { ToolAbortedError, ToolStartError, ToolTimeoutError, runTool } from './spawn.ts';
import type { ToolResult } from './spawn.ts';
import { downloadToFile, fileDigest } from './video-io.ts';
import {
  ProbeSchema,
  checkProbe,
  durationOf,
  framesArgs,
  posterArgs,
  probeArgs,
  sniffVideo,
  transcodeArgs,
  videoFamilyOfContentType,
  videoStreams,
} from './video.ts';
import type { Probe } from './video.ts';

// Steps 1 to 8 of a post video (J-media.process), the same before the post exists and after. Every
// tool runs in the job's scratch folder with an empty environment; the folder is removed whatever
// happens. They write the upload's size and hash and nothing else to the database. No log line,
// error or payload carries a path, a key, a hash, a score or a tool's output.

export type VideoJobOptions = { probeTimeoutMs: number; transcodeTimeoutMs: number };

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

type Tool = 'probe' | 'ffmpeg';

/** A video converted in its scratch folder. */
export type OpenedVideo = {
  dir: string;
  output: { width: number; height: number; durationMs: number };
  poster: ProcessedPhoto;
  large: PhotoOutput;
  small: PhotoOutput;
  originalSha256: string;
};

/** The scratch folder of one job: `<os.tmpdir()>/media/<job id>`. */
export function scratchDirOf(jobId: string): string {
  return join(tmpdir(), 'media', jobId);
}

// Step 1: the upload is this author's post video, and its object is there, small enough and of
// its declared allowed type (D-248).
async function checkedUpload(ctx: JobContext, source: MediaSource): Promise<PostUpload> {
  const { upload } = source;
  if (
    upload === null ||
    upload.purpose !== (source.purpose ?? 'post') ||
    upload.userId !== source.ownerId ||
    upload.kind !== 'video'
  ) {
    throw new MediaRefused('missing');
  }
  const head = await headObject(ctx.storage.media, upload.key, ctx.signal);
  if (head === null) {
    throw new MediaRefused('missing');
  }
  if (head.size > upload.maxBytes) {
    throw new MediaRefused('too_large');
  }
  if (head.contentType !== upload.contentType || !VIDEO_CONTENT_TYPES.has(upload.contentType)) {
    throw new MediaRefused('bad_type');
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
    throw new MediaRefused('undecodable');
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
    throw new MediaRefused('undecodable');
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
      throw new MediaRefused('undecodable');
    }
  }
  return processedPhoto(await readFile(path));
}

// The frames of video step 7, one every 2 seconds from 0 s, ceil(duration / 2) of them (TC-20).
async function readFrames(
  ctx: JobContext,
  dir: string,
  durationMs: number,
  timeoutMs: number,
): Promise<Uint8Array[]> {
  const result = await tool(ctx, 'ffmpeg', framesArgs(OUTPUT, FRAME_PATTERN), dir, timeoutMs);
  if (result.code !== 0) {
    throw new MediaRefused('undecodable');
  }
  let names: string[];
  try {
    names = await selectFrames(dir, frameCount(durationMs));
  } catch {
    throw new MediaRefused('undecodable');
  }
  const frames: Uint8Array[] = [];
  for (const name of names) {
    frames.push(await readFile(join(dir, name)));
  }
  return frames;
}

/**
 * Step 1, then `work` in the job's scratch folder, which is removed in `finally` after a pass, a
 * refusal, a timeout or a shutdown alike.
 */
export async function withPostVideo<T>(
  ctx: JobContext,
  source: MediaSource,
  work: (upload: PostUpload, dir: string) => Promise<T>,
): Promise<T> {
  const upload = await checkedUpload(ctx, source);
  const dir = scratchDirOf(ctx.job.id);
  await mkdir(dir, { recursive: true });
  try {
    return await work(upload, dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Video steps 2 to 6: the original downloaded, checked and converted, and its poster. */
export async function openPostVideo(
  ctx: JobContext,
  upload: PostUpload,
  dir: string,
  options: VideoJobOptions,
  next: NextStep,
): Promise<OpenedVideo | 'blocked'> {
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
      throw new MediaRefused('too_large');
    }
    throw error;
  }
  if (original === null) {
    throw new MediaRefused('missing');
  }
  await ctx.db
    .update(uploads)
    .set({ bytes: original.bytes, sha256: original.sha256 })
    .where(eq(uploads.id, upload.id));
  if (await isExactBlocked(ctx.db, original.sha256)) {
    return 'blocked';
  }

  // Step 3 (CTL-06): the magic number agrees with the declared type before any tool runs.
  const declared = videoFamilyOfContentType(upload.contentType);
  if (declared === null || sniffVideo(original.head) !== declared) {
    throw new MediaRefused('bad_type');
  }

  // Step 4: the bounded probe and D-251's rules.
  const probe = parsedProbe(
    await tool(ctx, 'probe', probeArgs(INPUT), dir, options.probeTimeoutMs),
  );
  if (probe === null) {
    throw new MediaRefused('bad_container');
  }
  const verdict = checkProbe(probe);
  if (!verdict.ok) {
    throw new MediaRefused(verdict.reason);
  }
  await next();

  // Step 5: the transcode, killed at its limit; HDR is tone-mapped to SDR.
  const transcoded = await tool(
    ctx,
    'ffmpeg',
    transcodeArgs(INPUT, OUTPUT, verdict.hdr),
    dir,
    options.transcodeTimeoutMs,
  );
  if (transcoded.code !== 0) {
    throw new MediaRefused('undecodable');
  }
  const output = await probeOutput(ctx, dir, options.probeTimeoutMs);
  await next();

  // Step 6: the poster through the photo function.
  const poster = await makePoster(ctx, dir, options.transcodeTimeoutMs);
  return {
    dir,
    output,
    poster,
    large: outputNamed(poster, '1080.jpg'),
    small: outputNamed(poster, '320.jpg'),
    originalSha256: original.sha256,
  };
}

/** The frames a converted video is looked at by. */
export function readVideoFrames(
  ctx: JobContext,
  opened: OpenedVideo,
  timeoutMs: number,
): Promise<Uint8Array[]> {
  return readFrames(ctx, opened.dir, opened.output.durationMs, timeoutMs);
}

/**
 * Video step 7: the frames, then the near block-list match on the poster, else the video band over
 * the frames and the poster in one batch. No frame ever goes to the AI service and there is no
 * ai_review band for a video (D-279, INV-10). Throws ClassifierError when a score is missing.
 */
export async function screenPostVideo(
  ctx: JobContext,
  opened: OpenedVideo,
  timeoutMs: number,
): Promise<Screened> {
  return screenVideoFrames(ctx, opened, await readVideoFrames(ctx, opened, timeoutMs));
}

/** Video step 7 over frames that were read before. */
export async function screenVideoFrames(
  ctx: JobContext,
  opened: OpenedVideo,
  frames: readonly Uint8Array[],
): Promise<Screened> {
  if (await isNearBlocked(ctx.db, opened.poster.dhash)) {
    return {
      band: 'blocklist_near',
      hold: { source: 'hash', label: 'blocklist_near', blurred: true },
      scores: null,
    };
  }
  const images = [...frames, opened.large.bytes];
  const scores = await ctx.classifier.score(images, ctx.signal);
  if (scores.length !== images.length) {
    throw new ClassifierError('a score is missing');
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

/** The size and hash of the converted file. */
export function videoDigest(opened: OpenedVideo): Promise<{ bytes: number; sha256: string }> {
  return fileDigest(join(opened.dir, OUTPUT));
}

/** Step 8: at the medium's keys; a retry overwrites the same objects. */
export async function writePostVideo(
  ctx: JobContext,
  keys: { object: string; poster: string; thumb: string },
  opened: OpenedVideo,
  bytes: number,
  cacheControl = DERIVATIVE_CACHE_CONTROL,
): Promise<void> {
  await putObject(
    ctx.storage.media,
    keys.object,
    createReadStream(join(opened.dir, OUTPUT)),
    { contentType: 'video/mp4', cacheControl, contentLength: bytes },
    ctx.signal,
  );
  for (const [key, photo] of [
    [keys.poster, opened.large],
    [keys.thumb, opened.small],
  ] as const) {
    await putObject(
      ctx.storage.media,
      key,
      photo.bytes,
      { contentType: 'image/jpeg', cacheControl },
      ctx.signal,
    );
  }
}

/** What a converted video records on its medium. */
export function videoRowUpdate(
  opened: OpenedVideo,
  sha256: string,
  scores: ClassifierScores | null,
): MediaRowUpdate {
  return {
    width: opened.output.width,
    height: opened.output.height,
    durationMs: opened.output.durationMs,
    blurhash: opened.poster.blurhash,
    nsfwScore: scores?.nsfw ?? null,
    nsflScore: scores?.nsfl ?? null,
    originalSha256: opened.originalSha256,
    sha256,
    dhash: opened.poster.dhash,
  };
}
