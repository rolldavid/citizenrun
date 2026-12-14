import type { MoneyGroup, MoneyRowPage } from '@citizenrun/shared';
import { useListPersonMoneyRowsInfinite } from '@citizenrun/shared/api';
import type { InfiniteData, UseInfiniteQueryResult } from '@tanstack/react-query';

import {
  SHOW_ALL_PAGE_SIZE,
  TOPIC_ROW_GROUPS,
  TOPIC_ROWS_PAGE_SIZE,
} from '../view-models/constants';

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

/**
 * E-FND-02 with `committee`: one group's rows of the committees a topic line named, in the published
 * order, 50 at a time. Disabled without a person, a period or at least one key.
 */
export function useTopicRowsPages(input: {
  personId: string | null;
  cycle: number | null;
  group: 'campaign' | 'earmarked';
  committees: readonly string[] | null;
  enabled: boolean;
}): UseInfiniteQueryResult<InfiniteData<MoneyRowPage, string | undefined>> {
  const { personId, cycle, committees } = input;
  const { channels, recipientKind } = TOPIC_ROW_GROUPS[input.group];
  const keys = committees ?? [];
  return useListPersonMoneyRowsInfinite<InfiniteData<MoneyRowPage, string | undefined>, Error>(
    personId ?? '',
    {
      cycle: cycle ?? 0,
      channel: channels.join(','),
      recipientKind,
      committee: keys.join(','),
      limit: TOPIC_ROWS_PAGE_SIZE,
    },
    {
      query: {
        enabled: input.enabled && personId !== null && cycle !== null && keys.length > 0,
        initialPageParam: undefined,
        getNextPageParam: nextCursorOf,
      },
    },
  );
}
