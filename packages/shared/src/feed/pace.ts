import type { FeedCandidate } from './candidate.ts';
import type { FeedTerms } from './terms.ts';

// L-feed-pace: one placed item of a snapshot.

/**
 * A placed item. `position` is 0-based; `terms` and `greedyRank` are null for the module and notices;
 * `pinned` is true only for items the pinned-deadline step placed.
 */
export type PacedItem = FeedCandidate & {
  terms: FeedTerms | null;
  d: number;
  score: number;
  greedyRank: number | null;
  explore: boolean;
  pinned: boolean;
  position: number;
};
