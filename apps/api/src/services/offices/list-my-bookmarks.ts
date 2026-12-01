import type { ListMyBookmarksQuery, OfficeSummary, Page } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { Deps } from '../../deps.ts';
import { decodeCursor, encodeCursor } from '../../lib/cursor.ts';
import { civicReadContextOf, loadOfficeSummaries } from '../civic/loaders.ts';
import { InstantKeyCursorSchema } from './declared-runners.ts';

// E-OFF-11: the viewer's bookmarks, newest first, for the own-profile tab. Retired
// offices stay, with retiredAt set, so they can be removed; placeholders stay (PB-43).

type BookmarkRow = { officeId: string; createdKey: string };

/** E-OFF-11: one page of the viewer's bookmarked offices as OfficeSummary; a bad cursor is 400 `invalid_cursor`. */
export async function listMyBookmarks(
  deps: Deps,
  viewerId: string,
  query: ListMyBookmarksQuery,
  now: Date,
): Promise<Page<OfficeSummary>> {
  const after =
    query.cursor === undefined ? null : decodeCursor(InstantKeyCursorSchema, query.cursor);
  const afterKey = after?.s[0] ?? null;
  const afterId = after?.i ?? null;
  // The created_at text to the microsecond, so a tie below the millisecond pages exactly.
  // index: bookmarks_user
  const rows = await deps.db.execute<BookmarkRow>(
    sql`select b.office_id as "officeId",
               to_char(b.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US') as "createdKey"
        from bookmarks b
        where b.user_id = ${viewerId}::uuid
          and (${afterKey}::text is null
               or b.created_at < (${afterKey}::timestamp at time zone 'UTC')
               or (b.created_at = (${afterKey}::timestamp at time zone 'UTC')
                   and b.office_id > ${afterId}::uuid))
        order by b.created_at desc, b.office_id
        limit ${query.limit + 1}`,
    'objects',
  );
  const page = rows.slice(0, query.limit);
  const last = page.at(-1);
  const nextCursor =
    rows.length > query.limit && last !== undefined
      ? encodeCursor(InstantKeyCursorSchema, { s: [last.createdKey], i: last.officeId })
      : null;
  if (page.length === 0) {
    return { items: [], nextCursor };
  }
  const summaries = await loadOfficeSummaries(deps.db, {
    ids: page.map((row) => row.officeId),
    viewerId,
    now,
    ctx: civicReadContextOf(deps),
  });
  const items = page.flatMap((row) => {
    const summary = summaries.get(row.officeId);
    return summary === undefined ? [] : [summary];
  });
  return { items, nextCursor };
}
