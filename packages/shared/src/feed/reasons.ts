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

/** The eleven `feed:why.*` label keys, in the order L-reason-label applies them. */
export const FEED_REASON_LABEL_KEYS = [
  'feed:why.explore',
  'feed:why.suggestions',
  'feed:why.setLocation',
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
