import { activeOffices, offices, opportunitySql, personalImpactSql } from '@citizenrun/db';
import type { Tx } from '@citizenrun/db';
import { FEED_CONSTANTS, spotlightItemKey } from '@citizenrun/shared';
import type { CarouselScope, FeedCandidate } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { daysBetween, emptyCandidate } from './candidate-base.ts';
import { loadOfficeFacts } from './office-rows.ts';
import type { OfficeFacts } from './office-rows.ts';
import type { ViewerContext } from './viewer-context.ts';

// S7 of L-feed-sources: one issue spotlight per viewer issue. Members fill three tiers in order:
// the viewer's district offices by relevance then Opportunity, then the state's and then the
// nation's by relevance then rank_base. Nothing here is logged.

const R = FEED_CONSTANTS.relationship;
const CAPS = FEED_CONSTANTS.sources;

/** The member tiers of a spotlight, in fill order. */
const TIER = { districts: 0, state: 1, nation: 2 } as const; // L-feed-sources

const so = alias(offices, 'o');

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The viewer's issues, starred first, then issues.sort. */
export function issuesInSpotlightOrder(ctx: ViewerContext): string[] {
  const sortOf = (issueId: string): number => {
    const sort = ctx.issueSort.get(issueId);
    if (sort === undefined) {
      throw new RangeError('Every issue of the viewer needs its sort.');
    }
    return sort;
  };
  return [...ctx.issues]
    .sort(
      (a, b) =>
        Number(b.starred) - Number(a.starred) ||
        sortOf(a.issueId) - sortOf(b.issueId) ||
        compareText(a.issueId, b.issueId),
    )
    .map((issue) => issue.issueId);
}

/** The viewer's issues present in any of the offices, in issues.sort order. */
export function unionOfViewerIssues(ctx: ViewerContext, members: readonly OfficeFacts[]): string[] {
  const present = new Set<string>();
  for (const member of members) {
    for (const issueId of member.relevance.keys()) {
      present.add(issueId);
    }
  }
  return [...present].sort(
    (a, b) => (ctx.issueSort.get(a) ?? 0) - (ctx.issueSort.get(b) ?? 0) || compareText(a, b),
  );
}

/** The newest changed_at among the offices, as fractional days before now; null with none. */
export function daysSinceNewestChange(members: readonly OfficeFacts[], now: Date): number | null {
  if (members.length === 0) {
    return null;
  }
  const newest = Math.max(...members.map((member) => member.changedAt.getTime()));
  return daysBetween(new Date(newest), now);
}

type MemberRow = { issue_id: string; tier: number | string; id: string };

