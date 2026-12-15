import type { FeedCandidate } from './candidate.ts';
import { placementOf } from './card-kinds.ts';
import { FEED_CONSTANTS } from './constants.ts';
import { officeItemKey } from './item-key.ts';

// L-feed-drop: applied after gathering and before scoring. Blocks, removed and held content are dropped by
// the SQL of every source, never here.

/** The viewer's keys a candidate is dropped by. */
export type DropContext = {
  hiddenKeys: ReadonlySet<string>; // feed_hides.item_key of the viewer
  recentlySeenKeys: ReadonlySet<string>; // feed_seen keys with last_shown_at within the last 7 days
  servedKeys: ReadonlySet<string>; // continuation only: keys in the viewer's snapshots of the last 24 hours
};

/** The candidate as kept: itself, a trimmed copy of a carousel, or null when it is dropped. */
function kept(candidate: FeedCandidate, ctx: DropContext): FeedCandidate | null {
  if (ctx.hiddenKeys.has(candidate.key) || ctx.servedKeys.has(candidate.key)) {
    return null;
  }
  if (
    (candidate.cardType === 'run_against' || candidate.cardType === 'sleeper_win') &&
    ctx.recentlySeenKeys.has(candidate.key)
  ) {
    return null;
  }
  const placement = placementOf(candidate.cardType);
  if (placement === 'carousel') {
    const officeIds = candidate.officeIds.filter((id) => {
      const key = officeItemKey(id);
      return !ctx.recentlySeenKeys.has(key) && !ctx.hiddenKeys.has(key);
    });
    if (officeIds.length < FEED_CONSTANTS.carouselMinOffices) {
      return null;
    }
    return officeIds.length === candidate.officeIds.length
      ? candidate
      : { ...candidate, officeIds };
  }
  if (placement === 'notice' && ctx.recentlySeenKeys.has(candidate.key)) {
    return null;
  }
  return candidate;
}

/** Removes hidden, served and recently seen candidates; trims carousels; never reorders or mutates. */
export function dropCandidates(
  candidates: readonly FeedCandidate[],
  ctx: DropContext,
): FeedCandidate[] {
  const out: FeedCandidate[] = [];
  for (const candidate of candidates) {
    const result = kept(candidate, ctx);
    if (result !== null) {
      out.push(result);
    }
  }
  return out;
}
