import { decidePost } from '@citizenrun/db';
import { postMediaKeys } from '@citizenrun/shared/storage';
import type { JobContext } from '../../context.ts';
import { processChatAttachment } from '../../lib/media/chat-attachment.ts';
import { awaitEarly, callOffEarly, runEarly } from '../../lib/media/early-media.ts';
import { noteOutsideMedia } from '../../lib/media/outside-media.ts';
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
import type { PostMediaTarget } from '../../lib/media/post-media.ts';
import { MediaRefused, screenOrHold } from '../../lib/media/post-steps.ts';
import type { PostUpload, Progress } from '../../lib/media/post-steps.ts';
import {
  openPostVideo,
  screenPostVideo,
  videoDigest,
  videoRowUpdate,
  withPostVideo,
  writePostVideo,
} from '../../lib/media/post-video-steps.ts';
import type { VideoJobOptions } from '../../lib/media/post-video-steps.ts';
import { PROBE_TIMEOUT_MS, TRANSCODE_TIMEOUT_MS } from '../../lib/media/video.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import type { JobDefinition } from '../types.ts';
import { RetryableJobError } from '../types.ts';

export { scratchDirOf } from '../../lib/media/post-video-steps.ts';
export type { VideoJobOptions } from '../../lib/media/post-video-steps.ts';

// J-media.process for a post video (video steps 1 to 9, which reuse post photo steps 1, 2, 4 and
// 11 to 14; D-251, D-279, CTL-06, CTL-59, CTL-63, CTL-67, INV-10, INV-41). No log line, error or
// payload carries a path, a key, a hash, a score, a tool's output or the author's email.

// The longest wait of one attempt for an early run of the same video. With its retries the job
// outlasts any run, which ends with its own job at 600 seconds.
const EARLY_WAIT_MS = 240_000;

// The video was checked and converted before the post was made: its result is recorded as this
// job's own. False when the job has to do the work.
async function takeEarly(
  ctx: JobContext,
  target: PostMediaTarget,
  progress: Progress,
): Promise<boolean> {
  const early = await awaitEarly(ctx, target, EARLY_WAIT_MS);
  if (early.kind === 'running' && target.upload !== null) {
    if (!ctx.job.isFinalAttempt) {
      throw new RetryableJobError('early_running');
    }
    await callOffEarly(ctx, target.upload.id);
  }
  if (early.kind !== 'clean' || target.upload === null) {
    return false;
  }
  await recordMediaOutcome(ctx, target, early.update, null, false, target.upload.platform);
  progress.recorded = true;
  await deleteOriginal(ctx, target.upload);
  return true;
}

// Video steps 2 to 9 for a medium not yet finished, inside the scratch folder.
async function processInDir(
  ctx: JobContext,
  target: PostMediaTarget,
  upload: PostUpload,
  dir: string,
  options: VideoJobOptions,
  progress: Progress,
): Promise<void> {
  const started = performance.now();
  const { media } = target;
  const opened = await openPostVideo(ctx, upload, dir, options, () => ctx.touch());
  if (opened === 'blocked') {
    await refuseExactBlocked(ctx, target);
    return;
  }
  if (media.posterKey === null || media.thumbKey === null) {
    throw new Error('A post video row has no poster or thumbnail key.');
  }
  const screened = await screenOrHold(ctx, progress, () =>
    screenPostVideo(ctx, opened, options.transcodeTimeoutMs),
  );
  await ctx.touch();

  // Step 8: at the keys the route wrote on the row.
  const digest = await videoDigest(opened);
  const keys = { object: media.objectKey, poster: media.posterKey, thumb: media.thumbKey };
  await writeDerivatives(ctx, target, () => writePostVideo(ctx, keys, opened, digest.bytes));

  await recordMediaOutcome(
    ctx,
    target,
    videoRowUpdate(opened, digest.sha256, screened.scores),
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

// Steps 1 to 9 for a medium not yet finished.
async function processUnfinished(
  ctx: JobContext,
  target: PostMediaTarget,
  options: VideoJobOptions,
  progress: Progress,
): Promise<void> {
  if (await takeEarly(ctx, target, progress)) {
    return;
  }
  await withPostVideo(ctx, { upload: target.upload, ownerId: target.author.id }, (upload, dir) =>
    processInDir(ctx, target, upload, dir, options, progress),
  );
}

// A video whose post does not exist yet: the same steps, recorded only when the video is clean.
async function processEarlyVideo(
  payload: { target: 'upload'; uploadId: string },
  ctx: JobContext,
  options: VideoJobOptions,
): Promise<void> {
  // The scratch folder has to outlive the writes, so they happen inside it.
  await runEarly(ctx, payload.uploadId, 'video', ({ source, next, finish }) =>
    withPostVideo(ctx, source, async (upload, dir) => {
      const opened = await openPostVideo(ctx, upload, dir, options, next);
      if (opened === 'blocked') {
        return;
      }
      const screened = await screenPostVideo(ctx, opened, options.transcodeTimeoutMs);
      if (screened.band !== 'pass') {
        return;
      }
      const digest = await videoDigest(opened);
      await finish(
        videoRowUpdate(opened, digest.sha256, screened.scores),
        ({ postId, mediaId }) => {
          const { object, thumb, poster } = postMediaKeys(postId, mediaId, 'video');
          if (poster === null) {
            throw new Error('A video has no poster key.');
          }
          return writePostVideo(ctx, { object, thumb, poster }, opened, digest.bytes);
        },
      );
    }),
  );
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
      if (error instanceof MediaRefused) {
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
    async handle(payload, ctx) {
      switch (payload.target) {
        case 'upload':
          return processEarlyVideo(payload, ctx, bounds);
        case 'chat':
          return processChatAttachment(payload, ctx, bounds);
        case 'post_media':
          return handleVideo(payload, ctx, bounds);
      }
    },
  };
}

/** J-media.process on the video queue, one video at a time (D-238). */
export const mediaProcessVideo: JobDefinition<'media.process.video'> = createMediaProcessVideo();
