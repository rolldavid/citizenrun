import type { ErrorCode, SearchResult, UserSummary } from '@citizenrun/shared';
import { useSearch } from '@citizenrun/shared/api';
import { useMemo } from 'react';

import { failureCode, readApiFailure } from '@/lib/view-models/query';

export const RECIPIENT_SEARCH_LIMIT = 20;

export type RecipientSearch = {
  status: 'idle' | 'loading' | 'ready' | 'error';
  users: readonly UserSummary[]; // the `user` items, in the server's order
  errorCode: ErrorCode | null;
};

const NO_USERS: readonly UserSummary[] = [];

/**
 * Searches accounts by name or handle (E-EXP-04, type=user); idle while query is null. The typed text
 * lives in the query key, which is dropped as soon as no screen reads it, and in the request; it is
 * never logged. The answer's searchId is not used: a user search records no click.
 */
export function useRecipientSearch(query: string | null): RecipientSearch {
  const result = useSearch<SearchResult>(
    { q: query ?? '', type: 'user', limit: RECIPIENT_SEARCH_LIMIT },
    { query: { enabled: query !== null, gcTime: 0, staleTime: 30_000 } },
  );
  const { data, status, fetchStatus, error } = result;

  const users = useMemo<readonly UserSummary[]>(() => {
    if (data === undefined) return NO_USERS;
    const found: UserSummary[] = [];
    for (const item of data.items) {
      if (item.kind === 'user') found.push(item.user);
    }
    return found;
  }, [data]);

  if (query === null) return { status: 'idle', users: NO_USERS, errorCode: null };
  if (data === undefined && fetchStatus === 'fetching') {
    return { status: 'loading', users: NO_USERS, errorCode: null };
  }
  if (status === 'error') {
    return { status: 'error', users: NO_USERS, errorCode: failureCode(readApiFailure(error)) };
  }
  if (data !== undefined) return { status: 'ready', users, errorCode: null };
  return { status: 'loading', users: NO_USERS, errorCode: null };
}
