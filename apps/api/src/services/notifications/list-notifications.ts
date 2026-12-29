import type { Db, Tx } from '@citizenrun/db';
import type { NotificationsPage } from '@citizenrun/shared';
import { decodeCursor, encodeCursor } from '../../lib/cursor.ts';
import { NotificationsCursorSchema, selectGroupPage, selectPinned } from './groups.ts';
import { hydrateGroups } from './hydrate.ts';
import type { HydrateContext } from './hydrate.ts';

// E-NOTIF-01: one page of the viewer's Activity list, grouped by L-notification-groups.

const DEFAULT_LIMIT = 20; // 03a section 1.6

/**
 * One page of the viewer's Activity; a bad cursor is 400 `invalid_cursor`. The next cursor is the
 * last group the query returned, before hydration left any out, so no row is skipped. `pinned` is
 * filled on the first page only.
 */
export async function listNotifications(
  db: Db | Tx,
  viewerId: string,
  query: { cursor?: string | undefined; limit?: number | undefined },
  ctx: HydrateContext,
): Promise<NotificationsPage> {
  const cursor =
    query.cursor === undefined ? null : decodeCursor(NotificationsCursorSchema, query.cursor);
  const limit = query.limit ?? DEFAULT_LIMIT;
  const { groups, hasMore } = await selectGroupPage(
    db,
    viewerId,
    cursor,
    limit,
    ctx.now,
    ctx.flags,
    ctx.reader,
  );
  const last = groups.at(-1);
  const nextCursor =
    hasMore && last !== undefined
      ? encodeCursor(NotificationsCursorSchema, { h: last.headId, d: last.day })
      : null;
  const items = await hydrateGroups(db, viewerId, groups, ctx);
  const pinned =
    cursor === null
      ? await hydrateGroups(db, viewerId, await selectPinned(db, viewerId, ctx.reader), ctx)
      : [];
  return { items, nextCursor, pinned };
}
