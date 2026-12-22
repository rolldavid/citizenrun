import { uploads } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';
import { deleteMediaObjects } from '../media-delete.ts';

// A person photo's keys and its pass (J-media.process "Person photo" step 3; CTL-60, CTL-63):
// the upload's 320-wide output becomes the person's photo with its `overrides` entries, the
// previous uploaded photo goes to the cleanup job, then the original is deleted. J-moderate.photo
// calls the same functions when it allows a held person photo.

/** Who uploaded a person photo: the person's owner (E-PPL-07) or an admin (E-ADM-52). */
export type PersonPhotoUploaderRole = 'owner' | 'admin';

/** `people/<person id>/<upload id>/320.jpg`: a person photo's one output (L-object-keys). */
export function personPhotoKey(personId: string, uploadId: string): string {
  return `${personPhotoUploadPrefix(personId, uploadId)}320.jpg`;
}

/** `people/<person id>/<upload id>/`: every object of one person photo upload. */
export function personPhotoUploadPrefix(personId: string, uploadId: string): string {
  return `people/${personId}/${uploadId}/`;
}

/** The upload id of a stored `people/<person id>/<upload id>/...` key; null for any other key. */
export function uploadIdOfPersonPhotoKey(key: string): string | null {
  const [root, , uploadId] = key.split('/');
  return root === 'people' && uploadId !== undefined && uploadId !== '' ? uploadId : null;
}

/**
 * In the caller's transaction: locks the person and answers whether its pending photo is still
 * this upload's output. False when a newer upload replaced it, a revocation or an account deletion
 * cleared it, or the person is gone.
 */
export async function lockPendingPersonPhoto(
  tx: Tx,
  personId: string,
  uploadId: string,
): Promise<boolean> {
  // index: people_pkey
  const [row] = await tx.execute<{ photo_pending_key: string | null }>(
    sql`select photo_pending_key from people where id = ${personId}::uuid for update`,
    'objects',
  );
  return row?.photo_pending_key === personPhotoKey(personId, uploadId);
}

/**
 * The uploader's role, or null when the upload may not change the person's photo: the person's
 * `claimed_by` user is the owner, else an admin account is an admin (J-media.process "Person photo"
 * step 2).
 */
export async function personPhotoUploaderRole(
  db: Db | Tx,
  input: { personId: string; uploaderId: string },
): Promise<PersonPhotoUploaderRole | null> {
  // index: people_pkey; users_pkey
  const [row] = await db.execute<{ owner: boolean; admin: boolean }>(
    sql`select coalesce((select claimed_by = ${input.uploaderId}::uuid from people
                         where id = ${input.personId}::uuid), false) as owner,
               coalesce((select role = 'admin' from users
                         where id = ${input.uploaderId}::uuid), false) as admin`,
    'objects',
  );
  if (row?.owner === true) {
    return 'owner';
  }
  return row?.admin === true ? 'admin' : null;
}

/**
 * The pass, in the caller's transaction after lockPendingPersonPhoto answered true: remembers the
 * previous `photo_key`; sets `photo_key` to the pending key with its size and clears the pending
 * key; writes the `overrides` entries of the three photo columns with the uploader's role, so a
 * bundle load never replaces them. An owner's upload also sets credit, licence and source
 * to null with suppressed `owner` entries, since the terms carry the owner's licence grant; an
 * admin's leaves those three and their entries as the admin route wrote them (D-333). Returns the
 * upload id of the previous uploaded photo, whose cleanup the caller queues.
 */
export async function promotePersonPhoto(
  tx: Tx,
  input: {
    personId: string;
    uploadId: string;
    uploaderRole: PersonPhotoUploaderRole;
    uploaderId: string;
    width: number;
    height: number;
    now: Date;
  },
): Promise<{ previousUploadId: string | null }> {
  const { personId, uploadId, uploaderRole, uploaderId, width, height } = input;
  const key = personPhotoKey(personId, uploadId);
  const at = input.now.toISOString();
  // index: people_pkey
  const [previous] = await tx.execute<{ photo_key: string | null }>(
    sql`select photo_key from people where id = ${personId}::uuid`,
    'objects',
  );
  const entry = (value: string | number | null, suppressed: boolean) => ({
    value,
    suppressed,
    by: uploaderId,
    role: uploaderRole,
    at,
  });
  const entries: Record<string, ReturnType<typeof entry>> = {
    photo_key: entry(key, false),
    photo_width: entry(width, false),
    photo_height: entry(height, false),
  };
  const owner = uploaderRole === 'owner';
  if (owner) {
    entries.photo_credit = entry(null, true);
    entries.photo_license = entry(null, true);
    entries.photo_source_url = entry(null, true);
  }
  await tx.execute(
    sql`update people set
          photo_key = ${key},
          photo_width = ${width},
          photo_height = ${height},
          photo_pending_key = null,
          photo_credit = case when ${owner}::boolean then null else photo_credit end,
          photo_license = case when ${owner}::boolean then null else photo_license end,
          photo_source_url = case when ${owner}::boolean then null else photo_source_url end,
          overrides = overrides || ${JSON.stringify(entries)}::jsonb
        where id = ${personId}::uuid`,
  );
  const previousKey = previous?.photo_key ?? null;
  const previousUploadId =
    previousKey === null || previousKey === key || !previousKey.startsWith('people/')
      ? null
      : uploadIdOfPersonPhotoKey(previousKey);
  return { previousUploadId };
}

/**
 * After the pass committed: deletes the upload's original and marks it deleted (CTL-63 "Upload
 * original"), then logs `media.done`. Only after the commit, and never while the photo is held
 * (D-281).
 */
export async function finishPersonPhotoPass(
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
  ctx.log.info('media.done', { target: 'person_photo', latencyMs });
}
