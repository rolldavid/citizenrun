import { moderationFlags, uploads, users } from '@citizenrun/db';
import { newId } from '@citizenrun/shared';
import { avatarKeys } from '@citizenrun/shared/storage';
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';
import {
  ObjectTooLargeError,
  getObjectBytes,
  headObject,
  putObject,
} from '../../lib/bucket-ops.ts';
import { deleteMediaObjects } from '../../lib/media-delete.ts';
import type { MediaDeleteReason } from '../../lib/media-delete.ts';
import { finishAvatarPass, hasNewerAvatar, promoteAvatar } from '../../lib/media/avatar-pass.ts';
import { isExactBlocked, isNearBlocked } from '../../lib/media/blocklist.ts';
import { holdLabel, imageBand } from '../../lib/media/classifier-bands.ts';
import { ClassifierError } from '../../lib/media/classifier.ts';
import { noteOutsideMedia } from '../../lib/media/outside-media.ts';
import { PhotoRejected, processPhoto, sha256Of } from '../../lib/media/photo.ts';
import type { PhotoOutput, ProcessedPhoto } from '../../lib/media/photo.ts';
import { familyOfContentType, sniffImage } from '../../lib/media/sniff.ts';
import { RetryableJobError } from '../types.ts';

// J-media.process for an avatar (CTL-59, CTL-60, CTL-63): re-encode the upload into two
// squares, screen it, and make it the user's avatar, or hold it pending for the admin. No log
// line, error or payload carries a key, a URL, a hash, a score or the user's email.

export type AvatarTarget = { target: 'avatar'; userId: string; uploadId: string };

/** Why an avatar upload was refused for good, or why its last attempt gave up. */
export type AvatarFailReason =
  | 'missing'
  | 'too_large'
  | 'bad_type'
  | 'unsupported_format'
  | 'undecodable'
  | 'too_many_pixels'
  | 'retries_exhausted';

/** A held avatar's flag: its source, label and whether others see it blurred in the queue. */
type AvatarHold =
  | { source: 'image'; label: 'nsfw' | 'nsfl'; blurred: boolean }
  | { source: 'image'; label: 'classifier_error'; blurred: true }
  | { source: 'hash'; label: 'blocklist_near'; blurred: true };

// D-249: derivatives never change under their key.
const DERIVATIVE_CACHE_CONTROL = 'public, max-age=31536000, immutable';
const DERIVATIVE_CONTENT_TYPE = 'image/jpeg';
// D-248: the photo types an upload may declare.
const PHOTO_CONTENT_TYPES: ReadonlySet<string> = new Set(['image/jpeg', 'image/png', 'image/webp']);
// The magic numbers of CTL-06 lie in the first 12 bytes.
const SNIFF_BYTES = 12;

type Upload = {
  id: string;
  userId: string;
  key: string;
  purpose: string;
  contentType: string;
  maxBytes: number;
  consumedAt: Date | null;
  objectDeletedAt: Date | null;
};

type Avatar = {
  userId: string;
  upload: Upload;
  keys: { small: string; large: string };
  /** The user's role and email, for the first outside upload (D-556). */
  uploader: { role: string; email: string | null };
  pendingKey: string | null;
};

/** How far one attempt got: derivatives written, then made the avatar, or held for review. */
type Progress = { written: boolean; promoted: boolean; held: boolean };

/** A failure no retry can fix; the job records it and returns. */
class AvatarRefused extends Error {
  override readonly name = 'AvatarRefused';
  readonly reason: AvatarFailReason;

  constructor(reason: AvatarFailReason) {
    super(reason);
    this.reason = reason;
  }
}

async function markOriginalDeleted(ctx: JobContext, uploadId: string): Promise<void> {
  await ctx.db
    .update(uploads)
    .set({ objectDeletedAt: ctx.now() })
    .where(and(eq(uploads.id, uploadId), isNull(uploads.objectDeletedAt)));
}

