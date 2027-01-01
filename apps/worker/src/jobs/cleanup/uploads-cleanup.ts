import {
  UPLOAD_SETTLED_MS,
  earlyMediaKeys,
  forgetReportedPhotos,
  isExactBlocked,
  readReportedPhoto,
  uploads,
  users,
} from '@citizenrun/db';
import { assertNever, idTime } from '@citizenrun/shared';
import { avatarUploadPrefix, postPrefix } from '@citizenrun/shared/storage';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';
import { listKeys } from '../../lib/bucket-ops.ts';
import { deleteMediaObjects } from '../../lib/media-delete.ts';
import type { MediaDeleteReason } from '../../lib/media-delete.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import type { JobDefinition } from '../types.ts';

// One of the few jobs allowed to delete media. Deleting a missing object succeeds and
// rows are only marked, so a repeated job is harmless. Logs carry counts, never a key.

/** D-491: restricted for an intimate-image removal, cleanup otherwise (J-uploads.cleanup). */
export function uploadsCleanupReason(
  scope: 'post' | 'avatar' | 'person_photo' | 'upload',
  facts: { postBlocklisted: boolean; avatarIntimateRemoved: boolean },
): MediaDeleteReason {
  if (scope === 'post' && facts.postBlocklisted) {
    return 'restricted';
  }
  if (scope === 'avatar' && facts.avatarIntimateRemoved) {
    return 'restricted';
  }
  return 'cleanup';
}

// Step 3: every object under `prefix` (none for `upload`) and the given originals, in one call that
// chunks them (OPS-media-trash). Returns the objects deleted.
async function deleteObjects(
  ctx: JobContext,
  prefix: string | null,
  originals: readonly string[],
  reason: MediaDeleteReason,
): Promise<number> {
  const keys: string[] = [];
  if (prefix !== null) {
    for await (const item of listKeys(ctx.storage.media, prefix, ctx.signal)) {
      keys.push(item.key);
    }
  }
  const result = await deleteMediaObjects(ctx.storage.media, [...keys, ...originals], reason, {
    now: ctx.now(),
    log: ctx.log,
    signal: ctx.signal,
  });
  return result.deleted;
}

// Whether an avatar of the user was removed as an intimate image, whose objects never enter the trash,
// and whether one was after this upload was made.
async function avatarIntimateRemoved(
  ctx: JobContext,
  userId: string,
  uploadId: string,
): Promise<{ ever: boolean; since: boolean }> {
  const madeAt = new Date(idTime(uploadId)).toISOString();
  // index: moderation_flags_target
  const [row] = await ctx.db.execute<{ ever: boolean; since: boolean }>(
    sql`select count(*) > 0 as ever,
               coalesce(bool_or(resolved_at >= ${madeAt}::timestamptz), false) as since
        from moderation_flags
        where target_type = 'user' and target_id = ${userId}::uuid
          and field = 'avatar' and label = 'intimate_image' and resolution = 'removed'`,
    'objects',
  );
  return { ever: row?.ever === true, since: row?.since === true };
}

