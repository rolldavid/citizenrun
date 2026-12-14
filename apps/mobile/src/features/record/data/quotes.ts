import { isIssueId } from '@citizenrun/shared';
import type { PersonQuotePage } from '@citizenrun/shared';
import { useListPersonQuotesInfinite } from '@citizenrun/shared/api';
import type { InfiniteData, UseInfiniteQueryResult } from '@tanstack/react-query';

import { QUOTES_PAGE_SIZE } from '../view-models/constants';

/** undefined, never null, at the end: TanStack reads only undefined as "no next page". */
function nextCursorOf(page: { nextCursor: string | null }): string | undefined {
  return page.nextCursor ?? undefined;
}

/**
 * E-REC-08: one topic's quotes for a person, newest first, 20 at a time. Disabled while no topic is
 * open; the end is a page whose nextCursor is null.
 */
export function usePersonQuotesPages(input: {
  personId: string | null;
  issueId: string | null;
  enabled: boolean;
}): UseInfiniteQueryResult<InfiniteData<PersonQuotePage, string | undefined>> {
  const { personId, issueId } = input;
  // A topic id the API would refuse is never asked for.
  const topic = issueId !== null && isIssueId(issueId) ? issueId : undefined;
  return useListPersonQuotesInfinite<InfiniteData<PersonQuotePage, string | undefined>, Error>(
    personId ?? '',
    topic === undefined ? { limit: QUOTES_PAGE_SIZE } : { issueId: topic, limit: QUOTES_PAGE_SIZE },
    {
      query: {
        enabled: input.enabled && personId !== null && topic !== undefined,
        initialPageParam: undefined,
        getNextPageParam: nextCursorOf,
      },
    },
  );
}
