import { assertNever } from '../errors.ts';
import type { FeedSnapshotItem } from '../schemas/feed.ts';
import { FEED_CONSTANTS } from './constants.ts';
import type { PacedItem } from './pace.ts';

/** The reason codes of a feed item (FeedReason). */
export const FEED_REASONS = [
  'follow',
  'district',
  'state',
  'issue',
  'deadline',
  'popular',
  'explore',
] as const;

export type FeedReason = (typeof FEED_REASONS)[number];

/** The twelve `feed:why.*` label keys, in the order L-reason-label applies them. */
export const FEED_REASON_LABEL_KEYS = [
  'feed:why.explore',
  'feed:why.suggestions',
  'feed:why.setLocation',
  'feed:why.confirmLocation',
  'feed:why.followUser',
  'feed:why.followPerson',
  'feed:why.followOffice',
  'feed:why.district',
  'feed:why.state',
  'feed:why.issue',
  'feed:why.deadline',
  'feed:why.popular',
] as const; // L-reason-label

export type FeedReasonLabelKey = (typeof FEED_REASON_LABEL_KEYS)[number];

/** What a stored item's reason label names: a followed user, person or office, a district, a state or an issue. */
export type SnapshotReasonRef = NonNullable<FeedSnapshotItem['reason_ref']>;

/** The I term of a placed item; null terms (the module and notices) count as 0. */
function issueTermOf(item: PacedItem): number {
  return item.terms?.i ?? 0;
}

/** The reason of a suggested-follows module, from its first target's suggestion reason. */
function suggestionReason(item: PacedItem): FeedReason {
  const reason = item.targets[0]?.reason ?? null;
  if (reason === null) {
    return 'popular';
  }
  switch (reason) {
    case 'co_follow':
      return 'follow';
    case 'declared_in_district':
    case 'posts_in_district':
    case 'candidate_in_district':
      return 'district';
    case 'candidate_on_issue':
      return 'issue';
    case 'similar_office':
      return 'popular';
    default:
      return assertNever(reason);
  }
}

/** The reason from the relationship R, then from an issue match, else popular. */
function relationshipReason(item: PacedItem): FeedReason {
  const { relationship } = FEED_CONSTANTS;
  if (item.r >= relationship.followedOffice) {
    return 'follow';
  }
  if (item.r === relationship.district) {
    return 'district';
  }
  if (item.r === relationship.state) {
    return 'state';
  }
  return issueTermOf(item) > 0 ? 'issue' : 'popular';
}

/** The reason of one placed item: the first rule of L-feed-reasons that applies. */
export function feedReason(item: PacedItem): FeedReason {
  if (item.explore) {
    return 'explore';
  }
  switch (item.cardType) {
    case 'deadline':
      return 'deadline';
    case 'issue_spotlight':
      return 'issue';
    case 'paid_offices':
      if (item.scope === 'districts') {
        return 'district';
      }
      return item.scope === 'state' ? 'state' : 'popular';
    case 'nationwide_story':
      return issueTermOf(item) > 0 ? 'issue' : 'popular';
    case 'suggested_follows':
      return suggestionReason(item);
    case 'set_location':
    case 'confirm_districts':
      return 'district';
    case 'post':
    case 'repost':
    case 'office_share':
    case 'run_against':
    case 'sleeper_win':
    case 'new_filing':
    case 'results':
      return relationshipReason(item);
    default:
      return assertNever(item.cardType);
  }
}

/** The smallest of a list of ids in UTF-16 code-unit order, or null for an empty list. */
function smallestId(ids: readonly string[]): string | null {
  let smallest: string | null = null;
  for (const id of ids) {
    if (smallest === null || id < smallest) {
      smallest = id;
    }
  }
  return smallest;
}

/** What the reason label names, stored as the item's reason_ref; null when it names no single subject. */
export function feedReasonRef(item: PacedItem, reason: FeedReason): SnapshotReasonRef | null {
  if (
    item.cardType === 'suggested_follows' ||
    item.cardType === 'set_location' ||
    item.cardType === 'confirm_districts'
  ) {
    return null;
  }
  switch (reason) {
    case 'explore':
    case 'popular':
      return null;
    case 'deadline':
      return item.officeId === null ? null : { type: 'office', id: item.officeId };
    case 'follow': {
      const follow = item.reasonRefs.follow;
      return follow === null ? null : { type: follow.type, id: follow.id };
    }
    case 'district':
      return item.reasonRefs.district === null
        ? null
        : { type: 'district', id: item.reasonRefs.district };
    case 'state':
      return item.reasonRefs.state === null ? null : { type: 'state', id: item.reasonRefs.state };
    case 'issue': {
      const id = item.itemIssue ?? smallestId(item.issueIds);
      return id === null ? null : { type: 'issue', id };
    }
    default:
      return assertNever(reason);
  }
}
