import { ApiError } from '@citizenrun/shared';
import type { ConversationView, ListMessagesResponse } from '@citizenrun/shared';
import {
  getConversation,
  getGetConversationQueryKey,
  getListMessagesInfiniteQueryKey,
  listMessages,
} from '@citizenrun/shared/api';
import { skipToken, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import type { InfiniteData, UseInfiniteQueryResult, UseQueryResult } from '@tanstack/react-query';

/** One page of E-MSG-04, newest first, typed as the shared schema's page. */
export type MessagePage = ListMessagesResponse;

/** Retries a server failure or a failed connection, twice at most; a 4xx (a 404 is notFound) is the answer at once. */
export function retryThreadQuery(failureCount: number, error: unknown): boolean {
  const status = error instanceof ApiError ? error.status : 500;
  return status >= 500 && failureCount < 2;
}

/** undefined, never null, at the end: TanStack reads only undefined as "no next page". */
function nextCursorOf(page: MessagePage): string | undefined {
  return page.nextCursor ?? undefined;
}

/** E-MSG-03; idle while conversationId is null. */
export function useConversation(
  conversationId: string | null,
): UseQueryResult<ConversationView, ApiError> {
  return useQuery<ConversationView, ApiError>({
    queryKey: getGetConversationQueryKey(conversationId ?? ''),
    queryFn:
      conversationId === null
        ? skipToken
        : ({ signal }): Promise<ConversationView> => getConversation(conversationId, { signal }),
    retry: retryThreadQuery,
  });
}

/** E-MSG-04 as an infinite list: newest first, older pages by cursor; idle while conversationId is null. */
export function useThreadMessages(
  conversationId: string | null,
): UseInfiniteQueryResult<InfiniteData<MessagePage, string | undefined>, ApiError> {
  return useInfiniteQuery<
    MessagePage,
    ApiError,
    InfiniteData<MessagePage, string | undefined>,
    readonly unknown[],
    string | undefined
  >({
    queryKey: getListMessagesInfiniteQueryKey(conversationId ?? ''),
    queryFn:
      conversationId === null
        ? skipToken
        : async ({ signal, pageParam }): Promise<MessagePage> => {
            const page = await listMessages(
              conversationId,
              pageParam === undefined ? {} : { cursor: pageParam },
              { signal },
            );
            return page as MessagePage; // the response's schema; the generated model types a photo's media apart
          },
    initialPageParam: undefined,
    getNextPageParam: nextCursorOf,
    retry: retryThreadQuery,
  });
}
