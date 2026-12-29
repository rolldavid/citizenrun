import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Db, Tx } from './client.ts';

/** How many rows one page of `readInPages` holds. */
export const READ_PAGE_ROWS = 500;

/**
 * Runs one query and hands its rows over a page at a time, in the query's order, so that a long
 * answer is never held whole. All pages are of the one moment the query began, and the server runs
 * it once. `onPage` gets the read-only transaction the rows come from: what it reads through it is
 * current, and it needs no second connection. A query with no rows calls it never. What `onPage`
 * throws ends the read. Row types are the caller's, as with `execute`.
 */
export async function readInPages<T extends Record<string, unknown>>(
  db: Db,
  query: SQL,
  onPage: (rows: T[], tx: Tx) => Promise<void>,
): Promise<void> {
  await db.transaction(
    async (tx) => {
      await tx.execute(sql`declare read_in_pages no scroll cursor for ${query}`);
      for (;;) {
        const rows = await tx.execute<T>(
          sql.raw(`fetch forward ${String(READ_PAGE_ROWS)} from read_in_pages`),
          'objects',
        );
        if (rows.length > 0) {
          await onPage(rows, tx);
        }
        if (rows.length < READ_PAGE_ROWS) {
          return;
        }
      }
    },
    { accessMode: 'read only' },
  );
}