/** S7: issue spotlights in issue order, each with 3 to 5 members, at most the source's cap. */
export async function issueSpotlights(
  tx: Tx,
  ctx: ViewerContext,
  now: Date,
): Promise<FeedCandidate[]> {
  const ordered = issuesInSpotlightOrder(ctx);
  if (ordered.length === 0) {
    return [];
  }
  const districtIds = sql.param(ctx.districts.map((district) => district.id));
  const max = FEED_CONSTANTS.carouselMaxOffices;
  const opportunity = opportunitySql(personalImpactSql(ctx.userId, 'o'), 'o');
  // index: office_issues_issue, offices_district
  const rows = await tx.execute<MemberRow>(
    sql`select i.issue_id, x.tier, x.id
        from unnest(${sql.param(ordered)}::text[]) with ordinality as i(issue_id, ord)
        cross join lateral (
          (select ${TIER.districts}::int as tier, ${so.id} as id,
                  row_number() over (order by oi.relevance desc, ${opportunity} desc nulls last, ${so.id}) as pos
           from office_issues oi
           join ${offices} ${so} on ${so.id} = oi.office_id
           where oi.issue_id = i.issue_id
             and ${so.districtId} = any(${districtIds}::uuid[])
             and ${activeOffices(so)} and not ${so.placeholder}
           order by oi.relevance desc, ${opportunity} desc nulls last, ${so.id}
           limit ${max})
          union all
          (select ${TIER.state}::int as tier, ${so.id} as id,
                  row_number() over (order by oi.relevance desc, ${so.rankBase} desc nulls last, ${so.id}) as pos
           from office_issues oi
           join ${offices} ${so} on ${so.id} = oi.office_id
           where oi.issue_id = i.issue_id
             and ${so.state}::text = ${ctx.state}::text
             and ${so.districtId} <> all(${districtIds}::uuid[])
             and ${activeOffices(so)} and not ${so.placeholder}
           order by oi.relevance desc, ${so.rankBase} desc nulls last, ${so.id}
           limit ${max})
          union all
          (select ${TIER.nation}::int as tier, ${so.id} as id,
                  row_number() over (order by oi.relevance desc, ${so.rankBase} desc nulls last, ${so.id}) as pos
           from office_issues oi
           join ${offices} ${so} on ${so.id} = oi.office_id
           where oi.issue_id = i.issue_id
             and (${ctx.state}::text is null or ${so.state}::text <> ${ctx.state}::text)
             and ${so.districtId} <> all(${districtIds}::uuid[])
             and ${activeOffices(so)} and not ${so.placeholder}
           order by oi.relevance desc, ${so.rankBase} desc nulls last, ${so.id}
           limit ${max})
        ) x
        order by i.ord, x.tier, x.pos`,
    'objects',
  );

  // Members per issue in fill order, cut to the carousel's size.
  const membersOf = new Map<string, { id: string; tier: number }[]>();
  for (const row of rows) {
    let list = membersOf.get(row.issue_id);
    if (list === undefined) {
      list = [];
      membersOf.set(row.issue_id, list);
    }
    if (list.length < max) {
      list.push({ id: row.id, tier: Number(row.tier) });
    }
  }
  const picked = ordered
    .map((issueId) => ({ issueId, members: membersOf.get(issueId) ?? [] }))
    .filter((spotlight) => spotlight.members.length >= FEED_CONSTANTS.carouselMinOffices)
    .slice(0, CAPS.spotlightCap);
  if (picked.length === 0) {
    return [];
  }
  const facts = await loadOfficeFacts(
    tx,
    ctx,
    picked.flatMap((spotlight) => spotlight.members.map((member) => member.id)),
  );

  const candidates: FeedCandidate[] = [];
  for (const spotlight of picked) {
    const members = spotlight.members.filter((member) => facts.has(member.id));
    if (members.length < FEED_CONSTANTS.carouselMinOffices) {
      continue;
    }
    const memberFacts = members
      .map((member) => facts.get(member.id))
      .filter((f): f is OfficeFacts => f !== undefined);
    const firstDistrict = members.find((member) => member.tier === TIER.districts);
    const firstDistrictFacts =
      firstDistrict === undefined ? undefined : facts.get(firstDistrict.id);
    let scope: CarouselScope;
    let r: number;
    if (firstDistrictFacts !== undefined) {
      scope = 'districts';
      r = R.district;
    } else if (ctx.state !== null && memberFacts.some((f) => f.state === ctx.state)) {
      scope = 'state';
      r = R.state;
    } else {
      scope = 'nation';
      r = R.nation;
    }
    candidates.push({
      ...emptyCandidate(spotlightItemKey(spotlight.issueId), 'issue_spotlight', 'spotlights', r),
      scope,
      officeIds: members.map((member) => member.id),
      itemIssue: spotlight.issueId,
      issueIds: unionOfViewerIssues(ctx, memberFacts),
      daysSinceChange: daysSinceNewestChange(memberFacts, now),
      reasonRefs: {
        follow: null,
        district: scope === 'districts' ? (firstDistrictFacts?.districtId ?? null) : null,
        state: scope === 'state' ? ctx.state : null,
      },
    });
  }
  return candidates;
}
