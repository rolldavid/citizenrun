import { users } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import { eq } from 'drizzle-orm';
import { feedRevisionAfter, replaceDistricts } from './user-districts.ts';

/**
 * E-ME-14: forgets the user's districts in one transaction: every `user_districts` row goes, and
 * `location_precision` and `districts_stale_at` become null. Onboarding is unchanged; a repeat
 * changes nothing more.
 */
export async function clearLocation(db: Db, input: { userId: string }): Promise<void> {
  await db.transaction(async (tx) => {
    const changed = await replaceDistricts(tx, { userId: input.userId, districtIds: [] });
    await tx
      .update(users)
      .set({
        locationPrecision: null,
        districtsStaleAt: null,
        feedRevision: feedRevisionAfter(changed),
      })
      .where(eq(users.id, input.userId));
  });
}
