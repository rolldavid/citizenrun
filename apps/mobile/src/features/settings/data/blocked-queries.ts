import type { BlockedUserView } from '@citizenrun/shared';
import { useListMyBlocksInfinite } from '@citizenrun/shared/api';
import { useMemo } from 'react';

import type { Paged } from '@/lib/view-models/common.types';
import { querySource } from '@/lib/view-models/query';
import type { QuerySource } from '@/lib/view-models/query';

export const BLOCKED_PAGE_SIZE = 50; // E-USR-09

/** The viewer's blocked accounts (E-USR-09), 50 a page, in the paging status of C-List. */
export function useMyBlockPages(): {
  items: readonly BlockedUserView[];
  status: Paged<BlockedUserView>['status'];
  onEndReached: () => void;
  onRetryMore: () => void;
  source: QuerySource;
} {
  const query = useListMyBlocksInfinite(
    { limit: BLOCKED_PAGE_SIZE },
    {
      query: {
        initialPageParam: undefined,
        getNextPageParam: (last) => last.nextCursor ?? undefined,
      },
    },
  );
  const { data, hasNextPage, isFetching, isFetchingNextPage, isFetchNextPageError } = query;
  const { fetchNextPage } = query;
  const items = useMemo(() => data?.pages.flatMap((page) => page.items) ?? [], [data]);

  const fetchMore = (): void => {
    if (hasNextPage && !isFetching) void fetchNextPage();
  };

  let status: Paged<BlockedUserView>['status'];
  if (data === undefined) {
    status = 'loading';
  } else if (isFetchingNextPage) {
    status = 'loadingMore';
  } else if (isFetchNextPageError) {
    status = 'moreFailed';
  } else if (!hasNextPage) {
    status = 'end';
  } else {
    status = 'ready';
  }

  return {
    items,
    status,
    onEndReached: fetchMore,
    onRetryMore: fetchMore,
    source: querySource(query),
  };
}
