import { moderationFlags, postMedia, posts, uploads, users } from '@citizenrun/db';
import type { Db, Enqueue, Tx } from '@citizenrun/db';
import { newId } from '@citizenrun/shared';
import { and, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';
import { deleteMediaObjects } from '../media-delete.ts';
import type { MediaDeleteReason } from '../media-delete.ts';
import { decidePost } from './decide-post.ts';
import type { DecideContext, DecideOutcome } from './decide-post.ts';
import { movePost, postStatusOf } from './post-status.ts';
import type { PostStatus } from './post-status.ts';

// The writes J-media.process makes for one post medium (post photo steps 1, 4, 5 and 10 to 14),
// shared by the photo and video paths and the moderation sweep. No log line carries a key, a
// hash, a score or the author's email.

export type PostMediaTarget = {
  media: {
    id: string;
    postId: string;
    uploadId: string | null;
    kind: 'image' | 'video';
    width: number | null;
    objectKey: string;
    thumbKey: string | null;
    posterKey: string | null;
  };
  post: { id: string; authorId: string; status: PostStatus; createdAt: Date };
  author: {
    id: string;
    status: 'active' | 'suspended' | 'deleting';
    role: string;
    email: string | null;
  };
  upload: {
    id: string;
    userId: string;
    key: string;
    purpose: string;
    kind: 'photo' | 'video';
    platform: 'ios' | 'android' | 'web';
    contentType: string;
    maxBytes: number;
    objectDeletedAt: Date | null;
  } | null;
};
export type MediaFailureReason =
  | 'missing'
  | 'too_large'
  | 'bad_type'
  | 'unsupported_format'
  | 'undecodable'
  | 'too_many_pixels'
  | 'blocklist_exact'
  | 'bad_container'
  | 'bad_codec'
  | 'too_long'
  | 'too_large_dimensions'
  | 'retries_exhausted';
export type MediaHold =
  | { source: 'image'; label: 'nsfw' | 'nsfl'; blurred: boolean }
  | { source: 'image'; label: 'classifier_error'; blurred: true }
  | { source: 'hash'; label: 'blocklist_near'; blurred: true };
export type MediaRowUpdate = {
  width: number;
  height: number;
  durationMs: number | null;
  blurhash: string;
  nsfwScore: number | null;
  nsflScore: number | null;
  originalSha256: string;
  sha256: string;
  dhash: bigint;
};

type Platform = 'ios' | 'android' | 'web';

const UPLOAD_IDS_MAX = 10; // the `post` cleanup scope names at most ten uploads

function oneOf<T extends string>(values: readonly T[], value: string, what: string): T {
  const found = values.find((entry) => entry === value);
  if (found === undefined) {
    throw new RangeError(`Not a known ${what}.`);
  }
  return found;
}

const MEDIA_KINDS = ['image', 'video'] as const;
const USER_STATUSES = ['active', 'suspended', 'deleting'] as const;
const UPLOAD_KINDS = ['photo', 'video'] as const;
const PLATFORMS = ['ios', 'android', 'web'] as const;

/** The medium, its post, the post's author and the upload; null when the medium or its post is gone. */
export async function loadPostMediaTarget(
  db: Db,
  mediaId: string,
): Promise<PostMediaTarget | null> {
  const [row] = await db
    .select({
      media: {
        id: postMedia.id,
        postId: postMedia.postId,
        uploadId: postMedia.uploadId,
        kind: postMedia.kind,
        width: postMedia.width,
        objectKey: postMedia.objectKey,
        thumbKey: postMedia.thumbKey,
        posterKey: postMedia.posterKey,
      },
      post: {
        id: posts.id,
        authorId: posts.authorId,
        status: posts.status,
        createdAt: posts.createdAt,
      },
      author: { id: users.id, status: users.status, role: users.role, email: users.email },
      upload: {
        id: uploads.id,
        userId: uploads.userId,
        key: uploads.key,
        purpose: uploads.purpose,
        kind: uploads.kind,
        platform: uploads.platform,
        contentType: uploads.contentType,
        maxBytes: uploads.maxBytes,
        objectDeletedAt: uploads.objectDeletedAt,
      },
    })
    .from(postMedia)
    .innerJoin(posts, eq(posts.id, postMedia.postId))
    .innerJoin(users, eq(users.id, posts.authorId))
    .leftJoin(uploads, eq(uploads.id, postMedia.uploadId))
    .where(eq(postMedia.id, mediaId));
  if (row === undefined) {
    return null;
  }
  const { media, post, author, upload } = row;
  return {
    media: { ...media, kind: oneOf(MEDIA_KINDS, media.kind, 'media kind') },
    post: { ...post, status: postStatusOf(post.status) },
    author: { ...author, status: oneOf(USER_STATUSES, author.status, 'user status') },
    upload:
      upload === null
        ? null
        : {
            ...upload,
            kind: oneOf(UPLOAD_KINDS, upload.kind, 'upload kind'),
            platform: oneOf(PLATFORMS, upload.platform, 'platform'),
          },
  };
}

/**
 * The context decidePost takes, from a job's. It reads the switches on the pool, so it is called before
 * the transaction that decides opens.
 */
export async function decideContextOf(
  ctx: JobContext,
  platform?: Platform,
): Promise<DecideContext> {
  return {
    now: ctx.now(),
    log: ctx.log,
    enqueue: ctx.enqueue,
    flags: await ctx.flags.readAhead(),
    ...(platform === undefined ? {} : { platform }),
  };
}

/**
 * Step 13's writes for one post, inside the caller's transaction, the post locked first. A
 * `processing` post goes `failed`, with the cleanup of its uploads and the author's `post_failed`
 * notice. A `held` post stays held for the admin and nothing is queued (CTL-61). Returns
 * the post's status as found.
 */
export async function failPost(
  tx: Tx,
  postId: string,
  enqueue: Enqueue,
): Promise<PostStatus | 'missing'> {
  const [post] = await tx
    .select({ status: posts.status, authorId: posts.authorId })
    .from(posts)
    .where(eq(posts.id, postId))
    .for('update');
  if (post === undefined) {
    return 'missing';
  }
  const status = postStatusOf(post.status);
  if (status !== 'processing') {
    return status;
  }
  await movePost(tx, postId, 'processing', 'failed');
  const named = await tx
    .select({ uploadId: postMedia.uploadId })
    .from(postMedia)
    .where(and(eq(postMedia.postId, postId), isNotNull(postMedia.uploadId)))
    .orderBy(postMedia.position)
    .limit(UPLOAD_IDS_MAX);
  const uploadIds = named.flatMap((entry) => (entry.uploadId === null ? [] : [entry.uploadId]));
  await enqueue('uploads.cleanup', { scope: 'post', postId, uploadIds }, { tx });
  await enqueue(
    'notify.event',
    {
      event: 'account_notice',
      userId: post.authorId,
      kind: 'post_failed',
      subjectType: 'post',
      subjectId: postId,
    },
    { tx },
  );
  return status;
}

// The upload whose original this medium owns: the author's own post upload. Any other upload is
// never deleted from here.
function ownUpload(target: PostMediaTarget): NonNullable<PostMediaTarget['upload']> | null {
  const { upload } = target;
  if (upload === null || upload.userId !== target.author.id || upload.purpose !== 'post') {
    return null;
  }
  return upload;
}

// After a failure: the original goes now; if the store refuses, the queued cleanup deletes it. A
// block-list refusal deletes it at once with no trash copy (D-491, D-757); any other failure passes
// it through the media trash (OPS-media-trash).
async function dropOriginalAfterFailure(
  ctx: JobContext,
  target: PostMediaTarget,
  reason: Extract<MediaDeleteReason, 'cleanup' | 'restricted'>,
): Promise<void> {
  const upload = ownUpload(target);
  if (upload === null || upload.objectDeletedAt !== null) {
    return;
  }
  try {
    await deleteMediaObjects(ctx.storage.media, [upload.key], reason, {
      now: ctx.now(),
      log: ctx.log,
      signal: ctx.signal,
    });
  } catch {
    ctx.log.warn('media.original_delete_failed', { target: 'post_media' });
    return;
  }
  try {
    await markOriginalDeleted(ctx, upload.id);
  } catch {
    ctx.log.warn('media.original_delete_failed', { target: 'post_media' });
  }
}

async function markOriginalDeleted(ctx: JobContext, uploadId: string): Promise<void> {
  await ctx.db
    .update(uploads)
    .set({ objectDeletedAt: ctx.now() })
    .where(and(eq(uploads.id, uploadId), isNull(uploads.objectDeletedAt)));
}

function logFailed(ctx: JobContext, target: PostMediaTarget, reason: MediaFailureReason): void {
  ctx.log.warn('media.failed', {
    target: 'post_media',
    reason,
    postId: target.post.id,
    mediaId: target.media.id,
  });
}

/** Step 13: failPost in its own transaction, then the original's delete after the commit. */
export async function failPostMedia(
  ctx: JobContext,
  target: PostMediaTarget,
  reason: MediaFailureReason,
): Promise<void> {
  await ctx.db.transaction((tx) => failPost(tx, target.post.id, ctx.enqueue));
  await dropOriginalAfterFailure(ctx, target, 'cleanup');
  logFailed(ctx, target, reason);
}

/** Step 4 (D-353): an exact block-list match fails the post with a resolved `blocklist_exact` flag. */
export async function refuseExactBlocked(ctx: JobContext, target: PostMediaTarget): Promise<void> {
  await ctx.db.transaction(async (tx) => {
    await failPost(tx, target.post.id, ctx.enqueue);
    await tx.insert(moderationFlags).values({
      id: newId(),
      targetType: 'post_media',
      targetId: target.media.id,
      field: null,
      source: 'hash',
      label: 'blocklist_exact',
      verdict: 'hold',
      blurred: false,
      resolvedAt: ctx.now(),
      resolution: 'removed',
    });
  });
  await dropOriginalAfterFailure(ctx, target, 'restricted');
  logFailed(ctx, target, 'blocklist_exact');
}

/**
 * Step 5 (D-280): a known-material match queues the legal hold and stops every other step. The
 * original stays where it is for J-legal.hold.
 */
export async function holdForKnownMaterial(
  ctx: JobContext,
  target: PostMediaTarget,
): Promise<void> {
  const mediaId = target.media.id;
  await ctx.enqueue(
    'legal.hold',
    {
      holdId: newId(),
      reason: 'ncmec_report',
      targetType: 'post_media',
      targetId: mediaId,
      adminId: null,
    },
    { singletonKey: `known-material:post_media:${mediaId}` },
  );
  ctx.log.warn('media.known_material', { target: 'post_media', mediaId });
}

// The cleanup of a post deleted while a job of its medium ran (E-POST-03): the one the delete
// queued may have emptied the post's prefix before this job wrote there. The job leaves objects an
// active legal hold covers.
async function queueLatePostCleanup(
  ctx: JobContext,
  target: PostMediaTarget,
  tx?: Tx,
): Promise<void> {
  const { uploadId } = target.media;
  await ctx.enqueue(
    'uploads.cleanup',
    { scope: 'post', postId: target.post.id, uploadIds: uploadId === null ? [] : [uploadId] },
    tx === undefined ? {} : { tx },
  );
}

/**
 * Video step 8 and photo step 9: the derivative writes. When one fails after the post was deleted,
 * the writes before it may have landed after the delete's cleanup, and a retry finds no medium to
 * clean up after, so the post's cleanup is queued again before the error goes on to retry.
 */
export async function writeDerivatives(
  ctx: JobContext,
  target: PostMediaTarget,
  write: () => Promise<void>,
): Promise<void> {
  try {
    await write();
  } catch (error) {
    try {
      const [post] = await ctx.db
        .select({ id: posts.id })
        .from(posts)
        .where(eq(posts.id, target.post.id));
      if (post === undefined) {
        await queueLatePostCleanup(ctx, target);
      }
    } catch {
      ctx.log.warn('media.late_cleanup_failed', { target: 'post_media', mediaId: target.media.id });
    }
    throw error;
  }
}

/**
 * Steps 10 to 12 in one transaction that locks the post before the medium, so two jobs of one post
 * never deadlock: the medium's row, its hold flag, the second look, then the post decision. A
 * medium another run already finished only gets the decision. No bucket call happens here. A post
 * its author deleted while this job ran gets a cleanup of its own: the one E-POST-03 queued may
 * have emptied the post's prefix before this job wrote its derivatives there.
 */
export async function recordMediaOutcome(
  ctx: JobContext,
  target: PostMediaTarget,
  update: MediaRowUpdate,
  hold: MediaHold | null,
  secondLook: boolean,
  platform?: Platform,
): Promise<DecideOutcome> {
  const postId = target.post.id;
  const mediaId = target.media.id;
  const decide = await decideContextOf(ctx, platform);
  return ctx.db.transaction(async (tx) => {
    const [post] = await tx
      .select({ id: posts.id })
      .from(posts)
      .where(eq(posts.id, postId))
      .for('update');
    if (post === undefined) {
      await queueLatePostCleanup(ctx, target, tx);
      return 'settled';
    }
    const [media] = await tx
      .select({ width: postMedia.width })
      .from(postMedia)
      .where(eq(postMedia.id, mediaId))
      .for('update');
    if (media === undefined) {
      return 'settled';
    }
    if (media.width === null) {
      await tx
        .update(postMedia)
        .set({
          width: update.width,
          height: update.height,
          durationMs: update.durationMs,
          blurhash: update.blurhash,
          nsfwScore: update.nsfwScore,
          nsflScore: update.nsflScore,
          originalSha256: update.originalSha256,
          sha256: update.sha256,
          dhash: update.dhash,
        })
        .where(eq(postMedia.id, mediaId));
      if (hold !== null) {
        await tx.insert(moderationFlags).values({
          id: newId(),
          targetType: 'post_media',
          targetId: mediaId,
          field: null,
          source: hold.source,
          label: hold.label,
          verdict: 'hold',
          blurred: hold.blurred,
          resolvedAt: null,
        });
      }
      if (secondLook) {
        await ctx.enqueue('moderate.photo', { target: 'post_media', mediaId }, { tx });
      }
    }
    return decidePost(tx, postId, decide);
  });
}

/**
 * Deletes a passed medium's original through the media trash and marks it deleted (CTL-63 "Upload
 * original", OPS-media-trash).
 */
export async function deleteOriginal(
  ctx: JobContext,
  upload: NonNullable<PostMediaTarget['upload']>,
): Promise<void> {
  await deleteMediaObjects(ctx.storage.media, [upload.key], 'cleanup', {
    now: ctx.now(),
    log: ctx.log,
    signal: ctx.signal,
  });
  await markOriginalDeleted(ctx, upload.id);
}

/** True when the medium has no hold flag, open or resolved. */
export async function passedWithoutHold(db: Db, mediaId: string): Promise<boolean> {
  const [row] = await db.execute<{ found: boolean }>(
    sql`select exists (
          select 1 from moderation_flags
          where target_type = 'post_media' and target_id = ${mediaId}::uuid and verdict = 'hold'
        ) as found`,
    'objects',
  );
  return row?.found === false;
}
