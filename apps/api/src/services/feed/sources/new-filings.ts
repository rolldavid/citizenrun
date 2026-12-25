import {
  activeElections,
  activeOffices,
  activePeople,
  electionStandsSql,
  elections,
  offices,
  people,
} from '@citizenrun/db';
import type { Tx } from '@citizenrun/db';
import { FALLBACK_TIME_ZONE, FEED_CONSTANTS, candidacyItemKey } from '@citizenrun/shared';
import type { FeedCandidate } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { dateOfEpochMs, daysBetween, emptyCandidate } from './candidate-base.ts';
import { loadOfficeFacts, officeCandidateFields } from './office-rows.ts';
import type { ViewerContext } from './viewer-context.ts';

// S6 of L-feed-sources: new-filing cards. Candidacies created in the last days for elections of
// the viewer's district offices and the offices the viewer follows or declared (not bookmarked
// ones), leaving out committee registrations, withdrawn and disqualified candidacies,
// candidacies with an open report (D-356) and people that activePeople leaves out. The election is
// one still to come: its date is today or later in the office's jurisdiction, so a first load or a
// backfill that creates rows for contests already held makes no card, and one its government will
// not live to hold makes none (D-1111). Nothing here is logged.

const R = FEED_CONSTANTS.relationship;
const CAPS = FEED_CONSTANTS.sources;

const no = alias(offices, 'o');
const ne = alias(elections, 'e');
const np = alias(people, 'p');

/** S6: new-filing cards, newest first, at most the source's cap. */
export async function newFilingCards(
  tx: Tx,
  ctx: ViewerContext,
  now: Date,
): Promise<FeedCandidate[]> {
  const districtIds = ctx.districts.map((district) => district.id);
  const relatedIds = [...new Set([...ctx.followedOfficeIds, ...ctx.declaredOfficeIds])];
  if (districtIds.length === 0 && relatedIds.length === 0) {
    return [];
  }
  // index: offices_district; offices_pkey; jurisdictions_pkey; elections_contest_key (office_id
  // prefix); candidacies_election; people_pkey; reports_target
  const rows = await tx.execute<{ id: string; created_ms: number | string; office_id: string }>(
    sql`select c.id, (extract(epoch from c.created_at) * 1000)::float8 as created_ms,
               ${ne.officeId} as office_id
        from ${offices} ${no}
        join jurisdictions j on j.id = ${no.jurisdictionId}
        join ${elections} ${ne} on ${ne.officeId} = ${no.id} and ${activeElections(ne)}
             and ${ne.electionDate} >= (${now.toISOString()}::timestamptz
                 at time zone coalesce(j.timezone, ${FALLBACK_TIME_ZONE}))::date
             and ${electionStandsSql('e', 'j')}
        join candidacies c on c.election_id = ${ne.id}
        join ${people} ${np} on ${np.id} = c.person_id
        where (${no.districtId} = any(${sql.param(districtIds)}::uuid[])
               or ${no.id} = any(${sql.param(relatedIds)}::uuid[]))
          and ${activeOffices(no)} and not ${no.placeholder}
          and c.created_at > ${now}::timestamptz - make_interval(days => ${CAPS.newFilingDays}::int)
          and c.status not in ('committee_registered', 'withdrawn', 'disqualified')
          and ${activePeople(np)}
          and not exists (select 1 from reports r
                          where r.target_type = 'candidacy' and r.target_id = c.id
                            and r.status = 'open')
        order by c.created_at desc, c.id
        limit ${CAPS.newFilingCap}`,
    'objects',
  );
  const facts = await loadOfficeFacts(
    tx,
    ctx,
    rows.map((row) => row.office_id),
  );
  const viewerDistricts = new Set(districtIds);

  const candidates: FeedCandidate[] = [];
  for (const row of rows) {
    const f = facts.get(row.office_id);
    if (f === undefined) {
      continue;
    }
    const related = ctx.followedOfficeIds.has(f.id) || ctx.declaredOfficeIds.has(f.id);
    const r = related ? R.followedOffice : R.district;
    candidates.push({
      ...emptyCandidate(candidacyItemKey(row.id), 'new_filing', 'new_filing_cards', r),
      ...officeCandidateFields(f, ctx, now),
      officeId: f.id,
      officeIds: [f.id],
      candidacyId: row.id,
      daysSinceChange: daysBetween(dateOfEpochMs(row.created_ms), now),
      reasonRefs: {
        follow: related ? { type: 'office', id: f.id } : null,
        district: viewerDistricts.has(f.districtId) ? f.districtId : null,
        state: null,
      },
    });
  }
  return candidates;
}
