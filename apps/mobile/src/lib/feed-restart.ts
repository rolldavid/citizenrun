import { getGetFeedInfiniteQueryKey } from '@citizenrun/shared/api';
import type { Query, QueryClient } from '@tanstack/react-query';

// Kept apart from the feed's patches, so the settings and location pages load no more than this.

// How often each feed was started over.
const restarts = new WeakMap<Query, number>();

/** Rises with every restart: an answer asked for before the last one belongs to a feed that is gone. */
export function feedRestarts(query: Query): number {
  return restarts.get(query) ?? 0;
}

/**
 * After a change of what the feed is made from (personalization, the location): every page of the
 * old order goes at once, a page still on its way is dropped, and a Home that is open asks for the
 * first page. The server refuses the old order from the same moment on.
 */
export function restartFeed(client: QueryClient): void {
  const filters = { queryKey: getGetFeedInfiniteQueryKey() };
  for (const query of client.getQueryCache().findAll(filters)) {
    restarts.set(query, feedRestarts(query) + 1);
  }
  void client.resetQueries(filters);
}
