import { localDateTimeIn } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import { officeTodaySql } from './ended-term.ts';

// The day of the next vote on each office (T-office_next_votes), as the shared nextVoteOf decides it
// and a scoring run stores it. The list's filter and the map's tiles read it here. A stored day may have
// passed since the run, so each reader compares it with the office's own day.

/** The day of an office's next vote; null where none is known. */
export type NextVoteDay = { officeId: string; voteOn: string | null };

/** Stores the days of these offices, and takes away the row of one with none. Returns the rows written. */
export async function writeNextVotes(db: Db | Tx, votes: readonly NextVoteDay[]): Promise<number> {
  if (votes.length === 0) {
    return 0;
  }
  // index: office_next_votes_pkey
  const [row] = await db.execute<{ n: number }>(
    sql`with given as materialized (
  select * from jsonb_to_recordset(${JSON.stringify(votes)}::jsonb) as g("officeId" uuid, "voteOn" date)
), gone as (
  delete from office_next_votes v using given g
  where v.office_id = g."officeId" and g."voteOn" is null
  returning 1
), put as (
  insert into office_next_votes as v (office_id, vote_on)
  select "officeId", "voteOn" from given where "voteOn" is not null
  on conflict (office_id) do update set vote_on = excluded.vote_on
  where v.vote_on <> excluded.vote_on
  returning 1
)
select ((select count(*) from gone) + (select count(*) from put))::int as n`,
    'objects',
  );
  return row?.n ?? 0;
}

/** Takes away the days of offices that are no longer live. Returns how many. */
export async function dropRetiredNextVotes(db: Db | Tx): Promise<number> {
  // index: offices_pkey
  const [row] = await db.execute<{ n: number }>(
    sql`with gone as (
  delete from office_next_votes v using offices o
  where o.id = v.office_id and o.retired_at is not null
  returning 1
) select count(*)::int as n from gone`,
    'objects',
  );
  return row?.n ?? 0;
}

/**
 * Whether the vote of a row of office_next_votes, the alias `v`, is still on file with its day: a load
 * may have withdrawn or moved it since the scoring run, and no reader offers an office for a vote that
 * its page then does not have. The conditions are those of the index, word for word. It is a value
 * that is not null, not an EXISTS and not a boolean: the planner makes a join of the first and takes
 * half the rows away for the second, and guesses either too low for a good plan.
 */
export function storedVoteStandsSql(v: SQL): SQL {
  // index: elections_votes
  return sql`(select ve.office_id from elections ve
                       where ve.office_id = ${v}.office_id and ve.election_date = ${v}.vote_on
                         and ve.retired_at is null
                         and ve.kind in ('primary', 'general', 'primary_runoff', 'general_runoff', 'special')
                         and jsonb_typeof(ve.field_meta -> 'election_date') = 'object'
                       limit 1) is not null`;
}

/** Whether a scoring run or the migration has stored any vote day: with none, nothing is known of any vote. */
export async function hasNextVotes(db: Db | Tx): Promise<boolean> {
  // index: office_next_votes_pkey
  const [row] = await db.execute<{ some: boolean }>(
    sql`select exists (select 1 from office_next_votes) as some`,
    'objects',
  );
  return row?.some === true;
}

/**
 * The ids of the offices whose next vote is on their own day of `now` or at most `days` days after it.
 * The day is the same everywhere in the country or one later than its earliest, so an office's zone is
 * read only for a vote on the first or on the last day.
 */
export function votesWithinSql(within: { now: Date; days: number }): SQL {
  const { now, days } = within;
  const first = sql`${localDateTimeIn('Pacific/Pago_Pago', now).date}::date`;
  const last = sql`${first} + ${days}::int`;
  // index: office_next_votes_day, offices_pkey, jurisdictions_pkey
  return sql`select v.office_id from office_next_votes v
             where v.vote_on between ${first} and ${last} + 1
               and (v.vote_on between ${first} + 1 and ${last}
                    or exists (select 1 from offices vo join jurisdictions vj on vj.id = vo.jurisdiction_id
                               where vo.id = v.office_id
                                 and v.vote_on - ${officeTodaySql(sql`vj.timezone`, now)} between 0 and ${days}::int))
               and ${storedVoteStandsSql(sql`v`)}`;
}
