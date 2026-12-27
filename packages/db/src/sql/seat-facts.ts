import type { SeatHolderFact, SeatResultFact, SeatVoteFact } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

// What is on file of the seats of an office beside the answers why they have no name: the holders, the
// results and the votes, in the shapes reasonStands reads. The API and the loader read them the same way.

/** The three lists as one row has them; of nothing on file each is empty. */
export type SeatFactRow = {
  holders: (SeatHolderFact & { personKey: string; personId?: string })[];
  results: SeatResultFact[];
  votes: SeatVoteFact[];
};

const listOf = (item: SQL, rows: SQL): SQL =>
  sql`(select coalesce(jsonb_agg(${item}), '[]'::jsonb) from ${rows})`;

/** The columns of a result as SQL texts, from the table or from a staged row. */
type ResultColumns = {
  electionDate: SQL;
  takesOfficeOn: SQL;
  kind: SQL;
  party: SQL;
  seat: SQL;
  candidates: SQL;
  winnerVotes: SQL;
  retained: SQL;
};

/** SQL: one result as a SeatResultFact. The winner of a party's primary is elected to nothing. */
export function resultFactSql(r: ResultColumns): SQL {
  const elects = sql`(${r.kind} not in ('primary', 'primary_runoff') or ${r.party} is null)`;
  return sql`jsonb_build_object(
    'electionDate', ${r.electionDate}, 'takesOfficeOn', ${r.takesOfficeOn},
    'kind', ${r.kind}, 'seat', ${r.seat},
    'winners', (select coalesce(jsonb_agg(c -> 'name'), '[]'::jsonb)
                from jsonb_array_elements(case when ${elects} and jsonb_typeof(${r.candidates}) = 'array'
                                               then ${r.candidates} else '[]'::jsonb end) as c
                where c -> 'winner' = 'true'::jsonb),
    'isWon', case when ${r.kind} = 'retention' then coalesce(${r.retained}, false)
                  else ${elects} and ${r.winnerVotes} is not null end)`;
}

/** SQL: `holders`, `results` and `votes` of the live office `officeId`, as columns of a select. */
export function liveSeatFactsSql(officeId: SQL): SQL {
  // index: officeholders_office, people_pkey; results_contest_key; elections_contest_key
  return sql`${listOf(
    sql`jsonb_build_object(
          'personKey', p.source_key, 'personId', p.id, 'name', p.name, 'seatLabel', oh.seat_label, 'since', oh.since::text,
          'listedOn', oh.field_meta -> 'person' ->> 'stated_on',
          'until', coalesce(oh.until, oh.term_ended_on)::text,
          'open', oh.until is null and oh.term_ended_on is null)`,
    sql`officeholders oh join people p on p.id = oh.person_id where oh.office_id = ${officeId}`,
  )} as holders,
  ${listOf(
    resultFactSql({
      electionDate: sql`r.election_date::text`,
      takesOfficeOn: sql`r.takes_office_on::text`,
      kind: sql`r.kind`,
      party: sql`r.party`,
      seat: sql`r.seat`,
      candidates: sql`r.candidates`,
      winnerVotes: sql`r.winner_votes`,
      retained: sql`r.retained`,
    }),
    sql`results r where r.office_id = ${officeId}`,
  )} as results,
  ${listOf(
    sql`jsonb_build_object('electionDate', e.election_date::text, 'kind', e.kind)`,
    sql`elections e where e.office_id = ${officeId} and e.retired_at is null`,
  )} as votes`;
}
