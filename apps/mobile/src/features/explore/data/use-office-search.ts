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
} {
  const query = useSearch<SearchResult, Error>(
    { q: q ?? '', type: 'all' },
    {
      query: {
        enabled: q !== null,
        gcTime: 0,
        retry: false,
        placeholderData: keepPreviousData,
      },
    },
  );
  if (q === null) {
    return { status: 'idle', result: null };
  }
  if (query.isPending) {
    return { status: 'loading', result: null };
  }
  if (query.isError) {
    return { status: 'error', result: null };
  }
  return { status: 'ready', result: query.data };
}

/** E-EXP-05 (D-406): sent without waiting; the outcome is ignored and nothing is logged. */
export function useRecordSearchClick(): (searchId: string, officeId: string) => void {
  return useCallback((searchId: string, officeId: string) => {
    void attempt(() => recordSearchClick(searchId, { officeId }));
  }, []);
}
