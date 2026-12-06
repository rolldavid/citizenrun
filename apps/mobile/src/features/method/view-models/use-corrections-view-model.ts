import { useCallback, useMemo } from 'react';

import { supportHref } from '@/features/record';
import { querySource, readApiFailure, useIsOnline, viewStateOf } from '@/lib/view-models/query';

import { useCorrectionsPages } from '../data/corrections';

import { correctionEntry, correctionsPagedStatus } from './corrections.build';
import type { CorrectionsViewModel } from './corrections.types';

const HOW_HREF = '/how-we-count#corrections';

// SCR-corrections: E-REC-06, 20 at a time.
export function useCorrectionsViewModel(): CorrectionsViewModel {
  const pages = useCorrectionsPages();
  const online = useIsOnline();
  const { data, error, hasNextPage, isFetching, isFetchingNextPage, isFetchNextPageError } = pages;
  const { fetchNextPage, refetch } = pages;

  const items = useMemo(
    () => (data?.pages ?? []).flatMap((page) => page.items).map(correctionEntry),
    [data],
  );
  const hasData = data !== undefined;
  const onEndReached = useCallback(() => {
    if (hasNextPage && !isFetching) void fetchNextPage();
  }, [hasNextPage, isFetching, fetchNextPage]);
  const onRetryMore = useCallback(() => {
    if (hasData) void fetchNextPage();
    else void refetch();
  }, [hasData, fetchNextPage, refetch]);
  const onRefresh = useCallback(() => {
    void refetch();
  }, [refetch]);

  // Both switches off: the first page (or a refetch of every page) answers 404.
  const failure = error === null ? null : readApiFailure(error);
  if (
    failure !== null &&
    failure.kind === 'api' &&
    failure.status === 404 &&
    !isFetchNextPageError
  ) {
    return { status: 'notFound' };
  }
  const status = correctionsPagedStatus({
    hasData,
    isFetchingNextPage,
    isFetchNextPageError,
    hasNextPage,
  });
  return viewStateOf(
    [querySource(pages)],
    () => ({
      items: { items, status, onEndReached, onRetryMore },
      howHref: HOW_HREF,
      supportHref: supportHref(),
      // The public-page chrome comes from the nudges feature, which does not exist yet.
      publicPage: null,
      onRefresh,
    }),
    online,
  );
}
