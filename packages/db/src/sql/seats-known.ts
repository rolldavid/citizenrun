import { ONE_SEAT_OFFICE_TYPES } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

const ONE_SEAT_TYPES = sql.join(
  ONE_SEAT_OFFICE_TYPES.map((type) => sql`${type}`),
  sql`, `,
);

/**
 * Whether `seats` of an `offices` alias states how many people hold the office. It states nothing
 * where `seats_known` is false (D-1111), and nothing on a placeholder, which is stored with one seat
 * because we only know that it exists. On a placeholder a number an admin stated is known, and so is
 * the one seat of a type of which a government has one, while no more than one current holder is on
 * file. Every reader asks this and never the column, which a load writes as true for a placeholder.
 */
export function seatsKnownSql(office: string): SQL {
  const o = sql.identifier(office);
  // index: officeholders_office
  return sql`(${o}.seats_known and (not ${o}.placeholder or ${o}.overrides ? 'seats'
    or (${o}.office_type_id in (${ONE_SEAT_TYPES})
        and (select count(*) from officeholders sh
             where sh.office_id = ${o}.id and sh.until is null) <= 1)))`;
}
