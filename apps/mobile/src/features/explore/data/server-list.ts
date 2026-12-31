import { listOwnerMark } from '@citizenrun/shared';
import type { ExploreItemPage, IssuePage, PublicPageData } from '@citizenrun/shared';
import { getListExploreInfiniteQueryKey, getListIssuesQueryKey } from '@citizenrun/shared/api';
import type { InfiniteData, QueryClient } from '@tanstack/react-query';
import { useLayoutEffect, useState } from 'react';

import { readMeFromCache, useMe } from '@/features/system';
import { takePublicPageData } from '@/lib/public-page-data';
import { links } from '@/platform/links';
import { queryClient } from '@/platform/query-client';

import { exploreParams } from '../view-models/explore.build';

type List = InfiniteData<ExploreItemPage, string | undefined>;

/** How long the server's list counts as new, as long as the server itself hands the same one out. */
export const SERVER_LIST_FRESH_MS = 300_000;

type Handed = Extract<PublicPageData, { route: 'explore' }>;

/** A person's own list, until the server has said who is here. */
let waiting: Handed | null = null;

/**
 * The list of the page this load began with, once. A list written for a person with a session is given only
 * when that person is here: another tab may have signed somebody else in since, and then the list goes,
 * with the first view it stands in.
 */
function listOfWhoIsHere(client: QueryClient): Handed | null {
  const page = takePublicPageData('explore', {}) ?? waiting;
  waiting = null;
  if (page?.owner === undefined) return page;
  const me = readMeFromCache(client);
  if (me === null) {
    waiting = page;
    return null;
  }
  if (listOwnerMark(me.id) === page.owner) return page;
  links.removePublicHero();
  return null;
}

/**
 * Puts the list the server wrote into the page where E-EXP-03 keeps its answer, so the grid
 * is there with the app, asks for nothing twice and does not change under the reader. It runs before
 * the grid first reads; a list that is there already stays, and any other list is asked for as ever.
 * The topics come with it: the page has nothing to wait for.
 */
export function keepServerList(): void {
  const client = queryClient.get();
  const page = listOfWhoIsHere(client);
  if (page === null) return;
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

/** Before the screen asks for its list: `keepServerList` at once, and again when it is known who is here. */
export function useServerList(): void {
  useState(keepServerList);
  const person = useMe().me?.id;
  // Before the effects of the same commit, in which the grid is told that it may ask.
  useLayoutEffect(() => {
    if (person !== undefined) keepServerList();
  }, [person]);
}

/** Test seam: forgets a list that waits. */
export function resetServerListForTests(): void {
  waiting = null;
}
