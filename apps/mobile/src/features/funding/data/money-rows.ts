import type { MoneyGroup, MoneyRowPage } from '@citizenrun/shared';
import { useListPersonMoneyRowsInfinite } from '@citizenrun/shared/api';
import type { InfiniteData, UseInfiniteQueryResult } from '@tanstack/react-query';

import { SHOW_ALL_PAGE_SIZE } from '../view-models/constants';

/** undefined, never null, at the end: TanStack reads only undefined as "no next page". */
function nextCursorOf(page: { nextCursor: string | null }): string | undefined {
  return page.nextCursor ?? undefined;
}

/**
 * E-FND-02: the rows behind one group's "Show all", 25 at a time, in the published order. Disabled
 * until the group is opened; the end is a page whose nextCursor is null.
 */
export function useMoneyRowsPages(input: {
  personId: string | null;
  cycle: number | null;
  showAll: MoneyGroup['showAll'];
  enabled: boolean;
}): UseInfiniteQueryResult<InfiniteData<MoneyRowPage, string | undefined>> {
  const { personId, cycle, showAll } = input;
  return useListPersonMoneyRowsInfinite<InfiniteData<MoneyRowPage, string | undefined>, Error>(
    personId ?? '',
    {
      cycle: cycle ?? 0,
      channel: showAll === null ? '' : showAll.channels.join(','),
      recipientKind: showAll?.recipientKind ?? 'campaign',
      limit: SHOW_ALL_PAGE_SIZE,
    },
    {
      query: {
        enabled: input.enabled && personId !== null && cycle !== null && showAll !== null,
        initialPageParam: undefined,
        getNextPageParam: nextCursorOf,
      },
    },
  );
}