// CTL-63 "Upload original": the original goes once it passed, failed or was refused. A block-list
// refusal deletes it at once with no trash copy (D-491, D-757); every other case passes it through
// the media trash (OPS-media-trash).
async function deleteOriginal(
  ctx: JobContext,
  upload: Upload,
  reason: Extract<MediaDeleteReason, 'cleanup' | 'restricted'>,
): Promise<void> {
  await deleteMediaObjects(ctx.storage.media, [upload.key], reason, {
    now: ctx.now(),
    log: ctx.log,
    signal: ctx.signal,
  });
  await markOriginalDeleted(ctx, upload.id);
}

async function clearPending(ctx: JobContext, avatar: Avatar): Promise<void> {
  await ctx.db
    .update(users)
    .set({ avatarPendingKey: null })
    .where(and(eq(users.id, avatar.userId), eq(users.avatarPendingKey, avatar.keys.small)));
}

// An open hold on the user's avatar: the upload is already held for the admin or the second look.
async function avatarHeld(ctx: JobContext, userId: string): Promise<boolean> {
  // index: moderation_flags_target
  const [row] = await ctx.db.execute<{ found: boolean }>(
    sql`select exists (
          select 1 from moderation_flags
          where target_type = 'user' and target_id = ${userId}::uuid and field = 'avatar'
            and verdict = 'hold' and resolved_at is null
        ) as found`,
    'objects',
  );
  return row?.found === true;
}

// Step 1: the user and the upload, or null when the job has nothing to do.
async function load(ctx: JobContext, payload: AvatarTarget): Promise<Avatar | null> {
  const { userId, uploadId } = payload;
  const [user] = await ctx.db
    .select({
      id: users.id,
      status: users.status,
      role: users.role,
      email: users.email,
      avatarKey: users.avatarKey,
      avatarPendingKey: users.avatarPendingKey,
    })
    .from(users)
    .where(eq(users.id, userId));
  const [upload] = await ctx.db
    .select({
      id: uploads.id,
      userId: uploads.userId,
      key: uploads.key,
      purpose: uploads.purpose,
      contentType: uploads.contentType,
      maxBytes: uploads.maxBytes,
      consumedAt: uploads.consumedAt,
      objectDeletedAt: uploads.objectDeletedAt,
    })
    .from(uploads)
    .where(eq(uploads.id, uploadId));
  if (
    user === undefined ||
    upload === undefined ||
    upload.userId !== userId ||
    upload.purpose !== 'avatar'
  ) {
    ctx.log.info('media.skipped', { target: 'avatar', reason: 'not_found' });
    return null;
  }
  // J-account.delete removes everything of an account being deleted.
  if (user.status === 'deleting') {
    return null;
  }
  const avatar: Avatar = {
    userId,
    upload,
    keys: avatarKeys(userId, uploadId),
    uploader: { role: user.role, email: user.email },
    pendingKey: user.avatarPendingKey,
  };
  // Already done: only the original's deletion may be left.
  if (user.avatarKey === avatar.keys.small) {
    if (upload.objectDeletedAt === null) {
      await deleteOriginal(ctx, upload, 'cleanup');
    }
    return null;
  }
  // Already settled: refused, discarded or deleted. A refusal whose pending-key write failed after
  // the original went is finished here, on its retry.
  if (upload.objectDeletedAt !== null) {
    await clearPending(ctx, avatar);
    return null;
  }
  if (await hasNewerAvatar(ctx.db, userId, uploadId)) {
    await ctx.enqueue('uploads.cleanup', { scope: 'avatar', userId, uploadId });
    ctx.log.info('media.superseded', { target: 'avatar' });
    return null;
  }
  return avatar;
}

