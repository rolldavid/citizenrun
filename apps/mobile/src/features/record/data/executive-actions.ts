import type { ExecutiveActionRowPage } from '@citizenrun/shared';
import {
  listPersonExecutiveActions,
  useListPersonExecutiveActionsInfinite,
} from '@citizenrun/shared/api';
import type { InfiniteData, QueryKey, UseInfiniteQueryResult } from '@tanstack/react-query';

import { EXECUTIVE_ACTIONS_PAGE_SIZE } from '../view-models/constants';

type ActionPages = InfiniteData<ExecutiveActionRowPage, string | undefined>;

/** undefined, never null, at the end: TanStack reads only undefined as "no next page". */
function nextCursorOf(page: { nextCursor: string | null }): string | undefined {
  return page.nextCursor ?? undefined;
}

/**
 * E-REC-12: the person's executive actions, newest first as sent, 20 at a time. Every kind is asked
 * for; the endpoint takes no issue filter. Disabled until the person is known and their record shows.
 */
export function useExecutiveActionsPages(input: {
  personId: string | null;
  enabled: boolean;
}): UseInfiniteQueryResult<ActionPages> & { queryKey: QueryKey } {
  const { personId } = input;
  const params = { limit: EXECUTIVE_ACTIONS_PAGE_SIZE };
  return useListPersonExecutiveActionsInfinite<ActionPages, Error>(personId ?? '', params, {
    query: {
      enabled: input.enabled && personId !== null,
      initialPageParam: undefined,
      getNextPageParam: nextCursorOf,
      queryFn: ({ signal, pageParam }) =>
        listPersonExecutiveActions(
          personId ?? '',
          pageParam === undefined ? params : { ...params, cursor: pageParam },
          { signal },
        ),
    },
  });
}
