import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';

// The typed sets of the money gates and checks. A staged row is jsonb, and an expression over it has
// no planner statistics: a join of two such expressions is planned for a handful of rows and runs as
// a scan per row. A check over the receipts therefore pulls the fields it compares out of the JSON
// once, into a temporary table of real columns that is analyzed, and joins that. A set lives in the
// transaction of its check: a check that fails or is stopped leaves none behind.

/** Runs one check in a transaction of its own, which its temporary sets end with. */
export async function inCheck<T>(db: Db | Tx, check: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(check);
}

/** Writes the rows of `query` into the temporary table `name` and analyzes it. */
export async function makeSet(tx: Tx, name: string, query: SQL): Promise<void> {
  const table = sql.identifier(name);
  // An earlier check of the same transaction may have left its set.
  await tx.execute(sql`drop table if exists pg_temp.${table}`);
  await tx.execute(sql`create temporary table ${table} on commit drop as ${query}`);
  await tx.execute(sql`analyze ${table}`);
}
