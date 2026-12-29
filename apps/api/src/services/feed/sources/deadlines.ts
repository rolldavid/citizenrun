import { activeOffices, offices } from '@citizenrun/db';
import type { Tx } from '@citizenrun/db';
import { FEED_CONSTANTS, daysUntil, deadlineItemKey } from '@citizenrun/shared';
import type { FeedCandidate, PinRelation, ReasonRefs } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { daysBetween, emptyCandidate } from './candidate-base.ts';
import { loadOfficeFacts, nextFilingWindow, officeCandidateFields } from './office-rows.ts';
import type { ViewerContext } from './viewer-context.ts';

// S5 of L-feed-sources: deadline cards. Offices of the viewer's districts and offices the viewer
// follows, bookmarked or declared, whose next election's filing window closes soon or opened in the
// last days. SQL filters coarsely on the one Pacific/Pago_Pago date; the exact test counts days in
// the office's zone (L-days-until, L-filing-window-state). Nothing here is logged.

const R = FEED_CONSTANTS.relationship;
const CAPS = FEED_CONSTANTS.sources;

const so = alias(offices, 'o');

/** The first relation that applies, in the order declared, bookmarked, followed. */
function relationOf(ctx: ViewerContext, officeId: string): PinRelation | null {
  if (ctx.declaredOfficeIds.has(officeId)) {
    return 'declared';
  }
  if (ctx.bookmarkedOfficeIds.has(officeId)) {
    return 'bookmarked';
  }
  if (ctx.followedOfficeIds.has(officeId)) {
    return 'followed';
  }
  return null;
}

/** Pinned first, then daysToDeadline ascending (null last), then key. */
function compareDeadlines(a: FeedCandidate, b: FeedCandidate): number {
  const pinned = Number(b.pin !== null) - Number(a.pin !== null);
  if (pinned !== 0) {
    return pinned;
  }
  if (a.daysToDeadline !== b.daysToDeadline) {
    if (a.daysToDeadline === null) {
      return 1;
    }
    if (b.daysToDeadline === null) {
      return -1;
    }
    return a.daysToDeadline - b.daysToDeadline;
  }
  return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
}

/** S5: deadline cards with their pins, at most the source's cap. */
export async function deadlineCards(
  tx: Tx,
  ctx: ViewerContext,
  now: Date,
): Promise<FeedCandidate[]> {
  const districtIds = ctx.districts.map((district) => district.id);
  const relatedIds = [
    ...new Set([...ctx.followedOfficeIds, ...ctx.bookmarkedOfficeIds, ...ctx.declaredOfficeIds]),
  ];
  if (districtIds.length === 0 && relatedIds.length === 0) {
    return [];
  }
  // A zone's today is never before Pago Pago's and at most one day after it, so these windows
  // hold every office the exact test below keeps.
  const closingSpan = CAPS.deadlineWithinDays + 1;
  const openedSpan = CAPS.deadlineOpenedWithinDays + 1;
  // index: offices_district; offices_pkey; elections_pkey
  const rows = await tx.execute<{ id: string }>(
    sql`select ${so.id} as id
        from ${offices} ${so}
        join elections e on e.id = ${so.nextElectionId}
        where (${so.districtId} = any(${sql.param(districtIds)}::uuid[])
               or ${so.id} = any(${sql.param(relatedIds)}::uuid[]))
          and ${activeOffices(so)} and not ${so.placeholder}
          and ${so.nextElectionId} is not null
          and (${so.nextFilingDeadline} between ${ctx.todayPagoPago}::date
                 and ${ctx.todayPagoPago}::date + ${closingSpan}::int
               or e.filing_opens between ${ctx.todayPagoPago}::date - ${openedSpan}::int
                 and ${ctx.todayPagoPago}::date + 1)`,
    'objects',
  );
  const facts = await loadOfficeFacts(
    tx,
    ctx,
    rows.map((row) => row.id),
  );
  const viewerDistricts = new Set(districtIds);

  const candidates: FeedCandidate[] = [];
  for (const f of facts.values()) {
    const election = f.nextElection;
    const window = nextFilingWindow(f, now);
    if (election === null || window === null || election.closingDisputed) {
      continue;
    }
    const closing = window.state === 'open' && window.daysLeft <= CAPS.deadlineWithinDays;
    let opened = false;
    if (election.filingOpens !== null) {
      const days = daysUntil(election.filingOpens, f.jurisdictionTimezone, now);
      opened = days <= 0 && days >= -CAPS.deadlineOpenedWithinDays;
    }
    if (!closing && !opened) {
      continue;
    }
    const relation = relationOf(ctx, f.id);
    const pin =
      relation !== null &&
      window.state === 'open' &&
      window.daysLeft <= FEED_CONSTANTS.pinnedDeadlineDays
        ? { relation, daysLeft: window.daysLeft }
        : null;
    let r: number;
    if (relation !== null) {
      r = R.followedOffice;
    } else {
      r = f.districtGeometryQuality === 'county_approx' ? R.state : R.district;
    }
    const reasonRefs: ReasonRefs = {
      follow: relation !== null ? { type: 'office', id: f.id } : null,
      district: viewerDistricts.has(f.districtId) ? f.districtId : null,
      state: r === R.state ? ctx.state : null,
    };
    candidates.push({
      ...emptyCandidate(deadlineItemKey(election.id), 'deadline', 'deadline_cards', r),
      ...officeCandidateFields(f, ctx, now),
      officeId: f.id,
      officeIds: [f.id],
      electionId: election.id,
      trigger: closing ? 'closing' : 'opened',
      pin,
      daysSinceChange: daysBetween(f.changedAt, now),
      reasonRefs,
    });
  }
  return candidates.sort(compareDeadlines).slice(0, CAPS.deadlineCap);
}
