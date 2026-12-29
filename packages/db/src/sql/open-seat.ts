import {
  ANY_TERM_BEGINS_WITHIN_DAYS,
  DAYS_PER_YEAR,
  TERM_BEGINS_WITHIN_DAYS,
  TURNOVER_SLACK_DAYS,
} from '@citizenrun/shared';
import type { OpenSeatReason } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { electionStandsSql, governmentEndedOnSql } from './ended-government.ts';
import { endedTermSql, officeTodaySql } from './ended-term.ts';
import { seatsKnownSql } from './seats-known.ts';
import { personTakenDown } from './taken-down.ts';

// The one rule for a seat that is known to be open (L-office-summary step 8): the seat up next is
// vacant, else its holder has reached the term limit, else its holder is known not to run again, and voters have not yet chosen who follows. It is
// the shared openSeatOf as an expression, and a test holds the two to one answer. The answer of an
// office reads it here; the list's filter and the map's tiles read the vacancies in it. No row says that a seat
// is not open: an office the rule finds nothing for is one whose seat is not known to be open.

export type { OpenSeatReason };

/** The votes that put someone in an office, by the alias of an elections row (the shared choicesOf). */
const choosesSql = (e: SQL): SQL =>
  sql`(${e}.kind in ('general', 'general_runoff', 'special') or (${e}.kind = 'primary' and ${e}.elects_outright))`;

/**
 * The day of the last such vote on the office `o` before `today`, on file as an election or as a
 * result. An election the files dropped after its day was held; one dropped before it was withdrawn.
 */
function lastChoiceSql(today: SQL): SQL {
  // index: elections_contest_key (office_id prefix); results_contest_key (office_id prefix)
  return sql`greatest(
    (select max(e.election_date) from elections e
     where e.office_id = o.id and e.election_date < ${today}
       and (e.retired_at is null or e.retired_at >= e.election_date)
       and ${choosesSql(sql`e`)} and ${electionStandsSql('e', 'j')}),
    (select max(r.election_date) from results r
     where r.office_id = o.id and r.election_date < ${today}
       and r.kind in ('general', 'general_runoff', 'special')))`;
}

/**
 * One row `last`: the day of the last choice, and the cited first day of the terms it filled, null
 * unless every result of the day has one. The fences have each worked out once and not at each mention.
 */
function lastSql(today: SQL): SQL {
  // index: results_contest_key (office_id prefix)
  return sql`(select held.day, (
      select case when count(*) = count(r.takes_office_on) then max(r.takes_office_on) end
      from results r
      where r.office_id = o.id and r.election_date = held.day
        and r.kind in ('general', 'general_runoff', 'special')) as began
    from (select ${lastChoiceSql(today)} as day offset 0) held offset 0) last`;
}

/** Whether `day` is known to be later than the terms of the row `last` began (the shared isAfterTurnover). */
const isAfterTurnoverSql = (day: SQL): SQL =>
  sql`${day} > case when last.began is null then last.day + ${ANY_TERM_BEGINS_WITHIN_DAYS}::int
                    else greatest(last.day + ${TERM_BEGINS_WITHIN_DAYS}::int, last.began + ${TURNOVER_SLACK_DAYS}::int) end`;

/** The elections of the office `o` still to come that put someone in it. */
function choicesToComeSql(today: SQL): SQL {
  // index: elections_contest_key (office_id prefix)
  return sql`from elections e
             where e.office_id = o.id and e.retired_at is null and e.election_date >= ${today}
               and ${choosesSql(sql`e`)} and ${electionStandsSql('e', 'j')}`;
}

/**
 * Whether a result of `day` names the person as a winner: the whole first and last name, in that
 * order, and the same mark after it. A name that is written in another way is not known to be theirs.
 */
function wonSql(person: SQL, day: SQL): SQL {
  const suffix = sql`'(?: (jr|sr|ii|iii|iv|v))?$'`;
  // index: results_contest_key (office_id prefix); people_pkey
  return sql`exists (
    select 1 from results r
    cross join lateral jsonb_array_elements(
      case when jsonb_typeof(r.candidates) = 'array' then r.candidates else '[]' end) c
    join people p on p.id = ${person}
    where r.office_id = o.id and r.election_date = ${day}
      and r.kind in ('general', 'general_runoff', 'special')
      and (c ->> 'winner')::boolean
      and os_name_key(p.first_name, null) is not null and os_name_key(p.last_name, null) is not null
      and os_name_key(c ->> 'name', null)
          ~ ('^' || os_name_key(p.first_name, null) || '( .*)? ' || os_name_key(p.last_name, null) || ${suffix})
      and substring(os_name_key(c ->> 'name', null) from ' (jr|sr|ii|iii|iv|v)$')
          is not distinct from os_name_key(p.suffix, null))`;
}

/**
 * Whether voters are known not to have chosen yet who follows the holder in the row `holder` of the
 * office `o`, on `now`: the shared awaitsChoice. Every reader of a holder's term limit, or of their
 * not running, asks this first.
 */
