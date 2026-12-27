import {
  activeElections,
  activeOffices,
  closestContestSql,
  elections,
  offices,
  opportunitySql,
  personalImpactSql,
} from '@citizenrun/db';
import type { Tx } from '@citizenrun/db';
import {
  FEED_CONSTANTS,
  daysUntil,
  headlineIssue,
  paidItemKey,
  resultItemKey,
  storyItemKey,
} from '@citizenrun/shared';
import type { CarouselScope, FeedCandidate } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { dateOfEpochMs, daysBetween, emptyCandidate } from './candidate-base.ts';
import { loadOfficeFacts, officeCandidateFields } from './office-rows.ts';
import type { OfficeFacts } from './office-rows.ts';
import { daysSinceNewestChange, unionOfViewerIssues } from './spotlights.ts';
import type { ViewerContext } from './viewer-context.ts';

// S8 of L-feed-sources: rule cards. Results of the last days in the viewer's districts and state,
// one paid-offices carousel and up to two nationwide stories, in the order
// results, paid, stories, further results. SQL filters coarsely on the one Pacific/Pago_Pago date;
// the exact day test runs in the office's zone (L-days-until). Nothing here is logged.

const R = FEED_CONSTANTS.relationship;
const CAPS = FEED_CONSTANTS.sources;

/** How S8's cards are split: results before the paid card, and paid cards in all. */
export const RULE_CARD_SPLIT = { leadResults: 4, paid: 1 } as const; // L-feed-sources
/** A story's offices: one per state, at most this many. */
export const STORY_OFFICES_MAX = 5; // L-feed-sources

const ro = alias(offices, 'o');
const re = alias(elections, 'e');

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Opportunity desc (null last), then id ascending. */
function compareOpportunity(
  a: { id: string; opportunity: number | null },
  b: { id: string; opportunity: number | null },
): number {
  if (a.opportunity !== b.opportunity) {
    if (a.opportunity === null) {
      return 1;
    }
    if (b.opportunity === null) {
      return -1;
    }
    return b.opportunity - a.opportunity;
  }
  return compareText(a.id, b.id);
}

type ResultCard = { candidate: FeedCandidate; electionDate: string };

/** Results 0 to 30 days old of the viewer's district and state offices, the newest per office. */
async function resultCards(tx: Tx, ctx: ViewerContext, now: Date): Promise<FeedCandidate[]> {
  if (ctx.districts.length === 0) {
    return [];
  }
  const districtIds = ctx.districts.map((district) => district.id);
  // A zone's today is never before Pago Pago's and at most one day after it, so this window holds
  // every row the exact test below keeps.
  const span = CAPS.resultsWithinDays + 1;
  // The primaries of two parties are no seats of a board: on such a day the order stays by id, so the
  // card of the day is the one a viewer has already seen.
  const bySeat = sql`bool_or(r.seat is not null) over (partition by r.office_id, r.election_date)`;
  // index: results_date; offices_pkey
  const rows = await tx.execute<{
    id: string;
    office_id: string;
    election_date: string;
    created_ms: number | string;
  }>(
    sql`select r.id, r.office_id, r.election_date::text as election_date,
               (extract(epoch from r.created_at) * 1000)::float8 as created_ms
        from results r
        join ${offices} ${ro} on ${ro.id} = r.office_id
        where r.election_date between ${ctx.todayPagoPago}::date - ${span}::int
                                  and ${ctx.todayPagoPago}::date + 1
          and ${activeOffices(ro)} and not ${ro.placeholder}
          and (${ro.districtId} = any(${sql.param(districtIds)}::uuid[])
               or ${ro.state}::text = ${ctx.state}::text)
        order by r.office_id, r.election_date desc, r.certified desc,
                 ${closestContestSql(sql`r`, bySeat)}`,
    'objects',
  );
  const facts = await loadOfficeFacts(
    tx,
    ctx,
    rows.map((row) => row.office_id),
  );
  const viewerDistricts = new Set(districtIds);

  const cards: ResultCard[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const f = facts.get(row.office_id);
    if (f === undefined || seen.has(f.id)) {
      continue;
    }
    const days = daysUntil(row.election_date, f.jurisdictionTimezone, now);
    if (days > 0 || days < -CAPS.resultsWithinDays) {
      continue;
    }
    seen.add(f.id);
    const inDistricts = viewerDistricts.has(f.districtId);
    cards.push({
      electionDate: row.election_date,
      candidate: {
        ...emptyCandidate(
          resultItemKey(row.id),
          'results',
          'rule_cards',
          inDistricts ? R.district : R.state,
        ),
        ...officeCandidateFields(f, ctx, now),
        officeId: f.id,
        resultId: row.id,
        officeIds: [f.id],
        daysSinceChange: daysBetween(dateOfEpochMs(row.created_ms), now),
        reasonRefs: {
          follow: null,
          district: inDistricts ? f.districtId : null,
          state: inDistricts ? null : ctx.state,
        },
      },
    });
  }
  cards.sort(
    (a, b) =>
      compareText(b.electionDate, a.electionDate) ||
      b.candidate.r - a.candidate.r ||
      compareText(a.candidate.key, b.candidate.key),
  );
  return cards.map((card) => card.candidate);
}

