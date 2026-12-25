import { PEOPLE_PHOTO_COLUMNS, SUPPRESSION_PAIRS } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

// PIPE-loader-suppressions (D-354, T-suppressions): SQL fragments the loader's statements read
// `suppressions` through, by its natural key (`suppressions_target_key`). Table and field names
// come from SUPPRESSION_PAIRS only, never from data, so the loader honours exactly the pairs the
// admin removal decision accepts.

type SuppressedTable = 'people' | 'offices' | 'officeholders' | 'contact_points';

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
  return sql`exists (select 1 from suppressions x
                     where x.target_table = ${table} and x.target_key = ${keyExpr}
                       and x.field = ${field})`;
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
