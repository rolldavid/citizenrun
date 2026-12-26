import { sql } from 'drizzle-orm';
import type { Tx } from '../client.ts';
import { emptyStats } from './stats.ts';

/**
 * Makes the next full load read every file (D-1135). What a load reads beside the bundle is known to
 * the next one as a hash (loaderState), which is the same again once a change is taken back, though
 * the tables may not be: a lifted takedown leaves the field it emptied, and a revert does not restore
 * every table. An action like these calls this in its own transaction. An edition that is loading now
 * is marked as well, because it may have read or written the rows before the action.
 */
export async function readEverythingNext(tx: Tx): Promise<void> {
  // index: none; the bundles are few
  await tx.execute(
    sql`update data_bundles
        set stats = coalesce(stats, ${JSON.stringify(emptyStats())}::jsonb) - 'source_state'
                    || case when status = 'loading' then '{"read_everything_next": true}'::jsonb
                            else '{}'::jsonb end
        where kind = 'full' and (status = 'loading' or stats ? 'source_state')`,
  );
}
