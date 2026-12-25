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

/** The longest one statement of a gate may run before its load is stopped with the gate's name. */
export const MONEY_GATE_LIMIT_MS = 900_000;

/** A gate ran into its time limit. The bundle was not judged: nothing about its rows is known. */
export class MoneyGateTimeoutError extends Error {
  override readonly name = 'MoneyGateTimeoutError';
  readonly gate: string;
  readonly limitMs: number;

  constructor(gate: string, limitMs: number) {
    super(`The check ${gate} ran into its time limit.`);
    this.gate = gate;
    this.limitMs = limitMs;
  }

  /** The gate's detail in the bundle's stats, in plain words. */
  get detail(): string {
    const minutes = Math.round((this.limitMs / 60_000) * 100) / 100;
    return `not judged: the check was stopped after ${String(minutes)} minutes`;
  }
}

/** SQLSTATE query_canceled: a statement limit, or a cancel request. */
const QUERY_CANCELED = '57014';

function isCanceled(error: unknown): boolean {
  for (let at = error; at instanceof Error; at = at.cause) {
    if ('code' in at && at.code === QUERY_CANCELED) {
      return true;
    }
  }
  return false;
}

/**
 * Runs `check` as the gate `gate` in a transaction of its own, a savepoint inside another one, whose
 * every statement may run for at most `limitMs`; a statement that reaches it ends the check with a MoneyGateTimeoutError.
 */
export async function withGateLimit<T>(
  db: Db | Tx,
  gate: string,
  limitMs: number,
  check: (tx: Tx) => Promise<T>,
): Promise<T> {
  const startedAt = performance.now();
  try {
    return await inCheck(db, async (tx) => {
      const [set] = await tx.execute<{ before: string }>(
        sql`select b.before, set_config('statement_timeout', ${String(limitMs)}, true)
            from (select current_setting('statement_timeout') as before offset 0) b`,
        'objects',
      );
      const answer = await check(tx);
      // Inside a longer transaction the limit would outlive the check.
      await tx.execute(sql`select set_config('statement_timeout', ${set?.before ?? '0'}, true)`);
      return answer;
    });
  } catch (error) {
    // Canceled before the limit is someone's cancel request, which is not a slow check. The database
    // times the limit on its own clock, which can differ from this one by a few milliseconds.
    if (isCanceled(error) && performance.now() - startedAt >= limitMs * 0.99) {
      throw new MoneyGateTimeoutError(gate, limitMs);
    }
    throw error;
  }
}