/** The members of the paid-offices card of one scope, best paid first. */
async function paidMembers(tx: Tx, ctx: ViewerContext, scope: CarouselScope): Promise<string[]> {
  const min = CAPS.paidMinAnnualCents;
  const max = FEED_CONSTANTS.carouselMaxOffices;
  if (scope === 'districts') {
    if (ctx.districts.length === 0) {
      return [];
    }
    // index: offices_district
    const rows = await tx.execute<{ id: string }>(
      sql`select ${ro.id} as id from ${offices} ${ro}
          where ${ro.districtId} = any(${sql.param(ctx.districts.map((d) => d.id))}::uuid[])
            and ${activeOffices(ro)} and not ${ro.placeholder}
            and ${ro.payAnnualCents} >= ${min}::bigint
          order by ${ro.payAnnualCents} desc, ${ro.id}
          limit ${max}`,
      'objects',
    );
    return rows.map((row) => row.id);
  }
  if (scope === 'state') {
    if (ctx.state === null) {
      return [];
    }
    // index: offices_state_pay
    const rows = await tx.execute<{ id: string }>(
      sql`select ${ro.id} as id from ${offices} ${ro}
          where ${ro.state} = ${ctx.state}::char(2)
            and ${activeOffices(ro)} and not ${ro.placeholder}
            and ${ro.payAnnualCents} >= ${min}::bigint
          order by ${ro.payAnnualCents} desc nulls last, ${ro.id}
          limit ${max}`,
      'objects',
    );
    return rows.map((row) => row.id);
  }
  // index: offices_state_pay
  const rows = await tx.execute<{ id: string }>(
    sql`select x.id
        from state_rules s
        cross join lateral (
          select ${ro.id} as id, ${ro.payAnnualCents} as pay
          from ${offices} ${ro}
          where ${ro.state} = s.state
            and ${activeOffices(ro)} and not ${ro.placeholder}
            and ${ro.payAnnualCents} >= ${min}::bigint
          order by ${ro.payAnnualCents} desc nulls last, ${ro.id}
          limit ${max}
        ) x
        order by x.pay desc, x.id
        limit ${max}`,
    'objects',
  );
  return rows.map((row) => row.id);
}

const PAID_SCOPES: readonly CarouselScope[] = ['districts', 'state', 'nation'];

/** The paid-offices card of the first scope with enough offices, or null. */
async function paidOfficesCard(
  tx: Tx,
  ctx: ViewerContext,
  now: Date,
): Promise<FeedCandidate | null> {
  for (const scope of PAID_SCOPES) {
    const ids = await paidMembers(tx, ctx, scope);
    if (ids.length < FEED_CONSTANTS.carouselMinOffices) {
      continue;
    }
    const facts = await loadOfficeFacts(tx, ctx, ids);
    const members = ids.map((id) => facts.get(id)).filter((f): f is OfficeFacts => f !== undefined);
    if (members.length < FEED_CONSTANTS.carouselMinOffices) {
      continue;
    }
    const r = scope === 'districts' ? R.district : scope === 'state' ? R.state : R.nation;
    return {
      ...emptyCandidate(paidItemKey(scope), 'paid_offices', 'rule_cards', r),
      scope,
      officeIds: members.map((f) => f.id),
      issueIds: unionOfViewerIssues(ctx, members),
      daysSinceChange: daysSinceNewestChange(members, now),
      reasonRefs: {
        follow: null,
        district: scope === 'districts' ? (members[0]?.districtId ?? null) : null,
        state: scope === 'state' ? ctx.state : null,
      },
    };
  }
  return null;
}

