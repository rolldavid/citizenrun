import { PEOPLE_PHOTO_COLUMNS, SUPPRESSION_PAIRS } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Tx } from '../client.ts';

// PIPE-loader-suppressions (D-354, T-suppressions): SQL fragments the loader's statements read
// `suppressions` through, by its natural key (`suppressions_target_key`). Table and field names
// come from SUPPRESSION_PAIRS only, never from data, so the loader honours exactly the pairs the
// admin removal decision accepts.

type SuppressedTable = 'people' | 'offices' | 'officeholders' | 'contact_points';

/**
 * The end of a seat's key that stands for every first day, `<office key>|<person key>|*`: two lists can
 * know another day of one seat (T-suppressions).
 */
export const ANY_FIRST_DAY = '|*';

/** The length of a first day, `YYYY-MM-DD`. */
const FIRST_DAY_LENGTH = 10;

/**
 * SQL: the key that stands for the seat of `key` whatever its first day, which ends the key or is
 * missing there. No pattern: a load asks it of every seat.
 */
function anyFirstDay(key: SQL): SQL {
  return sql`(case when right(${key}, 1) = '|' then ${key}
                   else left(${key}, ${-FIRST_DAY_LENGTH}::int) end || '*')`;
}

function allows(table: keyof typeof SUPPRESSION_PAIRS, field: string): boolean {
  return (SUPPRESSION_PAIRS[table] as readonly string[]).includes(field);
}

/** The suppression field that governs a column: `photo_key` for each photo column of `people`; null when none may. */
export function suppressionFieldOf(table: 'people' | 'offices', column: string): string | null {
  const field =
    table === 'people' && (PEOPLE_PHOTO_COLUMNS as readonly string[]).includes(column)
      ? 'photo_key'
      : column;
  return field !== '*' && allows(table, field) ? field : null;
}

function named(table: SuppressedTable, keyExpr: SQL, field: string): SQL {
  // index: suppressions_target_key
  if (table !== 'officeholders') {
    return sql`exists (select 1 from suppressions x
                       where x.target_table = ${table} and x.target_key = ${keyExpr}
                         and x.field = ${field})`;
  }
  // The few keys of seats are read once each time, not looked up for every seat.
  const keys = sql`(select x.target_key from suppressions x
                    where x.target_table = ${table} and x.field = ${field})`;
  return sql`(${keyExpr} in ${keys} or ${anyFirstDay(keyExpr)} in ${keys})`;
}

/** SQL: true when a '*' suppression names the row of <table> whose source_key is <keyExpr>. */
export function rowSuppressed(table: SuppressedTable, keyExpr: SQL): SQL {
  // A table with no '*' pair has no whole-row suppression to honour.
  return allows(table, '*') ? named(table, keyExpr, '*') : sql`false`;
}

/** SQL: true when a suppression names <column> of the row of <table> whose source_key is <keyExpr>. */
export function columnSuppressed(table: 'people' | 'offices', keyExpr: SQL, column: string): SQL {
  const field = suppressionFieldOf(table, column);
  if (field === null) {
    throw new RangeError('No suppression may name this column.');
  }
  return named(table, keyExpr, field);
}

/** SQL: <valueExpr>, or null when a suppression names <column> of that row. */
export function suppressedValue(
  table: 'people' | 'offices',
  keyExpr: SQL,
  column: string,
  valueExpr: SQL,
): SQL {
  return sql`case when ${columnSuppressed(table, keyExpr, column)} then null else ${valueExpr} end`;
}

/** Writes null into every column a suppression names, of the rows `ids`, a query of ids, has. */
export async function clearSuppressed(
  tx: Tx,
  table: 'people' | 'offices',
  ids: SQL,
): Promise<void> {
  for (const field of SUPPRESSION_PAIRS[table] as readonly string[]) {
    if (field === '*') {
      continue;
    }
    const names: readonly string[] =
      table === 'people' && field === 'photo_key' ? PEOPLE_PHOTO_COLUMNS : [field];
    const columns = names.map((name) => sql.identifier(name));
    // index: <table>_pkey; suppressions_target_key
    await tx.execute(
      sql`update ${sql.identifier(table)} t set ${sql.join(
        columns.map((column) => sql`${column} = null`),
        sql`, `,
      )}
          where t.id in (${ids})
            and (${sql.join(
              columns.map((column) => sql`t.${column} is not null`),
              sql` or `,
            )})
            and ${columnSuppressed(table, sql`t.source_key`, field)}`,
    );
  }
}