export function holderAwaitsChoiceSql(holder: string, now: Date): SQL {
  const h = sql.identifier(holder);
  const today = officeTodaySql(sql`j.timezone`, now);
  return sql`(select case
      when ${h}.term_end is not null then
        ${h}.term_end > ${today}
        and coalesce((select min(e.election_date) ${choicesToComeSql(today)}) <= ${h}.term_end,
                     last.day is null and ${h}.term_end > ${today} + ${ANY_TERM_BEGINS_WITHIN_DAYS}::int)
      else coalesce(${isAfterTurnoverSql(sql`${h}.since`)}, false)
           or ${wonSql(sql`${h}.person_id`, sql`last.day`)} end
    from ${lastSql(today)})`;
}

/**
 * Whether what the row `holder` of the office `o` says of a term limit stands on `now`: the word of a
 * source does, and a count of our own unless the holder is past the limit (the shared
 * isPastTermLimit). Every reader of a holder's term limit asks this too.
 */
export function termLimitStandsSql(holder: string, now: Date): SQL {
  const h = sql.identifier(holder);
  const today = officeTodaySql(sql`j.timezone`, now);
  return sql`(${h}.field_meta #> '{term_limited,derived}' is null
    or coalesce(greatest(1, round((${today} - ${h}.since) / (nullif(o.term_years, 0) * ${DAYS_PER_YEAR}::numeric)))
                <= o.term_limit_terms, true))`;
}

/** Whether voters have not chosen yet who fills the vacant seat of the office `o`: the shared vacancyAwaitsChoice. */
export function vacancyAwaitsChoiceSql(now: Date): SQL {
  const today = officeTodaySql(sql`j.timezone`, now);
  // index: officeholders_office
  return sql`(select coalesce((select e.kind = 'special' ${choicesToComeSql(today)}
                   order by e.election_date, (e.kind = 'special') desc limit 1), false)
      or exists (select 1 from officeholders lh
                 where lh.office_id = o.id and ${isAfterTurnoverSql(sql`lh.until`)})
    from ${lastSql(today)})`;
}

/** A holder of the office `o` whose word opens its seat: named, in the seat up next and still in their term. */
function holderUpNext(now: Date): SQL {
  // A single-seat office: seats = 1 and body_size null or 1 (L-holders-up-next), never one whose
  // number of seats is not known (D-1111).
  const singleSeat = sql`(${seatsKnownSql('o')} and o.seats = 1 and (o.body_size is null or o.body_size = 1))`;
  // What a holder whose term ended said of the race for the next term no longer opens the seat.
  const { inTerm } = endedTermSql('oh', officeTodaySql(sql`j.timezone`, now));
  return sql`oh.office_id = o.id and oh.until is null and ${inTerm}
             and (${singleSeat} or oh.seat_up_next = true)
             and not ${personTakenDown(sql`oh.person_id`)}
             and ${holderAwaitsChoiceSql('oh', now)}`;
}

/** Whether a source says that the seat up next of the office `o` is vacant, with the vote on it still to come. */
function vacantSql(now: Date): SQL {
  return sql`(coalesce(o.vacant_seats_up_next, 0) >= 1 and ${vacancyAwaitsChoiceSql(now)})`;
}

/**
 * Why the seat up next of the office `o` in the jurisdiction `j` is open on `now`, an OpenSeatReason;
 * null where it is not known to be. A government that ended has no seat to call open (D-1111).
 */
export function openSeatSql(now: Date): SQL {
  const ended = governmentEndedOnSql('j', officeTodaySql(sql`j.timezone`, now));
  // index: officeholders_office
  const holder = (says: SQL): SQL =>
    sql`exists (select 1 from officeholders oh where ${says} and ${holderUpNext(now)})`;
  return sql`(case when (${ended}) is not null then null
                   when ${vacantSql(now)} then 'vacant'
                   when ${holder(sql`oh.term_limited and ${termLimitStandsSql('oh', now)}`)} then 'term_limited'
                   when ${holder(sql`oh.not_running`)} then 'not_running' end)`;
}

/** `what` of every office `o` whose seat a source says is open on `now`. */
function openOfficeRows(what: SQL, now: Date): SQL {
  const ended = governmentEndedOnSql('j', officeTodaySql(sql`j.timezone`, now));
  // index: offices_vacant, offices_pkey, jurisdictions_pkey
  return sql`select ${what}
             from (select v.id from offices v where v.vacant_seats_up_next >= 1) named
             cross join lateral (select * from offices x where x.id = named.id offset 0) o
             cross join lateral (select * from jurisdictions y where y.id = o.jurisdiction_id offset 0) j
             where (${ended}) is null and ${vacantSql(now)}`;
}

/**
 * The ids of every office whose seat is certain to be open on `now` (the shared openSeatCertainty): a
 * vacancy that a source states. A term limit of our own count and a name missing from a list of
 * candidates make a seat likely open, and the filter does not ask for those. The rule is asked only of
 * the offices with a vacant seat, which are few: a list or a map tile that asks for open seats reads
 * these and never the whole table. The fences keep both rows looked up by id.
 */
export function openOfficeIdsSql(now: Date): SQL {
  return openOfficeRows(sql`o.id`, now);
}

/**
 * The same offices as a table to read in place of `offices`. The fence keeps every other test of the
 * list for these rows alone: the text index would start from each office that holds a common word.
 */
export function openOfficesSql(now: Date): SQL {
  return sql`(${openOfficeRows(sql`o.*`, now)} offset 0)`;
}
