/** Every feed event name, as `feed_events.event` stores it. */
export const FEED_EVENTS = [
  'impression',
  'dwell',
  'open',
  'like',
  'comment',
  'repost',
  'share',
  'follow',
  'bookmark',
  'run',
  'hide',
  'help',
] as const; // T-feed_events

export type FeedEventName = (typeof FEED_EVENTS)[number];

/** The feed events a batch may carry: every event except hide. */
export const FEED_BATCH_EVENTS = [
  'impression',
  'dwell',
  'open',
  'like',
  'comment',
  'repost',
  'share',
  'follow',
  'bookmark',
  'run',
  'help',
] as const; // E-FEED-02: hide is sent only by E-FEED-03 (D-486)

export type FeedBatchEventName = (typeof FEED_BATCH_EVENTS)[number];