/** Nationwide stories: office types with an election from today to 31 December in enough states. */
async function storyCards(tx: Tx, ctx: ViewerContext): Promise<FeedCandidate[]> {
  const year = Number(ctx.todayPagoPago.slice(0, 4));
  const dec31 = `${String(year)}-12-31`;
  const upcoming = sql`select distinct ${re.officeId} as office_id
                       from ${elections} ${re}
                       where ${activeElections(re)}
                         and ${re.electionDate} between ${ctx.todayPagoPago}::date and ${dec31}::date`;
  const viewerIssues = sql.param(ctx.issues.map((issue) => issue.issueId));
  // index: elections_date; offices_pkey; office_issues_pkey
  const types = await tx.execute<{ type_id: string; states: string[] }>(
    sql`with up as (${upcoming})
        select ${ro.officeTypeId} as type_id,
               array_agg(distinct ${ro.state}::text order by ${ro.state}::text) as states
        from up
        join ${offices} ${ro} on ${ro.id} = up.office_id
        where ${activeOffices(ro)} and not ${ro.placeholder}
        group by ${ro.officeTypeId}
        having count(distinct ${ro.state}) >= ${CAPS.storyMinStates}::int
        order by bool_or(exists (select 1 from office_issues oi
                                 where oi.office_id = ${ro.id}
                                   and oi.issue_id = any(${viewerIssues}::text[]))) desc,
                 count(distinct ${ro.state}) desc,
                 ${ro.officeTypeId} collate "C"
        limit ${CAPS.storyMax}`,
    'objects',
  );
  if (types.length === 0) {
    return [];
  }
  // index: elections_date; offices_pkey; office_issues_pkey and user_issues_pkey (inside L-impact-sql)
  const best = await tx.execute<{
    type_id: string;
    state: string;
    id: string;
    opportunity: number | null;
  }>(
    sql`with up as (${upcoming})
        select distinct on (${ro.officeTypeId}, ${ro.state})
               ${ro.officeTypeId} as type_id, ${ro.state}::text as state, ${ro.id} as id,
               (${opportunitySql(personalImpactSql(ctx.userId, 'o'), 'o')})::float8 as opportunity
        from up
        join ${offices} ${ro} on ${ro.id} = up.office_id
        where ${ro.officeTypeId} = any(${sql.param(types.map((type) => type.type_id))}::text[])
          and ${activeOffices(ro)} and not ${ro.placeholder}
        order by ${ro.officeTypeId}, ${ro.state},
                 ${opportunitySql(personalImpactSql(ctx.userId, 'o'), 'o')} desc nulls last,
                 ${ro.id}`,
    'objects',
  );
  const storyOffices = new Map<string, string[]>();
  for (const type of types) {
    const picks = best
      .filter((row) => row.type_id === type.type_id)
      .map((row) => ({ id: row.id, opportunity: row.opportunity }))
      .sort(compareOpportunity)
      .slice(0, STORY_OFFICES_MAX)
      .map((row) => row.id);
    storyOffices.set(type.type_id, picks);
  }
  const facts = await loadOfficeFacts(tx, ctx, [...storyOffices.values()].flat());

  const candidates: FeedCandidate[] = [];
  for (const type of types) {
    const ids = (storyOffices.get(type.type_id) ?? []).filter((id) => facts.has(id));
    const members = ids.map((id) => facts.get(id)).filter((f): f is OfficeFacts => f !== undefined);
    const first = members[0];
    if (first === undefined) {
      continue;
    }
    candidates.push({
      ...emptyCandidate(
        storyItemKey(type.type_id, year),
        'nationwide_story',
        'rule_cards',
        R.nation,
      ),
      officeTypeId: type.type_id,
      electionYear: year,
      states: [...type.states].sort(compareText),
      storyOfficeIds: ids,
      itemIssue: headlineIssue(ctx.issues, first.relevance, ctx.issueSort),
      issueIds: unionOfViewerIssues(ctx, members),
    });
  }
  return candidates;
}

/** S8: up to 4 results, the paid card, up to 2 stories, then further results; at most the cap. */
export async function ruleCards(tx: Tx, ctx: ViewerContext, now: Date): Promise<FeedCandidate[]> {
  const results = await resultCards(tx, ctx, now);
  const paid = await paidOfficesCard(tx, ctx, now);
  const stories = await storyCards(tx, ctx);
  return [
    ...results.slice(0, RULE_CARD_SPLIT.leadResults),
    ...(paid === null ? [] : [paid]).slice(0, RULE_CARD_SPLIT.paid),
    ...stories.slice(0, CAPS.storyMax),
    ...results.slice(RULE_CARD_SPLIT.leadResults),
  ].slice(0, CAPS.ruleCardsCap);
}
