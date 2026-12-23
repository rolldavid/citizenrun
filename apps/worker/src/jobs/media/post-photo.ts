import { uploads } from '@citizenrun/db';
import { eq } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';
import {
  ObjectTooLargeError,
  getObjectBytes,
  headObject,
  putObject,
} from '../../lib/bucket-ops.ts';
import { isExactBlocked, isNearBlocked } from '../../lib/media/blocklist.ts';
import { holdLabel, imageBand } from '../../lib/media/classifier-bands.ts';
import { ClassifierError } from '../../lib/media/classifier.ts';
import type { ClassifierScores } from '../../lib/media/classifier.ts';
import { decidePost } from '../../lib/media/decide-post.ts';
import { noteOutsideMedia } from '../../lib/media/outside-media.ts';
import { PhotoRejected, processPhoto, sha256Of } from '../../lib/media/photo.ts';
import type { PhotoOutput, ProcessedPhoto } from '../../lib/media/photo.ts';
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
import type { MediaFailureReason, MediaHold, PostMediaTarget } from '../../lib/media/post-media.ts';
import { familyOfContentType, sniffImage } from '../../lib/media/sniff.ts';
import { RetryableJobError } from '../types.ts';

// J-media.process for a post photo (post photo steps 1 to 14; CTL-06, CTL-59, CTL-61, CTL-63,
// CTL-67, INV-10, INV-41). No log line, error or payload carries a key, a URL, a hash, a score or
// the author's email.

// D-249: derivatives never change under their key.
const DERIVATIVE_CACHE_CONTROL = 'public, max-age=31536000, immutable';
const DERIVATIVE_CONTENT_TYPE = 'image/jpeg';
// D-248: the photo types an upload may declare.
const PHOTO_CONTENT_TYPES: ReadonlySet<string> = new Set(['image/jpeg', 'image/png', 'image/webp']);
// The magic numbers of CTL-06 lie in the first 12 bytes.
const SNIFF_BYTES = 12;

type Upload = NonNullable<PostMediaTarget['upload']>;
type Band = 'pass' | 'ai_review' | 'admin_only' | 'blocklist_near';

/** A failure no retry can fix: the post fails (step 13) and the job returns. */
class PostPhotoRefused extends Error {
  override readonly name = 'PostPhotoRefused';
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
  /** The classifier failed on the last attempt and the photo is held for it (CTL-59). */
  classifierHeld: boolean;
};

// Step 2: the upload is this author's post photo, and its object is there, small enough and of
// its declared allowed type (D-248).
async function checkedUpload(ctx: JobContext, target: PostMediaTarget): Promise<Upload> {
  const { upload } = target;
  if (
    upload === null ||
    upload.purpose !== 'post' ||
    upload.userId !== target.author.id ||
    upload.kind !== 'photo'
  ) {
    throw new PostPhotoRefused('missing');
  }
  const head = await headObject(ctx.storage.media, upload.key, ctx.signal);
  if (head === null) {
    throw new PostPhotoRefused('missing');
  }
  if (head.size > upload.maxBytes) {
    throw new PostPhotoRefused('too_large');
  }
  if (head.contentType !== upload.contentType || !PHOTO_CONTENT_TYPES.has(upload.contentType)) {
    throw new PostPhotoRefused('bad_type');
  }
  return upload;
}

// Step 3 (CTL-06): the bytes, at most the upload's limit, and their magic number, before any decode.
async function readOriginal(ctx: JobContext, upload: Upload): Promise<Uint8Array> {
  let bytes: Uint8Array;
  try {
    bytes = await getObjectBytes(ctx.storage.media, upload.key, upload.maxBytes, ctx.signal);
  } catch (error) {
    if (error instanceof ObjectTooLargeError) {
      throw new PostPhotoRefused('too_large');
    }
    throw error;
  }
  const declared = familyOfContentType(upload.contentType);
  if (declared === null || sniffImage(bytes.subarray(0, SNIFF_BYTES)) !== declared) {
    throw new PostPhotoRefused('bad_type');
  }
  return bytes;
}

