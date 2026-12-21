import type {
  ErrorCode,
  OfficeListPage,
  OfficeSummary,
  Page,
  SuggestionView,
} from '@citizenrun/shared';
import { useListOfficesInfinite, useListSuggestions } from '@citizenrun/shared/api';
import type { InfiniteData } from '@tanstack/react-query';

import { failureCode, readApiFailure } from '@/lib/view-models/query';

export const ASIDE_DEADLINE_WITHIN_DAYS = 45; // SCR-home
export const ASIDE_DEADLINE_LIMIT = 5; // SCR-home
export const ASIDE_SUGGESTIONS_LIMIT = 3; // SCR-home

export type AsideList<T> = {
  status: 'loading' | 'error' | 'ready';
  items: readonly T[];
  errorCode: ErrorCode | null;
};

const NOTHING: readonly never[] = [];

function asideList<T>(items: readonly T[] | undefined, error: unknown): AsideList<T> {
  if (items !== undefined) {
    return { status: 'ready', items, errorCode: null };
  }
  if (error !== null && error !== undefined) {
    return { status: 'error', items: NOTHING, errorCode: failureCode(readApiFailure(error)) };
  }
  return { status: 'loading', items: NOTHING, errorCode: null };
}

/** The right column's "Deadlines near you": E-EXP-01 for the viewer's districts by deadline. Refetches on focus. */
export function useDeadlinesNearYou(enabled: boolean): AsideList<OfficeSummary> {
  // Only the infinite hook of E-EXP-01 is generated; the column reads its first page. Typed as the
  // shared OfficeListPage, the response's schema.
  const query = useListOfficesInfinite<InfiniteData<OfficeListPage, string | undefined>, unknown>(
    {
      scope: 'mine',
      sort: 'deadline',
      deadlineWithin: ASIDE_DEADLINE_WITHIN_DAYS,
      limit: ASIDE_DEADLINE_LIMIT,
    },
    {
      query: {
        enabled,
        initialPageParam: undefined,
        getNextPageParam: (last) => last.nextCursor ?? undefined,
      },
    },
  );
  return asideList(query.data?.pages[0]?.items, query.error);
}

/** The right column's "Suggested follows": E-FEED-04 with three. Refetches on focus. */
export function useAsideSuggestions(enabled: boolean): AsideList<SuggestionView> {
  const query = useListSuggestions<Page<SuggestionView>, unknown>(
    { limit: ASIDE_SUGGESTIONS_LIMIT },
    { query: { enabled } },
  );
  return asideList(query.data?.items, query.error);
}
