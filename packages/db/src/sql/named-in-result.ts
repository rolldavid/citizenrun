import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

/**
 * The candidacy is one that a certified result names: the result of its own election closed it, and
 * is certified still. `candidacies` is the alias of the row asked about.
 */
export function namedInResultSql(candidacies: string): SQL {
  const c = sql.identifier(candidacies);
  // index: results_election
  return sql`(${c}.status in ('won', 'lost')
    and exists (select 1 from results named
                where named.election_id = ${c}.election_id and named.certified))`;
}
