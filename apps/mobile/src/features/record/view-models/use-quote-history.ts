import type { PersonQuote } from '@citizenrun/shared';
import { useCallback, useMemo, useState } from 'react';

import type { Paged } from '@/lib/view-models/common.types';

import { usePersonQuotesPages } from '../data/quotes';

import type { RecordSectionData } from './record-section.types';

/** The paged list's status from the query's own flags. */
function pagedStatus(q: {
  hasPage: boolean;
  isError: boolean;
  isFetchingNextPage: boolean;
  isFetchNextPageError: boolean;
  hasNextPage: boolean;
}): Paged<PersonQuote>['status'] {
  if (!q.hasPage) return q.isError ? 'moreFailed' : 'loading';
  if (q.isFetchNextPageError) return 'moreFailed';
  if (q.isFetchingNextPage) return 'loadingMore';
  if (!q.hasNextPage) return 'end';
  return 'ready';
}

/**
 * A topic's quote history (E-REC-08), on demand: closed until a topic is opened, then its pages, 20
 * at a time, newest first as sent. `refetch` reads the open topic again, so a held quote reads
 * Under review at once; it does nothing while the history is closed.
 */
export function useQuoteHistory(
  personId: string | null,
  enabled: boolean,
  route: string | null = personId,
): { history: RecordSectionData['quoteHistory']; refetch: () => void } {
  const [opened, setOpened] = useState<{ route: string | null; issueId: string } | null>(null);
  const issueId = opened?.route === route ? opened.issueId : null;
  if (opened !== null && opened.route !== route) setOpened(null);
  const pages = usePersonQuotesPages({ personId, issueId, enabled: enabled && issueId !== null });
  const { data, isError, isFetching, isFetchingNextPage, isFetchNextPageError, hasNextPage } =
    pages;
  const { fetchNextPage, refetch } = pages;

  const items = useMemo(() => (data?.pages ?? []).flatMap((page) => page.items), [data]);
  const hasPage = data !== undefined;
  const open = enabled && issueId !== null;

  const onEndReached = useCallback(() => {
    if (hasNextPage && !isFetching) void fetchNextPage();
  }, [hasNextPage, isFetching, fetchNextPage]);
  const onRetryMore = useCallback(() => {
    if (hasPage) void fetchNextPage();
    else void refetch();
  }, [hasPage, fetchNextPage, refetch]);
  const onOpen = useCallback(
    (next: string) => {
      setOpened({ route, issueId: next });
    },
    [route],
  );
  const onClose = useCallback(() => {
    setOpened(null);
  }, []);
  const refetchOpen = useCallback(() => {
    if (open) void refetch();
  }, [open, refetch]);

  const status = pagedStatus({
    hasPage,
    isError,
    isFetchingNextPage,
    isFetchNextPageError,
    hasNextPage,
  });
  const history = useMemo<RecordSectionData['quoteHistory']>(
    () => ({
      issueId,
      quotes: { items: open ? items : [], status, onEndReached, onRetryMore },
      onOpen,
      onClose,
    }),
    [issueId, open, items, status, onEndReached, onRetryMore, onOpen, onClose],
  );
  return { history, refetch: refetchOpen };
}
