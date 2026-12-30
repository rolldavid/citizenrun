import { feedOpen } from '@citizenrun/db';
import type { ListSuggestionsQuery, ListSuggestionsResponse } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import type { Viewer } from '../../middleware/session.ts';
import { feedReadContextOf } from '../civic/loaders.ts';
import { loadSuggestionTargets } from './sources.ts';
import { buildSuggestionViews } from './suggestion-views.ts';

// E-FEED-04: the nightly suggestions for the desktop right column. This endpoint never computes a
// suggestion; J-suggestions.build writes them from public signals only.

/** The viewer's best suggestions, hydrated, in score order; never paged. */
export async function listSuggestions(
  deps: Deps,
  viewer: Viewer,
  query: ListSuggestionsQuery,
): Promise<ListSuggestionsResponse> {
  if (!feedOpen()) {
    // The nightly build rests with the feed, so what is stored grows old.
    return { items: [], nextCursor: null };
  }
  const now = deps.clock.now();
  const rows = await loadSuggestionTargets(deps.db, viewer.userId, query.limit);
  const items = await buildSuggestionViews(
    deps.db,
    viewer.userId,
    rows,
    now,
    feedReadContextOf(deps),
  );
  return { items, nextCursor: null };
}
