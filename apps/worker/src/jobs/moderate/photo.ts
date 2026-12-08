import { SCREEN_PHOTO_MAX_EDGE, ScreenAbortedError } from '@citizenrun/ai';
import type { ScreenPhotoInput, ScreenResult } from '@citizenrun/ai';
import { moderationFlags, postMedia, posts, uploads, users } from '@citizenrun/db';
import type { Tx } from '@citizenrun/db';
import { avatarKeys } from '@citizenrun/shared/storage';
import { and, eq, isNull, sql } from 'drizzle-orm';
import sharp from 'sharp';
import type { JobContext } from '../../context.ts';
import {
  reserveAiSpend,
  settleAiSpend,
  settleUnanswered,
  settlementOf,
} from '../../lib/ai-spend.ts';
import type { AiSpendTarget } from '../../lib/ai-spend.ts';
import { getObjectBytes } from '../../lib/bucket-ops.ts';
import { finishAvatarPass, promoteAvatar } from '../../lib/media/avatar-pass.ts';
import { T_HIGH, T_LOW } from '../../lib/media/classifier-thresholds.ts';
import { decidePost } from '../../lib/media/decide-post.ts';
import { sha256Of } from '../../lib/media/photo.ts';
import { decideContextOf } from '../../lib/media/post-media.ts';
import { insertAiRow, resolveOpenHolds } from '../../lib/moderation/items.ts';
import type { FlagTarget } from '../../lib/moderation/items.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import { PermanentJobError, RetryableJobError } from '../types.ts';
import type { JobDefinition } from '../types.ts';

// J-moderate.photo (D-288, CTL-59, INV-10): the AI second look at a photo the classifier put in
// the mid band (`ai_review`). The guard runs before the switch, the budget and the bucket: an image
// held for a sexual or nudity category, a block-list match, a classifier error or a known-material
// match never reaches the provider (D-074, D-279, D-281). Only a 768-pixel copy of the processed
// 1080 output is sent; the uploaded original never is. A failure leaves the item held for the
// admin. No log line carries a key, a score, the verdict's reason or the uploader.

// The processed output is a 1080-pixel JPEG; 8 MB bounds the read.
const PROCESSED_MAX_BYTES = 8_388_608;
const COPY_JPEG_QUALITY = 80; // D-288

type Hold = { source: string; label: string | null; blurred: boolean };

type PostMediaSubject = {
  target: 'post_media';
  id: string;
  flagTarget: FlagTarget;
  postId: string;
  uploadId: string | null;
  objectKey: string;
  scores: { nsfw: number | null; nsfl: number | null };
};
type AvatarSubject = {
  target: 'avatar';
  id: string;
  flagTarget: FlagTarget;
  userId: string;
  objectKey: string;
  upload: {
    id: string;
    key: string;
    maxBytes: number;
    consumedAt: Date | null;
    bytes: number | null;
    sha256: string | null;
  };
};
type Subject = PostMediaSubject | AvatarSubject;

async function loadPostMedia(ctx: JobContext, mediaId: string): Promise<PostMediaSubject | null> {
  const [row] = await ctx.db
    .select({
      id: postMedia.id,
      postId: postMedia.postId,
      uploadId: postMedia.uploadId,
      objectKey: postMedia.objectKey,
      nsfwScore: postMedia.nsfwScore,
      nsflScore: postMedia.nsflScore,
    })
    .from(postMedia)
    .where(eq(postMedia.id, mediaId));
  if (row === undefined) {
    return null;
  }
  return {
    target: 'post_media',
    id: row.id,
    flagTarget: { targetType: 'post_media', targetId: row.id, field: null },
    postId: row.postId,
    uploadId: row.uploadId,
    objectKey: row.objectKey,
    scores: { nsfw: row.nsfwScore, nsfl: row.nsflScore },
  };
}

// The avatar while it is still the user's pending one; null when superseded or the account is
// being deleted.
async function loadAvatar(
  ctx: JobContext,
  payload: { userId: string; uploadId: string },
): Promise<AvatarSubject | null> {
  const { userId, uploadId } = payload;
  const keys = avatarKeys(userId, uploadId);
  const [user] = await ctx.db
    .select({ status: users.status, avatarPendingKey: users.avatarPendingKey })
    .from(users)
    .where(eq(users.id, userId));
  if (user === undefined || user.status === 'deleting' || user.avatarPendingKey !== keys.small) {
    return null;
  }
  const [upload] = await ctx.db
    .select({
      id: uploads.id,
      userId: uploads.userId,
      key: uploads.key,
      maxBytes: uploads.maxBytes,
      consumedAt: uploads.consumedAt,
      bytes: uploads.bytes,
      sha256: uploads.sha256,
    })
    .from(uploads)
    .where(eq(uploads.id, uploadId));
  if (upload === undefined || upload.userId !== userId) {
    return null;
  }
  return {
    target: 'avatar',
    id: uploadId,
    flagTarget: { targetType: 'user', targetId: userId, field: 'avatar' },
    userId,
    objectKey: keys.large,
    upload,
  };
}