// Steps 2 and 3 (D-248, CTL-06): the object's size and type, then its bytes and magic number.
async function readOriginal(ctx: JobContext, upload: Upload): Promise<Uint8Array> {
  const head = await headObject(ctx.storage.media, upload.key, ctx.signal);
  if (head === null) {
    throw new AvatarRefused('missing');
  }
  if (head.size > upload.maxBytes) {
    throw new AvatarRefused('too_large');
  }
  if (head.contentType !== upload.contentType || !PHOTO_CONTENT_TYPES.has(upload.contentType)) {
    throw new AvatarRefused('bad_type');
  }
  let bytes: Uint8Array;
  try {
    bytes = await getObjectBytes(ctx.storage.media, upload.key, upload.maxBytes, ctx.signal);
  } catch (error) {
    if (error instanceof ObjectTooLargeError) {
      throw new AvatarRefused('too_large');
    }
    throw error;
  }
  const declared = familyOfContentType(upload.contentType);
  if (declared === null || sniffImage(bytes.subarray(0, SNIFF_BYTES)) !== declared) {
    throw new AvatarRefused('bad_type');
  }
  return bytes;
}

function outputNamed(outputs: readonly PhotoOutput[], name: PhotoOutput['name']): PhotoOutput {
  const found = outputs.find((output) => output.name === name);
  if (found === undefined) {
    throw new AvatarRefused('undecodable');
  }
  return found;
}

// An exact block-list match (D-353): the pending key is cleared and a resolved flag recorded in
// one transaction; the original goes after the commit. When the store refuses the delete, the
// avatar cleanup job deletes it, since nothing points at the upload any more.
async function refuseBlocked(ctx: JobContext, avatar: Avatar): Promise<void> {
  const { userId, upload, keys } = avatar;
  await ctx.db.transaction(async (tx) => {
    await tx
      .update(users)
      .set({ avatarPendingKey: null })
      .where(and(eq(users.id, userId), eq(users.avatarPendingKey, keys.small)));
    await tx.insert(moderationFlags).values({
      id: newId(),
      targetType: 'user',
      targetId: userId,
      field: 'avatar',
      source: 'hash',
      label: 'blocklist_exact',
      verdict: 'hold',
      blurred: false,
      resolvedAt: ctx.now(),
      resolution: 'removed',
    });
  });
  try {
    await deleteOriginal(ctx, upload, 'restricted');
  } catch {
    ctx.log.warn('media.original_delete_failed', { target: 'avatar' });
    await ctx.enqueue('uploads.cleanup', { scope: 'avatar', userId, uploadId: upload.id });
  }
  ctx.log.warn('media.failed', { target: 'avatar', reason: 'blocklist_exact' });
}

// A known-material match (D-280): the legal hold is queued and nothing else happens; the pending
// key and the original stay for J-legal.hold.
async function holdKnownMaterial(ctx: JobContext, avatar: Avatar): Promise<void> {
  await ctx.enqueue(
    'legal.hold',
    {
      holdId: newId(),
      reason: 'ncmec_report',
      targetType: 'user',
      targetId: avatar.userId,
      adminId: null,
    },
    { singletonKey: `known-material:avatar:${avatar.upload.id}` },
  );
  ctx.log.warn('media.known_material', { target: 'avatar' });
}

type Screened = { hold: AvatarHold | null; secondLook: boolean; classifierError: boolean };

// The near block-list match on the difference hash, else the classifier's band on the 1080
// square. Only the ai_review band gets the AI second look (INV-10, D-074).
async function screen(
  ctx: JobContext,
  photo: ProcessedPhoto,
  large: PhotoOutput,
): Promise<Screened> {
  if (await isNearBlocked(ctx.db, photo.dhash)) {
    return {
      hold: { source: 'hash', label: 'blocklist_near', blurred: true },
      secondLook: false,
      classifierError: false,
    };
  }
  let scores;
  try {
    [scores] = await ctx.classifier.score([large.bytes], ctx.signal);
    if (scores === undefined) {
      throw new ClassifierError('no score');
    }
  } catch (error) {
    if (!(error instanceof ClassifierError) || ctx.signal.aborted) {
      throw error;
    }
    if (!ctx.job.isFinalAttempt) {
      throw new RetryableJobError('classifier');
    }
    // Held for the admin, never made current unscored (CTL-59).
    return {
      hold: { source: 'image', label: 'classifier_error', blurred: true },
      secondLook: false,
      classifierError: true,
    };
  }
  switch (imageBand(scores)) {
    case 'pass':
      return { hold: null, secondLook: false, classifierError: false };
    case 'ai_review':
      return {
        hold: { source: 'image', label: 'nsfl', blurred: false },
        secondLook: true,
        classifierError: false,
      };
    case 'admin_only':
      return {
        hold: { source: 'image', label: holdLabel(scores), blurred: true },
        secondLook: false,
        classifierError: false,
      };
  }
}

