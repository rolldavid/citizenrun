import { ApiError } from '@citizenrun/shared';
import type { ConversationView, ListConversationsResponse } from '@citizenrun/shared';
import {
  getConversation,
  listConversations,
  useListConversationsInfinite,
} from '@citizenrun/shared/api';
import { useQueryClient } from '@tanstack/react-query';
import type { InfiniteData, QueryClient, UseInfiniteQueryResult } from '@tanstack/react-query';
import { useMemo } from 'react';

import type { ListRules } from '@/lib/realtime/list-pages';
import { isLimited, noteLimit, pagesFn } from '@/lib/realtime/page-reads-loader';

export type ConversationBox = 'inbox' | 'requests';

/** One page of E-MSG-01, typed as the shared schema's page. */
export type ConversationPage = ListConversationsResponse;

/** undefined, never null, at the end: TanStack reads only undefined as "no next page". */
function nextCursorOf(page: ConversationPage): string | undefined {
  return page.nextCursor ?? undefined;
}

/** One read, keeping a 429's Retry-After. */
async function limited<T>(client: QueryClient, read: Promise<T>): Promise<T> {
  try {
    return await read;
  } catch (error) {
    noteLimit(client, error);
    throw error;
  }
}

function conversationPageFn(client: QueryClient, box: ConversationBox) {
  const rules: ListRules<ConversationView, ConversationPage> = {
    read: (cursor, signal) =>
      limited(
        client,
        listConversations({ box, ...(cursor === undefined ? {} : { cursor }) }, { signal }),
      ),
    keyOf: (conversation) => conversation.id,
    rankOf: (conversation) => conversation.lastMessage?.createdAt ?? '',
    readRow: async (id, signal) => {
      try {
        const row = await limited(client, getConversation(id, { signal }));
        return (row.state === 'request_incoming') === (box === 'requests') ? row : null;
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) return null;
        throw error;
      }
    },
  };
  return pagesFn(rules.read, (parts) => parts.listPageFn(rules));
}

/**
 * E-MSG-01 as an infinite list, newest first; the cursor is the generated hook's `cursor` parameter.
 * The server's default page size applies. Refetch on focus is the client's default (D-179); the live
 * updates reach this query through its generated key, and an event reads its first page alone.
 */
export function useConversations(
  box: ConversationBox,
  opts?: { enabled?: boolean },
): UseInfiniteQueryResult<InfiniteData<ConversationPage, string | undefined>, ApiError> {
  const client = useQueryClient();
  const queryFn = useMemo(() => conversationPageFn(client, box), [client, box]);
  const allowed = (): boolean => !isLimited(client);
  return useListConversationsInfinite<InfiniteData<ConversationPage, string | undefined>>(
    { box },
    {
      query: {
        queryFn,
        refetchOnMount: allowed,
        refetchOnReconnect: allowed,
        refetchOnWindowFocus: allowed,
        enabled: opts?.enabled ?? true,
        initialPageParam: undefined,
        getNextPageParam: nextCursorOf,
      },
    },
  );
}
