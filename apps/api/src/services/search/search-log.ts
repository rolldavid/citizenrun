import { sql } from 'drizzle-orm';
import { searchLog } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import type { searchLogRow } from '@citizenrun/shared';

// search_log writes (T-search_log): the row of a logged search and the first click on it. The
// table holds no user id, and none is written (CTL-33).

export type SearchLogRow = NonNullable<ReturnType<typeof searchLogRow>>;

/** Inserts the row and returns its id as a decimal string (String of the Drizzle `number`). */
export async function insertSearchLog(db: Db, row: SearchLogRow): Promise<string> {
  const [inserted] = await db
    .insert(searchLog)
    .values({
      query: row.query,
      resultCount: row.result_count,
      powerScores: row.power_scores,
      resultOfficeIds: row.result_office_ids,
    })
    .returning({ id: searchLog.id });
  if (inserted === undefined) {
    throw new Error('The search_log insert returned no row.');
  }
  return String(inserted.id);
}

export type ClickOutcome = 'recorded' | 'already_clicked' | 'not_in_results' | 'missing';

/** E-EXP-05 step 2: the first click of a search wins (PB-46). */
export async function recordClick(
  db: Db,
  searchLogId: string,
  officeId: string,
): Promise<ClickOutcome> {
  const updated = await db.execute<{ id: string }>(
    sql`-- index: search_log primary key
update search_log set clicked_office_id = ${officeId}::uuid
where id = ${searchLogId}::bigint and clicked_office_id is null and ${officeId}::uuid = any(result_office_ids)
returning id`,
    'objects',
  );
  if (updated.length > 0) {
    return 'recorded';
  }
  const [row] = await db.execute<{
    result_office_ids: string[] | null;
    clicked_office_id: string | null;
  }>(
    sql`-- index: search_log primary key
select result_office_ids, clicked_office_id from search_log where id = ${searchLogId}::bigint`,
    'objects',
  );
  if (row === undefined) {
    return 'missing';
  }
  if (!(row.result_office_ids ?? []).includes(officeId)) {
    return 'not_in_results';
  }
  return 'already_clicked';
}
