import {
  middleConflict,
  nameKey,
  nicknameHit,
  parseName,
  suffixConflict,
} from '@citizenrun/shared';
import type { NicknamePairs } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import { asSuffix, loadNicknamePairs } from './match-person.ts';
import { rowSuppressed } from './suppressions.ts';

// The offices the hold on changed offices does not count (D-1135): on the day the winners of an
// election take their seats, a fifth of a state's offices can rightly change at once.

/** How long before a term begins the election that filled it can have been. */
const ELECTED_WITHIN = '1 year';

/** The elections that fill a seat; a primary names no holder and a retention no new one. */
const SEATING_KINDS = ['general', 'general_runoff', 'special'] as const;

type NewHolder = {
  office_id: string;
  /** False for an office whose holders all stay: it has no new holder to find among the winners. */
  elected: boolean;
  first_name: string | null;
  middle_name: string | null;
  last_name: string | null;
  suffix: string | null;
  /** The names of the certified winners of the last election before the term began. */
  winners: string[] | null;
};

/** Whether a result's name is the person's: equal keys or a known nickname, and no conflict. */
function isPerson(winner: string, holder: NewHolder, pairs: NicknamePairs): boolean {
  const parts = parseName(winner);
  const last = nameKey(null, parts.last);
  const first = nameKey(parts.first, null);
  return (
    last !== null &&
    first !== null &&
    last === nameKey(null, holder.last_name) &&
    (first === nameKey(holder.first_name, null) ||
      nicknameHit(parts.first, holder.first_name, parts.nickname, null, pairs)) &&
    !suffixConflict(parts.suffix, asSuffix(holder.suffix)) &&
    !middleConflict(parts.middle, holder.middle_name)
  );
}

/**
 * The live offices whose holders change by the start of a term alone. Either the same people hold the
 * same seats, in rows of a new term; or every holder the bundle newly seats there began on or after
 * the day the live edition was loaded, and by `begunBy`, and is a certified winner of the last election
 * in the year before that day, and the office loses no more holders than it gains. Of a person who
 * holds the office before and after only the seats are compared, as the hold itself counts neither a
 * first day nor the end of a term. A change in what the office's past holders were makes it no
 * turnover. The results are the live ones: the holders of a bundle are made from its own, so a wrong
 * one there would vouch for itself.
 */
