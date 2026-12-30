import { candidacyNews, personTakenDown } from '@citizenrun/db';
import type { CandidacyLine, Db, Tx } from '@citizenrun/db';
import { officeHears } from '@citizenrun/shared';
import type { FollowedEvent } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { currentContestSql } from '../notify/new-candidacy.ts';

// What a load changed in the candidacies somebody follows (D-1180): the match writes every change of a
// row with what stood before it (T-bundle_changes), so nothing is compared and no country is read.

/** How many joins of records are followed from a person, in each direction. */
const MAX_MERGE_HOPS = 5; // L-person-resolve

type StatusChange = {
  id: number;
  candidacyId: string;
  personId: string;
  electionId: string;
  before: unknown;
  personFollowed: boolean;
};

export type ChangePage = {
  events: Extract<FollowedEvent, { event: 'candidacy_changed' }>[];
  /** The changes read. */
  changes: number;
  /** The last change read; null when none is left. */
  cursor: number | null;
};

/** An active account follows the office, or runs for it. */
function officeFollowed(): SQL {
  return sql`(exists (select 1 from follows f join users u on u.id = f.follower_id and u.status = 'active'
                      where f.target_type = 'office' and f.target_id = o.id)
    or exists (select 1 from declarations d join users u on u.id = d.user_id and u.status = 'active'
               where d.office_id = o.id and d.ended_at is null))`;
}

/** An active account follows the person `cy.person_id`, or a record joined to the person. */
function personFollowed(): SQL {
  return sql`exists (
    with recursive up (id, merged_into, hops) as (
      select p.id, p.merged_into, 0 from people p where p.id = cy.person_id
      union all
      select p.id, p.merged_into, up.hops + 1 from up join people p on p.id = up.merged_into
      where up.hops < ${MAX_MERGE_HOPS}::int
    ), family (id, hops) as (
      select up.id, 0 from up
      union
      select pm.from_person_id, fa.hops + 1
      from family fa
      join person_merges pm on pm.to_person_id = fa.id and pm.kind = 'merge'
      join people joined on joined.id = pm.from_person_id and joined.merged_into = fa.id
      where fa.hops < ${MAX_MERGE_HOPS}::int
    )
    select 1 from family fa
    join follows f on f.target_type = 'person' and f.target_id = fa.id
    join users u on u.id = f.follower_id and u.status = 'active')`;
}

/** The load's changes of a status after `cursor`, of current contests that somebody would be told of. */
async function readChanges(
  db: Db | Tx,
  input: { bundleId: string; cursor: number; limit: number; now: Date },
): Promise<StatusChange[]> {
  // index: bundle_changes_bundle, candidacies_pkey, elections_pkey, offices_pkey, jurisdictions_pkey,
  // follows_target, declarations_office, people_pkey, person_merges_to, users_pkey
  const rows = await db.execute<Omit<StatusChange, 'id'> & { id: string }>(
    sql`select bc.id::text as id, cy.id as "candidacyId", cy.person_id as "personId",
               cy.election_id as "electionId", bc.before -> 'status_history' as before,
               heard.by_person as "personFollowed"
        from bundle_changes bc
        join candidacies cy on cy.id = (bc.row_key ->> 'id')::uuid
        join elections e on e.id = cy.election_id
        join offices o on o.id = e.office_id
        join jurisdictions j on j.id = o.jurisdiction_id
        cross join lateral (select ${personFollowed()} as by_person) heard
        where bc.bundle_id = ${input.bundleId}::uuid and bc.table_name = 'candidacies'
          and bc.op = 'update' and bc.id > ${input.cursor}::bigint
          and jsonb_typeof(bc.before -> 'status_history') = 'array'
          and ${currentContestSql(input.now)}
          and not ${personTakenDown(sql`cy.person_id`)}
          and (heard.by_person or ${officeFollowed()})
        order by bc.id
        limit ${input.limit}`,
    'objects',
  );
  return rows.map((row) => ({ ...row, id: Number(row.id) }));
}

/** Every candidacy of these people in these elections as it stands, by person and election. */
async function readLines(
  db: Db | Tx,
  changes: readonly StatusChange[],
): Promise<ReadonlyMap<string, CandidacyLine[]>> {
  // index: candidacies_person_election_key
  const rows = await db.execute<CandidacyLine & { contest: string }>(
    sql`select c.id, c.status, c.status_history as history,
               c.person_id::text || ':' || c.election_id::text as contest
        from (select distinct w.person_id, w.election_id
              from unnest(${sql.param(changes.map((change) => change.personId))}::uuid[],
                          ${sql.param(changes.map((change) => change.electionId))}::uuid[])
                as w (person_id, election_id)) wanted
        join candidacies c on c.person_id = wanted.person_id and c.election_id = wanted.election_id`,
    'objects',
  );
  const lines = new Map<string, CandidacyLine[]>();
  for (const { contest, ...line } of rows) {
    lines.set(contest, [...(lines.get(contest) ?? []), line]);
  }
  return lines;
}

/** The next changes of a load and what each says now: one event for a person's contest and its news. */
export async function readChangePage(
  db: Db | Tx,
  input: { bundleId: string; cursor: number; limit: number; now: Date },
): Promise<ChangePage> {
  const changes = await readChanges(db, input);
  const lines =
    changes.length === 0 ? new Map<string, CandidacyLine[]>() : await readLines(db, changes);
  const events = new Map<string, ChangePage['events'][number]>();
  for (const change of changes) {
    const told = candidacyNews(
      { id: change.candidacyId, before: change.before },
      lines.get(`${change.personId}:${change.electionId}`) ?? [],
    );
    if (told === null || !(change.personFollowed || officeHears(told.news))) {
      continue;
    }
    const { candidacyId, contestId, news, step } = told;
    events.set(`${contestId}:${news}:${String(step)}`, {
      event: 'candidacy_changed',
      candidacyId,
      news,
      step,
      bundleId: input.bundleId,
    });
  }
  return {
    events: [...events.values()],
    changes: changes.length,
    cursor: changes.length < input.limit ? null : (changes.at(-1)?.id ?? null),
  };
}