async function cleanAvatar(
  payload: { scope: 'avatar'; userId: string; uploadId: string },
  ctx: JobContext,
): Promise<void> {
  const { userId, uploadId } = payload;
  const prefix = avatarUploadPrefix(userId, uploadId);

  // A stale job for an avatar that is current, or pending, again deletes nothing. An account being
  // deleted keeps nothing: J-account.delete may already have emptied its prefixes, and a key the
  // user row still names must not hold objects back until the row goes.
  const [user] = await ctx.db
    .select({
      status: users.status,
      avatarKey: users.avatarKey,
      avatarPendingKey: users.avatarPendingKey,
    })
    .from(users)
    .where(eq(users.id, userId));
  if (
    user !== undefined &&
    user.status !== 'deleting' &&
    (user.avatarKey?.startsWith(prefix) === true ||
      user.avatarPendingKey?.startsWith(prefix) === true)
  ) {
    ctx.log.info('uploads.cleanup.in_use', { scope: 'avatar' });
    return;
  }

  const [upload] = await ctx.db
    .select({
      key: uploads.key,
      objectDeletedAt: uploads.objectDeletedAt,
      sha256: uploads.sha256,
    })
    .from(uploads)
    .where(and(eq(uploads.id, uploadId), eq(uploads.userId, userId)));
  const reported = await readReportedPhoto(ctx.db, { userId, prefix });
  const intimateRemoved = await avatarIntimateRemoved(ctx, userId, uploadId);
  // A photo that an open report names stays until the decision, unless this very photo was removed as
  // an intimate image, which puts it on the block-list. The nightly run comes back for it. Without a hash
  // (its row is swept after a week) a removal from before it was put up was of another photo.
  const hash = upload?.sha256 ?? null;
  const thisOneRemoved = hash === null ? intimateRemoved.since : await isExactBlocked(ctx.db, hash);
  if (reported.kept && !thisOneRemoved) {
    ctx.log.info('uploads.cleanup.held', { scope: 'avatar' });
    return;
  }

  const reason = uploadsCleanupReason('avatar', {
    postBlocklisted: false,
    avatarIntimateRemoved: intimateRemoved.ever || thisOneRemoved || reported.noCopy,
  });
  const original = upload !== undefined && upload.objectDeletedAt === null ? upload.key : null;
  const objects = await deleteObjects(ctx, prefix, original === null ? [] : [original], reason);
  if (original !== null) {
    await ctx.db
      .update(uploads)
      .set({ objectDeletedAt: ctx.now() })
      .where(and(eq(uploads.id, uploadId), isNull(uploads.objectDeletedAt)));
  }
  await forgetReportedPhotos(ctx.db, { userId, prefix });
  ctx.log.info('uploads.cleanup.done', { scope: 'avatar', objects });
}

// Scope `person_photo`: one upload's objects under `people/<person id>/<upload id>/` and its
// original, unless the person's current or pending photo lies under that prefix, or an active legal
// hold covers the uploader's content.
async function cleanPersonPhoto(
  payload: { scope: 'person_photo'; personId: string; uploadId: string },
  ctx: JobContext,
): Promise<void> {
  const { personId, uploadId } = payload;
  const prefix = `people/${personId}/${uploadId}/`;
  // index: people_pkey, uploads_pkey, legal_holds_target
  const [state] = await ctx.db.execute<{ in_use: boolean; held: boolean }>(
    sql`select
          exists (select 1 from people p
                  where p.id = ${personId}::uuid
                    and (starts_with(p.photo_key, ${prefix})
                         or starts_with(p.photo_pending_key, ${prefix}))) as in_use,
          exists (select 1 from uploads u join legal_holds h
                    on h.status = 'active' and h.target_type = 'user' and h.target_id = u.user_id
                  where u.id = ${uploadId}::uuid) as held`,
    'objects',
  );
  if (state?.in_use === true) {
    ctx.log.info('uploads.cleanup.in_use', { scope: 'person_photo' });
    return;
  }
  if (state?.held === true) {
    ctx.log.info('uploads.cleanup.held', { scope: 'person_photo' });
    return;
  }
  const [upload] = await ctx.db
    .select({ key: uploads.key, objectDeletedAt: uploads.objectDeletedAt })
    .from(uploads)
    .where(eq(uploads.id, uploadId));
  const original = upload !== undefined && upload.objectDeletedAt === null ? upload.key : null;
  const objects = await deleteObjects(
    ctx,
    prefix,
    original === null ? [] : [original],
    uploadsCleanupReason('person_photo', { postBlocklisted: false, avatarIntimateRemoved: false }),
  );
  if (original !== null) {
    await ctx.db
      .update(uploads)
      .set({ objectDeletedAt: ctx.now() })
      .where(and(eq(uploads.id, uploadId), isNull(uploads.objectDeletedAt)));
  }
  ctx.log.info('uploads.cleanup.done', { scope: 'person_photo', objects });
}

