import type { PublicDeclarationView } from '@citizenrun/shared';
import { useListOfficeDeclarationsInfinite } from '@citizenrun/shared/api';
import type { InfiniteData } from '@tanstack/react-query';
import { useMemo, useState } from 'react';

/** The page size of E-OFF-10, its largest. */
const PAGE_SIZE = 50;

/** A page of E-OFF-10 as its schema has it. */
type DeclarationPage = { items: readonly PublicDeclarationView[]; nextCursor: string | null };

export type OfficeDeclarations = {
  entries: readonly PublicDeclarationView[];
  total: number;
  onShowAll: (() => void) | null;
};

/**
 * The public declared runners of an office. The office brings the first of them; "Show all" pages
 * E-OFF-10 from the top, and the loaded pages then replace the first ones, so none is repeated.
 */
export function useOfficeDeclarations(input: {
  officeId: string;
  first: readonly PublicDeclarationView[];
  total: number;
}): OfficeDeclarations {
  const { officeId, first, total } = input;
  // The office whose "Show all" was pressed; another office starts over.
  const [requestedFor, setRequestedFor] = useState<string | null>(null);
  const active = officeId !== '' && requestedFor === officeId;
  // Typed as the shared PublicDeclarationView, the response's schema.
  const query = useListOfficeDeclarationsInfinite<
    InfiniteData<DeclarationPage, string | undefined>,
    Error
  >(
    officeId,
    { limit: PAGE_SIZE },
    {
      query: {
        enabled: active,
        initialPageParam: undefined,
        getNextPageParam: (page) => page.nextCursor ?? undefined,
      },
    },
  );
  const { data, hasNextPage, isFetching, fetchNextPage, refetch } = query;
  const loaded = active && data !== undefined && data.pages.length > 0;

  const entries = useMemo(
    () => (loaded ? data.pages.flatMap((page) => page.items) : first),
    [loaded, data, first],
  );

  let onShowAll: (() => void) | null;
  if (!active) {
    onShowAll =
      officeId !== '' && total > first.length
        ? () => {
            setRequestedFor(officeId);
          }
        : null;
  } else if (!loaded) {
    // The first page is on its way, or it failed: a press tries again.
    onShowAll = () => {
      if (!isFetching) {
        void refetch();
      }
    };
  } else {
    onShowAll = hasNextPage
      ? () => {
          if (!isFetching) {
            void fetchNextPage();
          }
        }
      : null;
  }

  return { entries, total, onShowAll };
}
