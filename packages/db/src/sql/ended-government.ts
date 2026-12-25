import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

// The one rule for a government that ended (D-1111). The day is `jurisdictions.ended_on`, its last
// day as a law, an order or an official notice states it. A government has ended from that day on,
// which is the loader's own rule for the seats it closes, so no page says a holder left an office
// that it still offers. A unit that is only missing from an edition has no such day: it is retired.

/** The last day of the government at `jurisdiction`, once it is reached on the day `today`; else null. */
export function governmentEndedOnSql(jurisdiction: string, today: SQL): SQL {
  const day = sql`${sql.identifier(jurisdiction)}.ended_on`;
  return sql`case when ${day} <= ${today} then ${day} end`;
}

/**
 * The official page that states the last day of the government at `jurisdiction`; null when the
 * government has no such day or the day has no page. A day is told to a runner only with its page.
 */
export function governmentEndSourceSql(jurisdiction: string): SQL {
  const j = sql.identifier(jurisdiction);
  return sql`case when ${j}.ended_on is not null
                  then nullif(${j}.field_meta -> 'ended_on' ->> 'source_url', '') end`;
}

/**
 * Whether an election is one of its government's: held on or before its last day. It reads no
 * clock: once a law has set the day a government ends, a later election of it will not be held.
 */
export function electionStandsSql(election: string, jurisdiction: string): SQL {
  const day = sql`${sql.identifier(jurisdiction)}.ended_on`;
  return sql`(${day} is null or ${sql.identifier(election)}.election_date <= ${day})`;
}

/** electionStandsSql for a statement that reads the election alone: any row with its `office_id` and `election_date`. */
export function electionStandsAloneSql(election: string): SQL {
  const e = sql.identifier(election);
  // index: offices_pkey, jurisdictions_pkey
  return sql`not exists (select 1 from offices eo join jurisdictions ej on ej.id = eo.jurisdiction_id
                         where eo.id = ${e}.office_id and ej.ended_on < ${e}.election_date)`;
}