// Scope `post`: the post's prefix and the named originals, once the post is gone or failed, or
// removed with a block-listed hash (D-491); never while an active legal hold covers it.
async function cleanPost(
  payload: { scope: 'post'; postId: string; uploadIds: string[] },
  ctx: JobContext,
): Promise<void> {
  const { postId, uploadIds } = payload;
  // One read for every refusal (step 2) and the block-list facts of the reason (D-491, D-757): a
  // hash of the post's media rows, or of a named upload, which a refused medium has before any
  // media row hash. index: media_hash_blocklist_one_sha256, uploads_pkey, legal_holds_target
  const [state] = await ctx.db.execute<{
    status: string | null;
    listed: boolean;
    upload_listed: boolean;
    held: boolean;
  }>(
    sql`select p.status,
          exists (select 1 from post_media m
                  join media_hash_blocklist b on b.sha256 = m.sha256 or b.sha256 = m.original_sha256
                  where m.post_id = ${postId}::uuid) as listed,
          ${
            uploadIds.length === 0
              ? sql`false`
              : sql`exists (select 1 from uploads u
                            join media_hash_blocklist b on b.sha256 = u.sha256
                            where u.id in ${uploadIds})`
          } as upload_listed,
          exists (select 1 from legal_holds
                  where status = 'active'
                    and ((target_type = 'post' and target_id = ${postId}::uuid)
                      or (target_type = 'post_media'
                          and target_id in (select id from post_media where post_id = ${postId}::uuid)))) as held
        from (select 1) as one
        left join posts p on p.id = ${postId}::uuid`,
    'objects',
  );
  const status = state?.status ?? null;
  if (status !== null && status !== 'failed' && !(status === 'removed' && state?.listed === true)) {
    ctx.log.info('uploads.cleanup.in_use', { scope: 'post' });
    return;
  }
  if (state?.held === true) {
    ctx.log.info('uploads.cleanup.held', { scope: 'post' });
    return;
  }

  const reason = uploadsCleanupReason('post', {
    postBlocklisted: state?.listed === true || state?.upload_listed === true,
    avatarIntimateRemoved: false,
  });
  const originals =
    uploadIds.length === 0
      ? []
      : await ctx.db
          .select({ key: uploads.key })
          .from(uploads)
          .where(and(inArray(uploads.id, uploadIds), isNull(uploads.objectDeletedAt)));
  const deleted = await deleteObjects(
    ctx,
    postPrefix(postId),
    originals.map((row) => row.key),
    reason,
  );
  if (uploadIds.length > 0) {
    await ctx.db
      .update(uploads)
      .set({ objectDeletedAt: ctx.now() })
      .where(and(inArray(uploads.id, uploadIds), isNull(uploads.objectDeletedAt)));
  }
  ctx.log.info('uploads.cleanup.done', { scope: 'post', deleted });
}

type UploadState = {
  key: string;
  kind: 'photo' | 'video';
  pending: boolean;
  discarded: boolean;
  settled: boolean;
  no_copy: boolean;
  post_status: string | null;
  held: boolean;
  early_post: string | null;
  early_media: string | null;
};

