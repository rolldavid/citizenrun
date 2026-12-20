import type { MoneyGroup, MoneyRowPage } from '@citizenrun/shared';
import { listPersonMoneyRows, useListPersonMoneyRowsInfinite } from '@citizenrun/shared/api';
import type { ListPersonMoneyRowsParams } from '@citizenrun/shared/api';
import type { InfiniteData, UseInfiniteQueryResult } from '@tanstack/react-query';

import {
  FEDERAL_SCOPE,
  SHOW_ALL_PAGE_SIZE,
  TOPIC_ROW_GROUPS,
  TOPIC_ROWS_PAGE_SIZE,
} from '../view-models/constants';

import { holdMoneyRows } from './person-money';

/** undefined, never null, at the end: TanStack reads only undefined as "no next page". */
function nextCursorOf(page: { nextCursor: string | null }): string | undefined {
  return page.nextCursor ?? undefined;
}

type Pages = InfiniteData<MoneyRowPage, string | undefined>;

function useRows(
  id: string,
  params: ListPersonMoneyRowsParams & { scope: string },
  enabled: boolean,
): UseInfiniteQueryResult<Pages> {
  return useListPersonMoneyRowsInfinite<Pages, Error>(id, params, {
    query: {
      enabled,
      initialPageParam: undefined,
      getNextPageParam: nextCursorOf,
      queryFn: async ({ client, queryKey, signal, pageParam }) => {
        const page = await listPersonMoneyRows(
          id,
          pageParam === undefined ? params : { ...params, cursor: pageParam },
          { signal },
        );
        if (!signal.aborted) {
          const held = new Set<string>();
          for (const row of page.items) {
            if (row.underReview) held.add(row.reportTarget.targetKey);
          }
          holdMoneyRows(client, id, params.scope, held, { queryKey, params });
        }
        return page;
      },
    },
  });
}

/**
 * E-FND-02: the rows behind one group's "Show all", 25 at a time, in the published order. Disabled
 * until the group is opened; the end is a page whose nextCursor is null.
 */
export function useMoneyRowsPages(input: {
  personId: string | null;
  cycle: number | null;
  scope: string;
  showAll: MoneyGroup['showAll'];
  enabled: boolean;
}): UseInfiniteQueryResult<Pages> {
  const { personId, cycle, showAll } = input;
  return useRows(
    personId ?? '',
    {
      cycle: cycle ?? 0,
      scope: input.scope,
      channel: showAll === null ? '' : showAll.channels.join(','),
      recipientKind: showAll?.recipientKind ?? 'campaign',
      limit: SHOW_ALL_PAGE_SIZE,
    },
    input.enabled && personId !== null && cycle !== null && showAll !== null,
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
}): UseInfiniteQueryResult<Pages> {
  const { personId, cycle, committees } = input;
  const { channels, recipientKind } = TOPIC_ROW_GROUPS[input.group];
  const keys = committees ?? [];
  return useRows(
    personId ?? '',
    {
      cycle: cycle ?? 0,
      scope: FEDERAL_SCOPE,
      channel: channels.join(','),
      recipientKind,
      committee: keys.join(','),
      limit: TOPIC_ROWS_PAGE_SIZE,
    },
    input.enabled && personId !== null && cycle !== null && keys.length > 0,
  );
}
