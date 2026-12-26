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

/** The elections that fill a seat; a primary names no holder and a retention no new one. */
const SEATING_KINDS = ['general', 'general_runoff', 'special'] as const;

type NewHolder = {
  office_id: string;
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
 * The live offices whose change is the start of a term: every holder the bundle newly seats there
 * began on or after the day the live edition was loaded, and by `today`, and is a certified winner of
 * the last election before that day; and the office loses no more holders than it gains. An office
 * with one new holder of another kind, or none, is counted like any other.
 */
export async function certifiedTurnovers(
  db: Db | Tx,
  bundleId: string,
  input: { readonly today: string; readonly zone: string },
): Promise<string[]> {
  const b = sql`${bundleId}::uuid`;
  const day = sql`${input.today}::date`;
  // index: bundle_rows_key; data_bundles_loaded; officeholders_office; results_contest
  const rows = await db.execute<NewHolder>(
    sql`with live as (
          select (max(loaded_at) at time zone ${input.zone})::date as day from data_bundles
          where kind = 'full' and loaded_at is not null and id <> ${b}),
        held as materialized (
          select h.data ->> 'office_key' as office_key, p.id as person_id, p.data as person,
                 (h.data ->> 'since')::date as since
          from staging.bundle_rows h
          left join staging.bundle_rows p on p.bundle_id = ${b} and p.file = 'people'
                                         and p.source_key = h.data ->> 'person_key'
          where h.bundle_id = ${b} and h.file = 'officeholders' and h.data ->> 'until' is null
            and not ${rowSuppressed('officeholders', sql`h.source_key`)}),
        seated as materialized (
          select o.source_key as office_key, l.person_id
          from officeholders l join offices o on o.id = l.office_id
          where l.until is null and o.retired_at is null),
        fresh as materialized (
          select h.* from held h
          where not exists (select 1 from seated s
                            where s.office_key = h.office_key and s.person_id = h.person_id)),
        gone as (
          select s.office_key, count(*) as n from seated s
          where not exists (select 1 from held h
                            where h.office_key = s.office_key and h.person_id = s.person_id)
          group by 1),
        turned as materialized (
          select f.office_key
          from fresh f cross join live left join gone g on g.office_key = f.office_key
          group by f.office_key, g.n
          having bool_and(coalesce(f.since >= live.day and f.since <= ${day}, false))
             and count(*) >= coalesce(g.n, 0)),
        contests as materialized (
          select r.data ->> 'office_key' as office_key, (r.data ->> 'election_date')::date as held_on,
                 (r.data ->> 'certified')::boolean as certified, r.data -> 'candidates' as candidates
          from staging.bundle_rows r join turned t on t.office_key = r.data ->> 'office_key'
          where r.bundle_id = ${b} and r.file = 'results'
            and r.data ->> 'kind' in ${[...SEATING_KINDS]}
          union all
          select t.office_key, r.election_date, r.certified, r.candidates
          from results r join offices o on o.id = r.office_id
          join turned t on t.office_key = o.source_key
          where r.kind in ${[...SEATING_KINDS]}
            and not exists (select 1 from staging.bundle_rows s
                            where s.bundle_id = ${b} and s.file = 'results'
                              and s.source_key = r.source_key)),
        last_contest as (
          select f.office_key, f.person_id, max(c.held_on) as held_on
          from fresh f join contests c on c.office_key = f.office_key and c.held_on <= f.since
          group by 1, 2)
        select o.id as office_id, f.person ->> 'first_name' as first_name,
               f.person ->> 'middle_name' as middle_name, f.person ->> 'last_name' as last_name,
               f.person ->> 'suffix' as suffix,
               (select array_agg(e ->> 'name')
                from last_contest lc
                join contests c on c.office_key = lc.office_key and c.held_on = lc.held_on
                cross join lateral jsonb_array_elements(
                  case when jsonb_typeof(c.candidates) = 'array' then c.candidates else '[]' end) e
                where lc.office_key = f.office_key and lc.person_id = f.person_id
                  and c.certified and (e ->> 'winner')::boolean) as winners
        from turned t
        join fresh f on f.office_key = t.office_key
        join offices o on o.source_key = t.office_key`,
    'objects',
  );
  if (rows.length === 0) {
    return [];
  }
  const pairs = await loadNicknamePairs(db);
  const offices = new Map<string, boolean>();
  for (const row of rows) {
    const won = (row.winners ?? []).some((winner) => isPerson(winner, row, pairs));
    offices.set(row.office_id, won && (offices.get(row.office_id) ?? true));
  }
  return [...offices].filter(([, won]) => won).map(([id]) => id);
}
