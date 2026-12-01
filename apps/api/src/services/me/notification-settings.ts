import { users } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import {
  ApiError,
  applyNotificationSettingsUpdate,
  resolveNotificationSettings,
} from '@citizenrun/shared';
import type { NotificationSettings, UpdateNotificationSettingsBody } from '@citizenrun/shared';
import { eq } from 'drizzle-orm';

/**
 * E-ME-16: refuses an email channel without an address, merges with applyNotificationSettingsUpdate
 * and writes; answers the resolved settings. The request schema has already refused `email` on a
 * type without an email channel and a repeated type (D-420, D-468).
 */
export function updateNotificationSettings(
  db: Db,
  viewerId: string,
  body: UpdateNotificationSettingsBody,
): Promise<NotificationSettings> {
  return db.transaction(async (tx) => {
    // index: users_pkey
    const [row] = await tx
      .select({ stored: users.notificationSettings, email: users.email })
      .from(users)
      .where(eq(users.id, viewerId))
      .for('update');
    if (row === undefined) {
      throw new ApiError('unauthenticated');
    }
    if (row.email === null && (body.items ?? []).some((item) => item.email === true)) {
      throw new ApiError('email_required');
    }
    const next = applyNotificationSettingsUpdate(row.stored, body);
    await tx.update(users).set({ notificationSettings: next }).where(eq(users.id, viewerId));
    return resolveNotificationSettings(next);
  });
}
