import type { ExploreItemPage, IssuePage } from '@citizenrun/shared';
import { getListExploreInfiniteQueryKey, getListIssuesQueryKey } from '@citizenrun/shared/api';
import type { InfiniteData } from '@tanstack/react-query';

import { takePublicPageData } from '@/lib/public-page-data';
import { queryClient } from '@/platform/query-client';

import { exploreParams } from '../view-models/explore.build';

type List = InfiniteData<ExploreItemPage, string | undefined>;

/** How long the server's list counts as new, as long as the server itself hands the same one out. */
export const SERVER_LIST_FRESH_MS = 300_000;

/**
 * Puts the list the server wrote into a visitor's page where E-EXP-03 keeps its answer, so the grid
 * is there with the app, asks for nothing twice and does not change under the reader. It runs before
 * the grid first reads; a list that is there already stays, and any other list is asked for as ever.
 * The topics come with it: the page has nothing to wait for.
 */
export function keepServerList(): void {
  const page = takePublicPageData('explore', {});
  if (page === null) return;
  const client = queryClient.get();
  client.setQueryData<IssuePage>(
    getListIssuesQueryKey(),
    (kept) => kept ?? { items: page.issues, nextCursor: null },
  );
  const key = getListExploreInfiniteQueryKey(exploreParams(null));
  if (client.getQueryData(key) !== undefined) return;
  const list: List = { pages: [page.data], pageParams: [undefined] };
  client.setQueryDefaults(key, {
    staleTime: (query) => (query.state.data === list ? SERVER_LIST_FRESH_MS : 0),
  });
  client.setQueryData<List>(key, list);
}
