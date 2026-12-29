import { uploads } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import { and, inArray, isNull } from 'drizzle-orm';

/** Notes that the originals of these uploads are gone from `media`, after they were deleted. */
export async function markOriginalsDeleted(
  db: Db,
  uploadIds: readonly string[],
  now: Date,
): Promise<void> {
  if (uploadIds.length === 0) {
    return;
  }
  // index: uploads_pkey
  await db
    .update(uploads)
    .set({ objectDeletedAt: now })
    .where(and(inArray(uploads.id, [...uploadIds]), isNull(uploads.objectDeletedAt)));
}