export async function certifiedTurnovers(
  db: Db | Tx,
  bundleId: string,
  input: { readonly begunBy: string; readonly zone: string },
): Promise<string[]> {
  const b = sql`${bundleId}::uuid`;
  const day = sql`${input.begunBy}::date`;
  // index: bundle_rows_key; data_bundles_loaded; officeholders_source_key_key; officeholders_office;
  // results_contest
  const rows = await db.execute<NewHolder>(
    sql`with live as (
          select (max(loaded_at) at time zone ${input.zone})::date as day from data_bundles
          where kind = 'full' and loaded_at is not null and id <> ${b}),
        named as materialized (
          select h.source_key, h.data ->> 'office_key' as office_key, p.id as person_id,
                 p.data as person, h.data ->> 'seat_label' as seat_label,
                 (h.data ->> 'since')::date as since, (h.data ->> 'until')::date as until,
                 (h.data ->> 'term_end')::date as term_end
          from staging.bundle_rows h
          left join staging.bundle_rows p on p.bundle_id = ${b} and p.file = 'people'
                                         and p.source_key = h.data ->> 'person_key'
          where h.bundle_id = ${b} and h.file = 'officeholders'
            and not ${rowSuppressed('officeholders', sql`h.source_key`)}),
        held as (select * from named where until is null),
        seated as materialized (
          select o.source_key as office_key, l.person_id, l.source_key, l.seat_label
          from officeholders l join offices o on o.id = l.office_id
          where l.until is null and o.retired_at is null),
        fresh as materialized (
          select h.* from held h
          where not exists (select 1 from seated s
                            where s.office_key = h.office_key and s.person_id = h.person_id)),
        gone as materialized (
          select s.office_key, s.person_id from seated s
          where not exists (select 1 from held h
                            where h.office_key = s.office_key and h.person_id = s.person_id)),
        turned as materialized (
          select f.office_key
          from fresh f cross join live
          group by f.office_key
          having bool_and(coalesce(f.since >= live.day and f.since <= ${day}, false))
             and count(*) >= (select count(*) from gone g where g.office_key = f.office_key)),
        stays as materialized (   -- each who holds the office before and after, with their seats
          select h.office_key, h.person_id, h.seats is distinct from s.seats as moved,
                 h.rows is distinct from s.rows as rewritten
          from (select office_key, person_id,
                       array_agg(coalesce(seat_label, '') order by seat_label) as seats,
                       array_agg(source_key order by source_key) as rows
                from held group by 1, 2) h
          join (select office_key, person_id,
                       array_agg(coalesce(seat_label, '') order by seat_label) as seats,
                       array_agg(source_key order by source_key) as rows
                from seated group by 1, 2) s using (office_key, person_id)),
        renewed as (   -- the same people, in rows of a new term
          select s.office_key from stays s
          where s.office_key not in (select f.office_key from fresh f)
            and s.office_key not in (select g.office_key from gone g)
          group by s.office_key
          having bool_or(s.rewritten)),
        begun as materialized (
          select office_key, true as elected from turned
          union all
          select office_key, false from renewed),
        others as (   -- a member who moves, and a past holder who changes, comes or goes
          select s.office_key from stays s where s.moved
          union all
          select t.office_key
          from begun t join named h on h.office_key = t.office_key
          left join officeholders l on l.source_key = h.source_key
          where h.until is not null
            and (l.id is null
                 or (l.person_id, l.seat_label, l.since, l.until, l.term_end)
                    is distinct from (h.person_id, h.seat_label, h.since, h.until, h.term_end))
            -- The row of a holder of the live edition, closed.
            and (l.id is null or l.until is not null or l.person_id is distinct from h.person_id)
            and not exists (select 1 from stays s
                            where s.office_key = h.office_key and s.person_id = h.person_id)
          union all
          select t.office_key
          from begun t join offices o on o.source_key = t.office_key
          join officeholders l on l.office_id = o.id
          where l.until is not null
            and not exists (select 1 from named h
                            where h.source_key = l.source_key and h.person_id = l.person_id)
            and not exists (select 1 from stays s
                            where s.office_key = t.office_key and s.person_id = l.person_id)),
        contests as materialized (
          select t.office_key, r.election_date as held_on, r.certified, r.candidates
          from results r join offices o on o.id = r.office_id
          join turned t on t.office_key = o.source_key
          where r.kind in ${[...SEATING_KINDS]}),
        last_contest as (
          select f.office_key, f.person_id, max(c.held_on) as held_on
          from fresh f join contests c on c.office_key = f.office_key
                                      and c.held_on between f.since - ${ELECTED_WITHIN}::interval
                                                        and f.since
          group by 1, 2)
        select o.id as office_id, t.elected, f.person ->> 'first_name' as first_name,
               f.person ->> 'middle_name' as middle_name, f.person ->> 'last_name' as last_name,
               f.person ->> 'suffix' as suffix,
               (select array_agg(e ->> 'name')
                from last_contest lc
                join contests c on c.office_key = lc.office_key and c.held_on = lc.held_on
                cross join lateral jsonb_array_elements(
                  case when jsonb_typeof(c.candidates) = 'array' then c.candidates else '[]' end) e
                where lc.office_key = f.office_key and lc.person_id = f.person_id
                  and c.certified and (e ->> 'winner')::boolean) as winners
        from begun t
        left join fresh f on f.office_key = t.office_key
        join offices o on o.source_key = t.office_key
        where t.office_key not in (select x.office_key from others x)`,
    'objects',
  );
  if (rows.length === 0) {
    return [];
  }
  const pairs = await loadNicknamePairs(db);
  const offices = new Map<string, boolean>();
  for (const row of rows) {
    const won = !row.elected || (row.winners ?? []).some((winner) => isPerson(winner, row, pairs));
    offices.set(row.office_id, won && (offices.get(row.office_id) ?? true));
  }
  return [...offices].filter(([, won]) => won).map(([id]) => id);
}
