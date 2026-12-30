// Explore made ready while a visitor still reads the landing: its code when the page is quiet, its first
// offices when a press is near. Nothing of it is drawn, and nothing here is needed for Explore to open.
import { getListExploreInfiniteQueryOptions } from '@citizenrun/shared/api';
import { ctx as routeContext } from 'expo-router/_ctx';

import { queryClient } from '@/platform/query-client';

import { OPENING_LIST } from './explore-opening';

/** The file of Explore's route, as the router's own loader names it. */
const EXPLORE_ROUTE = './(tabs)/explore.tsx';
/** How long the offices asked for ahead count as new: the way from the button to Explore. */
const AHEAD_FRESH_MS = 60_000;

let isLoaded = false;
let loading: Promise<void> | null = null;

/** Loads Explore's code once, through the request the router itself makes. */
export function loadExploreAhead(): Promise<void> {
  loading ??= Promise.resolve(EXPLORE_ROUTE)
    .then(routeContext)
    .then(
      () => {
        isLoaded = true;
      },
      () => {
        loading = null; // the router asks again when Explore is opened
      },
    );
  return loading;
}

/** Whether Explore can be drawn at once. */
export function isExploreLoaded(): boolean {
  return isLoaded;
}

/** Asks for the list Explore opens with, once, where Explore looks for it. */
export async function askExploreAhead(): Promise<void> {
  void loadExploreAhead();
  const client = queryClient.get();
  const options = getListExploreInfiniteQueryOptions(OPENING_LIST);
  const { queryKey } = options;
  if (client.getQueryState(queryKey) !== undefined) return;
  try {
    await client.infiniteQuery({ ...options, initialPageParam: undefined, retry: false });
  } catch {
    // Explore asks itself, and says so when it fails.
    if (client.getQueryData(queryKey) === undefined) {
      client.removeQueries({ queryKey, exact: true, type: 'inactive' });
    }
    return;
  }
  const read = client.getQueryData(queryKey);
  client.setQueryDefaults(queryKey, {
    staleTime: (query) => (query.state.data === read ? AHEAD_FRESH_MS : 0),
  });
}
