import { ApiError } from '@citizenrun/shared';
import type { ConversationView, ListMessagesResponse } from '@citizenrun/shared';
import {
  getConversation,
  getGetConversationQueryKey,
  getListMessagesInfiniteQueryKey,
  listMessages,
} from '@citizenrun/shared/api';
import { skipToken, useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  InfiniteData,
  QueryClient,
  UseInfiniteQueryResult,
  UseQueryResult,
} from '@tanstack/react-query';

import { limitedFor, noteLimit } from '@/lib/realtime/live-reads';
import { liveKeys } from '@/lib/realtime/query-keys';
import type { ThreadPage } from '@/lib/realtime/thread-history';
import { threadPageFn } from '@/lib/realtime/thread-pages';

/** One page of E-MSG-04, newest first, typed as the shared schema's page. */
export type MessagePage = ThreadPage;

/** Retries a server failure or a failed connection, twice at most; a 4xx (a 404 is notFound) is the answer at once. */
export function retryThreadQuery(failureCount: number, error: unknown): boolean {
  const status = error instanceof ApiError ? error.status : 500;
  return status >= 500 && failureCount < 2;
}

/** undefined, never null, at the end: TanStack reads only undefined as "no next page". */
function nextCursorOf(page: MessagePage): string | undefined {
  return page.nextCursor ?? undefined;
}

/** Drops what is held of a thread the viewer may not read any more; the screen then shows the 404. */
function leaveThread(client: QueryClient, conversationId: string, error: ApiError): void {
  const keys = [liveKeys.conversation(conversationId), ...liveKeys.messages(conversationId)];
  for (const queryKey of keys) {
    for (const query of client.getQueryCache().findAll({ queryKey, exact: true })) {
      if (query.state.data === undefined) continue;
      query.setState({ data: undefined, error, status: 'error', errorUpdatedAt: Date.now() });
    }
  }
}

/** One read of a thread: keeps a 429's Retry-After, and drops the thread at a 404. */
async function readThread<T>(
  client: QueryClient,
  conversationId: string,
  read: () => Promise<T>,
): Promise<T> {
  try {
    return await read();
  } catch (error) {
    noteLimit(client, error);
    if (error instanceof ApiError && error.status === 404) {
      leaveThread(client, conversationId, error);
    }
    throw error;
  }
}

/** What is cached is read again on focus, on reconnect and on mount, but not before a limit is over. */
function useRefetchRules(): Record<
  'refetchOnMount' | 'refetchOnReconnect' | 'refetchOnWindowFocus',
  () => boolean
> {
  const client = useQueryClient();
  const allowed = (): boolean => limitedFor(client) === 0;
  return {
    refetchOnMount: allowed,
    refetchOnReconnect: allowed,
    refetchOnWindowFocus: allowed,
  };
}

/** E-MSG-03; idle while conversationId is null. */
export function useConversation(
  conversationId: string | null,
): UseQueryResult<ConversationView, ApiError> {
  const rules = useRefetchRules();
  return useQuery<ConversationView, ApiError>({
    ...rules,
    queryKey: getGetConversationQueryKey(conversationId ?? ''),
    queryFn:
      conversationId === null
        ? skipToken
        : ({ client, signal }): Promise<ConversationView> =>
            readThread(client, conversationId, () => getConversation(conversationId, { signal })),
    retry: retryThreadQuery,
  });
}

/**
 * E-MSG-04 as an infinite list: newest first, older pages by cursor; idle while conversationId is
 * null. A thread that is read again reads its newest page and keeps the older ones it holds.
 */
export function useThreadMessages(
  conversationId: string | null,
): UseInfiniteQueryResult<InfiniteData<MessagePage, string | undefined>, ApiError> {
  const rules = useRefetchRules();
  return useInfiniteQuery<
    MessagePage,
    ApiError,
    InfiniteData<MessagePage, string | undefined>,
    readonly unknown[],
    string | undefined
  >({
    ...rules,
    queryKey: getListMessagesInfiniteQueryKey(conversationId ?? ''),
    queryFn:
      conversationId === null
        ? skipToken
        : (context): Promise<MessagePage> =>
            readThread(context.client, conversationId, () =>
              threadPageFn(async (params, signal) => {
                const page = await listMessages(conversationId, params, { signal });
                return page as ListMessagesResponse; // the response's schema; the generated model types a photo's media apart
              })(context),
            ),
    initialPageParam: undefined,
    getNextPageParam: nextCursorOf,
    retry: retryThreadQuery,
  });
}
