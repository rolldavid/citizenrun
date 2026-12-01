import { sql } from 'drizzle-orm';
import type { Tx } from '../client.ts';
import { notifications } from '../schema/notifications.ts';
import type { NotificationRowInput } from './storage.ts';

/** The rows one insert may carry, the batch J-notify.event writes in. */
export const NOTIFICATION_INSERT_MAX = 1000;

/** One notification row to write: a builder's output with its id and recipient. */
export type NotificationInsert = NotificationRowInput & { id: string; userId: string };

/**
 * Inserts the rows in one statement inside the caller's transaction and returns the rows the
 * insert created; a row whose dedupe key its user already has is skipped. An empty list returns
 * `[]` without a statement; more than 1,000 rows throw RangeError before any SQL.
 */
export async function insertNotificationRows(
  tx: Tx,
  rows: readonly NotificationInsert[],
): Promise<Array<{ id: string; userId: string }>> {
  if (rows.length > NOTIFICATION_INSERT_MAX) {
    throw new RangeError(`at most ${String(NOTIFICATION_INSERT_MAX)} notification rows per insert`);
  }
  if (rows.length === 0) {
    return [];
  }
  return (
    tx
      .insert(notifications)
      .values(
        rows.map((row) => ({
          id: row.id,
          userId: row.userId,
          type: row.type,
          actorId: row.actorId,
          target: row.target,
          groupKey: row.groupKey,
          dedupeKey: row.dedupeKey,
          pinned: row.pinned,
        })),
      )
      // The conflict target is the partial unique index notifications_one_dedupe.
      .onConflictDoNothing({
        target: [notifications.userId, notifications.dedupeKey],
        where: sql`${notifications.dedupeKey} is not null`,
      })
      .returning({ id: notifications.id, userId: notifications.userId })
  );
}
