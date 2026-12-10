import type { Page, PostView } from '@citizenrun/shared';
import { useListOfficePostsInfinite } from '@citizenrun/shared/api';
import type { InfiniteData } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';

import type { Paged } from '@/lib/view-models/common.types';
import { querySource } from '@/lib/view-models/query';
import type { QuerySource } from '@/lib/view-models/query';

/** SCR-office-slug block 16: the first six cells, and six more at each "Show more". */
export const OFFICE_POSTS_PAGE_SIZE = 6;

const NO_POSTS: readonly PostView[] = [];

export type OfficePostPages = {
  posts: readonly PostView[];
  status: Paged<never>['status'];
  onEndReached: () => void; // the next page, when there is one and nothing is in flight
  onRetryMore: () => void;
  hasMore: boolean;
  source: QuerySource;
};

/**
 * E-OFF-03: the posts that tag an office, newest first, page by page. Typed as the shared schema's
 * page: the generated model marks every PersonSummary it holds as nullable, which the schema does
 * not. Nothing is asked before the office's id is known.
 */
export function useOfficePostPages(officeId: string | null): OfficePostPages {
  const query = useListOfficePostsInfinite<InfiniteData<Page<PostView>, string | undefined>, Error>(
    officeId ?? '',
    { limit: OFFICE_POSTS_PAGE_SIZE },
    {
      query: {
        enabled: officeId !== null,
        initialPageParam: undefined,
        // undefined, never null, at the end: TanStack reads only undefined as "no next page".
        getNextPageParam: (page) => page.nextCursor ?? undefined,
      },
    },
  );
  const { data, hasNextPage, isFetching, isFetchingNextPage, isFetchNextPageError, isPending } =
    query;
  const { fetchNextPage } = query;

  const posts = useMemo(
    () => (data === undefined ? NO_POSTS : data.pages.flatMap((page) => page.items)),
    [data],
  );

  const onEndReached = useCallback(() => {
    if (hasNextPage && !isFetching) void fetchNextPage();
  }, [hasNextPage, isFetching, fetchNextPage]);

  const onRetryMore = useCallback(() => {
    void fetchNextPage();
  }, [fetchNextPage]);

  let status: OfficePostPages['status'];
  if (isPending) status = 'loading';
  else if (isFetchingNextPage) status = 'loadingMore';
  else if (isFetchNextPageError) status = 'moreFailed';
  else if (!hasNextPage) status = 'end';
  else status = 'ready';

  return {
    posts,
    status,
    onEndReached,
    onRetryMore,
    hasMore: hasNextPage,
    source: querySource(query),
  };
}