async function openHolds(db: JobContext['db'] | Tx, target: FlagTarget): Promise<Hold[]> {
  // index: moderation_flags_target
  return db
    .select({
      source: moderationFlags.source,
      label: moderationFlags.label,
      blurred: moderationFlags.blurred,
    })
    .from(moderationFlags)
    .where(
      and(
        eq(moderationFlags.targetType, target.targetType),
        eq(moderationFlags.targetId, target.targetId),
        sql`${moderationFlags.field} is not distinct from ${target.field}::text`,
        eq(moderationFlags.verdict, 'hold'),
        isNull(moderationFlags.resolvedAt),
      ),
    );
}

/**
 * Step 2: the only open hold is the classifier's mid-band one (`image`, `nsfl`, not blurred) and,
 * for post media, the stored scores are in the `ai_review` band.
 */
function passesGuard(subject: Subject, holds: readonly Hold[]): boolean {
  const [only] = holds;
  if (
    holds.length !== 1 ||
    only === undefined ||
    only.source !== 'image' ||
    only.label !== 'nsfl' ||
    only.blurred
  ) {
    return false;
  }
  if (subject.target !== 'post_media') {
    return true;
  }
  const { nsfw, nsfl } = subject.scores;
  return nsfw !== null && nsfl !== null && nsfw < T_LOW && T_LOW <= nsfl && nsfl < T_HIGH;
}

// Step 5: the processed object, re-encoded at 768 pixels on the long edge, JPEG quality 80.
async function smallCopy(ctx: JobContext, subject: Subject): Promise<ScreenPhotoInput> {
  const bytes = await getObjectBytes(
    ctx.storage.media,
    subject.objectKey,
    PROCESSED_MAX_BYTES,
    ctx.signal,
  );
  const { data, info } = await sharp(bytes, { failOn: 'warning' })
    .resize(SCREEN_PHOTO_MAX_EDGE, SCREEN_PHOTO_MAX_EDGE, {
      fit: 'inside',
      withoutEnlargement: true,
    })
    .jpeg({ quality: COPY_JPEG_QUALITY })
    .toBuffer({ resolveWithObject: true });
  return { jpeg: new Uint8Array(data), width: info.width, height: info.height };
}

// The original's size and hash for the avatar's pass: the upload row's when J-media.process
// recorded them, otherwise hashed here. The original is never sent anywhere.
async function originalFacts(
  ctx: JobContext,
  subject: AvatarSubject,
): Promise<{ size: number; sha256: string }> {
  const { upload } = subject;
  if (upload.bytes !== null && upload.sha256 !== null) {
    return { size: upload.bytes, sha256: upload.sha256 };
  }
  const bytes = await getObjectBytes(ctx.storage.media, upload.key, upload.maxBytes, ctx.signal);
  return { size: bytes.byteLength, sha256: sha256Of(bytes) };
}

type Applied = 'stale' | 'allowed' | 'held' | 'failed' | 'superseded';

/**
 * Step 6 in one transaction: settles the reservation, then, only while the image flag is still
 * open, records the verdict. `allow` resolves the flag and releases the item: the post decision
 * and the kept original's cleanup, or the avatar's pass.
 */
async function settleAndApply(
  ctx: JobContext,
  subject: Subject,
  spendId: string,
  result: ScreenResult,
  facts: { size: number; sha256: string } | null,
  now: Date,
): Promise<Applied> {
  return ctx.db.transaction(async (tx) => {
    await settleAiSpend(tx, spendId, settlementOf(result, now));
    if (subject.target === 'post_media') {
      // The post first, as every job that writes a post's media locks it.
      await tx
        .select({ id: posts.id })
        .from(posts)
        .where(eq(posts.id, subject.postId))
        .for('update');
    }
    const [open] = await tx
      .select({ id: moderationFlags.id })
      .from(moderationFlags)
      .where(
        and(
          eq(moderationFlags.targetType, subject.flagTarget.targetType),
          eq(moderationFlags.targetId, subject.flagTarget.targetId),
          sql`${moderationFlags.field} is not distinct from ${subject.flagTarget.field}::text`,
          eq(moderationFlags.source, 'image'),
          eq(moderationFlags.verdict, 'hold'),
          isNull(moderationFlags.resolvedAt),
        ),
      )
      .for('update');
    if (open === undefined) {
      return 'stale';
    }
    if (result.status !== 'ok') {
      return 'failed';
    }
    await insertAiRow(tx, subject.flagTarget, result.verdict, now);
    if (result.verdict.decision === 'hold') {
      return 'held';
    }
    await resolveOpenHolds(tx, subject.flagTarget, 'image', now);
    if (subject.target === 'post_media') {
      await decidePost(tx, subject.postId, decideContextOf(ctx));
      if (subject.uploadId !== null) {
        await ctx.enqueue(
          'uploads.cleanup',
          { scope: 'upload', uploadId: subject.uploadId },
          { tx },
        );
      }
      return 'allowed';
    }
    if (facts === null) {
      throw new Error('An avatar pass needs its original facts.');
    }
    const promoted = await promoteAvatar(
      tx,
      { userId: subject.userId, uploadId: subject.upload.id, ...facts },
      ctx.enqueue,
    );
    return promoted === 'promoted' ? 'allowed' : 'superseded';
  });
}

