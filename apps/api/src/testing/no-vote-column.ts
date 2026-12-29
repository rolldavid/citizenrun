import type { Db } from '@citizenrun/db';
import { sql } from 'drizzle-orm';

/**
 * Makes sure that results.no_vote stands, which the answers read and no migration has made yet. Returns
 * what puts the table back: it drops the column only when this call added it.
 */
export async function addNoVoteColumn(db: Db): Promise<() => Promise<void>> {
  const stands = await db.execute(
    sql`select 1 from information_schema.columns
        where table_schema = 'public' and table_name = 'results' and column_name = 'no_vote'`,
    'objects',
  );
  if (stands.length > 0) {
    return () => Promise.resolve();
  }
  await db.execute(sql`alter table results add column no_vote jsonb`);
  return async () => {
    await db.execute(sql`alter table results drop column no_vote`);
  };
}
