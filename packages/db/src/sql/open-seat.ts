import type { OpenSeatReason } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { governmentEndedOnSql } from './ended-government.ts';
import { endedTermSql, officeTodaySql } from './ended-term.ts';
import { personTakenDown } from './taken-down.ts';

// The one rule for a seat that is known to be open (L-office-summary step 8): the seat up next is
// vacant, else its holder has reached the term limit, else its holder is known not to run again. It is
// the shared openSeatOf as an expression, and a test holds the two to one answer. The answer of an
// office, the list's filter and the map's tiles all read it here. No row says that a seat
// is not open: an office the rule finds nothing for is one whose seat is not known to be open.

export type { OpenSeatReason };

/** A holder of the office `o` whose word opens its seat: named, in the seat up next and still in their term. */
function holderUpNext(now: Date): SQL {
  // A single-seat office: seats = 1 and body_size null or 1 (L-holders-up-next), never one whose
  // number of seats is not known (D-1111).
  const singleSeat = sql`(o.seats_known and o.seats = 1 and (o.body_size is null or o.body_size = 1))`;
  // What a holder whose term ended said of the race for the next term no longer opens the seat.
  const { inTerm } = endedTermSql('oh', officeTodaySql(sql`j.timezone`, now));
  return sql`oh.office_id = o.id and oh.until is null and ${inTerm}
             and (${singleSeat} or oh.seat_up_next = true)
             and not ${personTakenDown(sql`oh.person_id`)}`;
}

/**
 * Why the seat up next of the office `o` in the jurisdiction `j` is open on `now`, an OpenSeatReason;
 * null where it is not known to be. A government that ended has no seat to call open (D-1111).
 */
export function openSeatSql(now: Date): SQL {
  const ended = governmentEndedOnSql('j', officeTodaySql(sql`j.timezone`, now));
  // index: officeholders_office
  const holder = (says: SQL): SQL =>
    sql`exists (select 1 from officeholders oh where ${holderUpNext(now)} and ${says})`;
  return sql`(case when (${ended}) is not null then null
                   when o.vacant_seats_up_next >= 1 then 'vacant'
                   when ${holder(sql`oh.term_limited`)} then 'term_limited'
                   when ${holder(sql`oh.not_running`)} then 'not_running' end)`;
}

/**
 * The ids of every office whose seat is known to be open on `now`. The rule is asked only of the
 * offices that one of its three facts names, which are few: a list or a map tile that asks for open
 * seats reads these and never the whole table.
 */
export function openOfficeIdsSql(now: Date): SQL {
  // index: offices_vacant, officeholders_leaving, offices_pkey, jurisdictions_pkey
  return sql`select o.id
             from (select v.id from offices v where v.vacant_seats_up_next >= 1
                   union
                   select l.office_id from officeholders l
                   where l.until is null and (l.term_limited or l.not_running)) named
             join offices o on o.id = named.id
             join jurisdictions j on j.id = o.jurisdiction_id
             where ${openSeatSql(now)} is not null`;
}
