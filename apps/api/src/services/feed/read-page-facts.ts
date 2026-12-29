import { activeOffices, offices, personTakenDown, seatsKnownSql } from '@citizenrun/db';
import type { Tx } from '@citizenrun/db';
import { sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

// The counts of one feed page (03c section 3.8, D-532): one statement each for every item of the
// page that needs them, never one per item.

// The candidacy statuses that hold a seat's filing (filedCount).
const FILED_STATUSES = ['filed', 'qualified', 'on_ballot', 'advanced'];

export type StoryRef = { officeTypeId: string; electionYear: number; states: readonly string[] };

/** The key storySeatsUp returns each story under. */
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
 * seatsUp of each nationwide story, keyed `<officeTypeId>:<electionYear>`, over the non-retired,
 * non-placeholder offices of the story's type in its states whose next election falls in its year. An
 * office whose number of seats up is not known makes the sum null: the others would stand as if they were
 * all (D-1111).
 */
export async function storySeatsUp(
  tx: Tx,
  stories: readonly StoryRef[],
): Promise<Map<string, number | null>> {
  const counts = new Map<string, number | null>();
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
  // index: offices_office_type; elections_pkey
  const seats = sql`coalesce(${so.seatsUpNext}, case when ${seatsKnownSql('so')} then ${so.seats} end)`;
  const rows = await tx.execute<{
    office_type_id: string;
    election_year: number;
    seats_up: number | string | null;
  }>(
    sql`select s.office_type_id, s.election_year,
               case when count(*) = count(${seats}) then sum(${seats}) end as seats_up
        from jsonb_to_recordset(${input}::jsonb)
             as s(office_type_id text, election_year int, states text[])
        join ${offices} ${so} on ${so.officeTypeId} = s.office_type_id and ${so.state} = any(s.states)
        join elections e on e.id = ${so.nextElectionId}
        where ${activeOffices(so)} and not ${so.placeholder}
          and extract(year from e.election_date)::int = s.election_year
        group by s.office_type_id, s.election_year`,
    'objects',
  );
  for (const row of rows) {
    counts.set(storyCountKey(row.office_type_id, row.election_year), countOf(row.seats_up));
  }
  return counts;
}
