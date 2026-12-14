import { clamp } from '../num/index.ts';
import { engagementTerm } from '../scoring/engagement.ts';
import type { UserIssue } from '../scoring/impact.ts';
import type { FeedCandidate } from './candidate.ts';
import { hasOfficeTerms, placementOf } from './card-kinds.ts';
import { FEED_CONSTANTS } from './constants.ts';

// L-feed-terms: the launch score of the rules arm, with D kept out of the base.

/** The terms of one candidate: the base without D, the three affinity weights read and the multiplier. */
export type FeedTerms = {
  r: number;
  i: number;
  o: number;
  u: number;
  f: number;
  e: number;
  base: number;
  affinityIssue: number;
  affinityOfficeType: number;
  affinityCardType: number;
  multiplier: number;
};

/** What the feed reads about its viewer. */
export type FeedUser = {
  issues: readonly UserIssue[];
  personalize: boolean;
  affinities: ReadonlyMap<string, number>; // key `${kind}:${key}`, e.g. 'issue:schools'
  hasDistricts: boolean; // the user has any user_districts row (the user_has_districts feature)
};

const PERCENT = 100;

/** The issue weight of one of the user's issues. */
function issueWeight(issue: UserIssue): number {
  return issue.starred ? FEED_CONSTANTS.starredIssueWeight : FEED_CONSTANTS.otherIssueWeight;
}

/** I: the matched issue weight over the user's total issue weight, 0 when the user has no issue. */
function issueTerm(c: FeedCandidate, issues: readonly UserIssue[]): number {
  let total = 0;
  let matched = 0;
  for (const issue of issues) {
    const weight = issueWeight(issue);
    total += weight;
    if (c.issueIds.includes(issue.issueId)) {
      matched += weight;
    }
  }
  return total === 0 ? 0 : matched / total;
}

/** U: the share of the urgency window left before a filing deadline inside that window, else 0. */
function urgencyTerm(c: FeedCandidate): number {
  const d = c.daysToDeadline;
  if (!hasOfficeTerms(c.cardType) || d === null || d < 0 || d > FEED_CONSTANTS.urgencyDays) {
    return 0;
  }
  return (FEED_CONSTANTS.urgencyDays - d) / FEED_CONSTANTS.urgencyDays;
}

/** F: freshness by placement; 0 when the time input it needs is not known. */
function freshnessTerm(c: FeedCandidate): number {
  const placement = placementOf(c.cardType);
  if (placement === 'post') {
    return c.ageHours === null ? 0 : Math.exp(-c.ageHours / FEED_CONSTANTS.postFreshnessHours);
  }
  if (placement === 'notice' || c.cardType === 'nationwide_story') {
    return 1;
  }
  return c.daysSinceChange === null
    ? 0
    : Math.exp(-c.daysSinceChange / FEED_CONSTANTS.cardFreshnessDays);
}

/** The user's weight for one affinity key, 0 when the id is null or the key is absent. */
function affinityWeight(
  affinities: ReadonlyMap<string, number>,
  kind: 'issue' | 'office_type' | 'card_type',
  id: string | null,
): number {
  return id === null ? 0 : (affinities.get(`${kind}:${id}`) ?? 0);
}

/** The base terms of one candidate (everything but D); affinities are not read when personalize is false. */
export function feedTerms(c: FeedCandidate, user: FeedUser): FeedTerms {
  const r = c.r;
  const i = issueTerm(c, user.issues);
  const o = hasOfficeTerms(c.cardType) && c.opportunity !== null ? c.opportunity / PERCENT : 0;
  const u = urgencyTerm(c);
  const f = freshnessTerm(c);
  const e = placementOf(c.cardType) === 'post' ? engagementTerm(c) : 0;
  const base = FEED_CONSTANTS.weightR * r + FEED_CONSTANTS.weightI * i + o + u + f + e;
  let affinityIssue = 0;
  let affinityOfficeType = 0;
  let affinityCardType = 0;
  if (user.personalize) {
    affinityIssue = affinityWeight(user.affinities, 'issue', c.itemIssue);
    affinityOfficeType = affinityWeight(user.affinities, 'office_type', c.officeTypeId);
    affinityCardType = affinityWeight(user.affinities, 'card_type', c.cardType);
  }
  const affinity = affinityIssue + affinityOfficeType + affinityCardType;
  const multiplier =
    1 + clamp(affinity, -FEED_CONSTANTS.affinityClamp, FEED_CONSTANTS.affinityClamp);
  return {
    r,
    i,
    o,
    u,
    f,
    e,
    base,
    affinityIssue,
    affinityOfficeType,
    affinityCardType,
    multiplier,
  };
}

/** D for a candidate against the last 10 placed items: 0.5 per slot sharing its office type, and 0.5 per slot sharing its item issue. */
export function repetitionPenalty(c: FeedCandidate, previous: readonly FeedCandidate[]): number {
  let count = 0;
  for (const y of previous.slice(-FEED_CONSTANTS.repetitionWindow)) {
    if (c.officeTypeId !== null && y.officeTypeId === c.officeTypeId) {
      count += 1;
    }
    if (c.itemIssue !== null && y.itemIssue === c.itemIssue) {
      count += 1;
    }
  }
  return FEED_CONSTANTS.repetitionStep * count;
}