function spendTarget(subject: Subject): AiSpendTarget {
  return subject.target === 'post_media'
    ? { targetType: 'post_media', targetId: subject.id }
    : { targetType: 'user', targetId: null };
}

async function secondLook(ctx: JobContext, subject: Subject): Promise<void> {
  const now = ctx.now();
  const { target } = subject;
  // Step 1: nothing held, or the second look already answered with a hold: nothing to do.
  const holds = await openHolds(ctx.db, subject.flagTarget);
  if (holds.length === 0 || holds.some((hold) => hold.source === 'ai')) {
    ctx.log.info('moderate.photo.skipped', { target, reason: 'not_held' });
    return;
  }
  // Step 2: the guard, before anything is counted, reserved or read.
  if (!passesGuard(subject, holds)) {
    ctx.log.error('moderate.photo_refused', { target, id: subject.id });
    throw new PermanentJobError('Only a mid-band photo hold gets the second look.');
  }
  // Step 3: the switch and the client; otherwise it stays held for the admin.
  if (!(await ctx.flags.isOn('ai_screening_on'))) {
    ctx.log.info('moderate.photo.skipped', { target, reason: 'switch_off' });
    return;
  }
  const ai = ctx.ai;
  if (ai === null) {
    ctx.log.info('moderate.photo.skipped', { target, reason: 'no_client' });
    return;
  }
  // Step 4: reserve the worst case, a copy at the full 768 pixels on both edges.
  const spendId = await reserveAiSpend(ctx.db, {
    now,
    kind: 'photo_screen',
    target: spendTarget(subject),
    model: ai.model,
    reservedMicroUsd: ai.reserveMicroUsd({
      jpeg: new Uint8Array(0),
      width: SCREEN_PHOTO_MAX_EDGE,
      height: SCREEN_PHOTO_MAX_EDGE,
    }),
    budgetMicroUsd: ctx.env.aiBudgetMicroUsd ?? 0,
  });
  if (spendId === null) {
    ctx.log.info('moderate.photo.skipped', { target, reason: 'budget' });
    return;
  }
  // Step 5: the small copy and the call. Nothing was spent when either fails.
  let result: ScreenResult;
  try {
    result = await ai.screenPhoto(await smallCopy(ctx, subject), { signal: ctx.signal });
  } catch (error) {
    await settleUnanswered(ctx.db, spendId, now);
    if (error instanceof ScreenAbortedError || ctx.signal.aborted) {
      throw new RetryableJobError('shutdown');
    }
    throw error;
  }
  let facts: { size: number; sha256: string } | null = null;
  if (
    subject.target === 'avatar' &&
    result.status === 'ok' &&
    result.verdict.decision === 'allow'
  ) {
    try {
      facts = await originalFacts(ctx, subject);
    } catch (error) {
      // The call was answered: its cost is booked, and the retry screens again.
      await ctx.db.transaction((tx) => settleAiSpend(tx, spendId, settlementOf(result, now)));
      throw error;
    }
  }
  // Step 6.
  const applied = await settleAndApply(ctx, subject, spendId, result, facts, now);
  if (applied === 'allowed' && subject.target === 'avatar') {
    await finishAvatarPass(ctx, subject.upload);
  }
  if (applied === 'stale') {
    ctx.log.info('moderate.stale', { target });
  }
  ctx.log.info('moderate.photo.done', {
    target,
    decision: result.status === 'ok' ? result.verdict.decision : 'none',
    status: result.status,
    category:
      result.status === 'ok' && result.verdict.category !== 'none' ? result.verdict.category : null,
  });
}

/** J-moderate.photo. */
export const moderatePhoto: JobDefinition<'moderate.photo'> = {
  name: 'moderate.photo',
  queue: QUEUE_OPTIONS['moderate.photo'].queue,
  work: QUEUE_OPTIONS['moderate.photo'].work,
  async handle(payload, ctx) {
    if (payload.target === 'person_photo') {
      // Person photos arrive with their milestone.
      ctx.log.warn('moderate.photo_unsupported', { target: payload.target });
      return;
    }
    const subject =
      payload.target === 'post_media'
        ? await loadPostMedia(ctx, payload.mediaId)
        : await loadAvatar(ctx, payload);
    if (subject === null) {
      ctx.log.info('moderate.photo.skipped', { target: payload.target, reason: 'gone' });
      return;
    }
    await secondLook(ctx, subject);
  },
};
