import type { SearchResult } from '@citizenrun/shared';
import { recordSearchClick, useSearch } from '@citizenrun/shared/api';
import { keepPreviousData } from '@tanstack/react-query';
import { useCallback } from 'react';

import { attempt } from '@/lib/view-models/query';

/**
 * E-EXP-04 with type=all. A typed question is held no longer than its observer (gcTime 0), and the
 * last answer stays while the next one loads.
 */
export function useOfficeSearch(q: string | null): {
  status: 'idle' | 'loading' | 'ready' | 'error';
  result: SearchResult | null;
  /** True once `q` itself has its answer or has failed, and not the question before it. */
  answersQ: boolean;
  /** Asks the same question again after a failure. */
  retry: () => void;
} {
  const query = useSearch<SearchResult, Error>(
    { q: q ?? '', type: 'all' },
    {
      query: {
        enabled: q !== null,
        gcTime: 0,
        placeholderData: keepPreviousData,
      },
    },
  );
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  if (q === null) {
    return { status: 'idle', result: null, answersQ: false, retry };
  }
  // The last answer stands in for the next one only where it has rows: "nothing found" would be said
  // of a question that is still being asked.
  if (query.isPending || (query.isPlaceholderData && query.data.items.length === 0)) {
    return { status: 'loading', result: null, answersQ: false, retry };
  }
  if (query.isError) {
    return { status: 'error', result: null, answersQ: true, retry };
  }
  return { status: 'ready', result: query.data, answersQ: !query.isPlaceholderData, retry };
}

/** E-EXP-05 (D-406): sent without waiting; the outcome is ignored and nothing is logged. */
export function useRecordSearchClick(): (searchId: string, officeId: string) => void {
  return useCallback((searchId: string, officeId: string) => {
    void attempt(() => recordSearchClick(searchId, { officeId }));
  }, []);
}
