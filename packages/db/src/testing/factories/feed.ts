import type { Db, Tx } from '../../client.ts';
import { searchLog } from '../../schema/feed.ts';
import type { NewSearchLogRow, SearchLogRow } from '../../schema/feed.ts';

// The search log factory (TEST-harness-factories). The query is not marked: the table keeps
// query text by design.

/** The overrides of the SearchLogRow factory: any column but the identity `id`. */
export type SearchLogRowOverrides = Omit<Partial<NewSearchLogRow>, 'id'>;

/**
 * A logged search for `fixture query` with no counts, no offices and no click. `created_at` is
 * the override when given, else the column default.
 */
export function makeSearchLogRow(overrides: SearchLogRowOverrides = {}): NewSearchLogRow {
  return {
    query: 'fixture query',
    resultCount: null,
    powerScores: null,
    resultOfficeIds: null,
    clickedOfficeId: null,
    ...overrides,
  };
}

/** Writes makeSearchLogRow(overrides) and returns the stored row, with its identity `id`. */
export async function insertSearchLogRow(
  db: Db | Tx,
  overrides: SearchLogRowOverrides = {},
): Promise<SearchLogRow> {
  const [row] = await db.insert(searchLog).values(makeSearchLogRow(overrides)).returning();
  if (row === undefined) {
    throw new Error('The search_log insert returned no row.');
  }
  return row;
}
