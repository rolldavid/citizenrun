import type { CardType, FeedCandidate, FeedSourceId } from '@citizenrun/shared';

// The candidate builder base of L-feed-sources: every source starts from emptyCandidate and sets
// only the fields its row of "Ids for the stored item" names, so no field is ever missing.

const HOUR_MS = 60 * 60 * 1000;
export const DAY_MS = 24 * HOUR_MS;

/** A candidate with every field at its empty value: null, [] or false. */
export function emptyCandidate(
  key: string,
  cardType: CardType,
  source: FeedSourceId,
  r: number,
): FeedCandidate {
  return {
    key,
    cardType,
    source,
    r,
    issueIds: [],
    itemIssue: null,
    officeTypeId: null,
    officeLevel: null,
    officeIds: [],
    impact: null,
    ease: null,
    opportunity: null,
    daysToDeadline: null,
    ageHours: null,
    daysSinceChange: null,
    rankedLikes: null,
    rankedComments: null,
    rankedReposts: null,
    mediaCount: null,
    isVideo: null,
    authorFollowed: false,
    fromFollow: false,
    pin: null,
    postId: null,
    repostIds: [],
    officeId: null,
    personId: null,
    electionId: null,
    candidacyId: null,
    resultId: null,
    sleeper: null,
    trigger: null,
    scope: null,
    electionYear: null,
    states: [],
    storyOfficeIds: [],
    targets: [],
    reasonRefs: { follow: null, district: null, state: null },
  };
}

/** Fractional days from `then` to `now`; used for daysSinceChange. Never rounded. */
export function daysBetween(then: Date, now: Date): number {
  return (now.getTime() - then.getTime()) / DAY_MS;
}

/** Fractional hours from `then` to `now`; used for ageHours. Never rounded. */
export function hoursBetween(then: Date, now: Date): number {
  return (now.getTime() - then.getTime()) / HOUR_MS;
}

/** A timestamp column read as epoch milliseconds (a float8, or its text form), as a Date. */
export function dateOfEpochMs(value: number | string): Date {
  return new Date(Number(value));
}
