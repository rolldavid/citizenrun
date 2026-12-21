import { uploads, users } from '@citizenrun/db';
import { assertNever } from '@citizenrun/shared';
import { avatarUploadPrefix, postPrefix } from '@citizenrun/shared/storage';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';
import { deleteKeys, deletePrefix } from '../../lib/bucket-ops.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import type { JobDefinition } from '../types.ts';

// One of the few jobs allowed to delete media. Deleting a missing object succeeds and
// rows are only marked, so a repeated job is harmless. Logs carry counts, never a key.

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

  let objects = await deletePrefix(ctx.storage.media, prefix, { signal: ctx.signal });
  const [upload] = await ctx.db
    .select({ key: uploads.key, objectDeletedAt: uploads.objectDeletedAt })
    .from(uploads)
    .where(and(eq(uploads.id, uploadId), eq(uploads.userId, userId)));
  if (upload !== undefined && upload.objectDeletedAt === null) {
    objects += await deleteKeys(ctx.storage.media, [upload.key], { signal: ctx.signal });
    await ctx.db
      .update(uploads)
      .set({ objectDeletedAt: ctx.now() })
      .where(and(eq(uploads.id, uploadId), isNull(uploads.objectDeletedAt)));
  }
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
  let objects = await deletePrefix(ctx.storage.media, prefix, { signal: ctx.signal });
  const [upload] = await ctx.db
    .select({ key: uploads.key, objectDeletedAt: uploads.objectDeletedAt })
    .from(uploads)
    .where(eq(uploads.id, uploadId));
  if (upload !== undefined && upload.objectDeletedAt === null) {
    objects += await deleteKeys(ctx.storage.media, [upload.key], { signal: ctx.signal });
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
  // One read for every refusal (step 2). index: media_hash_blocklist_one_sha256, legal_holds_target
  const [state] = await ctx.db.execute<{ status: string | null; listed: boolean; held: boolean }>(
    sql`select p.status,
          exists (select 1 from post_media m
                  join media_hash_blocklist b on b.sha256 = m.sha256 or b.sha256 = m.original_sha256
                  where m.post_id = ${postId}::uuid) as listed,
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

  let deleted = await deletePrefix(ctx.storage.media, postPrefix(postId), { signal: ctx.signal });
  if (uploadIds.length > 0) {
    const originals = await ctx.db
      .select({ key: uploads.key })
      .from(uploads)
      .where(and(inArray(uploads.id, uploadIds), isNull(uploads.objectDeletedAt)));
    if (originals.length > 0) {
      deleted += await deleteKeys(
        ctx.storage.media,
        originals.map((row) => row.key),
        { signal: ctx.signal },
      );
    }
    await ctx.db
      .update(uploads)
      .set({ objectDeletedAt: ctx.now() })
      .where(and(inArray(uploads.id, uploadIds), isNull(uploads.objectDeletedAt)));
  }
  ctx.log.info('uploads.cleanup.done', { scope: 'post', deleted });
}

// Scope `upload`: one kept original, once its post is neither processing nor held, and never
// while an active legal hold covers its medium, its post or its owner.
async function cleanUpload(
  payload: { scope: 'upload'; uploadId: string },
  ctx: JobContext,
): Promise<void> {
  const { uploadId } = payload;
  // index: post_media_upload, legal_holds_target
  const [upload] = await ctx.db.execute<{
    key: string;
    pending: boolean;
    post_status: string | null;
    held: boolean;
  }>(
    sql`select u.key, u.object_deleted_at is null as pending,
          (select p.status from post_media m join posts p on p.id = m.post_id
           where m.upload_id = u.id limit 1) as post_status,
          exists (select 1 from legal_holds h
                  where h.status = 'active'
                    and ((h.target_type = 'post_media'
                          and h.target_id in (select m.id from post_media m where m.upload_id = u.id))
                      or (h.target_type = 'post'
                          and h.target_id in (select m.post_id from post_media m where m.upload_id = u.id))
                      or (h.target_type = 'user' and h.target_id = u.user_id))) as held
        from uploads u where u.id = ${uploadId}::uuid`,
    'objects',
  );
  if (upload === undefined) {
    ctx.log.info('uploads.cleanup.done', { scope: 'upload', deleted: 0 });
    return;
  }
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
  let deleted = 0;
  if (upload.pending) {
    deleted = await deleteKeys(ctx.storage.media, [upload.key], { signal: ctx.signal });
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
