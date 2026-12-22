import { uploads, users } from '@citizenrun/db';
import type { Db, Enqueue, Tx } from '@citizenrun/db';
import { avatarKeys, uploadIdOfAvatarKey } from '@citizenrun/shared/storage';
import { and, eq, gt, isNotNull, isNull } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';
import { deleteMediaObjects } from '../media-delete.ts';

// An avatar's pass (J-media.process "Avatar" step 5; CTL-60, CTL-63): the
// upload becomes the user's avatar, the previous one goes to the cleanup job, then the original
// is deleted. The photo second look calls the same two functions when it allows an avatar.

/** True when a newer consumed avatar upload of the user replaces this one (index uploads_user). */
export async function hasNewerAvatar(
  db: Db | Tx,
  userId: string,
  uploadId: string,
): Promise<boolean> {
  const rows = await db
    .select({ id: uploads.id })
    .from(uploads)
    .where(
      and(
        eq(uploads.userId, userId),
        eq(uploads.purpose, 'avatar'),
        isNotNull(uploads.consumedAt),
        gt(uploads.id, uploadId),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

/**
 * In the caller's transaction, with the user locked: makes the upload's 320 key the avatar,
 * clears the pending key, records the original's size and hash, and queues the cleanup of the
 * previous avatar. An account being deleted, or a newer avatar that came in meanwhile, gets this
 * upload's objects queued for the cleanup job instead.
 */
export async function promoteAvatar(
  tx: Tx,
  input: { userId: string; uploadId: string; size: number; sha256: string },
  enqueue: Enqueue,
): Promise<'promoted' | 'superseded' | 'deleting'> {
  const { userId, uploadId } = input;
  const keys = avatarKeys(userId, uploadId);
  const [locked] = await tx
    .select({ avatarKey: users.avatarKey, status: users.status })
    .from(users)
    .where(eq(users.id, userId))
    .for('update');
  const deleting = locked === undefined || locked.status === 'deleting';
  if (deleting || (await hasNewerAvatar(tx, userId, uploadId))) {
    await enqueue('uploads.cleanup', { scope: 'avatar', userId, uploadId }, { tx });
    return deleting ? 'deleting' : 'superseded';
  }
  await tx
    .update(users)
    .set({ avatarKey: keys.small, avatarPendingKey: null })
    .where(eq(users.id, userId));
  await tx
    .update(uploads)
    .set({ bytes: input.size, sha256: input.sha256 })
    .where(eq(uploads.id, uploadId));
  const previous = locked.avatarKey;
  const previousUploadId = previous === null ? null : uploadIdOfAvatarKey(previous);
  if (previous !== keys.small && previousUploadId !== null) {
    await enqueue(
      'uploads.cleanup',
      { scope: 'avatar', userId, uploadId: previousUploadId },
      { tx },
    );
  }
  return 'promoted';
}

/**
 * After the commit of promoteAvatar: deletes the original, marks it deleted and logs `media.done`
 * (CTL-63 "Upload original"). Only after the commit, so a rollback never fails a good avatar on
 * its retry.
 */
export async function finishAvatarPass(
  ctx: JobContext,
  upload: { id: string; key: string; consumedAt: Date | null },
): Promise<void> {
  // OPS-media-trash: a passed original goes through the trash.
  await deleteMediaObjects(ctx.storage.media, [upload.key], 'cleanup', {
    now: ctx.now(),
    log: ctx.log,
    signal: ctx.signal,
  });
  await ctx.db
    .update(uploads)
    .set({ objectDeletedAt: ctx.now() })
    .where(and(eq(uploads.id, upload.id), isNull(uploads.objectDeletedAt)));
  const latencyMs =
    upload.consumedAt === null ? null : ctx.now().getTime() - upload.consumedAt.getTime();
  ctx.log.info('media.done', { target: 'avatar', latencyMs });
}
