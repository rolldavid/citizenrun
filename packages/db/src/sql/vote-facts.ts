import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

/**
 * Whether a measure has a title of its own. Where the source gives none, the loaded row carries the
 * measure's identifier in the title's place, so a title that only repeats it is no title.
 */
export function readableTitleSql(measureAlias: string): SQL {
  const m = sql.identifier(measureAlias);
  return sql`(btrim(${m}.title) <> '' and ${m}.title <> ${m}.identifier)`;
}
