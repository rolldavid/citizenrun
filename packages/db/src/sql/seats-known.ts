import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

/**
 * Whether `seats` of an `offices` alias states how many people hold the office. It states nothing
 * where `seats_known` is false (D-1111), and nothing on a placeholder, which is stored with one seat
 * because we only know that it exists; a number an admin stated is known on either. Every reader asks
 * this and never the column, which a load writes as true for a placeholder.
 */
export function seatsKnownSql(office: string): SQL {
  const o = sql.identifier(office);
  return sql`(${o}.seats_known and (not ${o}.placeholder or ${o}.overrides ? 'seats'))`;
}