function outputNamed(photo: ProcessedPhoto, name: PhotoOutput['name']): PhotoOutput {
  const found = photo.outputs.find((output) => output.name === name);
  if (found === undefined) {
    throw new PostPhotoRefused('undecodable');
  }
  return found;
}

type Screened = { band: Band; hold: MediaHold | null; scores: ClassifierScores | null };

// Steps 7 and 8: the near block-list match on the difference hash, else the classifier's band.
// Only the ai_review band gets the AI second look; nothing else reaches it (INV-10, D-074).
async function screen(
  ctx: JobContext,
  photo: ProcessedPhoto,
  large: PhotoOutput,
  progress: Progress,
): Promise<Screened> {
  if (await isNearBlocked(ctx.db, photo.dhash)) {
    return {
      band: 'blocklist_near',
      hold: { source: 'hash', label: 'blocklist_near', blurred: true },
      scores: null,
    };
  }
  let scores: ClassifierScores;
  try {
    const [first] = await ctx.classifier.score([large.bytes], ctx.signal);
    if (first === undefined) {
      throw new ClassifierError('no score');
    }
    scores = first;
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
  const band = imageBand(scores);
  switch (band) {
    case 'pass':
      return { band, hold: null, scores };
    case 'ai_review':
      return { band, hold: { source: 'image', label: 'nsfl', blurred: false }, scores };
    case 'admin_only':
      return { band, hold: { source: 'image', label: holdLabel(scores), blurred: true }, scores };
  }
}

// Steps 2 to 11 for a medium not yet finished.
async function processUnfinished(
  ctx: JobContext,
  target: PostMediaTarget,
  progress: Progress,
): Promise<void> {
  const started = performance.now();
  const { media } = target;
  const upload = await checkedUpload(ctx, target);
  const bytes = await readOriginal(ctx, upload);
  const originalSha256 = sha256Of(bytes);
  await ctx.db
    .update(uploads)
    .set({ bytes: bytes.byteLength, sha256: originalSha256 })
    .where(eq(uploads.id, upload.id));

  // Step 4, on the original's hash: refused for good (D-353).
  if (await isExactBlocked(ctx.db, originalSha256)) {
    await refuseExactBlocked(ctx, target);
    return;
  }
  // Step 5, after the exact block-list (CTL-59): a match stops every other step (D-280).
  if ((await ctx.knownMaterial(bytes, media.id)) === 'match') {
    await holdForKnownMaterial(ctx, target);
    return;
  }

  let photo: ProcessedPhoto;
  try {
    photo = await processPhoto(bytes, 'post');
  } catch (error) {
    if (error instanceof PhotoRejected) {
      throw new PostPhotoRefused(error.reason);
    }
    throw error;
  }
  const large = outputNamed(photo, '1080.jpg');
  const small = outputNamed(photo, '320.jpg');
  if (media.thumbKey === null) {
    throw new Error('A post photo row has no thumbnail key.');
  }
  const screened = await screen(ctx, photo, large, progress);

  // Step 9: at the keys the route wrote on the row; a retry overwrites the same objects.
  const thumbKey = media.thumbKey;
  await writeDerivatives(ctx, target, async () => {
    for (const [key, output] of [
      [media.objectKey, large],
      [thumbKey, small],
    ] as const) {
      await putObject(
        ctx.storage.media,
        key,
        output.bytes,
        { contentType: DERIVATIVE_CONTENT_TYPE, cacheControl: DERIVATIVE_CACHE_CONTROL },
        ctx.signal,
      );
    }
  });

  await recordMediaOutcome(
    ctx,
    target,
    {
      width: large.width,
      height: large.height,
      durationMs: null,
      blurhash: photo.blurhash,
      nsfwScore: screened.scores?.nsfw ?? null,
      nsflScore: screened.scores?.nsfl ?? null,
      originalSha256,
      sha256: large.sha256,
      dhash: photo.dhash,
    },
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
      if (error instanceof PostPhotoRefused) {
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
