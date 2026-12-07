/** A database object that lives only in an SQL migration, outside the Drizzle schema. */
export type SqlOnlyObject = { table: string; object: string };

/**
 * The indexes and constraints the SQL migrations create that the Drizzle schema cannot declare,
 * so `check:db` reports no drift for them. Each is named here with its table.
 */
export const SQL_ONLY_OBJECTS: readonly SqlOnlyObject[] = [
  // Deferrable initially deferred, so a newer quote can replace an older one in one transaction.
  { table: 'person_quotes', object: 'person_quotes_replaced_by_fkey' },
];
