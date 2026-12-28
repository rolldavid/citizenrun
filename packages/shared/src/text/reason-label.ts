import type { CardType } from '../feed/card-types.ts';
import type { FeedReason, FeedReasonLabelKey, SnapshotReasonRef } from '../feed/reasons.ts';

// L-reason-label: the "Why am I seeing this?" key of one feed item (D-424). The key is returned as a value
// and translated by the app; the key `feed:why.follow` does not exist.

/** The label key of one feed item: the first row of L-reason-label that applies, top to bottom. */
export function reasonLabelKey(
  code: FeedReason,
  type: CardType,
  reasonRef: SnapshotReasonRef | null,
): FeedReasonLabelKey {
  if (code === 'explore') {
    return 'feed:why.explore';
  }
  if (type === 'suggested_follows') {
    return 'feed:why.suggestions';
  }
  if (type === 'set_location') {
    return 'feed:why.setLocation';
  }
  if (type === 'confirm_districts') {
    return 'feed:why.confirmLocation';
  }
  const refType = reasonRef?.type ?? null;
  if (code === 'follow') {
    if (refType === 'user') {
      return 'feed:why.followUser';
    }
    if (refType === 'person') {
      return 'feed:why.followPerson';
    }
    if (refType === 'office') {
      return 'feed:why.followOffice';
    }
  }
  if (code === 'district' && refType === 'district') {
    return 'feed:why.district';
  }
  if (code === 'state' && refType === 'state') {
    return 'feed:why.state';
  }
  if (code === 'issue' && refType === 'issue') {
    return 'feed:why.issue';
  }
  if (code === 'deadline') {
    return 'feed:why.deadline';
  }
  return 'feed:why.popular';
}
