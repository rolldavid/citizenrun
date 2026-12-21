import type { ApiError, ListConversationsResponse } from '@citizenrun/shared';
import { useListConversationsInfinite } from '@citizenrun/shared/api';
import type { InfiniteData, UseInfiniteQueryResult } from '@tanstack/react-query';

export type ConversationBox = 'inbox' | 'requests';

/** One page of E-MSG-01, typed as the shared schema's page. */
export type ConversationPage = ListConversationsResponse;

/** undefined, never null, at the end: TanStack reads only undefined as "no next page". */
function nextCursorOf(page: ConversationPage): string | undefined {
  return page.nextCursor ?? undefined;
}

/**
 * E-MSG-01 as an infinite list, newest first; the cursor is the generated hook's `cursor` parameter.
 * The server's default page size applies. Refetch on focus is the client's default (D-179); the live
 * updates reach this query through its generated key.
 */
export function useConversations(
  box: ConversationBox,
  opts?: { enabled?: boolean },
): UseInfiniteQueryResult<InfiniteData<ConversationPage, string | undefined>, ApiError> {
  return useListConversationsInfinite<InfiniteData<ConversationPage, string | undefined>>(
    { box },
    {
      query: {
        enabled: opts?.enabled ?? true,
        initialPageParam: undefined,
        getNextPageParam: nextCursorOf,
      },
    },
  );
}