// A held avatar (CTL-60): it stays pending, others keep the old avatar or the default, and the
// original is kept for the decision. An account being deleted, or a newer avatar that came in
// meanwhile, gets this upload's objects queued for the cleanup job instead.
async function holdAvatar(
  ctx: JobContext,
  avatar: Avatar,
  hold: AvatarHold,
  secondLook: boolean,
): Promise<'held' | 'discarded'> {
  const { userId, upload, keys } = avatar;
  return ctx.db.transaction(async (tx) => {
    const [locked] = await tx
      .select({ status: users.status })
      .from(users)
      .where(eq(users.id, userId))
      .for('update');
    if (
      locked === undefined ||
      locked.status === 'deleting' ||
      (await hasNewerAvatar(tx, userId, upload.id))
    ) {
      await ctx.enqueue(
        'uploads.cleanup',
        { scope: 'avatar', userId, uploadId: upload.id },
        { tx },
      );
      return 'discarded';
    }
    await tx.update(users).set({ avatarPendingKey: keys.small }).where(eq(users.id, userId));
    await tx.insert(moderationFlags).values({
      id: newId(),
      targetType: 'user',
      targetId: userId,
      field: 'avatar',
      source: hold.source,
      label: hold.label,
      verdict: 'hold',
      blurred: hold.blurred,
      resolvedAt: null,
    });
    if (secondLook) {
      await ctx.enqueue(
        'moderate.photo',
        { target: 'avatar', userId, uploadId: upload.id },
        { tx },
      );
    }
    return 'held';
  });
}

// The derivative writes. When one fails while the account is being deleted, the writes before it
// may have landed after J-account.delete emptied the user's prefix, and the retry returns before
// it could clean up after them, so the upload's cleanup is queued before the error goes on.
async function writeDerivatives(
  ctx: JobContext,
  avatar: Avatar,
  write: () => Promise<void>,
): Promise<void> {
  try {
    await write();
  } catch (error) {
    try {
      const [user] = await ctx.db
        .select({ status: users.status })
        .from(users)
        .where(eq(users.id, avatar.userId));
      if (user === undefined || user.status === 'deleting') {
        await ctx.enqueue('uploads.cleanup', {
          scope: 'avatar',
          userId: avatar.userId,
          uploadId: avatar.upload.id,
        });
      }
    } catch {
      ctx.log.warn('media.late_cleanup_failed', { target: 'avatar' });
    }
    throw error;
  }
}

