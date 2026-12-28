import { activeOffices, offices, personTakenDown, seatsKnownSql } from '@citizenrun/db';
import type { Tx } from '@citizenrun/db';
import { sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

// The counts of one feed page (03c section 3.8, D-532): one statement each for every item of the
// page that needs them, never one per item.

// The candidacy statuses that hold a seat's filing (filedCount, unfiledSeats).
const FILED_STATUSES = ['filed', 'qualified', 'on_ballot', 'advanced'];

export type StoryCounts = { seatsUp: number | null; unfiledSeats: number | null };

export type StoryRef = { officeTypeId: string; electionYear: number; states: readonly string[] };

/** The key storyCounts returns each story under. */
export function storyCountKey(officeTypeId: string, electionYear: number): string {
  return `${officeTypeId}:${String(electionYear)}`;
}

function countOf(value: number | string | null): number | null {
  return value === null ? null : Number(value);
}

/**
 * Per candidacy, the number of candidacies of its election whose status is filed, qualified,
 * on_ballot or advanced; null when the candidacy has no election. An unknown id is absent.
 */
export async function filedCounts(
  tx: Tx,
  candidacyIds: readonly string[],
): Promise<Map<string, number | null>> {
  const counts = new Map<string, number | null>();
  const ids = [...new Set(candidacyIds)];
  if (ids.length === 0) {
    return counts;
  }
  // index: candidacies_pkey; candidacies_election (election_id prefix)
  const rows = await tx.execute<{ id: string; filed: number | string | null }>(
    sql`select c.id,
               case when c.election_id is null then null
                    else (select count(*) from candidacies c2
                          where c2.election_id = c.election_id
                            and c2.status = any(${sql.param(FILED_STATUSES)}::text[])
                            and not ${personTakenDown(sql`c2.person_id`)})
               end as filed
        from candidacies c
        where c.id = any(${sql.param(ids)}::uuid[])`,
    'objects',
  );
  for (const row of rows) {
    counts.set(row.id, countOf(row.filed));
  }
  return counts;
}

const so = alias(offices, 'so');

/**
 * seatsUp and unfiledSeats of each nationwide story, keyed `<officeTypeId>:<electionYear>`, over
 * the non-retired, non-placeholder offices of the story's type in its states whose next election
 * falls in its year. An office whose number of seats up is not known is in neither sum (D-1111).
 * unfiledSeats is null unless every state of the story has filing data: at
 * least one candidacy_filings row, of any status and gone or not, of a candidacy whose election's
 * office is in that state.
 */
export async function storyCounts(
  tx: Tx,
  stories: readonly StoryRef[],
): Promise<Map<string, StoryCounts>> {
  const counts = new Map<string, StoryCounts>();
  const unique = new Map<string, StoryRef>();
  for (const story of stories) {
    unique.set(storyCountKey(story.officeTypeId, story.electionYear), story);
  }
  if (unique.size === 0) {
    return counts;
  }
  const input = JSON.stringify(
    [...unique.values()].map((story) => ({
      office_type_id: story.officeTypeId,
      election_year: story.electionYear,
      states: [...story.states],
    })),
  );
  // index: offices_office_type; elections_pkey; candidacies_election (election_id prefix);
  // index: offices_state_rank (state prefix); candidacy_filings_candidacy
  const rows = await tx.execute<{
    office_type_id: string;
    election_year: number;
    seats_up: number | string | null;
    unfiled: number | string | null;
    every_state_loaded: boolean | null;
  }>(
    sql`with story as (
          select s.office_type_id, s.election_year, s.states
          from jsonb_to_recordset(${input}::jsonb)
               as s(office_type_id text, election_year int, states text[])
        ),
        seat as (
          select s.office_type_id, s.election_year,
                 coalesce(${so.seatsUpNext}, case when ${seatsKnownSql('so')} then ${so.seats} end) as seats,
                 (select count(*) from candidacies c
                  where c.election_id = ${so.nextElectionId}
                    and c.status = any(${sql.param(FILED_STATUSES)}::text[])
                    and not ${personTakenDown(sql`c.person_id`)}) as filed
          from story s
          join ${offices} ${so} on ${so.officeTypeId} = s.office_type_id and ${so.state} = any(s.states)
          join elections e on e.id = ${so.nextElectionId}
          where ${activeOffices(so)} and not ${so.placeholder}
            and extract(year from e.election_date)::int = s.election_year
        ),
        seat_sum as (
          select office_type_id, election_year, sum(seats) as seats_up,
                 sum(greatest(seats - filed, 0)) as unfiled
          from seat
          group by office_type_id, election_year
        ),
        loaded as (
          select s.office_type_id, s.election_year,
                 bool_and(exists (
                   select 1 from offices fo
                   join elections fe on fe.office_id = fo.id
                   join candidacies fc on fc.election_id = fe.id
                   join candidacy_filings cf on cf.candidacy_id = fc.id
                   where fo.state = st.state)) as every_state_loaded
          from story s
          cross join lateral unnest(s.states) as st(state)
          group by s.office_type_id, s.election_year
        )
        select s.office_type_id, s.election_year, ss.seats_up, ss.unfiled, l.every_state_loaded
        from story s
        left join seat_sum ss
          on ss.office_type_id = s.office_type_id and ss.election_year = s.election_year
        left join loaded l
          on l.office_type_id = s.office_type_id and l.election_year = s.election_year`,
    'objects',
  );
  for (const row of rows) {
    const seatsUp = countOf(row.seats_up);
    const unfiledSeats =
      seatsUp === null || row.every_state_loaded !== true ? null : countOf(row.unfiled);
    counts.set(storyCountKey(row.office_type_id, row.election_year), {
      seatsUp,
      unfiledSeats,
    });
  }
  return counts;
}
