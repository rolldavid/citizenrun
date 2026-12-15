import type { FeedEventName } from './events.ts';

// L-feed-labels: the training labels written beside the logged features. impression and dwell belong to no label.

export type FeedLabel = 'engage' | 'deep' | 'hide';

/** The events that set each label. */
export const FEED_LABELS = {
  engage: ['open', 'like', 'comment'],
  deep: ['follow', 'bookmark', 'run', 'repost', 'share', 'help'],
  hide: ['hide'],
} as const satisfies Record<FeedLabel, readonly FeedEventName[]>;

/** 1 for each label one of whose events is in the list, else 0. */
export function feedLabels(events: readonly FeedEventName[]): Record<FeedLabel, 0 | 1> {
  const has = (label: FeedLabel): 0 | 1 =>
    FEED_LABELS[label].some((event: FeedEventName) => events.includes(event)) ? 1 : 0;
  return { engage: has('engage'), deep: has('deep'), hide: has('hide') };
}
