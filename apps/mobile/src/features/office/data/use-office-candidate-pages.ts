import type { OfficeCandidateView } from '@citizenrun/shared';
import { useListOfficeCandidatesInfinite } from '@citizenrun/shared/api';
import type { InfiniteData } from '@tanstack/react-query';
import { useEffect, useMemo } from 'react';

/** The page size of E-OFF-02, its largest. */
const PAGE_SIZE = 50;

/** A page of E-OFF-02 as its schema has it. */
type CandidacyPage = { items: readonly OfficeCandidateView[]; nextCursor: string | null };

export type OfficeCandidatePages = {
  /** Every candidacy in the API's order once the last page has arrived; null before. */
  items: readonly OfficeCandidateView[] | null;
  refetch: () => void;
};

/**
 * E-OFF-02, every page: once enabled it loads page after page until the last, so one press of
 * "Show all" shows every candidate at once. A page that failed is not asked for again until `refetch`.
 */
export function useOfficeCandidatePages(officeId: string, enabled: boolean): OfficeCandidatePages {
  const active = enabled && officeId !== '';
  // Typed as the shared OfficeCandidateView, the response's schema: the generated model marks the
  // candidacy's person as nullable, which the schema does not.
  const query = useListOfficeCandidatesInfinite<
    InfiniteData<CandidacyPage, string | undefined>,
    Error
  >(
    officeId,
    { limit: PAGE_SIZE },
    {
      query: {
        enabled: active,
        initialPageParam: undefined,
        getNextPageParam: (page) => page.nextCursor,
      },
    },
  );
  const { data, hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage, refetch } =
    query;

  useEffect(() => {
    if (active && hasNextPage && !isFetchingNextPage && !isFetchNextPageError) {
      void fetchNextPage();
    }
  }, [active, hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage]);

  const complete = active && !hasNextPage;
  const items = useMemo(
    () => (complete && data !== undefined ? data.pages.flatMap((page) => page.items) : null),
    [complete, data],
  );

  return {
    items,
    refetch: () => {
      if (active) {
        void refetch();
      }
    },
  };
}
