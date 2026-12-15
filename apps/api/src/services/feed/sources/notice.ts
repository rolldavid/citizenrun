import {
  CONFIRM_DISTRICTS_ITEM_KEY,
  FEED_CONSTANTS,
  SET_LOCATION_ITEM_KEY,
} from '@citizenrun/shared';
import type { FeedCandidate } from '@citizenrun/shared';
import { emptyCandidate } from './candidate-base.ts';
import type { ViewerContext } from './viewer-context.ts';

// S10 of L-feed-sources: at most one notice. Its F is 1 (daysSinceChange null); L-feed-drop keeps
// it at most weekly through feed_seen.

/** `set_location` with no districts; else `confirm_districts` when the districts are stale; else null. */
export function noticeCandidate(ctx: ViewerContext): FeedCandidate | null {
  if (ctx.districts.length === 0) {
    return emptyCandidate(
      SET_LOCATION_ITEM_KEY,
      'set_location',
      'notice',
      FEED_CONSTANTS.relationship.nation,
    );
  }
  if (ctx.districtsStaleAt !== null) {
    return emptyCandidate(
      CONFIRM_DISTRICTS_ITEM_KEY,
      'confirm_districts',
      'notice',
      FEED_CONSTANTS.relationship.nation,
    );
  }
  return null;
}