// Steps 2 to 7.
async function processLoaded(ctx: JobContext, avatar: Avatar, progress: Progress): Promise<void> {
  const { upload, keys } = avatar;
  const bytes = await readOriginal(ctx, upload);
  const sha256 = sha256Of(bytes);
  // Step 2, on the original's hash, then the known-material match on its bytes (CTL-59).
  if (await isExactBlocked(ctx.db, sha256)) {
    await refuseBlocked(ctx, avatar);
    return;
  }
  if ((await ctx.knownMaterial(bytes, upload.id)) === 'match') {
    await holdKnownMaterial(ctx, avatar);
    return;
  }
  let photo: ProcessedPhoto;
  try {
    photo = await processPhoto(bytes, 'avatar');
  } catch (error) {
    if (error instanceof PhotoRejected) {
      throw new AvatarRefused(error.reason);
    }
    throw error;
  }
  const large = outputNamed(photo.outputs, '1080.jpg');
  const small = outputNamed(photo.outputs, '320.jpg');
  const screened = await screen(ctx, photo, large);
  // A retry overwrites the same keys.
  progress.written = true;
  await writeDerivatives(ctx, avatar, async () => {
    for (const [key, output] of [
      [keys.large, large],
      [keys.small, small],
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
  if (screened.hold !== null) {
    const held = await holdAvatar(ctx, avatar, screened.hold, screened.secondLook);
    if (held === 'discarded') {
      ctx.log.info('media.superseded', { target: 'avatar' });
      return;
    }
    progress.held = true;
    if (screened.classifierError) {
      ctx.log.error('media.classifier_error', { target: 'avatar' });
      throw new RetryableJobError('classifier');
    }
    return;
  }
  const promoted = await ctx.db.transaction((tx) =>
    promoteAvatar(
      tx,
      { userId: avatar.userId, uploadId: upload.id, size: bytes.byteLength, sha256 },
      ctx.enqueue,
    ),
  );
  if (promoted !== 'promoted') {
    ctx.log.info('media.superseded', { target: 'avatar' });
    return;
  }
  progress.promoted = true;
  await finishAvatarPass(ctx, upload);
}

// Step 7, a permanent failure: the original goes, the pending key is cleared, and the user keeps
// the previous avatar or the default. A bucket error here is retryable and leaves every row as it
// was.
async function refuse(ctx: JobContext, avatar: Avatar, reason: AvatarFailReason): Promise<void> {
  await deleteOriginal(ctx, avatar.upload, 'cleanup');
  await clearPending(ctx, avatar);
  ctx.log.warn('media.failed', { target: 'avatar', reason });
}

// Step 7, the last attempt gives up. Each write is tried on its own, so a bucket that is down
// does not stop the database write; the original is marked deleted only once its delete went
// through. An avatar this attempt already made current has passed: only its original was left.
// Derivatives written for an avatar that never became current go to the cleanup job, as a
// discarded upload's do.
async function giveUp(ctx: JobContext, avatar: Avatar, progress: Progress): Promise<void> {
  try {
    await deleteOriginal(ctx, avatar.upload, 'cleanup');
  } catch {
    // The job goes to ops.dead, which alerts.
  }
  if (progress.promoted) {
    return;
  }
  try {
    await clearPending(ctx, avatar);
  } catch {
    // As above.
  }
  if (progress.written) {
    try {
      await ctx.enqueue('uploads.cleanup', {
        scope: 'avatar',
        userId: avatar.userId,
        uploadId: avatar.upload.id,
      });
    } catch {
      // As above.
    }
  }
  ctx.log.warn('media.failed', { target: 'avatar', reason: 'retries_exhausted' });
}

/** J-media.process for one avatar upload. */
export async function processAvatar(payload: AvatarTarget, ctx: JobContext): Promise<void> {
  const avatar = await load(ctx, payload);
  if (avatar === null) {
    return;
  }
  // D-556: before any refusal, so an avatar that is then blocked still counts.
  await noteOutsideMedia(ctx.db, avatar.uploader, ctx.flags);
  // Already held for the admin or the second look: a rerun changes nothing.
  if (avatar.pendingKey === avatar.keys.small && (await avatarHeld(ctx, avatar.userId))) {
    return;
  }
  const progress: Progress = { written: false, promoted: false, held: false };
  try {
    try {
      await processLoaded(ctx, avatar, progress);
    } catch (error) {
      if (error instanceof AvatarRefused) {
        await refuse(ctx, avatar, error.reason);
        return;
      }
      throw error;
    }
  } catch (error) {
    // A held avatar keeps its pending key and its original for the decision (D-281).
    if (ctx.job.isFinalAttempt && !progress.held) {
      await giveUp(ctx, avatar, progress);
    }
    if (ctx.signal.aborted) {
      throw new RetryableJobError('shutdown');
    }
    throw error;
  }
}
