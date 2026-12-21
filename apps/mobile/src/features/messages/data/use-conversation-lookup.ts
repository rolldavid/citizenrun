import type { ApiError, ConversationLookup } from '@citizenrun/shared';
import { getLookupConversationQueryKey, lookupConversation } from '@citizenrun/shared/api';
import { skipToken, useQuery } from '@tanstack/react-query';
import type { QueryClient, UseQueryOptions, UseQueryResult } from '@tanstack/react-query';

/** Retries only a server failure, twice at most; a 4xx is the answer. */
function retryLookup(failureCount: number, error: ApiError): boolean {
  return error.status >= 500 && failureCount < 2;
}

/**
 * The query options of E-MSG-13 for one user, with staleTime 0 and no retry on a 4xx: the generated
 * key and request, typed as the shared schema's answer (the generated model drops its nulls).
 */
export function conversationLookupOptions(
  userId: string,
): UseQueryOptions<ConversationLookup, ApiError> {
  return {
    queryKey: getLookupConversationQueryKey(userId),
    queryFn: ({ signal }): Promise<ConversationLookup> => lookupConversation(userId, { signal }),
    staleTime: 0,
    retry: retryLookup,
  };
}

/** Fetches E-MSG-13 now through the query client (used by the picker's pick). */
export function fetchConversationLookup(
  queryClient: QueryClient,
  userId: string,
): Promise<ConversationLookup> {
  return queryClient.query(conversationLookupOptions(userId));
}

/** E-MSG-13 as a query; idle while userId is null (used by the thread for /messages/to-<id>). */
export function useConversationLookup(
  userId: string | null,
): UseQueryResult<ConversationLookup, ApiError> {
  return useQuery<ConversationLookup, ApiError>(
    userId === null
      ? { queryKey: getLookupConversationQueryKey(''), queryFn: skipToken }
      : conversationLookupOptions(userId),
  );
}
