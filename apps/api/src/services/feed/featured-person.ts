import { activePeople, endedTermSql, officeTodaySql, people } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

const fp = alias(people, 'p');

/**
 * D-485: the officeholder a run-against card features, or null; one statement for the whole set.
 *
 * For a single-seat office, the current officeholder. For a multi-seat body, the current
 * officeholder whose seat is up next, the earliest start date when several; ties after that go to
 * the smaller person id. "Current" means the holding has no end date on both branches: a holder
 * who has left never stands for the seat, nor does one whose term ended longer ago than the office
 * page names them (D-1111). Only people who are not retired, not merged and not
 * roster-only are featured. Every requested id is a key of the result; an office with no such
 * holder maps to null. It reads nothing of a viewer, so a caller with no viewer may use it.
 */
export async function featuredPersonIds(
  tx: Tx | Db,
  officeIds: readonly string[],
  now: Date,
): Promise<Map<string, string | null>> {
  const ids = [...new Set(officeIds)];
  const featured = new Map<string, string | null>(ids.map((id) => [id, null]));
  if (ids.length === 0) {
    return featured;
  }
  const { shown } = endedTermSql('oh', officeTodaySql(sql`j.timezone`, now));
  // index: officeholders_office, offices_pkey, jurisdictions_pkey
  const rows = await tx.execute<{ office_id: string; person_id: string }>(
    sql`select distinct on (oh.office_id) oh.office_id, oh.person_id
        from officeholders oh
        join offices o on o.id = oh.office_id
        join jurisdictions j on j.id = o.jurisdiction_id
        join ${people} ${fp} on ${fp.id} = oh.person_id
        where oh.office_id = any(${sql.param(ids)}::uuid[])
          and ${activePeople(fp)}
          and oh.until is null and ${shown}
          and (o.seats = 1 or oh.seat_up_next is true)
        order by oh.office_id, oh.since asc nulls last, oh.person_id`,
    'objects',
  );
  for (const row of rows) {
    featured.set(row.office_id, row.person_id);
  }
  return featured;
}
