import {
  getListExploreInfiniteQueryKey,
  getListExploreQueryKey,
  getListOfficesInfiniteQueryKey,
  getListOfficesQueryKey,
} from '@citizenrun/shared/api';
import type { QueryFilters } from '@tanstack/react-query';

/** The lists whose order and cursors depend on who asks and on their districts, under one key for all. */
export const VIEWER_LISTS: readonly QueryFilters[] = [
  { queryKey: getListExploreInfiniteQueryKey() },
  { queryKey: getListExploreQueryKey() },
  { queryKey: getListOfficesInfiniteQueryKey() },
  { queryKey: getListOfficesQueryKey() },
];