// Scope `upload`: one kept original, once its post is neither processing nor held, or a file its
// owner threw away; with it the early files no medium uses. Never while an active legal hold covers
// its medium, its post or its owner.
async function cleanUpload(
  payload: { scope: 'upload'; uploadId: string },
  ctx: JobContext,
): Promise<void> {
  const { uploadId } = payload;
  const settledFrom = new Date(ctx.now().getTime() - UPLOAD_SETTLED_MS).toISOString();
  // index: post_media_upload, post_media_pkey, legal_holds_target, media_hash_blocklist_one_sha256
  const [upload] = await ctx.db.execute<UploadState>(
    sql`select u.key, u.kind, u.object_deleted_at is null as pending,
          u.discarded_at is not null as discarded,
          u.created_at <= ${settledFrom}::timestamptz as settled,
          u.purpose = 'chat' or exists (
            select 1 from media_hash_blocklist b where b.sha256 = u.sha256) as no_copy,
          (select p.status from post_media m join posts p on p.id = m.post_id
           where m.upload_id = u.id limit 1) as post_status,
          exists (select 1 from legal_holds h
                  where h.status = 'active'
                    and ((h.target_type = 'post_media'
                          and h.target_id in (select m.id from post_media m where m.upload_id = u.id))
                      or (h.target_type = 'post'
                          and h.target_id in (select m.post_id from post_media m where m.upload_id = u.id))
                      or (h.target_type = 'user' and h.target_id = u.user_id))) as held,
          e.post_id as early_post, e.media_id as early_media
        from uploads u
        left join early_media e on e.upload_id = u.id
          and (u.consumed_at is not null or u.discarded_at is not null)
          and not exists (select 1 from post_media m where m.id = e.media_id)
        where u.id = ${uploadId}::uuid`,
    'objects',
  );
  if (upload === undefined) {
    ctx.log.info('uploads.cleanup.done', { scope: 'upload', deleted: 0 });
    return;
  }
  const { early_post: earlyPost, early_media: earlyMedium } = upload;
  const earlyKeys =
    earlyPost === null || earlyMedium === null
      ? []
      : earlyMediaKeys({ postId: earlyPost, mediaId: earlyMedium, kind: upload.kind });
  if (upload.discarded) {
    await cleanDiscarded(ctx, uploadId, upload, earlyKeys);
    return;
  }
  // The early files of an upload that went into another post: no post shows them, whatever its status.
  const early =
    upload.held || earlyKeys.length === 0
      ? 0
      : await deleteObjects(ctx, null, earlyKeys, 'cleanup');
  if (upload.post_status === 'processing' || upload.post_status === 'held') {
    ctx.log.info('uploads.cleanup.in_use', { scope: 'upload' });
    return;
  }
  if (upload.held) {
    ctx.log.info('uploads.cleanup.held', { scope: 'upload' });
    return;
  }
  // An avatar original whose 320 key is still the user's pending avatar: the avatar is held, and
  // its release (E-ADM-13) clears the pending key in the transaction that sends this job.
  // index: uploads_pkey, users_pkey
  const [avatar] = await ctx.db.execute<{ pending: boolean }>(
    sql`select exists (
          select 1 from uploads u
          join users usr on usr.id = u.user_id
          where u.id = ${uploadId}::uuid
            and usr.avatar_pending_key like 'avatars/' || u.user_id || '/' || u.id || '/%'
        ) as pending`,
    'objects',
  );
  if (avatar?.pending === true) {
    ctx.log.info('uploads.cleanup.in_use', { scope: 'upload' });
    return;
  }
  let deleted = early;
  if (upload.pending) {
    deleted += await deleteObjects(
      ctx,
      null,
      [upload.key],
      uploadsCleanupReason('upload', { postBlocklisted: false, avatarIntimateRemoved: false }),
    );
    await ctx.db
      .update(uploads)
      .set({ objectDeletedAt: ctx.now() })
      .where(and(eq(uploads.id, uploadId), isNull(uploads.objectDeletedAt)));
  }
  ctx.log.info('uploads.cleanup.done', { scope: 'upload', deleted });
}

// A file thrown away before its post: the original and every early file, on each run. The original
// counts as deleted only once no send of it can still arrive; until then a later run, or the sweep
// of unused uploads, deletes again. A block-listed one (D-491) and one meant for a chat leave no
// trash copy.
async function cleanDiscarded(
  ctx: JobContext,
  uploadId: string,
  upload: UploadState,
  earlyKeys: readonly string[],
): Promise<void> {
  if (upload.held) {
    ctx.log.info('uploads.cleanup.held', { scope: 'upload' });
    return;
  }
  const deleted = await deleteObjects(
    ctx,
    null,
    [upload.key, ...earlyKeys],
    upload.no_copy ? 'restricted' : 'cleanup',
  );
  if (upload.settled) {
    await ctx.db
      .update(uploads)
      .set({ objectDeletedAt: ctx.now() })
      .where(and(eq(uploads.id, uploadId), isNull(uploads.objectDeletedAt)));
  }
  ctx.log.info('uploads.cleanup.done', { scope: 'upload', deleted });
}

/**
 * J-uploads.cleanup: deletes the objects of an upload or a post that is no longer in use, with
 * their originals, and marks the originals deleted. Every scope refuses before it deletes.
 */
export const uploadsCleanup: JobDefinition<'uploads.cleanup'> = {
  name: 'uploads.cleanup',
  queue: QUEUE_OPTIONS['uploads.cleanup'].queue,
  work: QUEUE_OPTIONS['uploads.cleanup'].work,
  async handle(payload, ctx) {
    switch (payload.scope) {
      case 'avatar':
        return cleanAvatar(payload, ctx);
      case 'post':
        return cleanPost(payload, ctx);
      case 'upload':
        return cleanUpload(payload, ctx);
      case 'person_photo':
        return cleanPersonPhoto(payload, ctx);
      default:
        return assertNever(payload);
    }
  },
};
