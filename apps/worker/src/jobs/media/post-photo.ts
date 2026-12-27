import { decidePost } from '@citizenrun/db';
import { postMediaKeys } from '@citizenrun/shared/storage';
import type { JobContext } from '../../context.ts';
import { awaitEarly, callOffEarly, runEarly } from '../../lib/media/early-media.ts';
import { noteOutsideMedia } from '../../lib/media/outside-media.ts';
import {
  decideContextOf,
  deleteOriginal,
  failPostMedia,
  holdForKnownMaterial,
  loadPostMediaTarget,
  passedWithoutHold,
  recordMediaOutcome,
  refuseExactBlocked,
  writeDerivatives,
} from '../../lib/media/post-media.ts';
import type { PostMediaTarget } from '../../lib/media/post-media.ts';
import {
  openPostPhoto,
  photoRowUpdate,
  screenPostPhoto,
  writePostPhoto,
} from '../../lib/media/post-photo-steps.ts';
import { MediaRefused, screenOrHold } from '../../lib/media/post-steps.ts';
import type { NextStep, Progress } from '../../lib/media/post-steps.ts';
import { RetryableJobError } from '../types.ts';

// J-media.process for a post photo (post photo steps 1 to 14; CTL-06, CTL-59, CTL-61, CTL-63,
// CTL-67, INV-10, INV-41). No log line, error or payload carries a key, a URL, a hash, a score or
// the author's email.

// The longest wait for an early run of the same photo, which takes about a second in all.
const EARLY_WAIT_MS = 1500;

const goOn: NextStep = () => Promise.resolve();

// The photo was checked and converted before the post was made: its result is recorded as this
// job's own. False when the job has to do the work.
async function takeEarly(
  ctx: JobContext,
  target: PostMediaTarget,
  progress: Progress,
): Promise<boolean> {
  const early = await awaitEarly(ctx, target, EARLY_WAIT_MS);
  if (early.kind === 'running' && target.upload !== null) {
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

// Steps 2 to 11 for a medium not yet finished.
async function processUnfinished(
  ctx: JobContext,
  target: PostMediaTarget,
  progress: Progress,
): Promise<void> {
  const started = performance.now();
  const { media, upload } = target;
  if (await takeEarly(ctx, target, progress)) {
    return;
  }
  const opened = await openPostPhoto(ctx, { upload, ownerId: target.author.id }, media.id, goOn);
  if (opened === 'blocked') {
    await refuseExactBlocked(ctx, target);
    return;
  }
  if (opened === 'known_material') {
    await holdForKnownMaterial(ctx, target);
    return;
  }
  if (media.thumbKey === null || upload === null) {
    throw new Error('A post photo row has no thumbnail key.');
  }
  const screened = await screenOrHold(ctx, progress, () => screenPostPhoto(ctx, opened));

  // Step 9: at the keys the route wrote on the row.
  const keys = { object: media.objectKey, thumb: media.thumbKey };
  await writeDerivatives(ctx, target, () => writePostPhoto(ctx, keys, opened));

  await recordMediaOutcome(
    ctx,
    target,
    photoRowUpdate(opened, screened.scores),
    screened.hold,
    screened.band === 'ai_review',
    upload.platform,
  );
  progress.recorded = true;

  // Step 11: only a committed pass deletes the original; a held photo keeps it (D-281).
  if (screened.hold === null) {
    await deleteOriginal(ctx, upload);
  }
  ctx.log.info('media.processed', {
    target: 'post_media',
    mediaId: media.id,
    band: screened.band,
    ms: Math.round(performance.now() - started),
  });
}

/**
 * J-media.process for a photo whose post does not exist yet: the same steps, recorded only when the
 * photo is clean.
 */
export async function processEarlyPhoto(
  payload: { target: 'upload'; uploadId: string },
  ctx: JobContext,
): Promise<void> {
  await runEarly(ctx, payload.uploadId, 'photo', async ({ source, mediaId, next, finish }) => {
    // Once a real matcher is in place, a match on a photo that is never posted would have no post
    // to hold: such a photo is looked at only after its post, as every photo was before.
    if (ctx.knownMaterial.matchesNothing !== true) {
      return;
    }
    const opened = await openPostPhoto(ctx, source, mediaId, next);
    if (opened === 'blocked' || opened === 'known_material') {
      return;
    }
    const screened = await screenPostPhoto(ctx, opened);
    if (screened.band !== 'pass') {
      return;
    }
    await finish(photoRowUpdate(opened, screened.scores), (keys) =>
      writePostPhoto(ctx, postMediaKeys(keys.postId, keys.mediaId, 'image'), opened),
    );
  });
}

// A medium already finished by an earlier run: the decision, and the original of a passed photo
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

/** J-media.process for one post photo. */
export async function processPostPhoto(
  payload: { target: 'post_media'; mediaId: string },
  ctx: JobContext,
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
  if (target.media.kind === 'video') {
    ctx.log.info('media.skipped', { target: 'post_media', reason: 'wrong_queue' });
    return;
  }
  // D-556: before any refusal, so a photo that is then blocked still counts.
  await noteOutsideMedia(ctx.db, target.author, ctx.flags);
  if (target.media.width !== null) {
    await finishDone(ctx, target);
    return;
  }

  const progress: Progress = { recorded: false, classifierHeld: false };
  try {
    try {
      await processUnfinished(ctx, target, progress);
    } catch (error) {
      if (error instanceof MediaRefused) {
        await failPostMedia(ctx, target, error.reason);
        return;
      }
      throw error;
    }
  } catch (error) {
    // Step 14: the last attempt fails the post unless its medium was already recorded.
    if (ctx.job.isFinalAttempt && !progress.recorded) {
      try {
        await failPostMedia(ctx, target, 'retries_exhausted');
      } catch {
        // The job goes to ops.dead, which alerts.
      }
    }
    if (ctx.signal.aborted) {
      throw new RetryableJobError('shutdown');
    }
    throw error;
  }
  if (progress.classifierHeld) {
    ctx.log.error('media.classifier_error', { target: 'post_media', mediaId: target.media.id });
    throw new RetryableJobError('classifier');
  }
}
